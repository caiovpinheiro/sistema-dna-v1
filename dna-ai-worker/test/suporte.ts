import http from "node:http";
import net from "node:net";
import { randomBytes, randomUUID } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { buildWorker, type OpcoesWorker, type Worker } from "../src/app.js";
import { assinar } from "../src/assinatura.js";
import { lerConfig, type WorkerConfig } from "../src/config.js";
import { lerSse } from "../src/openai.js";

export const SEGREDO = "segredo-do-worker-segredo-do-worker-0123456789";
export const CHAVE_OPENAI = "sk-teste-local";
export const TOKEN_MCP = "token-mcp-do-usuario-0123456789";

export async function portaLivre(): Promise<number> {
  return new Promise((ok, falha) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => ok(p)); });
    s.on("error", falha);
  });
}

const lerCorpo = (req: http.IncomingMessage) => new Promise<string>((ok, falha) => {
  const partes: Buffer[] = [];
  req.on("data", (c) => partes.push(c));
  req.on("end", () => ok(Buffer.concat(partes).toString("utf8")));
  req.on("error", falha);
});

const escutar = (srv: http.Server) => new Promise<number>((ok) => srv.listen(0, "127.0.0.1", () => ok((srv.address() as net.AddressInfo).port)));
const fecharServidor = (srv: http.Server) => new Promise<void>((ok) => { srv.closeAllConnections(); srv.close(() => ok()); });

// ---------------------------------------------------------------------------------------------
// OpenAI falsa (Responses API com stream SSE). O cenário é escolhido pelo campo `model`.
// ---------------------------------------------------------------------------------------------
export type OpenAIFalsa = {
  url: string;
  requisicoes: Array<{ headers: http.IncomingHttpHeaders; corpo: any }>;
  /** Quantas respostas de stream foram fechadas pelo cliente antes do fim. */
  fechadasPeloCliente: number;
  /** Próximas N requisições respondem 429. */
  falhar429: number;
  fechar(): Promise<void>;
};

const msgItem = (texto: string) => ({ type: "message", id: `msg_${randomUUID()}`, role: "assistant", status: "completed", content: [{ type: "output_text", text: texto, annotations: [] }] });

function escreverSse(res: http.ServerResponse, eventos: Array<Record<string, unknown>>, terminar = true) {
  if (!res.headersSent) res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  for (const e of eventos) res.write(`event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`);
  if (terminar) res.end();
}

function eventosTexto(partes: string[], uso = { input_tokens: 10, output_tokens: 5 }, tipoFinal = "response.completed") {
  const item = msgItem(partes.join(""));
  return [
    { type: "response.created", response: { id: "resp_1", status: "in_progress" } },
    ...partes.map((delta) => ({ type: "response.output_text.delta", item_id: item.id, output_index: 0, content_index: 0, delta })),
    { type: "response.output_item.done", output_index: 0, item },
    { type: tipoFinal, response: { id: "resp_1", status: tipoFinal === "response.completed" ? "completed" : "incomplete", output: [item], usage: { ...uso, total_tokens: uso.input_tokens + uso.output_tokens }, ...(tipoFinal === "response.incomplete" ? { incomplete_details: { reason: "max_output_tokens" } } : {}) } },
  ];
}

function eventosChamadas(chamadas: Array<{ call_id: string; name: string; arguments: string }>, comReasoning = true) {
  const itens: Array<Record<string, unknown>> = [];
  if (comReasoning) itens.push({ type: "reasoning", id: `rs_${randomUUID()}`, summary: [], encrypted_content: "conteudo-criptografado" });
  for (const c of chamadas) itens.push({ type: "function_call", id: `fc_${randomUUID()}`, status: "completed", ...c });
  return [
    { type: "response.created", response: { id: "resp_2", status: "in_progress" } },
    ...itens.map((item, i) => ({ type: "response.output_item.done", output_index: i, item })),
    { type: "response.completed", response: { id: "resp_2", status: "completed", output: itens, usage: { input_tokens: 20, output_tokens: 7, total_tokens: 27 } } },
  ];
}

const ferramentaQueTermina = (corpo: any, sufixo: string) => (corpo.tools ?? []).find((t: any) => String(t.name).endsWith(sufixo))?.name ?? "inexistente";

export async function subirOpenAIFalsa(): Promise<OpenAIFalsa> {
  const estado: OpenAIFalsa = { url: "", requisicoes: [], fechadasPeloCliente: 0, falhar429: 0, fechar: async () => undefined };
  let seq = 0;
  const srv = http.createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/v1/responses") { res.writeHead(404).end(); return; }
    const corpo = JSON.parse(await lerCorpo(req));
    estado.requisicoes.push({ headers: req.headers, corpo });
    if (req.headers.authorization !== `Bearer ${CHAVE_OPENAI}`) { res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: "invalid_api_key" } })); return; }
    if (estado.falhar429 > 0) {
      estado.falhar429--;
      res.writeHead(429, { "content-type": "application/json", "retry-after": "0" }).end(JSON.stringify({ error: { code: "rate_limit_exceeded", message: "devagar" } }));
      return;
    }
    const temSaidaFerramenta = (corpo.input ?? []).some((i: any) => i?.type === "function_call_output");
    switch (corpo.model) {
      case "m-texto":
        return escreverSse(res, eventosTexto(["Olá, ", "Ana", "!"]));
      case "m-incompleto":
        return escreverSse(res, eventosTexto(["Resposta ", "cortada"], { input_tokens: 3, output_tokens: 16 }, "response.incomplete"));
      case "m-include":
        if (corpo.include) {
          res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "Unsupported parameter: 'include' reasoning.encrypted_content", code: "unsupported_parameter" } }));
          return;
        }
        return escreverSse(res, eventosTexto(["Sem include."]));
      case "m-ferramenta":
        if (!temSaidaFerramenta) return escreverSse(res, eventosChamadas([{ call_id: "call_1", name: ferramentaQueTermina(corpo, "__buscar_vagas"), arguments: "{\"termo\":\"dev\"}" }]));
        return escreverSse(res, eventosTexto(["Encontrei ", "2 vagas."], { input_tokens: 30, output_tokens: 8 }));
      case "m-limite":
        if (corpo.tool_choice === "none") return escreverSse(res, eventosTexto(["Resumo final."]));
        seq += 2;
        return escreverSse(res, eventosChamadas([
          { call_id: `call_${seq - 1}`, name: ferramentaQueTermina(corpo, "__buscar_vagas"), arguments: `{"termo":"t${seq - 1}"}` },
          { call_id: `call_${seq}`, name: ferramentaQueTermina(corpo, "__buscar_vagas"), arguments: `{"termo":"t${seq}"}` },
        ], false));
      case "m-infinito": {
        res.on("close", () => { if (!res.writableEnded) estado.fechadasPeloCliente++; });
        escreverSse(res, [{ type: "response.created", response: { id: "resp_3" } }, { type: "response.output_text.delta", delta: "Começando..." }], false);
        const t = setInterval(() => { if (!res.destroyed) res.write(": ainda aqui\n\n"); }, 100);
        res.on("close", () => clearInterval(t));
        return;
      }
      default:
        res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: "model_not_found" } }));
    }
  });
  const porta = await escutar(srv);
  estado.url = `http://127.0.0.1:${porta}/v1`;
  estado.fechar = () => fecharServidor(srv);
  return estado;
}

// ---------------------------------------------------------------------------------------------
// Servidor MCP falso (SDK, Streamable HTTP sem sessão), exige Bearer.
// ---------------------------------------------------------------------------------------------
export type McpFalso = { url: string; chamadas: Array<{ nome: string; args: any }>; recusas401: number; fechar(): Promise<void> };

export async function subirMcpFalso(token = TOKEN_MCP): Promise<McpFalso> {
  const estado: McpFalso = { url: "", chamadas: [], recusas401: 0, fechar: async () => undefined };
  const srv = http.createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) {
      estado.recusas401++;
      res.writeHead(401, { "content-type": "application/json", "www-authenticate": "Bearer" }).end(JSON.stringify({ error: { code: "TOKEN_AUSENTE" } }));
      return;
    }
    if (req.method !== "POST") { res.writeHead(405, { allow: "POST" }).end(); return; }
    const mensagem = JSON.parse(await lerCorpo(req));
    const server = new Server({ name: "mcp-falso", version: "1.0.0" }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        { name: "buscar_vagas", description: "Busca vagas abertas.", inputSchema: { type: "object", properties: { termo: { type: "string", pattern: "^[a-z0-9]+$" } }, required: ["termo"] } },
        { name: "buscar_conhecimento", description: "Busca artigos da base de conhecimento.", inputSchema: { type: "object", properties: { consulta: { type: "string" } } } },
      ],
    }));
    server.setRequestHandler(CallToolRequestSchema, async (r) => {
      const args = r.params.arguments ?? {};
      estado.chamadas.push({ nome: r.params.name, args });
      if (r.params.name === "buscar_vagas") return { content: [{ type: "text", text: `2 vagas para ${String((args as any).termo)}` }] };
      return { content: [{ type: "text", text: "Artigo: Política de férias (KB-12)" }] };
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => { void transport.close().catch(() => undefined); void server.close().catch(() => undefined); });
    await server.connect(transport);
    await transport.handleRequest(req, res, mensagem);
  });
  const porta = await escutar(srv);
  estado.url = `http://127.0.0.1:${porta}/mcp`;
  estado.fechar = () => fecharServidor(srv);
  return estado;
}

// ---------------------------------------------------------------------------------------------
// Worker real + cliente assinado
// ---------------------------------------------------------------------------------------------
export type WorkerTeste = { worker: Worker; cfg: WorkerConfig; base: string; parar(): Promise<void> };

export async function subirWorker(env: Record<string, string | undefined> = {}, opcoes: OpcoesWorker = {}): Promise<WorkerTeste> {
  const cfg = lerConfig({ PORT: "0", HOST: "127.0.0.1", LOG_LEVEL: "silent", DNA_AI_WORKER_SECRET: SEGREDO, OPENAI_API_KEY: CHAVE_OPENAI, ...env } as NodeJS.ProcessEnv);
  const worker = await buildWorker(cfg, { backoffBaseMs: 10, ...opcoes });
  await worker.app.listen({ port: 0, host: "127.0.0.1" });
  const porta = (worker.app.server.address() as net.AddressInfo).port;
  return { worker, cfg, base: `http://127.0.0.1:${porta}`, parar: async () => { const p = worker.app.close(); worker.app.server.closeAllConnections(); await p; } };
}

export function corpoBase(extra: Record<string, unknown> = {}) {
  return {
    requisicao_id: randomUUID(),
    usuario: { id: randomUUID(), primeiro_nome: "Ana" },
    modelo: "m-texto",
    instrucoes: "Você é o assistente da DNA Work.",
    historico: [{ papel: "user", conteudo: "Oi!" }],
    limites: { max_tokens_saida: 500, max_chamadas_ferramentas: 8, max_rodadas: 6, timeout_geracao_ms: 20_000, timeout_ferramenta_ms: 5_000 },
    integracoes: [],
    ...extra,
  };
}

export function cabecalhos(corpo: string, opcoes: { ts?: number; nonce?: string; segredo?: string } = {}) {
  const ts = String(opcoes.ts ?? Math.floor(Date.now() / 1000));
  const nonce = opcoes.nonce ?? randomBytes(16).toString("base64url");
  return {
    "content-type": "application/json",
    "x-dna-ai-timestamp": ts,
    "x-dna-ai-nonce": nonce,
    "x-dna-ai-signature": assinar(opcoes.segredo ?? SEGREDO, ts, nonce, corpo),
  };
}

export async function enviar(base: string, corpo: unknown, opcoes: { headers?: Record<string, string>; signal?: AbortSignal; ts?: number; nonce?: string; segredo?: string } = {}) {
  const texto = JSON.stringify(corpo);
  return fetch(`${base}/v1/responder`, { method: "POST", headers: { ...cabecalhos(texto, opcoes), ...(opcoes.headers ?? {}) }, body: texto, signal: opcoes.signal });
}

export type Evento = { event: string; data: any };

/** Lê o stream inteiro do worker. */
export async function eventos(res: Response): Promise<Evento[]> {
  const lista: Evento[] = [];
  for await (const e of lerSse(res.body!)) lista.push({ event: e.event ?? "message", data: JSON.parse(e.data) });
  return lista;
}

/** Iterador para ler eventos um a um (testes de aborto). */
export function iterarEventos(res: Response): AsyncGenerator<{ event?: string; data: string }> {
  return lerSse(res.body!);
}

export async function aguardar(condicao: () => boolean | Promise<boolean>, ms = 5_000, passo = 25): Promise<void> {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    if (await condicao()) return;
    await new Promise((r) => setTimeout(r, passo));
  }
  throw new Error("condição não atingida a tempo");
}

export const texto = (evs: Evento[]) => evs.filter((e) => e.event === "texto").map((e) => e.data.delta).join("");
