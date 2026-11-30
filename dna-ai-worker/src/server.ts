import { buildWorker } from "./app.js";
import { lerConfig, type WorkerConfig } from "./config.js";

let cfg: WorkerConfig;
try {
  cfg = lerConfig();
} catch (e) {
  // Configuração inválida: sai com erro claro (não há como funcionar pela metade).
  console.error(JSON.stringify({ level: "fatal", msg: (e as Error).message }));
  process.exit(1);
}

const { app, estado } = await buildWorker(cfg);
await app.listen({ port: cfg.port, host: cfg.host });
app.log.info({ porta: cfg.port, openai: Boolean(estado.openai), maxConcorrencia: cfg.maxConcorrencia }, "dna-ai-worker no ar");
if (!estado.openai) app.log.warn("OPENAI_API_KEY ausente: /ready fica 503 e /v1/responder responde OPENAI_NAO_CONFIGURADA");

let encerrando = false;
async function encerrar(sinal: string) {
  if (encerrando) return;
  encerrando = true;
  app.log.info({ sinal, ativos: estado.limitador.ativos }, "encerrando");
  estado.encerrando = true; // /ready passa a 503 e novas gerações são recusadas
  const forcar = setTimeout(() => { app.log.error({ ativos: estado.limitador.ativos }, "tempo de encerramento esgotado; forçando"); process.exit(1); }, cfg.shutdownTimeoutMs);
  forcar.unref();
  // Quando não houver mais streams ativos, derruba também as conexões keep-alive ociosas (não espera o timeout do cliente).
  const vigia = setInterval(() => { if (estado.limitador.ativos === 0) app.server.closeAllConnections(); }, 200);
  vigia.unref();
  try {
    await app.close(); // para de aceitar conexões e espera os streams em andamento terminarem
    process.exit(0);
  } catch (e) {
    app.log.error({ mensagem: (e as Error).message }, "falha ao encerrar");
    process.exit(1);
  }
}
process.on("SIGTERM", () => void encerrar("SIGTERM"));
process.on("SIGINT", () => void encerrar("SIGINT"));
// Falha numa promessa isolada não derruba o worker (evita reinício em laço); só é registrada.
process.on("unhandledRejection", (motivo) => app.log.error({ mensagem: motivo instanceof Error ? motivo.message : String(motivo) }, "promessa rejeitada sem tratamento"));
