/**
 * Leitura de `text/event-stream` vindo de um POST (o EventSource do navegador só faz GET).
 * O monólito responde `event: <tipo>` + `data: <json>` (contrato em docs/dna-ai/contrato.md, seção 2).
 *
 * `criarLeitorSse` é puro: recebe pedaços de texto em qualquer corte (no meio da linha, entre \r e \n)
 * e devolve os eventos completos. `lerSse` liga isso ao `response.body`.
 */
export type EventoSse = { evento: string; dados: string; id?: string };

export function criarLeitorSse() {
  let buffer = "";
  let evento = "";
  let dados: string[] = [];
  let temDados = false;
  let id: string | undefined;

  function linha(texto: string, saida: EventoSse[]) {
    if (texto === "") {
      // Linha em branco: despacha o evento acumulado (sem "data:" não há evento, como no EventSource).
      if (temDados) saida.push({ evento: evento || "message", dados: dados.join("\n"), ...(id !== undefined ? { id } : {}) });
      evento = "";
      dados = [];
      temDados = false;
      return;
    }
    if (texto.startsWith(":")) return; // comentário / keep-alive
    const pos = texto.indexOf(":");
    const campo = pos === -1 ? texto : texto.slice(0, pos);
    let valor = pos === -1 ? "" : texto.slice(pos + 1);
    if (valor.startsWith(" ")) valor = valor.slice(1);
    if (campo === "event") evento = valor;
    else if (campo === "data") { dados.push(valor); temDados = true; }
    else if (campo === "id") id = valor;
    // "retry" e campos desconhecidos são ignorados.
  }

  function processar(final: boolean): EventoSse[] {
    const saida: EventoSse[] = [];
    for (;;) {
      const n = buffer.indexOf("\n");
      const r = buffer.indexOf("\r");
      if (n === -1 && r === -1) break;
      let fimLinha: number;
      let tamanho = 1;
      if (r !== -1 && (n === -1 || r < n)) {
        // "\r" no fim do pedaço pode ser metade de um "\r\n": espera o próximo pedaço.
        if (r === buffer.length - 1 && !final) break;
        fimLinha = r;
        if (buffer[r + 1] === "\n") tamanho = 2;
      } else {
        fimLinha = n;
      }
      const texto = buffer.slice(0, fimLinha);
      buffer = buffer.slice(fimLinha + tamanho);
      linha(texto, saida);
    }
    return saida;
  }

  return {
    /** Acrescenta um pedaço de texto e devolve os eventos que ficaram completos. */
    push(pedaco: string): EventoSse[] {
      buffer += pedaco;
      return processar(false);
    },
    /** Fim do stream: processa o que sobrou. Evento sem a linha em branco final é descartado (regra do SSE). */
    fim(): EventoSse[] {
      const saida = processar(true);
      if (buffer) {
        linha(buffer, saida);
        buffer = "";
      }
      return saida;
    },
  };
}

/** Lê o corpo de uma resposta SSE e entrega cada evento. Para quando o stream acaba ou o fetch é abortado. */
export async function* lerSse(corpo: ReadableStream<Uint8Array>): AsyncGenerator<EventoSse> {
  const leitor = corpo.getReader();
  const decodificador = new TextDecoder();
  const sse = criarLeitorSse();
  try {
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      for (const e of sse.push(decodificador.decode(value, { stream: true }))) yield e;
    }
    for (const e of sse.push(decodificador.decode())) yield e;
    for (const e of sse.fim()) yield e;
  } finally {
    leitor.releaseLock();
  }
}

/** Converte o `data` JSON de um evento; JSON inválido vira null (o evento é ignorado). */
export function dadosJson<T = Record<string, unknown>>(e: EventoSse): T | null {
  try {
    const v = JSON.parse(e.dados) as unknown;
    return v && typeof v === "object" ? (v as T) : null;
  } catch {
    return null;
  }
}
