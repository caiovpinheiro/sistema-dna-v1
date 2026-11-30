import { ErroGeracao, dormir, type CodigoErro } from "./erros.js";

/** Item de saída da Responses API (mantido como veio: reasoning, function_call, message...). */
export type ItemSaida = Record<string, unknown> & { type?: string };

export type FerramentaOpenAI = { type: "function"; name: string; description?: string; parameters: Record<string, unknown>; strict: false };

export type PedidoGeracao = {
  model: string;
  instructions: string;
  input: unknown[];
  tools: FerramentaOpenAI[];
  tool_choice?: "none" | "auto";
  max_output_tokens: number;
};

export type RespostaGerada = {
  output: ItemSaida[];
  tokensEntrada: number;
  tokensSaida: number;
  incompleto: boolean;
  motivoIncompleto?: string;
};

const RETENTAVEIS = new Set([429, 500, 502, 503, 504]);
const MAX_RETENTATIVAS = 2;

class FalhaTentativa extends Error {
  constructor(readonly codigo: CodigoErro, readonly retentavel: boolean, readonly detalhe: string, readonly esperaMs?: number, readonly includeRejeitado = false) {
    super(detalhe);
  }
}

/**
 * Cliente mínimo da Responses API com streaming (fetch + parser SSE próprio; sem o pacote `openai`).
 * Nunca registra prompt, argumentos ou a chave: só códigos e contagens.
 */
export class ClienteOpenAI {
  /** Lembrado no processo: a conta/modelo não aceita `include: ["reasoning.encrypted_content"]`. */
  semInclude = false;

  constructor(private readonly url: string, private readonly chave: string, private readonly backoffBaseMs = 500) {}

  async gerar(pedido: PedidoGeracao, sinal: AbortSignal, aoTexto: (delta: string) => void): Promise<RespostaGerada> {
    let retentativas = 0;
    let tentouSemInclude = false;
    for (;;) {
      let textoEmitido = false;
      try {
        return await this.tentar(pedido, sinal, (d) => { textoEmitido = true; aoTexto(d); });
      } catch (e) {
        if (sinal.aborted) throw sinal.reason;
        if (!(e instanceof FalhaTentativa)) throw new ErroGeracao("INTERNO", undefined, (e as Error)?.message);
        if (e.includeRejeitado && !this.semInclude && !tentouSemInclude) {
          // Repete uma vez sem `include` e lembra disso para as próximas requisições.
          this.semInclude = true;
          tentouSemInclude = true;
          continue;
        }
        // Só repete antes de qualquer texto ter saído nesta rodada (senão o usuário veria texto duplicado).
        if (!e.retentavel || textoEmitido || retentativas >= MAX_RETENTATIVAS) throw new ErroGeracao(e.codigo, undefined, e.detalhe);
        const espera = e.esperaMs ?? this.backoffBaseMs * 3 ** retentativas;
        retentativas++;
        await dormir(Math.min(espera, 5_000) + Math.floor(Math.random() * 50), sinal);
      }
    }
  }

  private corpo(pedido: PedidoGeracao) {
    const temFerramentas = pedido.tools.length > 0;
    return {
      model: pedido.model,
      instructions: pedido.instructions,
      input: pedido.input,
      stream: true,
      store: false,
      max_output_tokens: pedido.max_output_tokens,
      ...(temFerramentas ? { tools: pedido.tools, parallel_tool_calls: true, ...(pedido.tool_choice ? { tool_choice: pedido.tool_choice } : {}) } : {}),
      ...(this.semInclude ? {} : { include: ["reasoning.encrypted_content"] }),
    };
  }

  private async tentar(pedido: PedidoGeracao, sinal: AbortSignal, aoTexto: (delta: string) => void): Promise<RespostaGerada> {
    let resposta: Response;
    try {
      resposta = await fetch(`${this.url}/responses`, {
        method: "POST",
        headers: { authorization: `Bearer ${this.chave}`, "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify(this.corpo(pedido)),
        signal: sinal,
      });
    } catch (e) {
      if (sinal.aborted) throw sinal.reason;
      throw new FalhaTentativa("OPENAI_INDISPONIVEL", true, `rede: ${(e as Error)?.name ?? "erro"}`);
    }

    if (!resposta.ok) {
      const texto = await resposta.text().catch(() => "");
      let codigoApi = "";
      try { codigoApi = String(JSON.parse(texto)?.error?.code ?? ""); } catch { /* corpo não-JSON */ }
      const status = resposta.status;
      if (status === 400 && !this.semInclude && /include|encrypted|reasoning/i.test(texto)) {
        throw new FalhaTentativa("INTERNO", false, "include_rejeitado", undefined, true);
      }
      if (status === 429) {
        // Cota esgotada não melhora com retentativa.
        if (codigoApi === "insufficient_quota") throw new FalhaTentativa("LIMITE_OPENAI", false, "http_429_insufficient_quota");
        throw new FalhaTentativa("LIMITE_OPENAI", true, "http_429", esperaDe(resposta.headers));
      }
      if (RETENTAVEIS.has(status)) throw new FalhaTentativa("OPENAI_INDISPONIVEL", true, `http_${status}`, esperaDe(resposta.headers));
      if (status === 401 || status === 403) throw new FalhaTentativa("OPENAI_INDISPONIVEL", false, `http_${status}`);
      throw new FalhaTentativa("INTERNO", false, `http_${status}${codigoApi ? `_${codigoApi}` : ""}`);
    }
    if (!resposta.body) throw new FalhaTentativa("OPENAI_INDISPONIVEL", true, "sem_corpo");

    const coletados: ItemSaida[] = [];
    let final: RespostaGerada | null = null;
    try {
      for await (const evento of lerSse(resposta.body)) {
        let dados: any;
        try { dados = JSON.parse(evento.data); } catch { continue; }
        const tipo = String(dados?.type ?? evento.event ?? "");
        switch (tipo) {
          case "response.output_text.delta":
            if (typeof dados.delta === "string" && dados.delta) aoTexto(dados.delta);
            break;
          case "response.output_item.done":
            if (dados.item && typeof dados.item === "object") coletados.push(dados.item);
            break;
          case "response.completed":
          case "response.incomplete": {
            const r = dados.response ?? {};
            const output = Array.isArray(r.output) && r.output.length ? r.output : coletados;
            final = {
              output,
              tokensEntrada: Number(r.usage?.input_tokens) || 0,
              tokensSaida: Number(r.usage?.output_tokens) || 0,
              incompleto: tipo === "response.incomplete",
              motivoIncompleto: r.incomplete_details?.reason ? String(r.incomplete_details.reason) : undefined,
            };
            break;
          }
          case "response.failed": {
            const err = dados.response?.error ?? {};
            throw falhaDeErroApi(String(err.code ?? ""));
          }
          case "error":
            throw falhaDeErroApi(String(dados.code ?? dados.error?.code ?? ""));
          default:
            break;
        }
        if (final) break;
      }
    } catch (e) {
      if (sinal.aborted) throw sinal.reason;
      if (e instanceof FalhaTentativa) throw e;
      throw new FalhaTentativa("OPENAI_INDISPONIVEL", true, `stream_interrompido: ${(e as Error)?.name ?? "erro"}`);
    }
    if (!final) throw new FalhaTentativa("OPENAI_INDISPONIVEL", true, "stream_sem_conclusao");
    return final;
  }
}

function falhaDeErroApi(codigo: string): FalhaTentativa {
  if (codigo === "rate_limit_exceeded") return new FalhaTentativa("LIMITE_OPENAI", true, `api_${codigo}`);
  if (codigo === "insufficient_quota") return new FalhaTentativa("LIMITE_OPENAI", false, `api_${codigo}`);
  if (codigo === "server_error" || codigo === "") return new FalhaTentativa("OPENAI_INDISPONIVEL", true, `api_${codigo || "erro"}`);
  return new FalhaTentativa("INTERNO", false, `api_${codigo}`);
}

function esperaDe(h: Headers): number | undefined {
  const ms = Number(h.get("retry-after-ms"));
  if (Number.isFinite(ms) && ms >= 0 && h.get("retry-after-ms") !== null) return ms;
  const s = Number(h.get("retry-after"));
  if (h.get("retry-after") !== null && Number.isFinite(s) && s >= 0) return s * 1000;
  return undefined;
}

/** Parser SSE mínimo (event/data, linhas CRLF ou LF, várias linhas de data). */
export async function* lerSse(corpo: ReadableStream<Uint8Array>): AsyncGenerator<{ event?: string; data: string }> {
  const decoder = new TextDecoder();
  let buffer = "";
  let evento: string | undefined;
  let dados: string[] = [];
  const reader = corpo.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let i: number;
      while ((i = buffer.indexOf("\n")) >= 0) {
        let linha = buffer.slice(0, i);
        buffer = buffer.slice(i + 1);
        if (linha.endsWith("\r")) linha = linha.slice(0, -1);
        if (linha === "") {
          if (dados.length) yield { event: evento, data: dados.join("\n") };
          evento = undefined;
          dados = [];
        } else if (linha.startsWith(":")) {
          continue;
        } else {
          const p = linha.indexOf(":");
          const campo = p >= 0 ? linha.slice(0, p) : linha;
          let valor = p >= 0 ? linha.slice(p + 1) : "";
          if (valor.startsWith(" ")) valor = valor.slice(1);
          if (campo === "event") evento = valor;
          else if (campo === "data") dados.push(valor);
        }
      }
    }
    if (dados.length) yield { event: evento, data: dados.join("\n") };
  } finally {
    // Garante que a conexão com a OpenAI é fechada quando paramos de ler (fim, erro ou aborto).
    await reader.cancel().catch(() => undefined);
  }
}
