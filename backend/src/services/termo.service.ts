import type { Pool } from "pg";
import type { AppConfig } from "../config.js";
import { AppError } from "../lib/errors.js";
import { type ZapDoc, type ZapSignerResult } from "../lib/zapsign.js";
import { legacyToIso } from "../lib/dates.js";
import { one, many } from "../repositories/sql.js";
import { condicaoPorPalavras, palavrasDaBusca, textoSemAcentoSql } from "../lib/busca-texto.js";
import { cnpjParaDocumento } from "../lib/cobranca-pela-matriz.js";

export type Signatario = { nome: string; email: string; status: string; url: string | null };

export type TermoRow = {
  id: string;
  id_contratacao: number | null;
  nome: string;
  status: string;
  arquivo_assinado: string | null;
  signatarios: Signatario[];
  criado_em: Date | string;
  candidato_nome: string | null;
  empresa_nome: string | null;
  zapsign_token: string | null;
  /** Preenchido quando o termo foi assinado em papel e o arquivo foi anexado na ficha. */
  assinado_papel_em: Date | string | null;
};

function signersFromZap(signers: ZapSignerResult[] | undefined): Signatario[] {
  return (signers ?? []).map((signer) => ({
    nome: signer.name ?? "",
    email: signer.email ?? "",
    status: signer.status ?? "new",
    url: signer.sign_url ?? null,
  }));
}

function mapStatus(eventType: string, status: string, signers: Signatario[]): string {
  const text = `${eventType} ${status}`.toLowerCase();
  if (text.includes("refus")) return "recusado";
  if (text.includes("cancel") || text.includes("delet")) return "cancelado";
  if (status.toLowerCase() === "signed" || (signers.length > 0 && signers.every((signer) => signer.status.toLowerCase() === "signed"))) {
    return "assinado";
  }
  return "enviado";
}

export type PapelSignatario = "estagiario" | "responsavel" | "empresa" | "escola";

/** E-mails de cada parte no TCE gravado, na mesma ordem de `signatariosDe` (tce.service.ts). */
export type EmailsDasPartes = Partial<Record<PapelSignatario, string | null | undefined>>;

/**
 * Descobre o papel de cada signatário pelo e-mail (a lista gravada só tem nome e e-mail).
 * Cada papel é usado uma vez, na ordem estagiário, responsável, empresa, escola; sem correspondência fica null.
 */
export function papeisDosSignatarios(signatarios: Signatario[], emails: EmailsDasPartes): Array<PapelSignatario | null> {
  const ordem: PapelSignatario[] = ["estagiario", "responsavel", "empresa", "escola"];
  const usados = new Set<PapelSignatario>();
  return signatarios.map((signatario) => {
    const email = (signatario.email ?? "").trim().toLowerCase();
    if (!email) return null;
    const papel = ordem.find((item) => !usados.has(item) && (emails[item] ?? "").trim().toLowerCase() === email) ?? null;
    if (papel) usados.add(papel);
    return papel;
  });
}

export type TermoAntigoRow = {
  id: string; nome: string; id_candidato: string | null; candidato_nome: string | null; candidato_cpf: string | null;
  id_empresa: string | null; empresa_nome: string | null; vaga: string | null; data: string | null;
  assinatura: string; status: string; id_contratacao: number | null;
};

export class TermoService {
  constructor(private readonly db: Pool, private readonly config: AppConfig) {}

  async list(status?: string): Promise<TermoRow[]> {
    const params: unknown[] = [];
    const where = status ? (params.push(status), "WHERE t.status = $1") : "";
    return many<TermoRow>(this.db, `
      SELECT t.id, t.id_contratacao, t.nome, t.status, t.arquivo_assinado, t.signatarios,
             t.criado_em, t.zapsign_token, t.assinado_papel_em, coalesce(c.nome, t.candidato_nome) AS candidato_nome,
             coalesce(e.nome_fantasia, e.razao_social, t.empresa_nome) AS empresa_nome
      FROM dna_work.termo_estagio t
      LEFT JOIN dna_work.conratacaovaga cv ON cv.id_contratacao = t.id_contratacao
      LEFT JOIN dna_work.candidato c ON c.id_candidato = cv.id_candidato
      LEFT JOIN dna_work.empresa e ON e.id_empresa = cv.id_empresa
      ${where}
      ORDER BY t.criado_em DESC
      LIMIT 200
    `, params);
  }

  /**
   * Termo com o que a ficha precisa para ligar cada signatário à página dele: candidato (estagiário e responsável),
   * empresa e, para a escola, o texto para pesquisar em Instituições (não há ficha de instituição).
   */
  async getComPartes(id: string) {
    const termo = await this.get(id);
    const tces = await one<{ ok: string | null }>(this.db, "SELECT to_regclass('public.tces')::text AS ok");
    const extra = await one<{
      id_candidato: string | null; id_empresa: string | null;
      email: string | null; email_responsavel: string | null; empresa_email: string | null;
      escola_email: string | null; escola_cnpj: string | null; nome_escola: string | null;
    }>(this.db, `
      SELECT cv.id_candidato::text AS id_candidato,
             coalesce(cv.id_empresa::text, ${tces?.ok ? "tc.empresa_id::text" : "NULL"}) AS id_empresa,
             ${tces?.ok ? `tc.payload->'campos'->>'email' AS email,
             tc.payload->'campos'->>'email_responsavel' AS email_responsavel,
             tc.payload->'empresa'->>'email' AS empresa_email,
             tc.payload->'campos'->>'escola_email' AS escola_email,
             tc.payload->'campos'->>'escola_cnpj_inep' AS escola_cnpj,
             tc.payload->'campos'->>'nome_escola' AS nome_escola` : `NULL AS email, NULL AS email_responsavel, NULL AS empresa_email,
             NULL AS escola_email, NULL AS escola_cnpj, NULL AS nome_escola`}
      FROM dna_work.termo_estagio t
      LEFT JOIN dna_work.conratacaovaga cv ON cv.id_contratacao = t.id_contratacao
      ${tces?.ok ? "LEFT JOIN public.tces tc ON tc.id::text = t.id::text" : ""}
      WHERE t.id = $1
    `, [id]).catch(() => null);
    const papeis = papeisDosSignatarios(termo.signatarios ?? [], {
      estagiario: extra?.email,
      responsavel: extra?.email_responsavel,
      empresa: extra?.empresa_email,
      escola: extra?.escola_email,
    });
    const escolaDigitos = (extra?.escola_cnpj ?? "").replace(/\D/g, "");
    return {
      ...termo,
      signatarios: (termo.signatarios ?? []).map((signatario, indice) => ({ ...signatario, papel: papeis[indice] })),
      id_candidato: extra?.id_candidato ?? null,
      id_empresa: extra?.id_empresa ?? null,
      escola_busca: (escolaDigitos.length >= 8 ? escolaDigitos : (extra?.nome_escola ?? "").trim()) || null,
    };
  }

  /**
   * TCEs do sistema antigo ("sistema azul"): linhas de `contratos_gerados` cujo contrato (nome gravado ou
   * `contratos_diversos.nome`) é um termo de compromisso de estágio. Só leitura. Busca por estagiário, CPF,
   * empresa ou CNPJ; o texto fica de fora da lista (abre em `termoAntigo`).
   */
  async termosAntigos(query: { q?: string; page?: number; pageSize?: number }) {
    const tabelas = await one<{ cg: string | null; cd: string | null; tc: string | null; ad: string | null }>(this.db, `
      SELECT to_regclass('dna_work.contratos_gerados')::text AS cg, to_regclass('dna_work.contratos_diversos')::text AS cd,
             to_regclass('dna_work.texto_contrato')::text AS tc, to_regclass('dna_work.assinatura_digital')::text AS ad
    `);
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
    if (!tabelas?.cg) return { rows: [] as TermoAntigoRow[], total: 0, page, pageSize };
    const { from, where } = this.sqlTermosAntigos(Boolean(tabelas.cd), Boolean(tabelas.ad));
    const params: unknown[] = [palavrasDaBusca(query.q)];
    const total = await one<{ total: number }>(this.db, `SELECT count(*)::int AS total ${from} ${where}`, params);
    const rows = await many<TermoAntigoRow>(this.db, `
      SELECT ${this.colunasTermoAntigo(Boolean(tabelas.cd), Boolean(tabelas.ad))}
      ${from} ${where}
      ORDER BY cg.id_contratogerado DESC
      LIMIT $2 OFFSET $3
    `, [...params, pageSize, (page - 1) * pageSize]);
    return { rows, total: total?.total ?? 0, page, pageSize };
  }

  /** Um TCE do sistema antigo com o texto (HTML de `texto_contrato`). */
  async termoAntigo(id: string) {
    const tabelas = await one<{ cg: string | null; cd: string | null; tc: string | null; ad: string | null }>(this.db, `
      SELECT to_regclass('dna_work.contratos_gerados')::text AS cg, to_regclass('dna_work.contratos_diversos')::text AS cd,
             to_regclass('dna_work.texto_contrato')::text AS tc, to_regclass('dna_work.assinatura_digital')::text AS ad
    `);
    if (!tabelas?.cg) throw new AppError(404, "NAO_ENCONTRADO", "TCE do sistema antigo não encontrado.");
    const { from, where } = this.sqlTermosAntigos(Boolean(tabelas.cd), Boolean(tabelas.ad));
    const row = await one<TermoAntigoRow & { texto: string | null }>(this.db, `
      SELECT ${this.colunasTermoAntigo(Boolean(tabelas.cd), Boolean(tabelas.ad))},
             ${tabelas.tc ? "(SELECT tc.texto FROM dna_work.texto_contrato tc WHERE tc.id_contratogerado::text = cg.id_contratogerado::text LIMIT 1)" : "NULL::text"} AS texto
      ${from} ${where} AND cg.id_contratogerado::text = $2
    `, [[], id]);
    if (!row) throw new AppError(404, "NAO_ENCONTRADO", "TCE do sistema antigo não encontrado.");
    return row;
  }

  private sqlTermosAntigos(temDiversos: boolean, _temAssinatura: boolean) {
    const nomeContrato = temDiversos ? "coalesce(nullif(btrim(cg.nome_contrato), ''), cd.nome)" : "cg.nome_contrato";
    const from = `
      FROM dna_work.contratos_gerados cg
      ${temDiversos ? "LEFT JOIN dna_work.contratos_diversos cd ON cd.id_contrato::text = cg.id_contrato::text" : ""}
      LEFT JOIN dna_work.candidato c ON c.id_candidato::text = cg.id_candidato::text
      LEFT JOIN dna_work.vaga v ON v.id_vaga::text = cg.vaga::text
      LEFT JOIN dna_work.empresa e ON e.id_empresa::text = coalesce(cg.id_empresa::text, v.id_empresa::text)
    `;
    const where = `
      WHERE ${textoSemAcentoSql(nomeContrato)} LIKE '%compromisso%estagio%'
        AND ${condicaoPorPalavras(["c.nome", "e.razao_social", "e.nome_fantasia"], "$1", ["c.cpf", "e.cnpj"])}
    `;
    return { from, where };
  }

  private colunasTermoAntigo(temDiversos: boolean, temAssinatura: boolean) {
    const nomeContrato = temDiversos ? "coalesce(nullif(btrim(cg.nome_contrato), ''), cd.nome)" : "cg.nome_contrato";
    return `
      cg.id_contratogerado::text AS id,
      coalesce(${nomeContrato}, 'Termo de compromisso de estágio') AS nome,
      cg.id_candidato::text AS id_candidato,
      c.nome AS candidato_nome,
      c.cpf AS candidato_cpf,
      e.id_empresa::text AS id_empresa,
      coalesce(e.nome_fantasia, e.razao_social) AS empresa_nome,
      v.cargo AS vaga,
      cg.data,
      ${temAssinatura ? "CASE WHEN EXISTS (SELECT 1 FROM dna_work.assinatura_digital ad WHERE ad.id_contratogerado::text = cg.id_contratogerado::text) THEN 'Digital' ELSE 'Manual' END" : "'Manual'"} AS assinatura,
      CASE cg.status::text WHEN '1' THEN 'Contratado' WHEN '0' THEN 'Demitido' WHEN '3' THEN 'Errado' WHEN '4' THEN 'Cancelado' ELSE coalesce(cg.status::text, '—') END AS status,
      (SELECT cv.id_contratacao FROM dna_work.conratacaovaga cv
        WHERE cv.id_candidato::text = cg.id_candidato::text AND cv.id_vaga::text = cg.vaga::text
        ORDER BY cv.id_contratacao DESC LIMIT 1) AS id_contratacao
    `;
  }

  async get(id: string): Promise<TermoRow> {
    const row = await one<TermoRow>(this.db, `
      SELECT t.id, t.id_contratacao, t.nome, t.status, t.arquivo_assinado, t.signatarios,
             t.criado_em, t.zapsign_token, t.assinado_papel_em, coalesce(c.nome, t.candidato_nome) AS candidato_nome,
             coalesce(e.nome_fantasia, e.razao_social, t.empresa_nome) AS empresa_nome
      FROM dna_work.termo_estagio t
      LEFT JOIN dna_work.conratacaovaga cv ON cv.id_contratacao = t.id_contratacao
      LEFT JOIN dna_work.candidato c ON c.id_candidato = cv.id_candidato
      LEFT JOIN dna_work.empresa e ON e.id_empresa = cv.id_empresa
      WHERE t.id = $1
    `, [id]);
    if (!row) throw new AppError(404, "NAO_ENCONTRADO", "Termo não encontrado.");
    return row;
  }

  async receberWebhook(payload: Record<string, unknown>): Promise<{ atualizado: boolean }> {
    const token = String(payload.token ?? "");
    if (!token) throw new AppError(400, "TOKEN_AUSENTE", "Evento sem token do documento.");
    const doc = payload as ZapDoc & { event_type?: string; status?: string };
    const signers = signersFromZap(doc.signers);
    const status = mapStatus(String(doc.event_type ?? ""), String(doc.status ?? ""), signers);
    const result = await this.db.query(`
      UPDATE dna_work.termo_estagio
      SET status = $2,
          arquivo_assinado = COALESCE($3, arquivo_assinado),
          signatarios = CASE WHEN $4::jsonb = '[]'::jsonb THEN signatarios ELSE $4::jsonb END,
          atualizado_em = now()
      WHERE zapsign_token = $1
        -- Assinado em papel vale mais que a ZapSign: eventos que chegam depois não mudam o termo.
        AND assinado_papel_em IS NULL
    `, [token, status, doc.signed_file ?? null, JSON.stringify(signers)]);
    return { atualizado: (result.rowCount ?? 0) > 0 };
  }

  async estagiariosMedio(busca: string) {
    const termo = busca.trim();
    if (termo.length < 2) return [];
    const temFlex = await one<{ ok: string | null }>(this.db, "SELECT to_regclass('dna_work.flex')::text AS ok");
    const nivel = temFlex?.ok
      ? `(coalesce(f.valor, '') ILIKE '%médio%' OR coalesce(f.valor, '') ILIKE '%medio%' OR (coalesce(f.valor, '') = '' AND v.escolaridade = '31'))`
      : `v.escolaridade = '31'`;
    const flex = temFlex?.ok
      ? "LEFT JOIN dna_work.flex f ON f.id_flex::text = c.modalidadecurso::text AND f.tipo::text = '2'"
      : "";
    return many<{ id: number; nome: string | null; empresa: string | null; cargo: string | null; situacao: string }>(this.db, `
      SELECT cv.id_contratacao AS id, c.nome, coalesce(e.nome_fantasia, e.razao_social) AS empresa, v.cargo,
             CASE WHEN cv.status = $2 THEN 'Ativo' ELSE 'Encerrado' END AS situacao
      FROM dna_work.conratacaovaga cv
      JOIN dna_work.candidato c ON c.id_candidato = cv.id_candidato
      JOIN dna_work.empresa e ON e.id_empresa = cv.id_empresa
      JOIN dna_work.vaga v ON v.id_vaga = cv.id_vaga
      ${flex}
      WHERE v.tipo_vaga = 1 AND ${nivel}
        AND ${condicaoPorPalavras(["c.nome", "e.razao_social", "e.nome_fantasia", "v.cargo"], "$1", ["c.cpf"])}
      ORDER BY CASE WHEN cv.status = $2 THEN 0 ELSE 1 END, cv.id_contratacao DESC
      LIMIT 20
    `, [palavrasDaBusca(termo), this.config.CONTRATACAO_STATUS_ATIVO]);
  }

  async estagiarioMedio(id: number) {
    const temFlex = await one<{ ok: string | null }>(this.db, "SELECT to_regclass('dna_work.flex')::text AS ok");
    const nivel = temFlex?.ok
      ? `(coalesce(f.valor, '') ILIKE '%médio%' OR coalesce(f.valor, '') ILIKE '%medio%' OR (coalesce(f.valor, '') = '' AND v.escolaridade = '31'))`
      : `v.escolaridade = '31'`;
    const flex = temFlex?.ok
      ? "LEFT JOIN dna_work.flex f ON f.id_flex::text = c.modalidadecurso::text AND f.tipo::text = '2'"
      : "";
    const temRescisao = await one<{ ok: string | null }>(this.db, "SELECT to_regclass('dna_work.rescisao_documento')::text AS ok");
    const rescisao = temRescisao?.ok
      ? "LEFT JOIN dna_work.rescisao_documento rd ON rd.id_contratacao = cv.id_contratacao"
      : "";
    const motivo = temRescisao?.ok ? "rd.motivo" : "NULL::text";
    const avaliacao = temRescisao?.ok ? "rd.avaliacao" : "NULL::text";
    const resumo = temRescisao?.ok ? "rd.resumo" : "NULL::text";
    const demissaoDoc = temRescisao?.ok ? "rd.data_demissao" : "NULL::text";
    const row = await one<Record<string, string | null>>(this.db, `
      SELECT c.nome, c.datanascimento, c.cpf, c.rg, c.logradouro, c.numero, c.complemento, c.bairro, c.cep, c.cidade, c.estado,
             c.curso, c.ano_escolar, c.periodo, c.celular, c.email,
             coalesce(nullif(c.nome_responsavel, ''), nullif(c.nomepai, ''), nullif(c.nomemae, '')) AS responsavel_nome,
             c.cpf_responsavel, c.celular_responsavel, c.email_responsavel,
             e.razao_social, ${cnpjParaDocumento("e")} AS cnpj, e.logradouro AS emp_logradouro, e.numero AS emp_numero, e.complemento AS emp_complemento,
             e.bairro AS emp_bairro, e.cidade AS emp_cidade, e.uf AS emp_uf, e.cep AS emp_cep, e.email AS emp_email, e.responsavel,
             c.escola::text AS escola_id, c.nome_escola, v.atribuicaoes,
             cv.datainicio, cv.datafim, cv.data_demicao, ${motivo} AS motivo, ${avaliacao} AS avaliacao, ${resumo} AS resumo, ${demissaoDoc} AS data_doc
      FROM dna_work.conratacaovaga cv
      JOIN dna_work.candidato c ON c.id_candidato = cv.id_candidato
      JOIN dna_work.empresa e ON e.id_empresa = cv.id_empresa
      JOIN dna_work.vaga v ON v.id_vaga = cv.id_vaga
      ${flex}
      ${rescisao}
      WHERE cv.id_contratacao = $1 AND v.tipo_vaga = 1 AND ${nivel}
    `, [id]);
    if (!row) throw new AppError(404, "NAO_ENCONTRADO", "Estagiário do ensino médio não encontrado.");
    const escola = await this.escolaDe(row.escola_id, row.nome_escola);
    const hoje = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
    return {
      estagiario_nome: (row.nome ?? "").trim(),
      estagiario_nascimento: legacyToIso(row.datanascimento) ?? "",
      estagiario_cpf: row.cpf ?? "",
      estagiario_rg: row.rg ?? "",
      estagiario_endereco: juntar(row.logradouro, row.numero, row.complemento, row.bairro),
      estagiario_cep: row.cep ?? "",
      estagiario_cidade: row.cidade ?? "",
      estagiario_estado: row.estado ?? "",
      estagiario_curso: row.curso ?? "",
      estagiario_periodo: row.ano_escolar ?? "",
      estagiario_turno: row.periodo ?? "",
      estagiario_contato: juntar(row.celular, row.email),
      tipo_estagio: "nao_obrigatorio" as const,
      responsavel_nome: (row.responsavel_nome ?? "").trim(),
      responsavel_nascimento: "",
      responsavel_cpf: row.cpf_responsavel ?? "",
      responsavel_rg: "",
      responsavel_endereco: "",
      responsavel_cep: "",
      responsavel_cidade: "",
      responsavel_estado: "",
      responsavel_contato: juntar(row.celular_responsavel, row.email_responsavel),
      concedente_razao: row.razao_social ?? "",
      concedente_endereco: juntar(row.emp_logradouro, row.emp_numero, row.emp_complemento, row.emp_bairro, row.emp_cidade, row.emp_uf, row.emp_cep ? `CEP ${row.emp_cep}` : ""),
      concedente_cnpj: row.cnpj ?? "",
      concedente_email: row.emp_email ?? "",
      concedente_representante: row.responsavel ?? "",
      escola_nome: escola.nome,
      escola_endereco: escola.endereco,
      escola_cidade: escola.cidade,
      escola_estado: escola.estado,
      escola_cep: escola.cep,
      escola_cnpj: escola.cnpj,
      escola_email: escola.email,
      escola_representante: escola.representante,
      data_tce: legacyToIso(row.datainicio) ?? hoje,
      data_rescisao: legacyToIso(row.data_doc) ?? legacyToIso(row.data_demicao) ?? legacyToIso(row.datafim) ?? hoje,
      atividades: limparTexto(row.resumo || row.atribuicaoes || ""),
      motivo: row.motivo ?? "",
      avaliacao: row.avaliacao ?? "",
    };
  }

  private async escolaDe(id: string | null, nomeCadastro: string | null) {
    const vazio = { nome: nomeCadastro ?? "", endereco: "", cidade: "", estado: "", cep: "", cnpj: "", email: "", representante: "" };
    if (!id) return vazio;
    const tem = await one<{ ok: string | null }>(this.db, "SELECT to_regclass('dna_work.instituicao')::text AS ok");
    if (!tem?.ok) return vazio;
    const row = await one<Record<string, string | null>>(this.db, `
      SELECT coalesce(nome_fantasia, razao_social) AS nome, logradouro, numero, complemento, bairro, cidade, uf, cep, cnpj, email,
             coalesce(nullif(btrim(representante_legal), ''), nullif(btrim(responsavel), '')) AS representante
      FROM dna_work.instituicao
      WHERE id_instiduicao::text = $1
      LIMIT 1
    `, [id]).catch(() => null);
    if (!row) return vazio;
    return {
      nome: row.nome || nomeCadastro || "",
      endereco: juntar(row.logradouro, row.numero, row.complemento, row.bairro),
      cidade: row.cidade ?? "",
      estado: row.uf ?? "",
      cep: row.cep ?? "",
      cnpj: row.cnpj ?? "",
      email: row.email ?? "",
      representante: row.representante ?? "",
    };
  }
}

function juntar(...partes: Array<string | null | undefined>) {
  return partes.map((parte) => (parte ?? "").trim()).filter(Boolean).join(", ");
}

function limparTexto(valor: string) {
  return valor
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/\u00a0/g, " ")
    .trim();
}
