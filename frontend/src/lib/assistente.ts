/**
 * DNA AI no navegador: tipos e chamadas de /api/v1/assistente/* (contrato em docs/dna-ai/contrato.md, seção 2).
 * As rotas JSON usam `api()`; envio e "regenerar" respondem SSE num POST, lido com `lerSse`.
 * Imagens e conversas compartilhadas: seção 4 do contrato.
 */
import type { LimitesAnexos } from "./anexos";
import { ApiError } from "./api";
import { dadosJson, lerSse, type EventoSse } from "./sse";

export const BASE_ASSISTENTE = "/api/v1/assistente";

export type EstadoAssistente = {
  habilitado: boolean;
  motivo?: string | null;
  modelo?: string;
  sugestoes?: string[];
  uso?: { mensagens_hoje: number; limite_diario: number | null };
  /** Limites de imagem por mensagem; ausente = padrão do contrato (`LIMITES_PADRAO` em lib/anexos.ts). */
  anexos?: Partial<LimitesAnexos>;
};

export type Conversa = { id: string; titulo: string | null; atualizado_em: string; compartilhada?: boolean };
export type PaginaConversas = { itens: Conversa[]; proximo: string | null };

/** Conversa que outro colega compartilhou com a equipe (`GET /compartilhadas`). */
export type ConversaCompartilhada = { id: string; titulo: string | null; atualizado_em: string; dono: { nome: string } };
export type PaginaCompartilhadas = { itens: ConversaCompartilhada[]; proximo: string | null };

/** Cabeçalho da conversa que vem junto das mensagens: diz se quem abriu é o dono (senão, só leitura). */
export type InfoConversa = { id: string; titulo: string | null; compartilhada: boolean; sou_dono: boolean; dono: { nome: string } };

export type Anexo = { id: string; mime: string; tamanho: number };

export type FerramentaUsada = { nome: string; integracao?: string | null; estado: string; rotulo?: string };
export type EstadoMensagem = "completa" | "interrompida" | "erro";

export type Mensagem = {
  id: string;
  papel: "user" | "assistant";
  conteudo: string;
  estado: EstadoMensagem;
  ferramentas: FerramentaUsada[];
  feedback: 1 | -1 | 0;
  criado_em: string;
  /** Imagens da pergunta (só mensagens do usuário). */
  anexos?: Anexo[];
  /** Motivo de uma resposta com erro, vindo do histórico. */
  erro_mensagem?: string;
};
export type PaginaMensagens = { itens: Mensagem[]; proximo: string | null; conversa?: InfoConversa };

/** Endereço da imagem anexada; o cookie da sessão vai junto (mesma origem), então serve direto no `<img>`. */
export const urlAnexo = (id: string) => `${BASE_ASSISTENTE}/anexos/${encodeURIComponent(id)}`;

export const SUGESTOES_PADRAO = [
  "Quais vagas temos disponíveis?",
  "Quais pessoas estão sem resposta?",
  "Analise meu desempenho nesta semana.",
  "Consulte os procedimentos internos.",
  "Ajude-me a responder um candidato.",
  "Quais empresas possuem vagas abertas?",
];

export type EventoChat =
  | { tipo: "mensagem_usuario"; id: string; conteudo: string; criado_em: string; anexos: Anexo[] }
  | { tipo: "inicio"; id_mensagem: string; modelo?: string }
  | { tipo: "texto"; delta: string }
  | { tipo: "ferramenta"; nome: string; integracao?: string | null; estado: string; rotulo?: string }
  | { tipo: "aviso"; mensagem: string }
  | { tipo: "fim"; id_mensagem?: string; estado: EstadoMensagem; titulo?: string | null }
  | { tipo: "erro"; codigo: string; mensagem: string };

const texto = (v: unknown) => (typeof v === "string" ? v : "");

/** Lista de anexos de um evento ou mensagem; itens sem `id` são descartados. */
export function anexosDe(v: unknown): Anexo[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((a) => {
    if (!a || typeof a !== "object") return [];
    const d = a as Record<string, unknown>;
    if (typeof d.id !== "string" || !d.id) return [];
    return [{ id: d.id, mime: texto(d.mime), tamanho: typeof d.tamanho === "number" ? d.tamanho : 0 }];
  });
}

/** Converte um evento SSE cru no evento do chat; desconhecido ou malformado vira null (ignorado). */
export function interpretarEventoChat(e: EventoSse): EventoChat | null {
  const d = dadosJson<Record<string, unknown>>(e);
  if (!d) return null;
  switch (e.evento) {
    case "mensagem_usuario":
      return { tipo: "mensagem_usuario", id: texto(d.id), conteudo: texto(d.conteudo), criado_em: texto(d.criado_em), anexos: anexosDe(d.anexos) };
    case "inicio":
      return { tipo: "inicio", id_mensagem: texto(d.id_mensagem), modelo: texto(d.modelo) || undefined };
    case "texto":
      return typeof d.delta === "string" ? { tipo: "texto", delta: d.delta } : null;
    case "ferramenta":
      return { tipo: "ferramenta", nome: texto(d.nome), integracao: texto(d.integracao) || null, estado: texto(d.estado), rotulo: texto(d.rotulo) || undefined };
    case "aviso":
      return d.mensagem ? { tipo: "aviso", mensagem: texto(d.mensagem) } : null;
    case "fim": {
      const estado = d.estado === "interrompida" || d.estado === "erro" ? d.estado : "completa";
      return { tipo: "fim", id_mensagem: texto(d.id_mensagem) || undefined, estado, titulo: texto(d.titulo) || null };
    }
    case "erro":
      return { tipo: "erro", codigo: texto(d.codigo) || "ERRO", mensagem: texto(d.mensagem) || "Não foi possível gerar a resposta." };
    default:
      return null;
  }
}

const MENSAGENS_ERRO: Record<string, string> = {
  LIMITE_EXCEDIDO: "Você atingiu o limite de mensagens do DNA AI. Tente de novo mais tarde.",
  ORCAMENTO_ESGOTADO: "O orçamento mensal do DNA AI acabou. Fale com o administrador.",
  GERACAO_EM_ANDAMENTO: "Já existe uma resposta sendo gerada nesta conversa. Aguarde ela terminar.",
  DUPLICADA: "Esta mensagem já foi enviada.",
  DNA_AI_INDISPONIVEL: "O DNA AI está indisponível no momento. Tente de novo em instantes.",
  DNA_AI_DESLIGADO: "O DNA AI não está ativo neste ambiente.",
};

/** Texto amigável para um erro do assistente (o do backend tem preferência). */
export function mensagemDeErro(erro: unknown): string {
  if (erro instanceof ApiError) return erro.message || MENSAGENS_ERRO[erro.code] || "Não foi possível concluir a operação.";
  return "Não foi possível falar com o servidor. Confira sua conexão e tente de novo.";
}

/**
 * POST que responde `text/event-stream`. Se a resposta não for SSE (erro antes do stream: 429, 402, 409, 503...),
 * lança `ApiError` com o código e a mensagem do JSON. O `sinal` do AbortController interrompe a leitura.
 */
export async function postarSse(caminho: string, corpo: unknown, sinal: AbortSignal, aoEvento: (e: EventoChat) => void): Promise<void> {
  const resposta = await fetch(caminho, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(corpo),
    signal: sinal,
  });
  const tipo = resposta.headers.get("content-type") ?? "";
  if (!tipo.includes("text/event-stream") || !resposta.body) {
    const json = await resposta.json().catch(() => null) as { error?: { code?: string; message?: string } } | null;
    const codigo = json?.error?.code ?? (resposta.ok ? "RESPOSTA_INESPERADA" : "ERRO");
    let mensagem = json?.error?.message || MENSAGENS_ERRO[codigo] || "Não foi possível enviar a mensagem.";
    const esperar = Number(resposta.headers.get("retry-after"));
    if (esperar > 0 && (resposta.status === 429 || resposta.status === 503)) mensagem += ` Tente de novo em ${esperar} s.`;
    throw new ApiError(resposta.status, codigo, mensagem);
  }
  for await (const bruto of lerSse(resposta.body)) {
    const evento = interpretarEventoChat(bruto);
    if (evento) aoEvento(evento);
  }
}
