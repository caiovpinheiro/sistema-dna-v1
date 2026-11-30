import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import type { CodigoFerramenta } from "./erros.js";
import type { Integracao } from "./esquema.js";
import type { FerramentaOpenAI } from "./openai.js";

export const VERSAO = "0.1.0";
export const MAX_FERRAMENTAS = 128;
export const MAX_SAIDA_FERRAMENTA = 30_000;
const VARIAVEL_PERMITIDA = /^DNA_AI_MCP_[A-Z0-9_]{1,60}$/;
const MAX_PAGINAS = 10;
const PERMISSAO = /negad|permiss|proibid|n[ãa]o autorizad|forbidden|unauthori[sz]ed|access denied|indispon[ií]vel para este usu/i;

export type FerramentaMcp = { name: string; description?: string; inputSchema?: unknown };

export type Conexao = { integracao: Integracao; client: Client; ferramentas: FerramentaMcp[] };

/** Falha com código do contrato (mensagem genérica, sem detalhes internos nem segredos). */
export class FalhaMcp extends Error {
  constructor(readonly codigo: CodigoFerramenta, mensagem: string) { super(mensagem); this.name = "FalhaMcp"; }
}

/** Monta o cabeçalho Authorization conforme o tipo de autenticação da integração. */
export function cabecalhosDe(integ: Integracao, env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const a = integ.autenticacao;
  if (a.tipo === "nenhuma") return {};
  if (a.tipo === "bearer") return { authorization: `Bearer ${a.token}` };
  // tipo "ambiente": só variáveis do próprio worker com o prefixo reservado (nunca OPENAI_API_KEY, segredos etc.).
  if (!VARIAVEL_PERMITIDA.test(a.variavel)) throw new FalhaMcp("INDISPONIVEL", "Variável de credencial não permitida para integrações.");
  const valor = (env[a.variavel] ?? "").trim();
  if (!valor || !/^[\x21-\x7E]{1,4096}$/.test(valor)) throw new FalhaMcp("INDISPONIVEL", "Credencial da integração não configurada no worker.");
  return { authorization: `Bearer ${valor}` };
}

/** Classifica erros do SDK/transporte nos códigos do contrato. */
export function classificar(e: unknown, timeoutEstourou = false): FalhaMcp {
  if (e instanceof FalhaMcp) return e;
  const nome = (e as Error)?.name;
  if (timeoutEstourou || nome === "TimeoutError" || (e instanceof McpError && e.code === ErrorCode.RequestTimeout)) {
    return new FalhaMcp("TIMEOUT", "A integração não respondeu a tempo.");
  }
  if (e instanceof UnauthorizedError) return new FalhaMcp("NEGADO", "Acesso negado pela integração.");
  if (e instanceof StreamableHTTPError) {
    if (e.code === 401 || e.code === 403) return new FalhaMcp("NEGADO", "Acesso negado pela integração.");
    return new FalhaMcp("INDISPONIVEL", "A integração não respondeu corretamente.");
  }
  if (e instanceof McpError) {
    if (PERMISSAO.test(e.message)) return new FalhaMcp("NEGADO", "Acesso negado pela integração.");
    if (e.code === ErrorCode.InvalidParams) return new FalhaMcp("INVALIDO", "Parâmetros inválidos para a ferramenta.");
    return new FalhaMcp("INDISPONIVEL", "A integração não respondeu corretamente.");
  }
  return new FalhaMcp("INDISPONIVEL", "Não foi possível conectar à integração.");
}

/** Conecta como cliente MCP (Streamable HTTP) e lista as ferramentas, tudo dentro do prazo. */
export async function conectar(integ: Integracao, sinal: AbortSignal, timeoutMs: number, env: NodeJS.ProcessEnv = process.env): Promise<Conexao> {
  const headers = cabecalhosDe(integ, env);
  const prazo = AbortSignal.timeout(timeoutMs);
  const sinalTotal = AbortSignal.any([sinal, prazo]);
  const client = new Client({ name: "dna-ai-worker", version: VERSAO }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(new URL(integ.url), { requestInit: { headers } });
  // Prazo único para conectar + listar: se estourar, fecha o transporte (aborta o fetch pendente).
  const fechar = () => { void client.close().catch(() => undefined); };
  sinalTotal.addEventListener("abort", fechar, { once: true });
  try {
    await client.connect(transport, { signal: sinalTotal, timeout: timeoutMs });
    const ferramentas: FerramentaMcp[] = [];
    let cursor: string | undefined;
    for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
      const r = await client.listTools(cursor ? { cursor } : undefined, { signal: sinalTotal, timeout: timeoutMs });
      ferramentas.push(...(r.tools as FerramentaMcp[]));
      cursor = r.nextCursor;
      if (!cursor || ferramentas.length >= MAX_FERRAMENTAS) break;
    }
    sinalTotal.removeEventListener("abort", fechar);
    return { integracao: integ, client, ferramentas };
  } catch (e) {
    sinalTotal.removeEventListener("abort", fechar);
    fechar();
    if (sinal.aborted) throw sinal.reason;
    throw classificar(e, prazo.aborted);
  }
}

export type AlvoFerramenta = { conexao: Conexao; nomeMcp: string };

/** Nome de função aceito pela OpenAI: ^[a-zA-Z0-9_-]{1,64}$. */
function sanitizar(nome: string): string {
  const limpo = nome.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
  return limpo || "ferramenta";
}

/** Remove `pattern` (regex nem sempre portável para o validador da OpenAI) e `$schema`, preservando o resto. */
export function limparSchema(no: unknown, raiz = true): Record<string, unknown> {
  if (!no || typeof no !== "object" || Array.isArray(no)) return raiz ? { type: "object", properties: {} } : {};
  const saida: Record<string, unknown> = {};
  for (const [chave, valor] of Object.entries(no as Record<string, unknown>)) {
    if (chave === "pattern" && typeof valor === "string") continue;
    if (chave === "$schema") continue;
    if ((chave === "properties" || chave === "patternProperties" || chave === "$defs" || chave === "definitions") && valor && typeof valor === "object" && !Array.isArray(valor)) {
      saida[chave] = Object.fromEntries(Object.entries(valor as Record<string, unknown>).map(([k, v]) => [k, limparSchema(v, false)]));
    } else if ((chave === "anyOf" || chave === "oneOf" || chave === "allOf" || chave === "prefixItems") && Array.isArray(valor)) {
      saida[chave] = valor.map((v) => limparSchema(v, false));
    } else if ((chave === "items" || chave === "additionalProperties" || chave === "not" || chave === "contains") && valor && typeof valor === "object") {
      saida[chave] = Array.isArray(valor) ? valor.map((v) => limparSchema(v, false)) : limparSchema(valor, false);
    } else {
      saida[chave] = valor;
    }
  }
  if (raiz) {
    saida.type = "object";
    if (!saida.properties || typeof saida.properties !== "object") saida.properties = {};
  }
  return saida;
}

/** Converte as ferramentas MCP em funções da Responses API, com nomes `<prefixo>__<ferramenta>` únicos. */
export function montarFerramentas(conexoes: Conexao[]): { ferramentas: FerramentaOpenAI[]; mapa: Map<string, AlvoFerramenta>; descartadas: number } {
  const ferramentas: FerramentaOpenAI[] = [];
  const mapa = new Map<string, AlvoFerramenta>();
  let descartadas = 0;
  for (const conexao of conexoes) {
    for (const f of conexao.ferramentas) {
      if (typeof f?.name !== "string" || !f.name) continue;
      if (ferramentas.length >= MAX_FERRAMENTAS) { descartadas++; continue; }
      let nome = sanitizar(`${conexao.integracao.prefixo}__${f.name}`);
      for (let n = 2; mapa.has(nome); n++) nome = `${nome.slice(0, 64 - String(n).length - 1)}_${n}`;
      mapa.set(nome, { conexao, nomeMcp: f.name });
      ferramentas.push({
        type: "function",
        name: nome,
        ...(typeof f.description === "string" && f.description ? { description: f.description.slice(0, 4000) } : {}),
        parameters: limparSchema(f.inputSchema),
        strict: false,
      });
    }
  }
  return { ferramentas, mapa, descartadas };
}

/** Texto entregue ao modelo a partir do resultado MCP (só conteúdo textual, truncado). */
export function textoDoResultado(r: { content?: unknown; structuredContent?: unknown; isError?: boolean }): string {
  const partes: string[] = [];
  for (const c of Array.isArray(r.content) ? r.content : []) {
    if (c?.type === "text" && typeof c.text === "string") partes.push(c.text);
    else if (c?.type === "resource" && typeof c.resource?.text === "string") partes.push(c.resource.text);
    else if (c?.type === "resource_link" && typeof c.uri === "string") partes.push(`[recurso: ${c.name ?? ""} ${c.uri}]`);
    else partes.push("[conteúdo não textual omitido]");
  }
  let texto = partes.join("\n");
  if (!texto && r.structuredContent !== undefined) texto = JSON.stringify(r.structuredContent);
  if (!texto) texto = r.isError ? "A ferramenta retornou um erro sem detalhes." : "(sem conteúdo)";
  if (r.isError) texto = `ERRO DA FERRAMENTA: ${texto}`;
  if (texto.length > MAX_SAIDA_FERRAMENTA) texto = `${texto.slice(0, MAX_SAIDA_FERRAMENTA)}\n[resultado truncado]`;
  return texto;
}

/** Executa uma ferramenta MCP com prazo próprio. Lança FalhaMcp classificada. */
export type ResultadoMcp = { content?: unknown; structuredContent?: unknown; isError?: boolean };

export async function executar(alvo: AlvoFerramenta, args: Record<string, unknown>, sinal: AbortSignal, timeoutMs: number): Promise<ResultadoMcp> {
  const prazo = AbortSignal.timeout(timeoutMs);
  const sinalTotal = AbortSignal.any([sinal, prazo]);
  try {
    const r = await alvo.conexao.client.callTool({ name: alvo.nomeMcp, arguments: args }, undefined, { signal: sinalTotal, timeout: timeoutMs }) as Record<string, unknown>;
    // Formato antigo do protocolo (toolResult) vira conteúdo textual.
    if (!("content" in r) && "toolResult" in r) return { content: [{ type: "text", text: JSON.stringify(r.toolResult) }] };
    return r as ResultadoMcp;
  } catch (e) {
    if (sinal.aborted) throw sinal.reason;
    throw classificar(e, prazo.aborted);
  }
}
