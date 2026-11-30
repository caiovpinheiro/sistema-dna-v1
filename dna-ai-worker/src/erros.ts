/** Códigos fatais do evento `erro` (contrato, seção 1). */
export type CodigoErro = "OPENAI_INDISPONIVEL" | "TIMEOUT" | "LIMITE_OPENAI" | "INTERNO";
/** Códigos do evento `ferramenta` quando estado = "erro". */
export type CodigoFerramenta = "INDISPONIVEL" | "TIMEOUT" | "NEGADO" | "INVALIDO" | "LIMITE";

export const MENSAGENS: Record<CodigoErro, string> = {
  OPENAI_INDISPONIVEL: "O serviço de IA está indisponível no momento. Tente novamente em instantes.",
  LIMITE_OPENAI: "O serviço de IA atingiu o limite de uso. Tente novamente em instantes.",
  TIMEOUT: "A resposta demorou mais que o permitido e foi interrompida.",
  INTERNO: "Erro interno ao gerar a resposta.",
};

/** Erro fatal da geração: vira o evento `erro` e encerra o stream. */
export class ErroGeracao extends Error {
  constructor(readonly codigo: CodigoErro, mensagem = MENSAGENS[codigo], readonly detalhe?: string) {
    super(mensagem);
    this.name = "ErroGeracao";
  }
}

/** Motivo de aborto quando o monólito fecha a conexão (nada mais é escrito no stream). */
export class ClienteDesconectou extends Error {
  constructor() { super("cliente desconectou"); this.name = "ClienteDesconectou"; }
}

/** Espera abortável. */
export function dormir(ms: number, sinal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (sinal.aborted) return reject(sinal.reason);
    const t = setTimeout(() => { sinal.removeEventListener("abort", ao); resolve(); }, ms);
    const ao = () => { clearTimeout(t); reject(sinal.reason); };
    sinal.addEventListener("abort", ao, { once: true });
  });
}
