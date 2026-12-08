import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { AppConfig } from "../config.js";
import { AppError } from "../lib/errors.js";
import { getEscola, mensagemEscola, searchEscolas } from "../lib/escolas.js";
import { getEmpresaCadastro, listEmpresasCadastro } from "../lib/empresas-cadastro.js";
import { fillTceTemplate, paraAssinaturaEmPapel, partesDoTce } from "../lib/tce-pdf.js";
import { APOLICE_SEGURO, emissaoComData, CARGA_HORARIA_DIARIA, CARGA_HORARIA_SEMANAL, CAMPOS_DATA, dataParaPdf, emptyManual, ESCOLA_KEYS, type Concedente, type ManualData } from "../lib/tce-fields.js";
import { preenchimentoDoCandidato, vagaParaTce, type CandidatoTce, type LinhaVagaTce, type VagaTce } from "../lib/tce-candidato.js";
import { one } from "../repositories/sql.js";
import { legacyToIso } from "../lib/dates.js";
import { enviarModelo, textoHtml } from "../lib/email-modelo.js";
import { assinanteDna, criarDocumentoZapSign, excluirDocumentoZapSign } from "../lib/zapsign.js";
import { decodificarBase64, detectarTipo } from "../lib/curriculo/arquivo.js";
import { enviarEmailMailjet } from "../lib/mailjet.js";
import type { TermoService } from "./termo.service.js";
import type { ContratacaoService } from "./contratacao.service.js";
import { candidatoDoTce } from "../repositories/candidato-documento.repository.js";
import { condicaoPorPalavras, palavrasDaBusca } from "../lib/busca-texto.js";
import { cnpjParaDocumento } from "../lib/cobranca-pela-matriz.js";

export type GerarTceInput = {
  empresaId: string;
  campos: ManualData;
  concedente: Concedente;
  escolaId: string | null;
  idContratacao?: number | null;
  /** Estagiário escolhido na pesquisa; sem ele, vale o CPF digitado. */
  idCandidato?: string | null;
  /** Vaga de estágio escolhida (id de dna_work.vaga): usada para lançar a contratação quando o estagiário não tem uma ativa na empresa. */
  idVaga?: string | null;
};

export type ContratacaoDoTermo = {
  id_contratacao: number;
  cargo: string | null;
  empresa: string | null;
  data_inicio: string | null;
};

export class TceService {
  constructor(
    private readonly db: Pool,
    private readonly config: AppConfig,
    private readonly termos: TermoService,
    private readonly contratacoes?: ContratacaoService,
  ) {}

  listarEmpresas() {
    return listEmpresasCadastro(this.db);
  }

  async buscarEscolas(termo: string) {
    try {
      return { opcoes: await searchEscolas(this.db, termo), erro: "" };
    } catch (error) {
      return { opcoes: [], erro: mensagemEscola(error) };
    }
  }

  /** Vagas de estágio abertas (public.vaga, tipo 1) para preencher as condições do estágio. */
  async buscarVagasEstagio(termo: string): Promise<VagaTce[]> {
    const consulta = termo.trim().replace(/[%_]/g, "");
    const { rows } = await this.db.query<LinhaVagaTce>(`
      SELECT v.id::text AS id, v.empresa_id::text AS empresa_id, v.cargo, v.salario::text AS salario, v.beneficios,
             v.horario, v.jornada, v.atividades, e.razao_social, e.nome_fantasia, e.local
      FROM public.vaga v
      LEFT JOIN public.empresa e ON e.id = v.empresa_id
      WHERE v.tipo_vaga = 1
        AND ${condicaoPorPalavras(["v.cargo", "e.razao_social", "e.nome_fantasia"], "$1")}
      ORDER BY e.nome_fantasia NULLS LAST, e.razao_social, v.cargo
      LIMIT 30
    `, [palavrasDaBusca(consulta)]);
    return rows.map(vagaParaTce);
  }

  async buscarCandidatos(termo: string): Promise<CandidatoTce[]> {
    const consulta = termo.trim();
    if (consulta.length < 2) return [];
    const rows = await this.db.query<CandidatoTce>(`
      SELECT c.id_candidato AS id, c.nome, coalesce(c.cpf, '') AS cpf,
             coalesce(e.nome_fantasia, e.razao_social, '') AS empresa
      FROM dna_work.candidato c
      LEFT JOIN dna_work.empresa e ON e.id_empresa = c.id_empresa
      WHERE ${condicaoPorPalavras(["c.nome", "e.nome_fantasia", "e.razao_social"], "$1", ["c.cpf"])}
      ORDER BY c.nome
      LIMIT 20
    `, [palavrasDaBusca(consulta)]);
    return rows.rows.map((row) => ({ id: row.id, nome: (row.nome ?? "").trim(), cpf: (row.cpf ?? "").trim(), empresa: (row.empresa ?? "").trim() }));
  }

  async contratacaoParaTce(idContratacao: number) {
    const origem = await one<{ id_candidato: string | null }>(this.db, `
      SELECT id_candidato FROM dna_work.conratacaovaga WHERE id_contratacao = $1
    `, [idContratacao]);
    if (!origem?.id_candidato) throw new AppError(404, "NAO_ENCONTRADO", "Contratação não encontrada.");
    return this.candidatoParaTce(origem.id_candidato, idContratacao);
  }

  async candidatoParaTce(id: string, idContratacao?: number) {
    const colunas = await this.colunas("candidato");
    const extra = ["ano_escolar", "terminoestudo", "nome_responsavel", "nomepai", "nomemae", "cpf_responsavel", "email_responsavel", "celular_responsavel"]
      .filter((coluna) => colunas.has(coluna))
      .map((coluna) => `c.${coluna}`)
      .join(", ");
    const candidato = await one<Record<string, string | null>>(this.db, `
      SELECT c.id_candidato, c.nome, c.cpf, c.rg, c.datanascimento, c.email, c.celular, c.telefonefixo,
             c.logradouro, c.numero, c.complemento, c.bairro, c.cep, c.cidade, c.estado,
             c.curso, c.periodo, c.semestre, c.escola::text AS escola, c.nome_escola, c.id_empresa
             ${extra ? `, ${extra}` : ""}
      FROM dna_work.candidato c
      WHERE c.id_candidato = $1
    `, [id]);
    if (!candidato) throw new AppError(404, "NAO_ENCONTRADO", "Candidato não encontrado.");
    const escola = await this.escolaDoCandidato(candidato.escola, candidato.nome_escola);
    const filtro = idContratacao ? "cv.id_contratacao = $3" : "cv.id_candidato = $1";
    const contrato = await one<Record<string, string | null>>(this.db, `
      SELECT cv.id_contratacao::text AS id_contratacao, e.id_empresa, e.razao_social, e.nome_fantasia, ${cnpjParaDocumento("e")} AS cnpj, e.email AS emp_email, e.responsavel,
             e.logradouro AS emp_logradouro, e.numero AS emp_numero, e.complemento AS emp_complemento,
             e.bairro AS emp_bairro, e.cidade AS emp_cidade, e.uf AS emp_uf, e.cep AS emp_cep,
             v.salario, v.carga_horaria, v.texto_carga, v.atribuicaoes, cv.datainicio, cv.datafim,
             CASE WHEN cv.status = $2 AND nullif(btrim(coalesce(cv.data_demicao, '')), '') IS NULL THEN 'S' ELSE 'N' END AS ativa
      FROM dna_work.conratacaovaga cv
      JOIN dna_work.empresa e ON e.id_empresa = cv.id_empresa
      LEFT JOIN dna_work.vaga v ON v.id_vaga = cv.id_vaga
      WHERE ${filtro} AND cv.id_candidato = $1
      ORDER BY CASE WHEN cv.status = $2 THEN 0 ELSE 1 END, cv.id_contratacao DESC
      LIMIT 1
    `, idContratacao ? [id, this.config.CONTRATACAO_STATUS_ATIVO, idContratacao] : [id, this.config.CONTRATACAO_STATUS_ATIVO]).catch(() => null);
    if (idContratacao && !contrato) throw new AppError(404, "NAO_ENCONTRADO", "Contratação não encontrada.");
    // Pelo candidato, só a contratação ativa liga o TCE; uma encerrada só serve para preencher os dados (o TCE lança uma nova).
    if (!idContratacao && contrato && contrato.ativa !== "S") contrato.id_contratacao = null;
    const preenchido = preenchimentoDoCandidato(candidato, escola?.campos ?? null, contrato);
    if (escola) preenchido.escolaId = escola.id;
    return preenchido;
  }

  /**
   * Como no v0 (VariaveisEscola): a escola vem de candidato.escola -> instituicao.
   * Se o candidato só tiver o nome da escola digitado, tenta achar a instituição
   * pelo nome e usa quando houver uma única correspondência.
   */
  private async escolaDoCandidato(idEscola: string | null, nomeEscola: string | null) {
    const id = (idEscola ?? "").trim();
    if (id && id !== "0") {
      const escola = await getEscola(this.db, id).catch(() => null);
      if (escola) return escola;
    }
    const nome = (nomeEscola ?? "").trim();
    if (nome.length < 3) return null;
    const opcoes = await searchEscolas(this.db, nome).catch(() => []);
    return opcoes.length === 1 ? opcoes[0] : null;
  }

  private async colunas(tabela: string) {
    const rows = await this.db.query<{ column_name: string }>(`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'dna_work' AND table_name = $1
    `, [tabela]);
    return new Set(rows.rows.map((row) => row.column_name));
  }

  async gerar(input: GerarTceInput) {
    const empresa = await getEmpresaCadastro(this.db, input.empresaId);
    if (!empresa) throw new AppError(404, "NAO_ENCONTRADO", "Empresa não encontrada.");
    const inicio = texto(input.campos.estagio_inicio);
    const termino = texto(input.campos.estagio_termino);
    const montado = await this.montar(input, empresa);

    const id = randomUUID();
    const dir = await pastaGravavel(this.config.PDF_STORAGE_DIR);
    const { campos, concedente } = montado;
    const pdf = await this.pdfDe(concedente, campos);
    const filename = `${id}.pdf`;
    // Todo TCE fica ligado a uma contratação ativa, venha da ficha da contratação ou do candidato escolhido aqui.
    const vinculo = await this.contratacaoParaGerar(input, empresa.id, inicio, termino);
    try {
      await fs.writeFile(path.join(dir, filename), pdf);
      const candidatoNome = limite(campos.nome);
      const empresaNome = limite(concedente.razao_social);
      await this.db.query(`
        INSERT INTO public.tces (id, empresa_id, empresa_nome, candidato_nome, payload, pdf_path, status)
        VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'generated')
      `, [id, empresa.id, empresaNome, candidatoNome, JSON.stringify({ campos, empresa: concedente }), filename]);

      await this.db.query(`
        INSERT INTO dna_work.termo_estagio
          (id, id_contratacao, nome, status, signatarios, tce_id, candidato_nome, empresa_nome)
        VALUES ($1::uuid, $7, $2, 'gerado', $3::jsonb, $6::text, $4, $5)
      `, [
        id,
        `TCE - ${candidatoNome}`.slice(0, 200),
        JSON.stringify(signatariosDe(campos, concedente, assinanteDna(this.config))),
        candidatoNome,
        empresaNome,
        id,
        vinculo?.idContratacao ?? null,
      ]);
      return await this.termos.get(id);
    } catch (error) {
      await fs.unlink(path.join(dir, filename)).catch(() => undefined);
      await this.db.query("DELETE FROM public.tces WHERE id = $1", [id]).catch(() => undefined);
      if (vinculo?.criada) await this.desfazerCriada(vinculo.idContratacao);
      throw erroGravacao(error);
    }
  }

  /**
   * Contratação do TCE que vai ser gerado:
   * - a da ficha da contratação (botão "Gerar TCE"), quando veio;
   * - senão a ativa do estagiário na empresa concedente;
   * - senão uma nova, lançada na vaga escolhida com o início e o término do estágio (o mesmo que "Nova contratação").
   */
  private async contratacaoParaGerar(input: GerarTceInput, idEmpresa: string, inicio: string, termino: string): Promise<{ idContratacao: number; criada: boolean } | null> {
    if (input.idContratacao) return { idContratacao: input.idContratacao, criada: false };
    if (!this.contratacoes) return null;
    const idCandidato = await candidatoDoTce(this.db, { idCandidato: input.idCandidato, cpf: input.campos.cpf });
    if (!idCandidato) {
      throw new AppError(422, "CANDIDATO_OBRIGATORIO", "Escolha o estagiário em \"Preencher pelo candidato cadastrado\": o TCE fica ligado à contratação dele.");
    }
    const ativa = await one<{ id_contratacao: number }>(this.db, `
      SELECT id_contratacao FROM dna_work.conratacaovaga
      WHERE id_candidato = $1 AND id_empresa::text = $2 AND status = $3
        AND nullif(btrim(coalesce(data_demicao, '')), '') IS NULL
      ORDER BY id_contratacao DESC
      LIMIT 1
    `, [idCandidato, idEmpresa, this.config.CONTRATACAO_STATUS_ATIVO]);
    if (ativa) return { idContratacao: Number(ativa.id_contratacao), criada: false };
    const idVaga = texto(input.idVaga);
    if (!idVaga) {
      throw new AppError(422, "VAGA_OBRIGATORIA", "O estagiário não tem contratação ativa nesta empresa. Escolha a vaga em \"Preencher pela vaga de estágio\" para lançar a contratação junto com o TCE.");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio)) {
      throw new AppError(422, "INICIO_OBRIGATORIO", "Informe o início do estágio: ele é a data de início da contratação.");
    }
    try {
      const criada = await this.contratacoes.create({
        id_candidato: idCandidato,
        id_vaga: idVaga,
        id_empresa: idEmpresa,
        data_inicio: inicio,
        ...(/^\d{4}-\d{2}-\d{2}$/.test(termino) ? { data_fim: termino } : {}),
      }, `tce:${randomUUID()}`);
      const corpo = criada.body as { data?: { id_contratacao?: number } };
      return { idContratacao: Number(corpo.data?.id_contratacao), criada: true };
    } catch (error) {
      if (error instanceof AppError && error.code === "EMPRESA_DIVERGENTE") {
        throw new AppError(409, "EMPRESA_DIVERGENTE", "A vaga escolhida é de outra empresa. Escolha uma vaga da empresa concedente.");
      }
      throw error;
    }
  }

  /** O TCE não foi gravado: a contratação lançada para ele é desfeita (sem rescisão). */
  private async desfazerCriada(idContratacao: number) {
    if (!this.contratacoes) return;
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      await this.contratacoes.desfazerNo(client, idContratacao, "O TCE não foi gravado; contratação lançada por ele desfeita.");
      await client.query("COMMIT");
    } catch {
      await client.query("ROLLBACK").catch(() => undefined);
    } finally {
      client.release();
    }
  }

  async dados(id: string) {
    const termo = await this.termos.get(id);
    if (termo.status === "assinado") throw new AppError(409, "TERMO_BLOQUEADO", "Este termo já foi assinado e não pode ser editado.");
    const saved = await this.db.query<{ empresa_id: string | null; payload: { campos?: ManualData; empresa?: Concedente } }>(
      "SELECT empresa_id::text AS empresa_id, payload FROM public.tces WHERE id = $1",
      [id],
    );
    const row = saved.rows[0];
    const campos = row?.payload?.campos;
    const concedente = row?.payload?.empresa;
    if (!campos || !concedente) throw new AppError(404, "NAO_ENCONTRADO", "Este termo não tem dados para editar.");
    const editaveis = { ...campos };
    for (const key of CAMPOS_DATA) {
      const valor = texto(editaveis[key]);
      const br = valor.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      if (br) editaveis[key] = `${br[3]}-${br[2]}-${br[1]}`;
    }
    return { empresa_id: row.empresa_id ?? "", status: termo.status, concedente, campos: editaveis };
  }

  async atualizar(id: string, input: GerarTceInput) {
    const termo = await this.termos.get(id);
    if (termo.status === "assinado" || termo.status === "cancelado") {
      throw new AppError(409, "TERMO_BLOQUEADO", "Este termo já foi assinado e não pode ser editado.");
    }
    const atual = await this.db.query<{ pdf_path: string }>("SELECT pdf_path FROM public.tces WHERE id = $1", [id]);
    if (!atual.rows[0]) throw new AppError(404, "NAO_ENCONTRADO", "Este termo não tem dados para editar.");
    const { campos, concedente } = await this.montar(input, null);
    const pdf = await this.pdfDe(concedente, campos);
    const filename = path.basename(atual.rows[0].pdf_path || `${id}.pdf`);
    await fs.writeFile(path.join(await pastaGravavel(this.config.PDF_STORAGE_DIR), filename), pdf);
    const candidatoNome = limite(campos.nome);
    const empresaNome = limite(concedente.razao_social);
    await this.db.query(`
      UPDATE public.tces
      SET empresa_id = COALESCE($2, empresa_id), empresa_nome = $3, candidato_nome = $4, payload = $5::jsonb
      WHERE id = $1
    `, [id, input.empresaId || null, empresaNome, candidatoNome, JSON.stringify({ campos, empresa: concedente })]);
    await this.db.query(`
      UPDATE dna_work.termo_estagio
      SET nome = $2, candidato_nome = $3, empresa_nome = $4, signatarios = $5::jsonb,
          status = 'gerado', zapsign_token = NULL, atualizado_em = now()
      WHERE id = $1
    `, [id, `TCE - ${candidatoNome}`.slice(0, 200), candidatoNome, empresaNome, JSON.stringify(signatariosDe(campos, concedente, assinanteDna(this.config)))]);
    return this.termos.get(id);
  }

  private async montar(input: GerarTceInput, empresa: Concedente | null) {
    // Valores fixos de todo TCE: a tela mostra só para leitura e aqui sempre vale o padrão.
    const campos = { ...input.campos, seguro_apolice: APOLICE_SEGURO, carga_horaria_diaria: CARGA_HORARIA_DIARIA, carga_horaria_semanal: CARGA_HORARIA_SEMANAL };
    if (input.escolaId) {
      const escola = await getEscola(this.db, input.escolaId);
      if (!escola) throw new AppError(404, "NAO_ENCONTRADO", "Escola não encontrada.");
      for (const key of ESCOLA_KEYS) {
        if (!campos[key]) campos[key] = escola.campos[key];
      }
    }
    if (!texto(campos.nome)) throw new AppError(422, "NOME_OBRIGATORIO", "Nome do candidato é obrigatório.");
    // A data de emissão é sempre a do dia em que o PDF é gerado; da tela só vem a cidade.
    campos.emissao_cidade_data = emissaoComData(campos.emissao_cidade_data, new Date());
    const inicioIso = texto(campos.estagio_inicio);
    const terminoIso = texto(campos.estagio_termino);
    if (/^\d{4}-\d{2}-\d{2}$/.test(inicioIso) && /^\d{4}-\d{2}-\d{2}$/.test(terminoIso)) {
      if (terminoIso < inicioIso) throw new AppError(422, "DATA_INVALIDA", "O término do estágio não pode ser antes do início.");
      const limite = new Date(`${inicioIso}T00:00:00Z`);
      limite.setUTCDate(limite.getUTCDate() + 730);
      if (new Date(`${terminoIso}T00:00:00Z`) > limite) {
        throw new AppError(422, "ESTAGIO_MAIS_DE_2_ANOS", "O estágio não pode passar de 2 anos.");
      }
    }
    for (const key of CAMPOS_DATA) {
      const value = texto(campos[key]);
      if (!value) continue;
      const partes = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      const data = partes ? new Date(Number(partes[1]), Number(partes[2]) - 1, Number(partes[3])) : null;
      const valida = Boolean(partes && data && data.getFullYear() === Number(partes[1]) && data.getMonth() === Number(partes[2]) - 1 && data.getDate() === Number(partes[3]));
      if (!valida) throw new AppError(422, "DATA_INVALIDA", "Informe uma data válida.");
      campos[key] = dataParaPdf(value);
    }
    const concedente: Concedente = {
      razao_social: input.concedente.razao_social || empresa?.razao_social || "",
      cnpj: input.concedente.cnpj || empresa?.cnpj || "",
      endereco: input.concedente.endereco || empresa?.endereco || "",
      cep: input.concedente.cep || empresa?.cep || "",
      cidade: input.concedente.cidade || empresa?.cidade || "",
      estado: input.concedente.estado || empresa?.estado || "",
      email: texto(input.concedente.email || empresa?.email).toLowerCase(),
      representante: input.concedente.representante || empresa?.representante || "",
    };
    if (!texto(concedente.razao_social)) throw new AppError(422, "EMPRESA_OBRIGATORIA", "Informe a razão social da concedente.");
    return { campos, concedente };
  }

  private pdfDe(concedente: Concedente, campos: ManualData) {
    return fillTceTemplate({
      concedente_razao_social: concedente.razao_social,
      concedente_cnpj: concedente.cnpj,
      concedente_endereco: concedente.endereco,
      concedente_cep: concedente.cep,
      concedente_cidade: concedente.cidade,
      concedente_estado: concedente.estado,
      concedente_email: concedente.email,
      concedente_representante: concedente.representante,
      ...campos,
    });
  }

  async excluir(id: string) {
    await this.termos.get(id);
    const client = await this.db.connect();
    let pdfPath = "";
    try {
      await client.query("BEGIN");
      const tabela = await client.query<{ exists: boolean }>("SELECT to_regclass('public.tces') IS NOT NULL AS exists");
      if (tabela.rows[0]?.exists) {
        const arquivo = await client.query<{ pdf_path: string }>("SELECT pdf_path FROM public.tces WHERE id = $1", [id]);
        pdfPath = arquivo.rows[0]?.pdf_path ?? "";
        await client.query("DELETE FROM public.tces WHERE id = $1", [id]);
      }
      const removed = await client.query("DELETE FROM dna_work.termo_estagio WHERE id = $1", [id]);
      if (removed.rowCount === 0) throw new AppError(404, "NAO_ENCONTRADO", "Termo não encontrado.");
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    const dir = await pastaGravavel(this.config.PDF_STORAGE_DIR);
    if (pdfPath) {
      await fs.unlink(path.join(dir, path.basename(pdfPath))).catch(() => undefined);
    }
    // Termo assinado em papel anexado, se houver.
    for (const arquivo of await fs.readdir(dir).catch(() => [] as string[])) {
      if (arquivo.startsWith(`${id}-assinado-papel.`)) await fs.unlink(path.join(dir, arquivo)).catch(() => undefined);
    }
  }

  /**
   * Mesmo PDF do TCE, pronto para imprimir e assinar a caneta: nome e documento de cada parte embaixo da linha,
   * campo de data e sem o rodapé da ZapSign. Não muda o termo, o status nem o envio digital.
   */
  async pdfParaPapel(id: string): Promise<{ pdf: Uint8Array; nome: string }> {
    const pdf = await this.lerPdf(id);
    const saved = await this.db.query<{ candidato_nome: string | null; payload: { campos?: Partial<ManualData>; empresa?: Partial<Concedente> } | null }>(
      "SELECT candidato_nome, payload FROM public.tces WHERE id = $1",
      [id],
    );
    const row = saved.rows[0];
    const partes = partesDoTce(row?.payload?.campos ?? {}, row?.payload?.empresa ?? {});
    return { pdf: await paraAssinaturaEmPapel(pdf, partes), nome: row?.candidato_nome || partes.estagiario.nome };
  }

  /**
   * Anexa o TCE assinado em papel (escaneado ou foto): PDF, JPG ou PNG até 10 MB, conferido pelos bytes.
   * O termo vira "assinado", todos os signatários contam como assinados e "Baixar PDF assinado" abre este arquivo.
   * Pode trocar o arquivo depois. Termo já assinado pela ZapSign não aceita (o assinado digital vale).
   */
  async anexarAssinadoPapel(id: string, arquivo: { nome: string; base64: string }, usuario: string) {
    const termo = await this.termos.get(id);
    if (termo.status === "cancelado") {
      throw new AppError(409, "TERMO_CANCELADO", "Este termo foi cancelado (contrato desfeito). Para um novo contrato, gere outro TCE.");
    }
    if (termo.status === "assinado" && !termo.assinado_papel_em) {
      throw new AppError(409, "TERMO_JA_ASSINADO", "Este termo já foi assinado pela ZapSign. O PDF assinado está em “Baixar PDF assinado”.");
    }
    const conteudo = decodificarBase64(arquivo.base64);
    if (!conteudo.length) throw new AppError(422, "ARQUIVO_INVALIDO", "O arquivo está vazio.");
    if (conteudo.length > TAMANHO_MAXIMO_PAPEL) throw new AppError(413, "ARQUIVO_GRANDE", "O arquivo passa de 10 MB. Escaneie com resolução menor ou envie em PDF.");
    const tipo = detectarTipo(conteudo);
    const formato = FORMATOS_PAPEL[tipo as keyof typeof FORMATOS_PAPEL];
    if (!formato) throw new AppError(422, "TIPO_NAO_ACEITO", "Envie o termo assinado em PDF, JPG ou PNG.");
    const dir = await pastaGravavel(this.config.PDF_STORAGE_DIR);
    const nome = `${id}-assinado-papel.${formato.extensao}`;
    for (const antigo of await fs.readdir(dir).catch(() => [] as string[])) {
      if (antigo.startsWith(`${id}-assinado-papel.`) && antigo !== nome) await fs.unlink(path.join(dir, antigo)).catch(() => undefined);
    }
    await fs.writeFile(path.join(dir, nome), conteudo);
    await this.db.query(`
      UPDATE dna_work.termo_estagio
      SET status = 'assinado',
          arquivo_assinado = $2,
          signatarios = (SELECT coalesce(jsonb_agg(s || '{"status":"signed"}'::jsonb), '[]'::jsonb) FROM jsonb_array_elements(signatarios) s),
          assinado_papel_arquivo = $3,
          assinado_papel_tipo = $4,
          assinado_papel_em = now(),
          assinado_papel_por = $5,
          atualizado_em = now()
      WHERE id = $1
    `, [id, `/api/v1/tce/${id}/assinado-papel`, nome, formato.mime, usuario.slice(0, 180)]);
    return this.termos.get(id);
  }

  async lerAssinadoPapel(id: string): Promise<{ conteudo: Buffer; tipo: string; nome: string }> {
    const termo = await this.termos.get(id);
    const row = await this.db.query<{ arquivo: string | null; tipo: string | null }>(
      "SELECT assinado_papel_arquivo AS arquivo, assinado_papel_tipo AS tipo FROM dna_work.termo_estagio WHERE id = $1",
      [id],
    );
    const arquivo = row.rows[0]?.arquivo;
    if (!arquivo) throw new AppError(404, "NAO_ENCONTRADO", "Este termo não tem termo assinado em papel anexado.");
    try {
      const conteudo = await fs.readFile(path.join(await pastaGravavel(this.config.PDF_STORAGE_DIR), path.basename(arquivo)));
      const extensao = path.extname(arquivo);
      const base = (termo.candidato_nome || termo.nome || "termo").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "termo";
      return { conteudo, tipo: row.rows[0]?.tipo || "application/octet-stream", nome: `TCE-${base}-assinado-papel${extensao}` };
    } catch {
      throw new AppError(404, "NAO_ENCONTRADO", "O arquivo do termo assinado em papel não foi encontrado no servidor.");
    }
  }

  async lerPdf(id: string): Promise<Buffer> {
    const row = await this.db.query<{ pdf_path: string }>("SELECT pdf_path FROM public.tces WHERE id = $1", [id]);
    const filename = row.rows[0]?.pdf_path;
    if (!filename) {
      throw new AppError(404, "NAO_ENCONTRADO", "Este termo foi criado pelo envio antigo da contratação e não tem o PDF do TCE guardado. Gere o TCE novamente em Termos > Gerar TCE.");
    }
    const safe = path.basename(filename);
    try {
      return await fs.readFile(path.join(await pastaGravavel(this.config.PDF_STORAGE_DIR), safe));
    } catch {
      throw new AppError(404, "NAO_ENCONTRADO", "PDF do TCE não encontrado.");
    }
  }

  async enviar(id: string) {
    const termo = await this.termos.get(id);
    if (termo.status !== "gerado") {
      throw new AppError(409, "TERMO_JA_ENVIADO", "Este TCE já foi enviado para assinatura.");
    }
    const saved = await this.db.query<{ payload: { campos?: ManualData; empresa?: Concedente } }>(
      "SELECT payload FROM public.tces WHERE id = $1",
      [id],
    );
    const payload = saved.rows[0]?.payload;
    const campos = payload?.campos;
    const concedente = payload?.empresa;
    if (!campos || !concedente) throw new AppError(404, "NAO_ENCONTRADO", "Dados do TCE não encontrados.");
    const dna = assinanteDna(this.config);
    const signers = signatariosDe(campos, concedente, dna).filter((item) => item.email);
    if (!campos.email.trim() || !concedente.email.trim()) {
      throw new AppError(422, "EMAIL_AUSENTE", "O estagiário e a empresa precisam ter e-mail para a assinatura. Gere o TCE novamente com esses e-mails.");
    }
    const pdf = await this.lerPdf(id);
    const doc = await criarDocumentoZapSign({
      apiUrl: this.config.ZAPSIGN_API_URL,
      apiToken: this.config.ZAPSIGN_API_TOKEN,
      name: `TCE - ${campos.nome}`,
      externalId: id,
      pdf,
      // A DNA Work recebe o link da própria ZapSign assim que o TCE sobe.
      signers: signers.map((item) => ({ name: item.nome, email: item.email, envio_automatico: item.email === dna.email })),
    });
    await this.db.query(`
      UPDATE dna_work.termo_estagio
      SET status = 'enviado', zapsign_token = $2, signatarios = $3::jsonb, atualizado_em = now()
      WHERE id = $1
    `, [
      id,
      doc.token,
      JSON.stringify((doc.signers ?? []).map((signer) => ({
        nome: signer.name ?? "",
        email: signer.email ?? "",
        status: signer.status ?? "new",
        url: signer.sign_url ?? null,
      }))),
    ]);
    let emailEnviado = true;
    try {
      await this.enviarAssinaturas(id);
    } catch (error) {
      emailEnviado = false;
      if (!(error instanceof AppError) || error.code !== "MAILJET_NAO_CONFIGURADO") {
        const mensagem = error instanceof AppError ? error.message : "A Mailjet não enviou o e-mail.";
        throw new AppError(502, "EMAIL_ASSINATURA", `O TCE foi enviado para assinatura, mas o e-mail não saiu. ${mensagem}`);
      }
    }
    return { ...await this.termos.get(id), email_enviado: emailEnviado };
  }

  async enviarAssinaturas(id: string) {
    const dados = await this.dadosTermo(id);
    const enviados: string[] = [];
    const papeis: Array<[string, string]> = [
      ["Assinatura Digital Candidato", dados.campos.email],
      ["Assinatura Digital Responsável Candidato", dados.campos.email_responsavel],
      ["Assinatura Digital Empresa", dados.concedente.email],
      ["Assinatura Digital Instituição de Ensino", dados.campos.escola_email],
    ];
    for (const [modelo, email] of papeis) {
      const alvo = texto(email).toLowerCase();
      const signer = dados.signatarios.find((item) => item.email.toLowerCase() === alvo);
      if (!alvo || !signer?.url) continue;
      await enviarModelo(this.db, this.config, modelo, { email: alvo, nome: signer.nome }, {
        ...variaveisDoTermo(dados.campos, dados.concedente),
        "@Nome-Assinatura-Digital": textoHtml(signer.nome),
        "@Link-Assinatura-Digital": signer.url,
      });
      enviados.push(alvo);
    }
    if (!enviados.length) throw new AppError(422, "EMAIL_AUSENTE", "Nenhum signatário com link de assinatura.");
    return { enviados };
  }

  async enviarAssinaturaEscola(id: string) {
    const dados = await this.dadosTermo(id);
    const email = texto(dados.campos.escola_email).toLowerCase();
    if (!email) throw new AppError(422, "EMAIL_AUSENTE", "A instituição de ensino está sem e-mail.");
    const escola = dados.signatarios.find((item) => item.email.toLowerCase() === email);
    // Termo assinado em papel guarda um caminho do sistema (/api/...), que não abre fora dele: aí vai o PDF anexo.
    const assinadoExterno = dados.termo.arquivo_assinado?.startsWith("http") ? dados.termo.arquivo_assinado : "";
    const link = assinadoExterno || escola?.url || "";
    const pdf = link ? null : await this.lerPdf(id);
    const nome = dados.campos.nome || "estagiário";
    return enviarModelo(this.db, this.config, "Assinatura manual instituição", {
      email,
      nome: dados.campos.nome_escola || "Instituição de ensino",
    }, {
      ...variaveisDoTermo(dados.campos, dados.concedente),
      "@Link-Assinatura-Digital": link || "documento em anexo",
    }, {
      copia: { email: "documentos@dnawork.ai", nome: "DNA Work" },
      attachments: pdf ? [{
        filename: `TCE-${nome}.pdf`.replace(/[^\w.\- ]+/g, ""),
        contentType: "application/pdf",
        base64: pdf.toString("base64"),
      }] : undefined,
    });
  }

  async enviarDocumento(id: string) {
    const termo = await this.termos.get(id);
    const saved = await this.db.query<{ payload: { campos?: ManualData; empresa?: Concedente } }>(
      "SELECT payload FROM public.tces WHERE id = $1",
      [id],
    );
    const campos = saved.rows[0]?.payload?.campos;
    const concedente = saved.rows[0]?.payload?.empresa;
    const pdf = await this.lerPdf(id);
    const vistos = new Set<string>();
    const destinatarios = [
      { nome: campos?.nome || termo.candidato_nome || "Estagiário", email: (campos?.email || "").toLowerCase() },
      { nome: concedente?.representante || concedente?.razao_social || termo.empresa_nome || "Empresa", email: (concedente?.email || "").toLowerCase() },
      { nome: campos?.nome_escola || "Instituição de ensino", email: (campos?.escola_email || "").toLowerCase() },
    ].filter((item) => item.email.includes("@") && !vistos.has(item.email) && vistos.add(item.email));
    const nome = campos?.nome || termo.candidato_nome || "estagiário";
    const enviados: string[] = [];
    for (const destino of destinatarios) {
      await enviarEmailMailjet({
        apiKey: this.config.MAILJET_API_KEY,
        secret: this.config.MAILJET_SECRET_KEY,
        fromEmail: this.config.MAILJET_FROM,
        fromName: this.config.MAILJET_FROM_NAME,
        to: [destino],
        subject: `TCE - ${nome}`,
        html: `<p>Olá,</p><p>A DNA Work envia o Termo de Compromisso de Estágio de <strong>${nome}</strong> em anexo.</p><p>Em caso de dúvida, responda este e-mail.</p>`,
        attachments: [{ filename: `TCE-${nome}.pdf`.replace(/[^\w.\- ]+/g, ""), contentType: "application/pdf", base64: pdf.toString("base64") }],
      });
      enviados.push(destino.email);
    }
    return { enviados };
  }

  /**
   * Contratação ativa que o "Desfazer contrato" vai desfazer: a ligada ao termo; se o termo não tiver (gerado a partir
   * do candidato), a contratação ativa do mesmo candidato (escolhido na tela, documentos do TCE ou CPF) na empresa do
   * termo; se não houver nessa empresa, a única contratação ativa do candidato. Nenhuma → null (só cancela o termo).
   */
  private async contratacaoDoTermo(id: string, idContratacao: number | null): Promise<ContratacaoDoTermo | null> {
    const ativo = this.config.CONTRATACAO_STATUS_ATIVO;
    const select = `
      SELECT cv.id_contratacao, cv.id_empresa::text AS id_empresa, v.cargo, coalesce(e.nome_fantasia, e.razao_social) AS empresa, cv.datainicio
      FROM dna_work.conratacaovaga cv
      LEFT JOIN dna_work.vaga v ON v.id_vaga = cv.id_vaga
      LEFT JOIN dna_work.empresa e ON e.id_empresa = cv.id_empresa`;
    type Linha = { id_contratacao: number; id_empresa: string | null; cargo: string | null; empresa: string | null; datainicio: string | null };
    const formatar = (linha: Linha | undefined | null): ContratacaoDoTermo | null => linha ? {
      id_contratacao: Number(linha.id_contratacao),
      cargo: linha.cargo,
      empresa: linha.empresa,
      data_inicio: legacyToIso(linha.datainicio),
    } : null;
    if (idContratacao) {
      const { rows } = await this.db.query<Linha>(`${select} WHERE cv.id_contratacao = $1 AND cv.status = $2 AND nullif(btrim(coalesce(cv.data_demicao, '')), '') IS NULL`, [idContratacao, ativo]);
      return formatar(rows[0]);
    }
    const salvo = await this.db.query<{ empresa_id: string | null; cpf: string | null }>(
      "SELECT empresa_id::text AS empresa_id, payload->'campos'->>'cpf' AS cpf FROM public.tces WHERE id = $1",
      [id],
    ).catch(() => ({ rows: [] as Array<{ empresa_id: string | null; cpf: string | null }> }));
    const documento = await this.db.query<{ id_candidato: string }>(
      "SELECT id_candidato FROM public.candidato_documentos WHERE tce_id::text = $1 LIMIT 1",
      [id],
    ).catch(() => ({ rows: [] as Array<{ id_candidato: string }> }));
    const idCandidato = documento.rows[0]?.id_candidato
      ?? await candidatoDoTce(this.db, { cpf: salvo.rows[0]?.cpf ?? null }).catch(() => null);
    if (!idCandidato) return null;
    const { rows } = await this.db.query<Linha>(`
      ${select}
      WHERE cv.id_candidato = $1 AND cv.status = $2 AND nullif(btrim(coalesce(cv.data_demicao, '')), '') IS NULL
      ORDER BY cv.id_contratacao DESC
    `, [idCandidato, ativo]);
    const empresa = salvo.rows[0]?.empresa_id ?? null;
    const naEmpresa = empresa ? rows.find((linha) => linha.id_empresa === empresa) : undefined;
    return formatar(naEmpresa ?? (rows.length === 1 ? rows[0] : null));
  }

  private bloqueioDesfazer(status: string) {
    if (status === "assinado") throw new AppError(409, "TERMO_ASSINADO", "Este TCE já foi assinado por todos. Para encerrar, use a rescisão.");
    if (status === "cancelado") throw new AppError(409, "TERMO_CANCELADO", "Este TCE já foi cancelado.");
  }

  /** O que o "Desfazer contrato" vai fazer, para a tela mostrar antes de confirmar. Não muda nada. */
  async previaDesfazer(id: string) {
    const termo = await this.termos.get(id);
    this.bloqueioDesfazer(termo.status);
    return {
      contratacao: await this.contratacaoDoTermo(id, termo.id_contratacao),
      zapsign: Boolean(termo.zapsign_token),
    };
  }

  /**
   * Desfaz o contrato que não chegou a começar, sem rescisão: exclui o documento na ZapSign (links param de
   * funcionar), marca o termo como cancelado e desfaz a contratação (ContratacaoService.desfazerNo), tudo numa
   * transação. A ZapSign vem antes; se ela recusar, nada muda. Repetir depois de uma falha no banco é seguro
   * (documento que já não existe na ZapSign conta como excluído).
   */
  async desfazer(id: string, input: { idContratacao: number | null; motivo: string }) {
    const termo = await this.termos.get(id);
    this.bloqueioDesfazer(termo.status);
    const contratacao = await this.contratacaoDoTermo(id, termo.id_contratacao);
    if ((contratacao?.id_contratacao ?? null) !== (input.idContratacao ?? null)) {
      throw new AppError(409, "CONTRATACAO_MUDOU", "A contratação ligada a este termo mudou. Recarregue a página e confira de novo.");
    }
    if (contratacao && !this.contratacoes) throw new AppError(500, "CONFIGURACAO", "Serviço de contratações indisponível.");
    if (termo.zapsign_token) {
      await excluirDocumentoZapSign({ apiUrl: this.config.ZAPSIGN_API_URL, apiToken: this.config.ZAPSIGN_API_TOKEN, token: termo.zapsign_token });
    }
    const motivo = input.motivo.trim();
    const observacao = `Contratação desfeita pelo TCE (sem rescisão)${motivo ? `: ${motivo}` : "."}`.slice(0, 500);
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      const travado = await client.query<{ status: string }>("SELECT status FROM dna_work.termo_estagio WHERE id = $1 FOR UPDATE", [id]);
      if (!travado.rows[0]) throw new AppError(404, "NAO_ENCONTRADO", "Termo não encontrado.");
      this.bloqueioDesfazer(travado.rows[0].status);
      if (contratacao && this.contratacoes) await this.contratacoes.desfazerNo(client, contratacao.id_contratacao, observacao);
      await client.query(`
        UPDATE dna_work.termo_estagio
        SET status = 'cancelado', id_contratacao = coalesce(id_contratacao, $2), atualizado_em = now()
        WHERE id = $1
      `, [id, contratacao?.id_contratacao ?? null]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return { ...await this.termos.get(id), contratacao_desfeita: contratacao?.id_contratacao ?? null };
  }

  private async dadosTermo(id: string) {
    const termo = await this.termos.get(id);
    const saved = await this.db.query<{ payload: { campos?: ManualData; empresa?: Concedente } }>(
      "SELECT payload FROM public.tces WHERE id = $1",
      [id],
    );
    const campos = saved.rows[0]?.payload?.campos;
    const concedente = saved.rows[0]?.payload?.empresa;
    if (!campos || !concedente) throw new AppError(404, "NAO_ENCONTRADO", "Dados do TCE não encontrados.");
    const bruto = termo.signatarios as unknown;
    const lista = typeof bruto === "string" ? JSON.parse(bruto) as unknown : bruto;
    const signatarios = Array.isArray(lista)
      ? lista.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const signer = item as { nome?: string; email?: string; url?: string | null };
        const email = texto(signer.email).toLowerCase();
        if (!email) return [];
        return [{ nome: signer.nome || email, email, url: signer.url ?? null }];
      })
      : [];
    return { termo, campos, concedente, signatarios };
  }
}

function texto(value: string | null | undefined) {
  return (value ?? "").trim();
}

function limite(value: string, max = 200) {
  return texto(value).slice(0, max);
}

let pastaPdf: string | null = null;

/** Tamanho máximo do termo assinado em papel (arquivo já decodificado). */
const TAMANHO_MAXIMO_PAPEL = 10 * 1024 * 1024;
const FORMATOS_PAPEL = {
  pdf: { mime: "application/pdf", extensao: "pdf" },
  jpeg: { mime: "image/jpeg", extensao: "jpg" },
  png: { mime: "image/png", extensao: "png" },
} as const;

async function pastaGravavel(configured: string): Promise<string> {
  if (pastaPdf) return pastaPdf;
  const candidatas = [configured || path.join(process.cwd(), "data", "tces"), path.join(os.tmpdir(), "dnawork-tces")];
  for (const dir of candidatas) {
    try {
      await fs.mkdir(dir, { recursive: true });
      await fs.access(dir, fsConstants.W_OK);
      pastaPdf = dir;
      return dir;
    } catch {
      continue;
    }
  }
  throw new AppError(500, "PDF_SEM_PASTA", "O servidor não conseguiu gravar o PDF do TCE.");
}

function erroGravacao(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const pg = error as { code?: string; message?: string };
  if (pg.code === "42P01" || pg.code === "42703" || pg.code === "23502") {
    return new AppError(500, "TCE_SCHEMA", "O banco ainda não está pronto para gravar o TCE. Reinicie o serviço para aplicar a atualização.");
  }
  if (pg.code === "22001") return new AppError(422, "TEXTO_LONGO", "Um dos textos passou do limite aceito pelo banco.");
  const detalhe = pg.message?.split("\n")[0]?.slice(0, 180);
  return new AppError(500, "TCE_GRAVACAO", detalhe ? `Não foi possível gravar o TCE. ${detalhe}` : "Não foi possível gravar o TCE.");
}

/** Quem assina o TCE: a DNA Work (agente de integração) primeiro, depois estagiário, responsável, empresa e escola. */
function signatariosDe(campos: ManualData, concedente: Concedente, dna: { nome: string; email: string }) {
  const lista = [
    { nome: dna.nome, email: dna.email, status: "pendente", url: null as string | null },
    { nome: campos.nome, email: texto(campos.email).toLowerCase(), status: "pendente", url: null as string | null },
  ];
  const responsavel = texto(campos.email_responsavel).toLowerCase();
  if (responsavel && responsavel !== lista[1].email) {
    lista.push({ nome: campos.nome_responsavel || "Responsável", email: responsavel, status: "pendente", url: null });
  }
  lista.push({ nome: concedente.representante || concedente.razao_social, email: texto(concedente.email).toLowerCase(), status: "pendente", url: null });
  const escolaEmail = texto(campos.escola_email).toLowerCase();
  if (escolaEmail) lista.push({ nome: campos.nome_escola || "Instituição de ensino", email: escolaEmail, status: "pendente", url: null });
  return lista;
}

function variaveisDoTermo(campos: ManualData, concedente: Concedente) {
  const nome = textoHtml(campos.nome);
  const empresa = textoHtml(concedente.razao_social);
  return {
    "@Documento-Nome": textoHtml(`TCE - ${campos.nome}`),
    "@Nome-Candidato": nome,
    "@Semestre-Candidato": textoHtml(campos.periodo),
    "@Ano-Escolar": textoHtml(campos.ano),
    "@Turno-Candidato": textoHtml(campos.turno),
    "@Variaveis-Candidato": `<br> Nome do candidato: ${nome}.`,
    "@Variaveis-vaga": "<br> Vaga: Estágio",
    "@Variaveis-Empresa": `<br><br> Razão Social: ${empresa}. <br> Nome Fantasia: ${empresa}. <br> CNPJ: ${textoHtml(concedente.cnpj)}`,
  };
}

export function camposFromBody(raw: Record<string, unknown>): ManualData {
  const campos = emptyManual();
  for (const key of Object.keys(campos) as Array<keyof ManualData>) {
    const value = raw[key];
    if (typeof value === "string") campos[key] = value.trim();
  }
  return campos;
}
