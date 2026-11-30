import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import { AppError } from "../lib/errors.js";

/** Instrução institucional inicial (a mesma que a migration grava). Editável na aba Assistente IA. */
export const INSTRUCAO_PADRAO =
  "Você é o DNA AI, assistente corporativo da DNA Work. Sua função é auxiliar os colaboradores nas atividades operacionais, comerciais, administrativas e de recrutamento e seleção. Utilize prioritariamente as informações da base de conhecimento institucional e dos sistemas integrados. Consulte as ferramentas disponíveis sempre que precisar de informações atualizadas. Seja objetivo, preciso e orientado à resolução de problemas. Não invente informações, dados, regras ou procedimentos. Respeite integralmente as permissões do usuário e informe quando uma informação não estiver disponível.";

export const SUGESTOES = [
  "Quais vagas temos disponíveis?",
  "Quais candidatos estão aguardando atendimento?",
  "Analise meu desempenho nesta semana.",
  "Consulte os procedimentos internos.",
  "Ajude-me a responder um candidato.",
  "Quais empresas possuem vagas abertas?",
];

export type ConfigAssistente = {
  ativo: boolean;
  modelo: string;
  instrucoes: string;
  max_tokens_saida: number;
  max_chamadas_ferramentas: number;
  mensagens_por_dia: number;
  mensagens_por_minuto: number;
  orcamento_mensal_usd: number;
  preco_entrada_1m_usd: number;
  preco_saida_1m_usd: number;
  retencao_dias: number;
  contexto_max_mensagens: number;
  atualizado_em: string | null;
};

export const configSchema = z.object({
  ativo: z.boolean(),
  modelo: z.string().trim().max(80).regex(/^[A-Za-z0-9._:-]*$/, "Nome de modelo inválido."),
  instrucoes: z.string().trim().min(20).max(20_000),
  max_tokens_saida: z.number().int().min(256).max(32_000),
  max_chamadas_ferramentas: z.number().int().min(0).max(30),
  mensagens_por_dia: z.number().int().min(1).max(10_000),
  mensagens_por_minuto: z.number().int().min(1).max(120),
  orcamento_mensal_usd: z.number().min(0).max(1_000_000),
  preco_entrada_1m_usd: z.number().min(0).max(1000),
  preco_saida_1m_usd: z.number().min(0).max(1000),
  retencao_dias: z.number().int().min(30).max(3650),
  contexto_max_mensagens: z.number().int().min(2).max(100),
});

export type Integracao = {
  id: string;
  nome: string;
  tipo: "interno" | "mcp_remoto";
  slug_interno: string | null;
  url: string | null;
  autenticacao: "token_usuario" | "nenhuma" | "ambiente";
  variavel_ambiente: string | null;
  prefixo: string;
  ativa: boolean;
  ultimo_erro: string | null;
  ultimo_erro_em: string | null;
};

export const integracaoSchema = z.object({
  nome: z.string().trim().min(2).max(80),
  tipo: z.enum(["interno", "mcp_remoto"]),
  slug_interno: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,58}[a-z0-9]$/).nullish(),
  url: z.string().trim().max(500).nullish(),
  autenticacao: z.enum(["token_usuario", "nenhuma", "ambiente"]),
  variavel_ambiente: z.string().trim().regex(/^DNA_AI_MCP_[A-Z0-9_]{1,60}$/, "Use uma variável com prefixo DNA_AI_MCP_.").nullish(),
  prefixo: z.string().trim().regex(/^[a-z][a-z0-9]{1,15}$/, "Prefixo: letras minúsculas e números (2 a 16)."),
  ativa: z.boolean(),
}).superRefine((d, ctx) => {
  if (d.tipo === "interno") {
    if (!d.slug_interno) ctx.addIssue({ code: "custom", path: ["slug_interno"], message: "Informe o slug da integração MCP interna." });
    if (d.autenticacao !== "token_usuario") ctx.addIssue({ code: "custom", path: ["autenticacao"], message: "A integração interna usa o token do próprio usuário." });
  } else {
    if (d.autenticacao === "token_usuario") ctx.addIssue({ code: "custom", path: ["autenticacao"], message: "Token do usuário só vale para a integração interna." });
    let url: URL | null = null;
    try { url = new URL(String(d.url ?? "")); } catch { /* inválida */ }
    if (!url || url.protocol !== "https:" || url.username || url.password) ctx.addIssue({ code: "custom", path: ["url"], message: "Use a URL https do servidor MCP." });
    if (d.autenticacao === "ambiente" && !d.variavel_ambiente) ctx.addIssue({ code: "custom", path: ["variavel_ambiente"], message: "Informe a variável de ambiente do worker." });
  }
});

const numero = (v: unknown) => Number(v ?? 0);

/** Lê a configuração (linha id = 1). Se a linha não existir, devolve os padrões (a migration a cria). */
export async function lerConfig(db: Pool): Promise<ConfigAssistente> {
  const { rows } = await db.query("SELECT * FROM dna_work.ai_config WHERE id = 1");
  const r = rows[0] ?? {};
  return {
    ativo: r.ativo ?? true,
    modelo: r.modelo ?? "",
    instrucoes: r.instrucoes || INSTRUCAO_PADRAO,
    max_tokens_saida: numero(r.max_tokens_saida ?? 2000),
    max_chamadas_ferramentas: numero(r.max_chamadas_ferramentas ?? 8),
    mensagens_por_dia: numero(r.mensagens_por_dia ?? 200),
    mensagens_por_minuto: numero(r.mensagens_por_minuto ?? 6),
    orcamento_mensal_usd: numero(r.orcamento_mensal_usd),
    preco_entrada_1m_usd: numero(r.preco_entrada_1m_usd),
    preco_saida_1m_usd: numero(r.preco_saida_1m_usd),
    retencao_dias: numero(r.retencao_dias ?? 180),
    contexto_max_mensagens: numero(r.contexto_max_mensagens ?? 20),
    atualizado_em: r.atualizado_em ? new Date(r.atualizado_em).toISOString() : null,
  };
}

export async function salvarConfig(db: Pool, dados: z.infer<typeof configSchema>, quem: string | null): Promise<ConfigAssistente> {
  await db.query(
    `INSERT INTO dna_work.ai_config (id, ativo, modelo, instrucoes, max_tokens_saida, max_chamadas_ferramentas, mensagens_por_dia, mensagens_por_minuto,
       orcamento_mensal_usd, preco_entrada_1m_usd, preco_saida_1m_usd, retencao_dias, contexto_max_mensagens, atualizado_em, atualizado_por)
     VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now(), $13)
     ON CONFLICT (id) DO UPDATE SET ativo = EXCLUDED.ativo, modelo = EXCLUDED.modelo, instrucoes = EXCLUDED.instrucoes,
       max_tokens_saida = EXCLUDED.max_tokens_saida, max_chamadas_ferramentas = EXCLUDED.max_chamadas_ferramentas,
       mensagens_por_dia = EXCLUDED.mensagens_por_dia, mensagens_por_minuto = EXCLUDED.mensagens_por_minuto,
       orcamento_mensal_usd = EXCLUDED.orcamento_mensal_usd, preco_entrada_1m_usd = EXCLUDED.preco_entrada_1m_usd,
       preco_saida_1m_usd = EXCLUDED.preco_saida_1m_usd, retencao_dias = EXCLUDED.retencao_dias,
       contexto_max_mensagens = EXCLUDED.contexto_max_mensagens, atualizado_em = now(), atualizado_por = EXCLUDED.atualizado_por`,
    [dados.ativo, dados.modelo, dados.instrucoes, dados.max_tokens_saida, dados.max_chamadas_ferramentas, dados.mensagens_por_dia,
      dados.mensagens_por_minuto, dados.orcamento_mensal_usd, dados.preco_entrada_1m_usd, dados.preco_saida_1m_usd, dados.retencao_dias,
      dados.contexto_max_mensagens, uuidOuNull(quem)],
  );
  return lerConfig(db);
}

const linhaIntegracao = (r: Record<string, unknown>): Integracao => ({
  id: String(r.id),
  nome: String(r.nome),
  tipo: r.tipo as Integracao["tipo"],
  slug_interno: (r.slug_interno as string | null) ?? null,
  url: (r.url as string | null) ?? null,
  autenticacao: r.autenticacao as Integracao["autenticacao"],
  variavel_ambiente: (r.variavel_ambiente as string | null) ?? null,
  prefixo: String(r.prefixo),
  ativa: r.ativa === true,
  ultimo_erro: (r.ultimo_erro as string | null) ?? null,
  ultimo_erro_em: r.ultimo_erro_em ? new Date(String(r.ultimo_erro_em)).toISOString() : null,
});

export async function listarIntegracoes(db: Pool, somenteAtivas = false): Promise<Integracao[]> {
  const { rows } = await db.query(`SELECT * FROM dna_work.ai_integracao ${somenteAtivas ? "WHERE ativa = true" : ""} ORDER BY criado_em`);
  return rows.map(linhaIntegracao);
}

function normalizar(d: z.infer<typeof integracaoSchema>) {
  return {
    ...d,
    slug_interno: d.tipo === "interno" ? d.slug_interno ?? null : null,
    url: d.tipo === "mcp_remoto" ? d.url ?? null : null,
    variavel_ambiente: d.autenticacao === "ambiente" ? d.variavel_ambiente ?? null : null,
  };
}

export async function criarIntegracao(db: Pool, dados: z.infer<typeof integracaoSchema>): Promise<Integracao> {
  const d = normalizar(dados);
  try {
    const { rows } = await db.query(
      `INSERT INTO dna_work.ai_integracao (id, nome, tipo, slug_interno, url, autenticacao, variavel_ambiente, prefixo, ativa)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [randomUUID(), d.nome, d.tipo, d.slug_interno, d.url, d.autenticacao, d.variavel_ambiente, d.prefixo, d.ativa],
    );
    return linhaIntegracao(rows[0]);
  } catch (erro) {
    if ((erro as { code?: string }).code === "23505") throw new AppError(409, "PREFIXO_EM_USO", "Já existe uma integração com esse prefixo.");
    throw erro;
  }
}

export async function atualizarIntegracao(db: Pool, id: string, dados: z.infer<typeof integracaoSchema>): Promise<Integracao> {
  const d = normalizar(dados);
  try {
    const { rows } = await db.query(
      `UPDATE dna_work.ai_integracao SET nome = $2, tipo = $3, slug_interno = $4, url = $5, autenticacao = $6, variavel_ambiente = $7,
         prefixo = $8, ativa = $9, atualizado_em = now() WHERE id = $1 RETURNING *`,
      [id, d.nome, d.tipo, d.slug_interno, d.url, d.autenticacao, d.variavel_ambiente, d.prefixo, d.ativa],
    );
    if (!rows[0]) throw new AppError(404, "INTEGRACAO_NAO_ENCONTRADA", "Integração não encontrada.");
    return linhaIntegracao(rows[0]);
  } catch (erro) {
    if ((erro as { code?: string }).code === "23505") throw new AppError(409, "PREFIXO_EM_USO", "Já existe uma integração com esse prefixo.");
    throw erro;
  }
}

export async function apagarIntegracao(db: Pool, id: string): Promise<void> {
  const { rowCount } = await db.query("DELETE FROM dna_work.ai_integracao WHERE id = $1", [id]);
  if (!rowCount) throw new AppError(404, "INTEGRACAO_NAO_ENCONTRADA", "Integração não encontrada.");
}

export async function registrarErroIntegracao(db: Pool, id: string, mensagem: string | null): Promise<void> {
  await db.query(
    "UPDATE dna_work.ai_integracao SET ultimo_erro = $2::varchar, ultimo_erro_em = CASE WHEN $2::varchar IS NULL THEN ultimo_erro_em ELSE now() END WHERE id = $1",
    [id, mensagem ? mensagem.slice(0, 300) : null],
  ).catch(() => undefined);
}

export function uuidOuNull(valor: string | null | undefined): string | null {
  return valor && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valor) ? valor : null;
}
