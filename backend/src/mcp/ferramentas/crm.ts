import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import type { ContextoFerramenta } from "../registro.js";
import type { ConversaCrm, MensagemCrm } from "../../crm-atendimento/servico.js";
import { AVISO_TEXTO_LIVRE, limpar, redigirPii, saidaAviso } from "./comum.js";
import { definir } from "./tipos.js";

/**
 * Atendimento no CRM Bwipo (WhatsApp), pela chave de integração do servidor e SEMPRE recortado pelo atendente vinculado ao
 * colaborador logado (administrador vê todos). Só leitura: o assistente sugere a resposta; quem envia é o atendente, no CRM.
 * Telefone, e-mail e documentos que apareçam nas mensagens saem mascarados.
 */
const AVISO_CRM =
  "Dados do CRM Bwipo (atendimento por WhatsApp). " + AVISO_TEXTO_LIVRE +
  " Só leitura: sugira a resposta para o atendente copiar e enviar no CRM. Use a base de conhecimento para procedimentos e regras.";

async function atendenteDoUsuario(ctx: ContextoFerramenta) {
  const servico = ctx.servicos.crmAtendimento;
  if (!servico) throw new AppError(503, "CRM_INDISPONIVEL", "Integração com o CRM não configurada no servidor.");
  const vinculo = await servico.vinculoDe(ctx.usuario);
  return { servico, vinculo };
}

/** Sem vínculo: administrador vê todos; os demais ficam bloqueados (nunca veem conversa de outro atendente). */
async function recorte(ctx: ContextoFerramenta) {
  const { servico, vinculo } = await atendenteDoUsuario(ctx);
  if (vinculo) return { servico, atendenteId: vinculo.crm_usuario_id, atendenteNome: vinculo.crm_nome };
  if (ctx.sessao.admin) return { servico, atendenteId: null, atendenteNome: null };
  throw new AppError(403, "SEM_VINCULO_CRM", "Seu usuário não está vinculado a um atendente do CRM. Peça ao administrador (Configurações › Assistente IA › Vínculo com o CRM).");
}

/** Data e hora ISO completas (a conversa precisa do horário, não só do dia). */
const dataHora = (v: unknown) => { if (!v) return null; const d = new Date(String(v)); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };
const statusDe = (s?: string) => (s === "OPEN" ? "aberta" : s === "RESOLVED" ? "resolvida" : limpar(s, 20) ?? "desconhecido");
const trecho = (texto: unknown, max: number) => { const t = limpar(texto, max); return t === null ? null : redigirPii(t); };

const conversaResumo = (c: ConversaCrm) => ({
  id_conversa: c.id,
  contato: limpar(c.contact?.name, 120),
  canal: limpar(c.channel, 20),
  status: statusDe(c.status),
  atendente: limpar(c.assignedTo?.name, 80),
  nao_lidas: Number(c.unreadCount ?? 0),
  ultima_mensagem_em: dataHora(c.lastMessageAt),
  aguardando_resposta: c.lastMessageDirection === "in",
  ultima_mensagem: trecho(c.lastMessagePreview?.content, 200),
});

const saidaConversa = z.object({
  id_conversa: z.string(), contato: z.string().nullable(), canal: z.string().nullable(), status: z.string(), atendente: z.string().nullable(),
  nao_lidas: z.number().int(), ultima_mensagem_em: z.string().nullable(), aguardando_resposta: z.boolean(), ultima_mensagem: z.string().nullable(),
}).strict();

function autorDe(m: MensagemCrm): "candidato" | "atendente" | "automacao" | "nota_interna" | "sistema" {
  if (m.messageType === "note") return "nota_interna";
  if (m.authorType === "system" || String(m.messageType ?? "").startsWith("event:")) return "sistema";
  if (m.direction === "in") return "candidato";
  if (m.authorType === "bot") return "automacao";
  return "atendente";
}

export const crmMeuUsuario = definir({
  nome: "crm_meu_usuario",
  titulo: "Meu usuário no CRM",
  descricao:
    "Mostra a qual atendente do CRM Bwipo o seu usuário do painel está vinculado (pelo nome ou definido pelo administrador). " +
    "Use antes de falar dos SEUS atendimentos, ou quando uma ferramenta de CRM disser que você não tem vínculo.",
  modulo: "crm", paginas: [], consumo: "servico_externo", limitePorHora: 120,
  finalidade: "Identificar o atendente do CRM correspondente ao colaborador.",
  entrada: z.object({}).strict(),
  saida: z.object({
    vinculado: z.boolean(), atendente: z.string().nullable(), origem: z.enum(["auto", "manual"]).nullable(), administrador: z.boolean(), aviso: saidaAviso,
  }).strict(),
  async executar(ctx) {
    const { vinculo } = await atendenteDoUsuario(ctx);
    return {
      dados: {
        vinculado: Boolean(vinculo), atendente: vinculo?.crm_nome ?? null, origem: vinculo?.origem ?? null, administrador: ctx.sessao.admin,
        aviso: vinculo
          ? "Vínculo pelo nome do atendente no CRM. Se estiver errado, o administrador corrige em Configurações › Assistente IA."
          : ctx.sessao.admin
            ? "Sem vínculo: como administrador você vê as conversas de todos os atendentes."
            : "Sem vínculo com o CRM: peça ao administrador para vincular seu usuário.",
      },
    };
  },
});

export const crmMeusAtendimentos = definir({
  nome: "crm_meus_atendimentos",
  titulo: "Meus atendimentos no CRM",
  descricao:
    "Lista as conversas de WhatsApp do CRM Bwipo atribuídas a VOCÊ (administrador sem vínculo vê todas): contato, status, não lidas, " +
    "se o candidato está aguardando resposta e um trecho da última mensagem. Use para 'quais candidatos estou atendendo', " +
    "'quem está esperando resposta' ou para achar o candidato antes de ler a conversa. Filtre por nome ou telefone com `busca`.",
  modulo: "crm", paginas: [], consumo: "servico_externo", limitePorHora: 120,
  finalidade: "Ver os próprios atendimentos em andamento no CRM.",
  entrada: z.object({
    status: z.enum(["abertas", "todas"]).default("abertas").describe("abertas (padrão) ou todas."),
    busca: z.string().trim().min(2).max(80).optional().describe("Nome ou telefone do contato."),
    limite: z.number().int().min(1).max(25).default(15),
  }).strict(),
  saida: z.object({ atendente: z.string().nullable(), conversas: z.array(saidaConversa), tem_mais: z.boolean(), aviso: saidaAviso }).strict(),
  async executar(ctx, entrada) {
    const { servico, atendenteId, atendenteNome } = await recorte(ctx);
    const { itens, temMais } = await servico.conversas({ atendenteId, status: entrada.status, busca: entrada.busca, limite: entrada.limite });
    return { dados: { atendente: atendenteNome, conversas: itens.map(conversaResumo), tem_mais: temMais, aviso: AVISO_CRM } };
  },
});

export const crmConversaCandidato = definir({
  nome: "crm_conversa_candidato",
  titulo: "Ler a conversa de um candidato no CRM",
  descricao:
    "Traz as últimas mensagens da conversa de WhatsApp de um candidato que VOCÊ atende no CRM Bwipo (administrador: qualquer atendimento), " +
    "em ordem cronológica, com quem falou (candidato, atendente, automação, nota interna) e se a janela de resposta do WhatsApp está aberta. " +
    "Use para 'me ajude a responder um candidato': leia a conversa, consulte a base de conhecimento (buscar_conhecimento) e sugira a resposta. " +
    "Informe `negocio` quando o usuário colar um link do Bwipo (ex.: https://dnawork.bwipo.com/pipeline?...&deal=86915) ou disser o número do negócio; " +
    "senão, `busca` (nome ou telefone). Se houver mais de uma conversa, repita com o `id_conversa` escolhido.",
  modulo: "crm", paginas: [], consumo: "servico_externo", limitePorHora: 120,
  finalidade: "Ler a conversa de um atendimento próprio para sugerir a resposta.",
  entrada: z.object({
    busca: z.string().trim().min(2).max(80).optional().describe("Nome ou telefone do candidato."),
    negocio: z.string().trim().min(1).max(300).optional().describe("Link do negócio no Bwipo (com deal=NÚMERO) ou o número do negócio."),
    id_conversa: z.string().trim().regex(/^[A-Za-z0-9_-]{6,64}$/).optional().describe("Conversa escolhida quando a busca encontrar mais de uma."),
    limite_mensagens: z.number().int().min(5).max(50).default(30),
  }).strict().refine((e) => Boolean(e.busca || e.negocio), { message: "Informe busca (nome ou telefone) ou negocio (link ou número)." }),
  saida: z.object({
    encontrada: z.boolean(),
    negocio: z.object({ numero: z.number().int(), titulo: z.string().nullable(), etapa: z.string().nullable(), funil: z.string().nullable(), contato: z.string().nullable() }).strict().nullable(),
    conversa: saidaConversa.nullable(),
    opcoes: z.array(saidaConversa),
    mensagens: z.array(z.object({
      quando: z.string().nullable(), autor: z.enum(["candidato", "atendente", "automacao", "nota_interna", "sistema"]),
      nome: z.string().nullable(), tipo: z.string().nullable(), texto: z.string().nullable(),
    }).strict()),
    mais_antigas_omitidas: z.boolean(),
    pode_responder: z.boolean().nullable(),
    janela_whatsapp_ate: z.string().nullable(),
    aviso: saidaAviso,
  }).strict(),
  async executar(ctx, entrada) {
    const { servico, atendenteId } = await recorte(ctx);
    const vazio = { negocio: null, mensagens: [], mais_antigas_omitidas: false, pode_responder: null, janela_whatsapp_ate: null };
    // Negócio pelo link/número: as conversas do CONTATO do negócio, ainda recortadas pelo atendente do colaborador.
    let negocio: Awaited<ReturnType<typeof servico.negocioPorNumero>> = null;
    if (entrada.negocio) {
      const numero = Number(/deal=(\d{1,12})/.exec(entrada.negocio)?.[1] ?? /\b(\d{2,12})\b/.exec(entrada.negocio)?.[1] ?? NaN);
      if (!Number.isFinite(numero)) return { dados: { encontrada: false, conversa: null, opcoes: [], ...vazio, aviso: "Não reconheci o número do negócio. Envie o link do Bwipo com deal=NÚMERO ou só o número." } };
      negocio = await servico.negocioPorNumero(numero);
      if (!negocio) return { dados: { encontrada: false, conversa: null, opcoes: [], ...vazio, aviso: `Nenhum negócio #${numero} no CRM.` } };
    }
    // A busca é SEMPRE dentro das conversas do atendente: é isso que impede ler a conversa de outro colaborador.
    const { itens: encontrados } = await servico.conversas({ atendenteId, status: "todas", busca: negocio ? undefined : entrada.busca, contatoId: negocio?.contatoId, limite: 10 });
    const itens = [...encontrados].sort((a, b) => String(b.lastMessageAt ?? "").localeCompare(String(a.lastMessageAt ?? "")));
    // Pelo negócio, a conversa mais recente do contato é lida e as demais ficam como opções.
    const escolhida = entrada.id_conversa ? itens.find((c) => c.id === entrada.id_conversa) : itens.length === 1 || (negocio && itens.length) ? itens[0] : undefined;
    const negocioSaida = negocio && itens.length ? { numero: negocio.numero, titulo: limpar(negocio.titulo, 120), etapa: limpar(negocio.etapa, 80), funil: limpar(negocio.funil, 80), contato: limpar(negocio.contato, 120) } : null;
    if (!escolhida) {
      return {
        dados: {
          encontrada: false, conversa: null, opcoes: itens.map(conversaResumo), ...vazio,
          aviso: itens.length
            ? "Mais de uma conversa (ou o id informado não está entre os seus atendimentos). Escolha uma das opções e repita com id_conversa."
            : negocio ? `O negócio #${negocio.numero} não tem conversa atribuída a você no CRM.` : "Nenhuma conversa sua no CRM com esse nome ou telefone.",
        },
      };
    }
    const r = await servico.mensagens(escolhida.id, entrada.limite_mensagens);
    const mensagens = (r.messages ?? [])
      .filter((m) => (m.content ?? "").trim() || m.messageType === "document")
      .map((m) => {
        const autor = autorDe(m);
        return {
          quando: dataHora(m.createdAt), autor,
          nome: autor === "atendente" ? limpar(m.senderName, 80) : null,
          tipo: limpar(m.messageType, 30),
          texto: trecho(m.content, 1500) ?? (m.messageType === "document" ? "[documento enviado]" : null),
        };
      });
    return {
      dados: {
        encontrada: true, negocio: negocioSaida, conversa: conversaResumo(escolhida), opcoes: itens.filter((c) => c.id !== escolhida.id).map(conversaResumo), mensagens,
        mais_antigas_omitidas: Boolean(r.hasMore),
        pode_responder: typeof r.canReply === "boolean" ? r.canReply : null,
        janela_whatsapp_ate: r.session?.active ? dataHora(r.session.expiresAt) : null,
        aviso: AVISO_CRM + (r.session && r.session.active === false ? " A janela de 24 h do WhatsApp está fechada: será preciso um modelo aprovado para retomar." : ""),
      },
    };
  },
});

export const ferramentasCrm = [crmMeuUsuario, crmMeusAtendimentos, crmConversaCandidato];
