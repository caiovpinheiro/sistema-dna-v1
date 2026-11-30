import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import { VerificadorAssinatura } from "./assinatura.js";
import type { WorkerConfig } from "./config.js";
import { ClienteDesconectou, ErroGeracao, MENSAGENS } from "./erros.js";
import { corpoSchema } from "./esquema.js";
import { Limitador } from "./limitador.js";
import { ClienteOpenAI } from "./openai.js";
import { responder, type Uso } from "./orquestrador.js";

export type Estado = { encerrando: boolean; limitador: Limitador; openai: ClienteOpenAI | null };
export type Worker = { app: FastifyInstance; estado: Estado };

export type OpcoesWorker = {
  logStream?: { write(linha: string): void };
  /** Base do backoff das retentativas da OpenAI (testes usam valores pequenos). */
  backoffBaseMs?: number;
  /** Quanto uma requisição espera na fila por uma vaga (padrão 10 s). */
  esperaFilaMs?: number;
  agora?: () => number;
};

const KEEPALIVE_MS = 15_000;

const erroJson = (reply: FastifyReply, status: number, code: string, message: string, headers: Record<string, string> = {}) => {
  for (const [k, v] of Object.entries(headers)) void reply.header(k, v);
  return reply.code(status).send({ error: { code, message } });
};

export async function buildWorker(cfg: WorkerConfig, opcoes: OpcoesWorker = {}): Promise<Worker> {
  const app = Fastify({
    logger: cfg.logLevel === "silent" ? false : {
      level: cfg.logLevel,
      ...(opcoes.logStream ? { stream: opcoes.logStream } : {}),
      redact: ["req.headers.authorization", "req.headers.cookie", "req.headers[\"x-dna-ai-signature\"]", "headers.authorization"],
      serializers: { req: (req) => ({ method: req.method, url: String(req.url ?? "").split("?")[0], ip: req.ip }) },
    },
    bodyLimit: cfg.maxBodyBytes,
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    requestTimeout: 30_000,
    forceCloseConnections: "idle",
  }) as unknown as FastifyInstance;

  const estado: Estado = {
    encerrando: false,
    limitador: new Limitador(cfg.maxConcorrencia, cfg.filaMax, opcoes.esperaFilaMs ?? 10_000),
    openai: cfg.openaiKey ? new ClienteOpenAI(cfg.openaiUrl, cfg.openaiKey, opcoes.backoffBaseMs) : null,
  };
  const verificador = new VerificadorAssinatura(cfg.segredo, opcoes.agora);

  // O corpo chega como Buffer: a assinatura é calculada sobre os bytes exatos.
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (_r, body, done) => done(null, body));
  app.addHook("onRequest", async (_request, reply) => { void reply.header("cache-control", "no-store").header("x-content-type-options", "nosniff"); });

  app.get("/health", async () => ({ status: "ok" }));
  app.get("/ready", async (_request, reply) => {
    const openai = Boolean(estado.openai);
    const pronto = openai && !estado.encerrando;
    return reply.code(pronto ? 200 : 503).send({ pronto, openai, ativos: estado.limitador.ativos, maxConcorrencia: estado.limitador.max });
  });

  app.post("/v1/responder", async (request, reply) => {
    const bruto = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    const v = verificador.verificar(request.headers as Record<string, unknown>, bruto);
    if (!v.ok) {
      request.log.warn({ motivo: v.motivo }, "assinatura recusada");
      return erroJson(reply, 401, "ASSINATURA_INVALIDA", "Assinatura inválida.");
    }
    let json: unknown;
    try { json = JSON.parse(bruto.toString("utf8")); } catch { return erroJson(reply, 400, "REQUISICAO_INVALIDA", "Corpo não é JSON válido."); }
    const parsed = corpoSchema.safeParse(json);
    if (!parsed.success) {
      const campos = [...new Set(parsed.error.issues.map((i) => i.path.join(".")))].slice(0, 10);
      return erroJson(reply, 400, "REQUISICAO_INVALIDA", `Campos inválidos: ${campos.join(", ")}`);
    }
    const corpo = parsed.data;
    const log = request.log.child({ requisicao_id: corpo.requisicao_id, usuario_id: corpo.usuario.id });
    if (!estado.openai) return erroJson(reply, 503, "OPENAI_NAO_CONFIGURADA", "OPENAI_API_KEY não configurada no worker.");
    if (estado.encerrando) return erroJson(reply, 503, "OCUPADO", "Worker em encerramento.", { "retry-after": "5" });

    // Cancelamento: o monólito fecha a conexão. Usamos o "close" da resposta (o do request dispara ao terminar de ler o corpo).
    const controle = new AbortController();
    const res = reply.raw;
    res.on("close", () => { if (!res.writableEnded) controle.abort(new ClienteDesconectou()); });

    const obteve = await estado.limitador.adquirir(controle.signal);
    if (!obteve) {
      log.warn({ ativos: estado.limitador.ativos }, "concorrência esgotada");
      return erroJson(reply, 503, "OCUPADO", "Muitas gerações simultâneas. Tente novamente em instantes.", { "retry-after": "5" });
    }

    const inicio = Date.now();
    const timeoutMs = Math.min(corpo.limites.timeout_geracao_ms, cfg.timeoutMaxMs);
    const timer = setTimeout(() => controle.abort(new ErroGeracao("TIMEOUT")), timeoutMs);
    const uso: Uso = { tokens_entrada: 0, tokens_saida: 0, chamadas_ferramentas: 0, rodadas: 0 };

    reply.hijack();
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no",
      "x-content-type-options": "nosniff",
    });
    res.flushHeaders?.();
    const emitir = (evento: string, dados: unknown) => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`);
    };
    // Comentário SSE periódico: mantém proxies e o monólito sabendo que a conexão está viva.
    const keepalive = setInterval(() => { if (!res.writableEnded && !res.destroyed) res.write(": ping\n\n"); }, KEEPALIVE_MS);
    keepalive.unref();

    log.info({ modelo: corpo.modelo, mensagens: corpo.historico.length, integracoes: corpo.integracoes.length }, "geração iniciada");
    try {
      const motivo = await responder({ corpo, openai: estado.openai, emitir, sinal: controle.signal, log, descobertaTimeoutMs: cfg.descobertaTimeoutMs, uso });
      emitir("uso", uso);
      emitir("fim", { motivo });
      log.info({ motivo, ...uso, duracao_ms: Date.now() - inicio }, "geração concluída");
    } catch (e) {
      const razao = controle.signal.aborted ? controle.signal.reason : e;
      if (razao instanceof ClienteDesconectou) {
        log.info({ ...uso, duracao_ms: Date.now() - inicio }, "cliente desconectou; geração abortada");
      } else {
        const erro = razao instanceof ErroGeracao ? razao : new ErroGeracao("INTERNO", MENSAGENS.INTERNO, (razao as Error)?.message);
        if (!(razao instanceof ErroGeracao)) log.error({ mensagem: (razao as Error)?.message }, "falha inesperada na geração");
        log.warn({ codigo: erro.codigo, detalhe: erro.detalhe, ...uso, duracao_ms: Date.now() - inicio }, "geração terminou com erro");
        if (uso.tokens_entrada || uso.tokens_saida || uso.chamadas_ferramentas) emitir("uso", uso);
        emitir("erro", { codigo: erro.codigo, mensagem: erro.message });
      }
    } finally {
      clearTimeout(timer);
      clearInterval(keepalive);
      // Garante que nada mais fica rodando (fetch da OpenAI, chamadas MCP) após o fim do stream.
      if (!controle.signal.aborted) controle.abort(new ClienteDesconectou());
      estado.limitador.liberar();
      if (!res.writableEnded && !res.destroyed) res.end();
    }
  });

  return { app, estado };
}
