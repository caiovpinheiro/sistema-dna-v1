import { createHash, createHmac, randomBytes } from "node:crypto";

/** Corpo enviado ao dna-ai-worker (docs/dna-ai/contrato.md, seção 1). */
export type PedidoWorker = {
  requisicao_id: string;
  usuario: { id: string; primeiro_nome: string };
  modelo: string;
  instrucoes: string;
  historico: Array<{ papel: "user" | "assistant"; conteudo: string; imagens?: Array<{ mime: string; base64: string }> }>;
  limites: { max_tokens_saida: number; max_chamadas_ferramentas: number; max_rodadas: number; timeout_geracao_ms: number; timeout_ferramenta_ms: number };
  integracoes: Array<{
    id: string; nome: string; prefixo: string; url: string;
    autenticacao: { tipo: "bearer"; token: string } | { tipo: "ambiente"; variavel: string } | { tipo: "nenhuma" };
  }>;
};

export type EventoWorker = { evento: string; dados: Record<string, unknown> };

export class WorkerIndisponivel extends Error {
  constructor(public readonly codigo: "DNA_AI_INDISPONIVEL" | "OCUPADO" | "OPENAI_NAO_CONFIGURADA" | "ASSINATURA_INVALIDA" | "REQUISICAO_INVALIDA", mensagem: string, public readonly retryAfter?: string) {
    super(mensagem);
  }
}

/** Assinatura HMAC do contrato: "v1\n" + timestamp + "\n" + nonce + "\n" + sha256hex(corpo). */
export function assinarPedido(segredo: string, corpo: string, timestamp = Math.floor(Date.now() / 1000), nonce = randomBytes(18).toString("base64url")) {
  const hash = createHash("sha256").update(corpo).digest("hex");
  const assinatura = createHmac("sha256", segredo).update(`v1\n${timestamp}\n${nonce}\n${hash}`).digest("base64url");
  return { "x-dna-ai-timestamp": String(timestamp), "x-dna-ai-nonce": nonce, "x-dna-ai-signature": assinatura };
}

/** Lê um corpo text/event-stream e devolve os eventos já com o JSON interpretado. */
export async function* lerEventos(corpo: ReadableStream<Uint8Array>): AsyncGenerator<EventoWorker> {
  const leitor = corpo.getReader();
  const decodificador = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await leitor.read();
      if (done) break;
      buffer += decodificador.decode(value, { stream: true });
      let fim: number;
      while ((fim = buffer.search(/\r?\n\r?\n/)) >= 0) {
        const bloco = buffer.slice(0, fim);
        buffer = buffer.slice(fim).replace(/^\r?\n\r?\n/, "");
        let evento = "message";
        const dados: string[] = [];
        for (const linha of bloco.split(/\r?\n/)) {
          if (linha.startsWith("event:")) evento = linha.slice(6).trim();
          else if (linha.startsWith("data:")) dados.push(linha.slice(5).replace(/^ /, ""));
        }
        if (!dados.length) continue;
        try { yield { evento, dados: JSON.parse(dados.join("\n")) as Record<string, unknown> }; } catch { /* bloco inválido: ignora */ }
      }
    }
  } finally {
    leitor.releaseLock();
  }
}

/** Abre o stream de uma resposta no worker. Erros antes do stream viram WorkerIndisponivel. */
export async function pedirResposta(url: string, segredo: string, pedido: PedidoWorker, sinal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  const corpo = JSON.stringify(pedido);
  let resposta: Response;
  try {
    resposta = await fetch(`${url.replace(/\/+$/, "")}/v1/responder`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream", ...assinarPedido(segredo, corpo) },
      body: corpo,
      signal: sinal,
    });
  } catch (erro) {
    if (sinal.aborted) throw erro;
    throw new WorkerIndisponivel("DNA_AI_INDISPONIVEL", "O DNA AI está indisponível no momento. Tente de novo em instantes.");
  }
  const tipo = resposta.headers.get("content-type") ?? "";
  if (resposta.ok && tipo.includes("text/event-stream") && resposta.body) return resposta.body;
  let codigo = "";
  try { codigo = String(((await resposta.json()) as { error?: { code?: string } }).error?.code ?? ""); } catch { /* sem JSON */ }
  if (codigo === "OCUPADO") throw new WorkerIndisponivel("OCUPADO", "O DNA AI está com muitos pedidos agora. Tente de novo em alguns segundos.", resposta.headers.get("retry-after") ?? "5");
  if (codigo === "OPENAI_NAO_CONFIGURADA") throw new WorkerIndisponivel("OPENAI_NAO_CONFIGURADA", "O DNA AI ainda não está configurado (chave da OpenAI ausente no worker).");
  if (resposta.status === 401) throw new WorkerIndisponivel("ASSINATURA_INVALIDA", "O DNA AI recusou a identidade do painel (segredo divergente entre os serviços).");
  if (resposta.status === 400) throw new WorkerIndisponivel("REQUISICAO_INVALIDA", "O DNA AI recusou o pedido.");
  throw new WorkerIndisponivel("DNA_AI_INDISPONIVEL", "O DNA AI está indisponível no momento. Tente de novo em instantes.");
}

/** Prontidão do worker para a aba de status (nunca lança). */
export async function estadoWorker(url: string): Promise<{ ok: boolean; latencia_ms: number | null; detalhe: Record<string, unknown> | null; erro: string | null }> {
  if (!url) return { ok: false, latencia_ms: null, detalhe: null, erro: "DNA_AI_WORKER_URL não configurada." };
  const inicio = Date.now();
  try {
    const r = await fetch(`${url.replace(/\/+$/, "")}/ready`, { signal: AbortSignal.timeout(3000) });
    const detalhe = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    return { ok: r.ok && detalhe?.pronto === true, latencia_ms: Date.now() - inicio, detalhe, erro: r.ok ? null : `HTTP ${r.status}` };
  } catch (erro) {
    return { ok: false, latencia_ms: null, detalhe: null, erro: (erro as Error).name === "TimeoutError" ? "Sem resposta em 3 s." : "Não foi possível conectar." };
  }
}
