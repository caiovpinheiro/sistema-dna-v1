import { z } from "zod";

const schema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(3100),
  HOST: z.string().default("0.0.0.0"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  /** Segredo HMAC compartilhado SÓ com o monólito (mesmo valor dos dois lados). */
  DNA_AI_WORKER_SECRET: z.string().min(32),
  /** Opcional: sem chave o worker sobe, mas /ready diz openai=false e /v1/responder responde 503. */
  OPENAI_API_KEY: z.string().optional().transform((v) => (v ?? "").trim()),
  OPENAI_API_URL: z.string().url().default("https://api.openai.com/v1"),
  DNA_AI_MAX_CONCORRENCIA: z.coerce.number().int().min(1).max(1000).default(8),
  DNA_AI_FILA_MAX: z.coerce.number().int().min(0).max(10_000).default(16),
  DNA_AI_TIMEOUT_MAX_MS: z.coerce.number().int().min(1000).max(900_000).default(180_000),
  DNA_AI_DESCOBERTA_TIMEOUT_MS: z.coerce.number().int().min(200).max(60_000).default(8_000),
  // Até 4 imagens de 4 MB em base64 (~22 MB) mais o histórico.
  DNA_AI_MAX_BODY_BYTES: z.coerce.number().int().min(1024).max(40_000_000).default(25_000_000),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(500).max(900_000).default(30_000),
});

export type WorkerConfig = {
  port: number;
  host: string;
  logLevel: string;
  segredo: string;
  openaiKey: string;
  openaiUrl: string;
  maxConcorrencia: number;
  filaMax: number;
  timeoutMaxMs: number;
  descobertaTimeoutMs: number;
  maxBodyBytes: number;
  shutdownTimeoutMs: number;
};

/** Erros de configuração derrubam o processo no boot (configuração errada não "funciona pela metade"). */
export function lerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Variáveis de ambiente inválidas: ${[...new Set(parsed.error.issues.map((i) => i.path.join(".")))].join(", ")}`);
  }
  const e = parsed.data;
  const url = new URL(e.OPENAI_API_URL);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("OPENAI_API_URL precisa usar http(s).");
  return {
    port: e.PORT, host: e.HOST, logLevel: e.LOG_LEVEL,
    segredo: e.DNA_AI_WORKER_SECRET,
    openaiKey: e.OPENAI_API_KEY,
    openaiUrl: e.OPENAI_API_URL.replace(/\/+$/, ""),
    maxConcorrencia: e.DNA_AI_MAX_CONCORRENCIA, filaMax: e.DNA_AI_FILA_MAX,
    timeoutMaxMs: e.DNA_AI_TIMEOUT_MAX_MS, descobertaTimeoutMs: e.DNA_AI_DESCOBERTA_TIMEOUT_MS,
    maxBodyBytes: e.DNA_AI_MAX_BODY_BYTES, shutdownTimeoutMs: e.SHUTDOWN_TIMEOUT_MS,
  };
}
