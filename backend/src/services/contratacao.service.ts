import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { AppConfig } from "../config.js";
import type { SchemaCapabilities } from "../db/capabilities.js";
import { AppError, migrationRequired } from "../lib/errors.js";
import { isoToLegacy, legacyToIso, legacyToday } from "../lib/dates.js";
import { classifyRegime } from "../lib/normalize.js";
import { CandidatoRepository } from "../repositories/candidato.repository.js";
import { ContratacaoRepository } from "../repositories/contratacao.repository.js";
import { one } from "../repositories/sql.js";
import { VagaRepository } from "../repositories/vaga.repository.js";
import type { ContratacaoCreate, ContratacaoDatas, ContratacaoEncerrar, ContratacaoListQuery, ContratacaoTrocarVaga, RescisaoEditar } from "../schemas/contratacao.js";
import { buildRescisaoPdf, type RescisaoPdfDados } from "../lib/rescisao-pdf.js";
import { consultarDocumentoZapSign, criarDocumentoZapSign, type ZapDoc } from "../lib/zapsign.js";
import { moneyToNumber } from "../lib/money.js";
import { contratosFaltantes } from "../lib/contrato-faltante.js";
import { CODIGOS_POR_STATUS, recusaPorStatus } from "../lib/vaga-status.js";
import { presentContratacao } from "./presenters.js";
import type { ProcessoService } from "./processo.service.js";
import { cnpjParaDocumento } from "../lib/cobranca-pela-matriz.js";
import { enviarModelo, textoHtml } from "../lib/email-modelo.js";

type StoredResponse = { statusCode: number; body: unknown };

type ParteAssinatura = {
  papel: string;
  nome: string;
  email: string;
  status: string;
  url: string | null;
  assinado_em: string | null;
};

type DocRescisao = {
  nome: string;
  motivo: string;
  motivo_interno: string | null;
  avaliacao: string | null;
  resumo: string | null;
  data_demissao: string;
  assinatura: string | null;
  signatarios: string | null;
  preview_url: string | null;
  enviado_em: string | null;
  zapsign_token: string | null;
  assinantes?: string | null;
};

type Assinante = { papel: string; nome: string; email: string };

// A DNA Work (agente de integração) não assina a rescisão, como no TCE: a Lei 11.788/2008 não a põe entre as partes.
const PAPEIS = ["Candidato", "Responsável legal", "Empresa", "Instituição de Ensino Diretor"];

/** Modelo de e-mail (dna_work.emailsvinculo) com o link de assinatura de cada parte: os mesmos do TCE. A ZapSign não manda e-mail. */
const MODELO_ASSINATURA: Record<string, string> = {
  Candidato: "Assinatura Digital Candidato",
  "Responsável legal": "Assinatura Digital Responsável Candidato",
  Empresa: "Assinatura Digital Empresa",
  "Instituição de Ensino Diretor": "Assinatura Digital Instituição de Ensino",
};

/** Troca feita na tela para esta rescisão (JSON gravado em rescisao_documento.assinantes). */
function lerAssinantes(valor: string | null | undefined): Assinante[] {
  if (!valor) return [];
  try {
    const lista = JSON.parse(valor) as unknown;
    if (!Array.isArray(lista)) return [];
    return lista.flatMap((item) => {
      const a = item as Partial<Assinante> | null;
      if (!a || typeof a.papel !== "string" || typeof a.nome !== "string" || !a.nome.trim()) return [];
      return [{ papel: a.papel, nome: a.nome.trim(), email: limparEmail(a.email) }];
    });
  } catch {
    return [];
  }
}

/** Aplica a troca de nome/e-mail por papel sobre as partes do cadastro; papel que não existia entra na ordem padrão. */
function aplicarAssinantes(partes: ParteAssinatura[], troca: Assinante[]): ParteAssinatura[] {
  if (!troca.length) return partes;
  const porPapel = new Map(troca.map((item) => [item.papel, item]));
  const lista = partes.map((item) => {
    const novo = porPapel.get(item.papel);
    return novo ? { ...item, nome: novo.nome, email: novo.email } : item;
  });
  for (const papel of PAPEIS) {
    const novo = porPapel.get(papel);
    if (novo && !lista.some((item) => item.papel === papel)) lista.push(parte(papel, novo.nome, novo.email));
  }
  return lista.sort((a, b) => PAPEIS.indexOf(a.papel) - PAPEIS.indexOf(b.papel));
}

export class ContratacaoService {
  constructor(
    private readonly db: Pool,
    private readonly repo: ContratacaoRepository,
    private readonly vagas: VagaRepository,
    private readonly candidatos: CandidatoRepository,
    private readonly config: AppConfig,
    private readonly capabilities: SchemaCapabilities,
    private readonly processos: ProcessoService,
  ) {}

  /** Grava public.vaga na hora para estas vagas (definido em app.ts): a vaga preenchida sai, a que reabriu entra. */
  espelharVagas: ((ids: string[]) => Promise<unknown>) | null = null;

  private async espelhar(ids: Array<string | null | undefined>) {
    const lista = ids.filter((id): id is string => Boolean(id));
    if (this.espelharVagas && lista.length) await this.espelharVagas(lista);
  }

  /** Para quem chamou desfazerNo, depois do COMMIT: a vaga da contratação volta para public.vaga se reabriu. */
  async espelharVagaDa(id: number) {
    const contratacao = await this.repo.findById(this.db, id);
    await this.espelhar([contratacao?.id_vaga]);
  }

  private ensureReady() {
    if (this.capabilities.missing.length) throw migrationRequired(this.capabilities.missing);
  }

  private present(row: NonNullable<Awaited<ReturnType<ContratacaoRepository["findById"]>>>) {
    return presentContratacao(row, this.config.CONTRATACAO_STATUS_ATIVO, this.config.CONTRATACAO_STATUS_ENCERRADO, this.config.CONTRATACAO_STATUS_DESFEITO);
  }

  async list(query: ContratacaoListQuery) {
    if (query.rescisao) await this.repo.garantirRescisao(this.db);
    const result = await this.repo.list(this.db, query);
    return {
      data: result.rows.map((row) => query.rescisao
        ? { ...this.present(row), rescisao: row.rescisao_assinatura === undefined || row.rescisao_data == null ? null : { assinatura: row.rescisao_assinatura || "Não assina digitalmente", data: legacyToIso(row.rescisao_data) ?? row.rescisao_data } }
        : this.present(row)),
      meta: { page: query.page, pageSize: query.pageSize, total: result.total },
    };
  }

  async get(id: number) {
    const row = await this.repo.findById(this.db, id);
    if (!row) throw new AppError(404, "CONTRATACAO_NAO_ENCONTRADA", "Contratação não encontrada.");
    return this.present(row);
  }

  async listByCandidato(idCandidato: string, page: number, pageSize: number) {
    const candidato = await this.candidatos.findById(this.db, idCandidato);
    if (!candidato) throw new AppError(404, "CANDIDATO_NAO_ENCONTRADO", "Candidato não encontrado.");
    return this.list({ page, pageSize, order: "desc", id_candidato: idCandidato });
  }

  async listByEmpresa(idEmpresa: string, page: number, pageSize: number) {
    return this.list({ page, pageSize, order: "desc", id_empresa: idEmpresa });
  }

  async listByVaga(idVaga: string, page: number, pageSize: number) {
    const vaga = await this.vagas.findById(this.db, idVaga);
    if (!vaga) throw new AppError(404, "VAGA_NAO_ENCONTRADA", "Vaga não encontrada.");
    return this.list({ page, pageSize, order: "desc", id_vaga: idVaga });
  }

  async create(input: ContratacaoCreate, idempotencyKey: string) {
    this.ensureReady();
    const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      const replay = await this.claimIdempotency(client, idempotencyKey, hash);
      if (replay) {
        await client.query("COMMIT");
        return replay;
      }
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [input.id_candidato]);
      const vaga = await this.vagas.lockById(client, input.id_vaga);
      if (!vaga || !vaga.id_empresa) {
        throw new AppError(404, "VAGA_NAO_ENCONTRADA", "Vaga não encontrada.");
      }
      if (input.id_empresa && input.id_empresa !== vaga.id_empresa) {
        throw new AppError(409, "EMPRESA_DIVERGENTE", "A empresa informada não é a dona da vaga.", {
          id_empresa: vaga.id_empresa,
        });
      }
      // A vaga está travada (FOR UPDATE): a contagem abaixo é consistente mesmo com contratações concorrentes.
      const recusa = recusaPorStatus(vaga.status, (await this.repo.countActiveByVaga(client, vaga.id_vaga, this.config.CONTRATACAO_STATUS_ATIVO)).total, vaga.quantidade_posicoes ?? 1);
      // "contratada" e lotada segue adiante: duplicidade e vínculo ativo têm precedência, e a checagem de capacidade
      // logo abaixo (com a mesma vaga travada) responde VAGA_SEM_POSICAO. Nada aqui muda o status da vaga.
      if (recusa === "VAGA_ENCERRADA") throw new AppError(409, "VAGA_ENCERRADA", "A vaga não está aberta para contratação.");
      const regime = classifyRegime(vaga.modalidade);
      if (regime === "outro") {
        throw new AppError(422, "MODALIDADE_NAO_SUPORTADA", "Esta versão contrata apenas vagas de CLT ou estágio.", {
          modalidade: vaga.modalidade,
        });
      }
      const candidato = await this.candidatos.findById(client, input.id_candidato);
      if (!candidato) throw new AppError(404, "CANDIDATO_NAO_ENCONTRADO", "Candidato não encontrado.");
      const duplicate = await this.repo.findActiveDuplicate(
        client, vaga.id_vaga, candidato.id_candidato, this.config.CONTRATACAO_STATUS_ATIVO,
      );
      if (duplicate) {
        throw new AppError(409, "VINCULO_DUPLICADO", "O candidato já possui vínculo ativo nesta vaga.", {
          id_contratacao: duplicate.id_contratacao,
        });
      }
      if (!this.config.ALLOW_MULTIPLE_ACTIVE_LINKS) {
        const other = await this.repo.findOtherActive(client, candidato.id_candidato, this.config.CONTRATACAO_STATUS_ATIVO);
        if (other) {
          throw new AppError(409, "CANDIDATO_JA_ATIVO", "O candidato já possui um vínculo ativo. A liberação de vínculos simultâneos ainda não foi confirmada.", {
            id_contratacao: other.id_contratacao,
          });
        }
      }
      const ocupadas = await this.repo.countActiveByVaga(client, vaga.id_vaga, this.config.CONTRATACAO_STATUS_ATIVO);
      const capacidade = vaga.quantidade_posicoes ?? 1;
      if (ocupadas.total >= capacidade) {
        throw new AppError(409, "VAGA_SEM_POSICAO", "Todas as posições desta vaga já estão ocupadas.");
      }
      if (vaga.quantidade_posicoes == null) {
        await client.query("UPDATE dna_work.vaga SET quantidade_posicoes = 1 WHERE id_vaga = $1 AND quantidade_posicoes IS NULL", [vaga.id_vaga]);
      }
      const idContratacao = await this.repo.insert(client, {
        idVaga: vaga.id_vaga,
        idCandidato: candidato.id_candidato,
        idEmpresa: vaga.id_empresa,
        dataContratacao: legacyToday(),
        dataInicio: isoToLegacy(input.data_inicio),
        dataFim: input.data_fim ? isoToLegacy(input.data_fim) : null,
        status: this.config.CONTRATACAO_STATUS_ATIVO,
        contador: candidato.contador,
        comparador: vaga.comparador,
      });
      const idColaborador = randomUUID();
      await this.repo.insertColaborador(client, {
        idColaborador,
        idCandidato: candidato.id_candidato,
        idEmpresa: vaga.id_empresa,
        dataInicio: isoToLegacy(input.data_inicio),
        cargo: vaga.cargo,
        tipoVaga: vaga.tipo_vaga,
        salario: vaga.salario,
        cargaHoraria: vaga.carga_horaria,
        dataCadastro: legacyToday(),
        status: this.config.COLABORADOR_STATUS_ATIVO,
        idContratacao,
      });
      await this.repo.atualizarFlagCandidato(client, candidato.id_candidato, vaga.id_empresa, true, legacyToday());
      await this.processos.vincularContratacao(client, {
        idProcesso: input.id_processo,
        idCandidato: candidato.id_candidato,
        idVaga: vaga.id_vaga,
        idContratacao,
      });
      const depois = ocupadas.total + 1;
      if (depois >= capacidade) {
        await this.vagas.setStatus(client, vaga.id_vaga, this.config.VAGA_STATUS_OCUPADA);
      }
      const saved = await this.repo.findById(client, idContratacao);
      const body = {
        success: true,
        data: {
          ...this.present(saved!),
          id_colaborador: idColaborador,
          regime,
        },
        meta: {},
      };
      await client.query(
        "UPDATE dna_work.api_idempotencia SET status_code = 201, response = $2::jsonb WHERE chave = $1",
        [idempotencyKey, JSON.stringify(body)],
      );
      await client.query("COMMIT");
      // Última posição preenchida: a vaga sai de public.vaga (triagem e n8n) na hora.
      if (depois >= capacidade) await this.espelhar([vaga.id_vaga]);
      return { statusCode: 201, body };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async documentos(id: number) {
    this.ensureReady();
    const row = await this.repo.findById(this.db, id);
    if (!row) throw new AppError(404, "CONTRATACAO_NAO_ENCONTRADA", "Contratação não encontrada.");
    const docs = await this.repo.listarRescisoes(this.db, id);
    const gerados = docs.map((item) => ({
      id: item.id,
      nome: item.nome,
      vaga: item.cargo,
      empresa: item.empresa,
      data: item.data_demissao,
      devolvido_por: "—",
      assinatura: item.assinatura || "Não assina digitalmente",
      sign_url: item.sign_url,
      pode_assinar: !item.zapsign_token,
      status: "Demitido",
      motivo: item.motivo,
      motivo_interno: item.motivo_interno,
      avaliacao: item.avaliacao,
      resumo: item.resumo,
      texto: item.texto,
      origem: "rescisao" as const,
      signatarios: lerPartes(item.signatarios),
      preview_url: item.preview_url,
      enviado_em: item.enviado_em,
    }));
    const historicos = await this.repo.listarContratosGerados(this.db, row.id_candidato, row.id_vaga);
    return [
      ...gerados,
      ...historicos.map((item) => ({
        ...item,
        sign_url: null,
        pode_assinar: false,
        origem: "historico" as const,
        signatarios: [] as ParteAssinatura[],
        preview_url: null,
        enviado_em: null,
      })),
    ];
  }

  /** Contratos da entrada que não voltaram assinados. Só aviso: a rescisão pode seguir mesmo assim. */
  async contratosFaltantes(id: number) {
    const row = await this.repo.findById(this.db, id);
    if (!row) throw new AppError(404, "CONTRATACAO_NAO_ENCONTRADA", "Contratação não encontrada.");
    const [antigos, termos] = await Promise.all([
      this.repo.listarContratosParaDevolucao(this.db, row.id_candidato, row.id_vaga),
      this.repo.listarTermosDaContratacao(this.db, id),
    ]);
    return contratosFaltantes(antigos, termos);
  }

  async pdfRescisao(id: number): Promise<Buffer> {
    this.ensureReady();
    const doc = await this.rescisaoAtual(id);
    return buildRescisaoPdf(await this.dadosPdf(id, doc));
  }

  async acompanharAssinatura(id: number) {
    this.ensureReady();
    const doc = await this.rescisaoAtual(id);
    if (doc.zapsign_token) {
      const remoto = await consultarDocumentoZapSign({
        apiUrl: this.config.ZAPSIGN_API_URL,
        apiToken: this.config.ZAPSIGN_API_TOKEN,
        token: doc.zapsign_token,
      });
      if (remoto) await this.persistirZap(id, doc, remoto);
    }
    const atual = await this.rescisaoAtual(id);
    const locais = lerPartes(atual.signatarios);
    return {
      nome: atual.nome,
      status: atual.assinatura || "Não assina digitalmente",
      enviado_em: atual.enviado_em,
      preview_url: atual.preview_url,
      signatarios: locais.length ? locais : await this.partesLocais(id, atual),
    };
  }

  async solicitarAssinatura(id: number) {
    this.ensureReady();
    const doc = await this.rescisaoAtual(id);
    if (doc.zapsign_token) return this.acompanharAssinatura(id);
    const partes = await this.partesLocais(id, doc);
    const signers = partes.filter((item) => item.email.includes("@"));
    if (!signers.length) {
      throw new AppError(422, "EMAIL_AUSENTE", "Candidato ou empresa precisam ter e-mail para a assinatura digital.");
    }
    const pdf = await buildRescisaoPdf(await this.dadosPdf(id, doc));
    const enviado = await criarDocumentoZapSign({
      apiUrl: this.config.ZAPSIGN_API_URL,
      apiToken: this.config.ZAPSIGN_API_TOKEN,
      userToken: this.config.ZAPSIGN_USER_TOKEN || undefined,
      folderPath: this.config.ZAPSIGN_AGENTE_ID ? `/${this.config.ZAPSIGN_AGENTE_ID}` : undefined,
      name: doc.nome,
      externalId: `rescisao-${id}`,
      pdf,
      signers: signers.map((item) => ({ name: item.nome, email: item.email, external_id: item.papel })),
    });
    await this.persistirZap(id, doc, enviado, partes);
    let emailEnviado = true;
    try {
      await this.enviarEmailsAssinatura(id);
    } catch (error) {
      // O documento já está na ZapSign: a falha do e-mail não desfaz o envio; os links seguem em "Copiar link".
      emailEnviado = false;
      console.error("Rescisão: e-mail de assinatura não saiu", error instanceof AppError ? `${error.code} ${error.message}` : error);
    }
    return { ...await this.acompanharAssinatura(id), email_enviado: emailEnviado };
  }

  /** Manda a cada parte que ainda não assinou o e-mail com o seu link da ZapSign. */
  async enviarEmailsAssinatura(id: number) {
    this.ensureReady();
    const doc = await this.rescisaoAtual(id);
    if (!doc.zapsign_token) throw new AppError(409, "RESCISAO_NAO_ENVIADA", "Envie a rescisão para assinatura antes de mandar os e-mails.");
    const dados = await this.dadosPdf(id, doc);
    const variaveis = {
      "@Documento-Nome": textoHtml(doc.nome || dados.titulo),
      "@Variaveis-Candidato": `<br> Nome do candidato: ${textoHtml(dados.candidato)}.`,
      "@Variaveis-vaga": `<br> Vaga: ${textoHtml(dados.cargo || "Estágio")}`,
      "@Variaveis-Empresa": `<br><br> Empresa: ${textoHtml(dados.empresa)}.`,
    };
    const enviados: string[] = [];
    for (const item of lerPartes(doc.signatarios)) {
      const modelo = MODELO_ASSINATURA[item.papel];
      if (!modelo || !item.url || !item.email.includes("@") || item.status === "Assinado") continue;
      await enviarModelo(this.db, this.config, modelo, { email: item.email, nome: item.nome }, {
        ...variaveis,
        "@Nome-Assinatura-Digital": textoHtml(item.nome),
        "@Link-Assinatura-Digital": item.url,
      });
      enviados.push(item.email);
    }
    if (!enviados.length) throw new AppError(422, "EMAIL_AUSENTE", "Nenhuma parte pendente com e-mail e link de assinatura.");
    return { enviados };
  }

  async receberAssinatura(payload: Record<string, unknown>): Promise<boolean> {
    const token = String(payload.token ?? "");
    const status = `${payload.event_type ?? ""} ${payload.status ?? ""}`.toLowerCase();
    if (!token) return false;
    const assinatura = status.includes("refus") ? "Recusado" : status.includes("signed") ? "Assinado" : "";
    if (!assinatura) return false;
    return this.repo.marcarAssinaturaPorToken(this.db, token, assinatura);
  }

  /**
   * Corrige a vaga de uma contratação ativa (ex.: escolheram a vaga de outra unidade com o mesmo cargo).
   * A posição sai da vaga antiga e entra na nova; empresa, colaborador e processo seguem a nova vaga.
   */
  async trocarVaga(id: number, input: ContratacaoTrocarVaga) {
    this.ensureReady();
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      const current = await this.repo.lockById(client, id);
      if (!current) throw new AppError(404, "CONTRATACAO_NAO_ENCONTRADA", "Contratação não encontrada.");
      if (current.status !== this.config.CONTRATACAO_STATUS_ATIVO || current.data_demicao) {
        throw new AppError(409, "CONTRATACAO_NAO_ATIVA", "Só dá para trocar a vaga de uma contratação ativa.");
      }
      if (current.id_vaga === input.id_vaga) {
        throw new AppError(409, "MESMA_VAGA", "A contratação já está nesta vaga.");
      }
      // Trava as duas vagas sempre na mesma ordem, para duas trocas cruzadas não se bloquearem.
      const ids = [current.id_vaga, input.id_vaga].filter((valor): valor is string => Boolean(valor)).sort();
      const travadas = new Map<string, Awaited<ReturnType<VagaRepository["lockById"]>>>();
      for (const idVaga of ids) travadas.set(idVaga, await this.vagas.lockById(client, idVaga));
      const nova = travadas.get(input.id_vaga);
      if (!nova || !nova.id_empresa) throw new AppError(404, "VAGA_NAO_ENCONTRADA", "Vaga não encontrada.");
      const recusaNova = recusaPorStatus(nova.status, (await this.repo.countActiveByVaga(client, nova.id_vaga, this.config.CONTRATACAO_STATUS_ATIVO)).total, nova.quantidade_posicoes ?? 1);
      // "contratada" e lotada: o regime e a duplicidade são conferidos antes; a capacidade abaixo responde VAGA_SEM_POSICAO.
      if (recusaNova === "VAGA_ENCERRADA") throw new AppError(409, "VAGA_ENCERRADA", "A nova vaga não está aberta para contratação.");
      const regimeNovo = classifyRegime(nova.modalidade);
      if (regimeNovo !== classifyRegime(current.modalidade)) {
        throw new AppError(409, "REGIME_DIVERGENTE", "A nova vaga precisa ter o mesmo regime (CLT ou estágio) da contratação.");
      }
      if (current.id_candidato) {
        const duplicate = await this.repo.findActiveDuplicate(client, nova.id_vaga, current.id_candidato, this.config.CONTRATACAO_STATUS_ATIVO);
        if (duplicate) {
          throw new AppError(409, "VINCULO_DUPLICADO", "O candidato já possui vínculo ativo nesta vaga.", { id_contratacao: duplicate.id_contratacao });
        }
      }
      const ocupadas = await this.repo.countActiveByVaga(client, nova.id_vaga, this.config.CONTRATACAO_STATUS_ATIVO);
      const capacidade = nova.quantidade_posicoes ?? 1;
      if (ocupadas.total >= capacidade) {
        throw new AppError(409, "VAGA_SEM_POSICAO", "Todas as posições da nova vaga já estão ocupadas.");
      }
      if (nova.quantidade_posicoes == null) {
        await client.query("UPDATE dna_work.vaga SET quantidade_posicoes = 1 WHERE id_vaga = $1 AND quantidade_posicoes IS NULL", [nova.id_vaga]);
      }
      await this.repo.trocarVaga(client, id, {
        idVaga: nova.id_vaga,
        idEmpresa: nova.id_empresa,
        comparador: nova.comparador,
        cargo: nova.cargo,
        tipoVaga: nova.tipo_vaga,
        salario: nova.salario,
        cargaHoraria: nova.carga_horaria,
      });
      if (current.id_candidato && current.id_empresa !== nova.id_empresa) {
        await this.repo.atualizarFlagCandidato(client, current.id_candidato, nova.id_empresa, true, legacyToday());
      }
      await this.processos.moverContratacao(client, id, nova.id_vaga, nova.id_empresa, "Contratação movida para outra vaga.");
      if (ocupadas.total + 1 >= capacidade) {
        await this.vagas.setStatus(client, nova.id_vaga, this.config.VAGA_STATUS_OCUPADA);
      }
      // A vaga antiga volta a ficar aberta se tinha sido marcada como ocupada e agora tem posição livre.
      const antiga = current.id_vaga ? travadas.get(current.id_vaga) : null;
      if (antiga && CODIGOS_POR_STATUS.contratada.includes(Number(antiga.status))) {
        const restantes = await this.repo.countActiveByVaga(client, antiga.id_vaga, this.config.CONTRATACAO_STATUS_ATIVO);
        if (restantes.total < (antiga.quantidade_posicoes ?? 1)) {
          await this.vagas.setStatus(client, antiga.id_vaga, CODIGOS_POR_STATUS.aberta[0]);
        }
      }
      const saved = await this.repo.findById(client, id);
      await client.query("COMMIT");
      // A nova pode ter lotado (sai de public.vaga) e a antiga pode ter reaberto (entra).
      await this.espelhar([nova.id_vaga, current.id_vaga]);
      return this.present(saved!);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Corrige as datas de uma contratação (quando saíram erradas no sistema): início e previsão de fim de qualquer
   * contratação ativa ou encerrada, e o encerramento da encerrada. O início vai também para o colaborador.
   * Se houver rescisão: assinada bloqueia (as datas estão no documento); senão o documento é refeito com as datas
   * novas e a assinatura volta do zero (precisa enviar de novo). Não mexe nos TCEs: devolve os termos da
   * contratação para a tela avisar que eles continuam com a data antiga.
   */
  async editarDatas(id: number, input: ContratacaoDatas) {
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      const current = await this.repo.lockById(client, id);
      if (!current) throw new AppError(404, "CONTRATACAO_NAO_ENCONTRADA", "Contratação não encontrada.");
      if (current.status === this.config.CONTRATACAO_STATUS_DESFEITO) {
        throw new AppError(409, "CONTRATACAO_DESFEITA", "Esta contratação foi desfeita e não tem datas para corrigir.");
      }
      const encerrada = current.status !== this.config.CONTRATACAO_STATUS_ATIVO || Boolean(current.data_demicao);
      if (!encerrada && input.data_encerramento) {
        throw new AppError(422, "ENCERRAMENTO_PELA_RESCISAO", "Para encerrar uma contratação ativa, faça a rescisão.");
      }
      const antes = {
        inicio: legacyToIso(current.datainicio),
        fim: legacyToIso(current.datafim),
        encerramento: legacyToIso(current.data_demicao),
      };
      const depois = {
        inicio: input.data_inicio,
        fim: input.data_fim === undefined ? antes.fim : input.data_fim,
        encerramento: encerrada ? (input.data_encerramento ?? antes.encerramento) : null,
      };
      if (depois.fim && depois.fim < depois.inicio) {
        throw new AppError(422, "INICIO_DEPOIS_DO_FIM", "A data de início não pode ser depois da previsão de fim do vínculo.");
      }
      if (depois.encerramento && depois.encerramento < depois.inicio) {
        throw new AppError(422, "DATA_ANTES_DO_INICIO", "A data de encerramento não pode ser antes do início do vínculo.");
      }
      const mudou = {
        inicio: depois.inicio !== antes.inicio,
        fim: depois.fim !== antes.fim,
        encerramento: encerrada && depois.encerramento !== antes.encerramento,
      };
      const algumaMudanca = mudou.inicio || mudou.fim || mudou.encerramento;
      const doc = (await this.repo.listarRescisoes(client, id))[0];
      let rescisaoRefeita = false;
      let rescisaoReenviar = false;
      if (algumaMudanca) {
        if (doc?.assinatura === "Assinado") {
          throw new AppError(409, "RESCISAO_ASSINADA", "A rescisão desta contratação já foi assinada e mostra estas datas; elas não podem mais ser mudadas.");
        }
        await this.repo.corrigirDatas(client, id, {
          inicio: isoToLegacy(depois.inicio),
          fim: depois.fim ? isoToLegacy(depois.fim) : null,
          demissao: mudou.encerramento && depois.encerramento ? isoToLegacy(depois.encerramento) : null,
        });
        if (doc) {
          if (mudou.encerramento && depois.encerramento) {
            await this.gravarRescisao(client, current, {
              data_encerramento: depois.encerramento,
              motivo: doc.motivo,
              motivo_interno: doc.motivo_interno ?? undefined,
              avaliacao: (doc.avaliacao || undefined) as RescisaoEditar["avaliacao"],
              resumo: doc.resumo ?? undefined,
            });
          }
          rescisaoReenviar = Boolean(doc.zapsign_token || doc.enviado_em);
          await this.repo.zerarAssinaturaRescisao(client, id);
          rescisaoRefeita = true;
        }
      }
      const saved = await this.repo.findById(client, id);
      const termos = await this.repo.listarTermosDaContratacao(client, id);
      await client.query("COMMIT");
      return {
        ...this.present(saved!),
        antes,
        mudou: algumaMudanca,
        rescisao: { refeita: rescisaoRefeita, reenviar: rescisaoReenviar },
        termos: mudou.inicio || mudou.fim ? termos.map((termo) => ({ id: termo.id, nome: termo.nome, status: termo.status })) : [],
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async encerrar(id: number, input: ContratacaoEncerrar) {
    this.ensureReady();
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      const current = await this.repo.lockById(client, id);
      if (!current) throw new AppError(404, "CONTRATACAO_NAO_ENCONTRADA", "Contratação não encontrada.");
      if (current.status === this.config.CONTRATACAO_STATUS_ENCERRADO || current.data_demicao) {
        throw new AppError(409, "JA_ENCERRADA", "Esta contratação já está encerrada.");
      }
      if (current.status !== this.config.CONTRATACAO_STATUS_ATIVO) {
        throw new AppError(409, "STATUS_NAO_ENCERRAVEL", "Somente um vínculo ativo pode ser encerrado.");
      }
      if (current.id_vaga) await this.vagas.lockById(client, current.id_vaga);
      const data = isoToLegacy(input.data_encerramento);
      await this.repo.encerrar(client, id, this.config.CONTRATACAO_STATUS_ENCERRADO, data);
      if (input.motivo) await this.gravarRescisao(client, current, { ...input, motivo: input.motivo });
      await this.repo.encerrarColaborador(client, id, this.config.COLABORADOR_STATUS_INATIVO);
      if (current.id_candidato) {
        const other = await this.repo.findOtherActive(client, current.id_candidato, this.config.CONTRATACAO_STATUS_ATIVO);
        if (!other) await this.repo.atualizarFlagCandidato(client, current.id_candidato, null, false, legacyToday());
      }
      const saved = await this.repo.findById(client, id);
      await client.query("COMMIT");
      return this.present(saved!);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Desfaz uma contratação que não chegou a começar (ex.: o estagiário desistiu antes do início e o TCE não foi
   * concluído). Não é demissão: não grava data de demissão nem rescisão. A contratação fica com o status "desfeita",
   * o colaborador fica inativo, o processo seletivo vai para "desistente" e a vaga volta a ficar aberta se tinha sido
   * marcada como contratada e agora tem posição livre. Roda dentro da transação de quem chama.
   */
  async desfazerNo(client: PoolClient, id: number, observacao: string) {
    this.ensureReady();
    const current = await this.repo.lockById(client, id);
    if (!current) throw new AppError(404, "CONTRATACAO_NAO_ENCONTRADA", "Contratação não encontrada.");
    if (current.status !== this.config.CONTRATACAO_STATUS_ATIVO || current.data_demicao) {
      throw new AppError(409, "CONTRATACAO_NAO_ATIVA", "Só dá para desfazer uma contratação ativa.");
    }
    const vaga = current.id_vaga ? await this.vagas.lockById(client, current.id_vaga) : null;
    await client.query("UPDATE dna_work.conratacaovaga SET status = $2 WHERE id_contratacao = $1", [id, this.config.CONTRATACAO_STATUS_DESFEITO]);
    await this.repo.encerrarColaborador(client, id, this.config.COLABORADOR_STATUS_INATIVO);
    if (current.id_candidato) {
      const other = await this.repo.findOtherActive(client, current.id_candidato, this.config.CONTRATACAO_STATUS_ATIVO);
      if (!other) await this.repo.atualizarFlagCandidato(client, current.id_candidato, null, false, legacyToday());
    }
    await this.processos.desfazerContratacao(client, id, observacao);
    if (vaga && CODIGOS_POR_STATUS.contratada.includes(Number(vaga.status))) {
      const restantes = await this.repo.countActiveByVaga(client, vaga.id_vaga, this.config.CONTRATACAO_STATUS_ATIVO);
      if (restantes.total < (vaga.quantidade_posicoes ?? 1)) {
        await this.vagas.setStatus(client, vaga.id_vaga, CODIGOS_POR_STATUS.aberta[0]);
      }
    }
    return this.present((await this.repo.findById(client, id))!);
  }

  /** Monta e grava o documento de rescisão (usado ao demitir e ao editar). */
  private async gravarRescisao(client: PoolClient, current: NonNullable<Awaited<ReturnType<ContratacaoRepository["findById"]>>>, input: RescisaoEditar) {
    const empresa = current.empresa_fantasia || current.empresa_razao;
    const nome = current.tipo_vaga === 1 ? "Rescisão de estágio" : "Rescisão CLT";
    await this.repo.salvarRescisao(client, {
      idContratacao: current.id_contratacao,
      nome,
      motivo: input.motivo,
      motivoInterno: input.motivo_interno || null,
      avaliacao: input.avaliacao || null,
      resumo: input.resumo || null,
      dataDemissao: isoToLegacy(input.data_encerramento),
      cargo: current.cargo,
      empresa,
      texto: [
        nome,
        `Candidato: ${current.candidato_nome ?? "—"}`,
        `Empresa: ${empresa ?? "—"}`,
        `Cargo: ${current.cargo ?? "—"}`,
        `Motivo: ${input.motivo}`,
        `Data de demissão: ${input.data_encerramento.split("-").reverse().join("/")}`,
        `Avaliação: ${input.avaliacao || "—"}`,
        "",
        "Resumo das atividades",
        input.resumo || "—",
        input.motivo_interno ? `\nMotivo interno\n${input.motivo_interno}` : "",
      ].join("\n"),
    });
  }

  /** Dados da rescisão já gerada, para a tela de edição. */
  async rescisao(id: number) {
    this.ensureReady();
    const doc = await this.rescisaoAtual(id);
    return {
      motivo: doc.motivo,
      motivo_interno: doc.motivo_interno,
      avaliacao: doc.avaliacao,
      resumo: doc.resumo,
      data_demissao: legacyToIso(doc.data_demissao),
      assinatura: doc.assinatura || "Não assina digitalmente",
      editavel: doc.assinatura !== "Assinado",
      assinantes: (await this.partesLocais(id, doc)).map(({ papel, nome, email }) => ({ papel, nome, email })),
    };
  }

  /**
   * Edita a rescisão já gerada, como o "Editar" do TCE: bloqueada depois de assinada; ao salvar, o documento é refeito
   * e a assinatura volta para "não enviada" (precisa enviar de novo). O envio antigo na ZapSign não é cancelado lá.
   */
  async editarRescisao(id: number, input: RescisaoEditar) {
    this.ensureReady();
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      const current = await this.repo.lockById(client, id);
      if (!current) throw new AppError(404, "CONTRATACAO_NAO_ENCONTRADA", "Contratação não encontrada.");
      const doc = (await this.repo.listarRescisoes(client, id))[0];
      if (!doc) throw new AppError(404, "RESCISAO_NAO_ENCONTRADA", "Esta contratação ainda não tem rescisão gerada.");
      if (doc.assinatura === "Assinado") {
        throw new AppError(409, "RESCISAO_ASSINADA", "A rescisão já foi assinada e não pode mais ser editada.");
      }
      const inicio = legacyToIso(current.datainicio || current.data_contratacao);
      if (inicio && input.data_encerramento < inicio) {
        throw new AppError(422, "DATA_ANTES_DO_INICIO", "A data de demissão não pode ser antes do início do vínculo.");
      }
      const nova = isoToLegacy(input.data_encerramento);
      if (nova !== current.data_demicao) await this.repo.corrigirDataDemissao(client, id, current.data_demicao, nova);
      await this.gravarRescisao(client, current, input);
      if (input.assinantes) await this.repo.salvarAssinantesRescisao(client, id, JSON.stringify(input.assinantes));
      await this.repo.zerarAssinaturaRescisao(client, id);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return this.rescisao(id);
  }

  private async rescisaoAtual(id: number): Promise<DocRescisao> {
    const row = await this.repo.findById(this.db, id);
    if (!row) throw new AppError(404, "CONTRATACAO_NAO_ENCONTRADA", "Contratação não encontrada.");
    const doc = (await this.repo.listarRescisoes(this.db, id))[0];
    if (!doc) throw new AppError(404, "RESCISAO_NAO_ENCONTRADA", "Gere a rescisão antes de pedir a assinatura.");
    return doc;
  }

  private async partesLocais(id: number, doc?: Pick<DocRescisao, "assinantes">): Promise<ParteAssinatura[]> {
    const base = await one<{
      candidato_nome: string | null;
      candidato_email: string | null;
      empresa_nome: string | null;
      empresa_email: string | null;
      empresa_responsavel: string | null;
      escola_id: string | null;
      nome_escola: string | null;
    }>(this.db, `
      SELECT c.nome AS candidato_nome, c.email AS candidato_email,
             coalesce(e.nome_fantasia, e.razao_social) AS empresa_nome, e.email AS empresa_email,
             e.responsavel AS empresa_responsavel, c.escola::text AS escola_id, c.nome_escola
      FROM dna_work.conratacaovaga cv
      LEFT JOIN dna_work.candidato c ON c.id_candidato = cv.id_candidato
      LEFT JOIN dna_work.empresa e ON e.id_empresa = cv.id_empresa
      WHERE cv.id_contratacao = $1
    `, [id]);
    const partes: ParteAssinatura[] = [];
    const candidatoEmail = limparEmail(base?.candidato_email);
    if (base?.candidato_nome || candidatoEmail) {
      partes.push(parte("Candidato", base?.candidato_nome || "Candidato", candidatoEmail));
    }
    const empresaEmail = limparEmail(base?.empresa_email);
    if (base?.empresa_nome || empresaEmail) {
      partes.push(parte("Empresa", base?.empresa_responsavel || base?.empresa_nome || "Empresa", empresaEmail));
    }
    const doTce = await this.partesDoTce(id);
    if (doTce.responsavel) partes.splice(candidatoEmail || base?.candidato_nome ? 1 : 0, 0, parte("Responsável legal", doTce.responsavel.nome, doTce.responsavel.email));
    const escola = await this.instituicao(base?.escola_id, base?.nome_escola);
    // Sem escola no cadastro do candidato (ou sem e-mail dela), vale a escola preenchida no TCE desta contratação.
    const escolaTce = doTce.escola;
    if (escola && (escola.email || !escolaTce?.email)) {
      partes.push(parte("Instituição de Ensino Diretor", escola.diretor || escolaTce?.diretor || escola.nome, escola.email));
    } else if (escolaTce) {
      partes.push(parte("Instituição de Ensino Diretor", escolaTce.diretor || escolaTce.nome, escolaTce.email));
    }
    // Sem "Agente": rescisões antigas podem ter gravado a DNA Work nos assinantes; aplicarAssinantes só aceita PAPEIS.
    return aplicarAssinantes(partes, lerAssinantes(doc?.assinantes));
  }

  /**
   * Responsável legal e escola tirados do TCE: o TCE ligado a esta contratação (o mais novo) ou, sem ele, o responsável
   * que o TCE gravou nos documentos do candidato. Tabela que não existe ou TCE sem esses campos: nada.
   */
  private async partesDoTce(id: number): Promise<{
    responsavel: { nome: string; email: string } | null;
    escola: { nome: string; diretor: string; email: string } | null;
  }> {
    const texto = (valor: unknown) => (typeof valor === "string" ? valor.replace(/\s+/g, " ").trim() : "");
    const tce = await one<{ campos: Record<string, unknown> | null }>(this.db, `
      SELECT t.payload->'campos' AS campos
      FROM dna_work.termo_estagio te
      JOIN public.tces t ON t.id = te.id::text
      WHERE te.id_contratacao = $1 AND te.status <> 'cancelado'
      ORDER BY te.criado_em DESC
      LIMIT 1
    `, [id]).catch(() => null);
    const campos = tce?.campos ?? {};
    let responsavel = texto(campos.nome_responsavel)
      ? { nome: texto(campos.nome_responsavel), email: limparEmail(texto(campos.email_responsavel)) }
      : null;
    if (!responsavel) {
      const doc = await one<{ dados: Record<string, unknown> | null }>(this.db, `
        SELECT d.dados
        FROM public.candidato_documentos d
        JOIN dna_work.conratacaovaga cv ON cv.id_candidato = d.id_candidato
        WHERE cv.id_contratacao = $1 AND d.tipo = 'responsavel'
        LIMIT 1
      `, [id]).catch(() => null);
      const dados = doc?.dados ?? {};
      if (texto(dados.nome)) responsavel = { nome: texto(dados.nome), email: limparEmail(texto(dados.email)) };
    }
    const escola = texto(campos.nome_escola) || texto(campos.escola_email)
      ? { nome: texto(campos.nome_escola) || "Instituição de ensino", diretor: texto(campos.escola_representante), email: limparEmail(texto(campos.escola_email)) }
      : null;
    return { responsavel, escola };
  }

  private async instituicao(id: string | null | undefined, nomeCadastro: string | null | undefined) {
    if (!id && !nomeCadastro) return null;
    const tem = await one<{ ok: string | null }>(this.db, `SELECT to_regclass('dna_work.instituicao')::text AS ok`);
    if (!tem?.ok || !id) {
      return nomeCadastro ? { nome: nomeCadastro, diretor: "", email: "" } : null;
    }
    const row = await one<{ nome: string | null; email: string | null; diretor: string | null }>(this.db, `
      SELECT coalesce(nome_fantasia, razao_social) AS nome, email,
             coalesce(representante_legal, responsavel) AS diretor
      FROM dna_work.instituicao
      WHERE id_instiduicao::text = $1
      LIMIT 1
    `, [id]).catch(() => null);
    if (!row) return nomeCadastro ? { nome: nomeCadastro, diretor: "", email: "" } : null;
    return {
      nome: row.nome || nomeCadastro || "Instituição de ensino",
      diretor: row.diretor || "",
      email: limparEmail(row.email),
    };
  }

  private async dadosPdf(id: number, doc: DocRescisao): Promise<RescisaoPdfDados> {
    const row = await one<{
      candidato_nome: string | null;
      candidato_cpf: string | null;
      candidato_email: string | null;
      celular: string | null;
      empresa_nome: string | null;
      cnpj: string | null;
      responsavel: string | null;
      cidade: string | null;
      cargo: string | null;
      salario: string | null;
      modalidade: string | null;
      carga_horaria: string | null;
      datainicio: string | null;
      datafim: string | null;
      escola_id: string | null;
      nome_escola: string | null;
    }>(this.db, `
      SELECT c.nome AS candidato_nome, c.cpf AS candidato_cpf, c.email AS candidato_email, c.celular,
             coalesce(e.nome_fantasia, e.razao_social) AS empresa_nome, ${cnpjParaDocumento("e")} AS cnpj, e.responsavel, e.cidade,
             v.cargo, v.salario, m.descricao AS modalidade, v.carga_horaria, cv.datainicio, cv.datafim,
             c.escola::text AS escola_id, c.nome_escola
      FROM dna_work.conratacaovaga cv
      LEFT JOIN dna_work.candidato c ON c.id_candidato = cv.id_candidato
      LEFT JOIN dna_work.empresa e ON e.id_empresa = cv.id_empresa
      LEFT JOIN dna_work.vaga v ON v.id_vaga = cv.id_vaga
      LEFT JOIN dna_work.modalidade_vaga m ON m.id = v.tipo_vaga
      WHERE cv.id_contratacao = $1
    `, [id]);
    const doTce = await this.partesDoTce(id);
    const escola = await this.instituicao(row?.escola_id, row?.nome_escola) ?? doTce.escola;
    const bolsa = moneyToNumber(row?.salario ?? null);
    const troca = new Map(lerAssinantes(doc.assinantes).map((item) => [item.papel, item.nome]));
    return {
      titulo: doc.nome,
      candidato: troca.get("Candidato") || row?.candidato_nome || "—",
      cpf: row?.candidato_cpf || "—",
      emailCandidato: row?.candidato_email || "—",
      celular: row?.celular || "—",
      empresa: row?.empresa_nome || "—",
      cnpj: row?.cnpj || "—",
      responsavelEmpresa: troca.get("Empresa") || row?.responsavel || "—",
      responsavelLegal: troca.get("Responsável legal") || doTce.responsavel?.nome || "",
      instituicao: escola?.nome || "—",
      diretor: troca.get("Instituição de Ensino Diretor") || escola?.diretor || doTce.escola?.diretor || "—",
      cargo: row?.cargo || "—",
      modalidade: row?.modalidade || "—",
      cargaHoraria: row?.carga_horaria || "—",
      salario: bolsa == null ? "—" : bolsa.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }),
      inicio: dataBr(row?.datainicio),
      fimPrevisto: dataBr(row?.datafim),
      demissao: dataBr(doc.data_demissao),
      motivo: doc.motivo,
      avaliacao: doc.avaliacao || "—",
      atividades: doc.resumo || "—",
      cidade: row?.cidade || "São Paulo",
    };
  }

  private async persistirZap(id: number, doc: DocRescisao, remoto: ZapDoc, base?: ParteAssinatura[]) {
    const locais = base ?? lerPartes(doc.signatarios);
    const signatarios = (remoto.signers ?? []).map((signer) => {
      const email = limparEmail(signer.email);
      // O papel vai como external_id do signatário: vale mesmo quando duas partes usam o mesmo e-mail.
      const papel = PAPEIS.includes(signer.external_id ?? "") ? signer.external_id! : null;
      const conhecido = locais.find((item) => (papel ? item.papel === papel : item.email && item.email === email));
      return {
        papel: papel || conhecido?.papel || "Signatário",
        nome: signer.name || conhecido?.nome || email || "Signatário",
        email,
        status: rotuloAssinatura(signer.status),
        url: signer.sign_url || null,
        assinado_em: signer.signed_at || null,
      };
    });
    const lista = signatarios.length ? signatarios : locais;
    const todos = lista.length > 0 && lista.every((item) => item.status === "Assinado");
    const assinatura = todos || remoto.status?.toLowerCase() === "signed" ? "Assinado" : "Aguardando";
    const url = lista.find((item) => item.status !== "Assinado" && item.url)?.url ?? lista.find((item) => item.url)?.url ?? null;
    await this.repo.gravarAssinatura(this.db, id, {
      assinatura,
      token: remoto.token || doc.zapsign_token || "",
      url,
      signatarios: JSON.stringify(lista),
      preview: remoto.signed_file || remoto.original_file || doc.preview_url,
    });
  }

  private async claimIdempotency(client: PoolClient, key: string, hash: string): Promise<StoredResponse | null> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const inserted = await client.query(
        `INSERT INTO dna_work.api_idempotencia (chave, request_hash)
         VALUES ($1, $2)
         ON CONFLICT (chave) DO NOTHING
         RETURNING chave`,
        [key, hash],
      );
      if (inserted.rowCount === 1) return null;
      const current = await one<{ request_hash: string; status_code: number | null; response: unknown }>(
        client,
        "SELECT request_hash, status_code, response FROM dna_work.api_idempotencia WHERE chave = $1 FOR UPDATE",
        [key],
      );
      if (!current) continue;
      if (current.request_hash !== hash) {
        throw new AppError(409, "IDEMPOTENCIA_DIVERGENTE", "A chave de idempotência já foi usada com outro conteúdo.");
      }
      if (current.response && current.status_code) {
        return { statusCode: current.status_code, body: current.response };
      }
      throw new AppError(409, "IDEMPOTENCIA_EM_ANDAMENTO", "Já existe uma contratação em processamento com esta chave.");
    }
    throw new AppError(409, "IDEMPOTENCIA_EM_ANDAMENTO", "Não foi possível reservar a chave de idempotência.");
  }
}

function parte(papel: string, nome: string, email: string): ParteAssinatura {
  return { papel, nome, email, status: "Pendente", url: null, assinado_em: null };
}

function limparEmail(value: string | null | undefined) {
  return (value ?? "").trim().toLowerCase();
}

function rotuloAssinatura(status: string | undefined) {
  const texto = (status ?? "").toLowerCase();
  if (texto.includes("sign")) return "Assinado";
  if (texto.includes("refus")) return "Recusado";
  return "Pendente";
}

function lerPartes(value: string | null): ParteAssinatura[] {
  if (!value) return [];
  try {
    const lista = JSON.parse(value) as unknown;
    if (!Array.isArray(lista)) return [];
    return lista.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const parteItem = item as Partial<ParteAssinatura>;
      return [{
        papel: parteItem.papel || "Signatário",
        nome: parteItem.nome || "Signatário",
        email: limparEmail(parteItem.email),
        status: parteItem.status || "Pendente",
        url: parteItem.url || null,
        assinado_em: parteItem.assinado_em || null,
      }];
    });
  } catch {
    return [];
  }
}

function dataBr(value: string | null | undefined) {
  const iso = legacyToIso(value);
  if (!iso) return value || "—";
  const [ano, mes, dia] = iso.split("-");
  return `${dia}/${mes}/${ano}`;
}
