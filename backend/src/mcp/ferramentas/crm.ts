import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import type { ContextoFerramenta } from "../registro.js";
import { etapaAutomatica, etapaDaOperacao, podeVer, type ConversaCrm, type MensagemCrm, type NegocioCrm } from "../../crm-atendimento/servico.js";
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
  if (ctx.sessao.admin) return { servico, atendenteId: null, atendenteNome: vinculo?.crm_nome ?? null };
  if (vinculo) return { servico, atendenteId: vinculo.crm_usuario_id, atendenteNome: vinculo.crm_nome };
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

const saidaMensagem = z.object({
  quando: z.string().nullable(), autor: z.enum(["candidato", "atendente", "automacao", "nota_interna", "sistema"]),
  nome: z.string().nullable(), tipo: z.string().nullable(), texto: z.string().nullable(),
}).strict();

function mapearMensagens(lista: MensagemCrm[] | undefined) {
  return (lista ?? [])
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
}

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
    status: z.enum(["abertas", "todas"]).default("todas").describe("todas (padrão: a equipe não usa o status aberta/resolvida do CRM) ou só abertas."),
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
    "senão, `busca` (nome ou telefone). Com mais de uma conversa do mesmo contato, lê SEMPRE a mais recente (a que deve ter continuidade) " +
    "e traz também as últimas mensagens da conversa anterior como contexto; as demais ficam em `opcoes` (repita com `id_conversa` só se o usuário pedir outra). " +
    "Para dar continuidade: identifique em que ponto do processo o candidato está, responda à ÚLTIMA mensagem recebida ou enviada " +
    "e diga quais são os próximos passos até a entrevista, conforme a base de conhecimento.",
  modulo: "crm", paginas: [], consumo: "servico_externo", limitePorHora: 120,
  finalidade: "Ler a conversa de um atendimento próprio para sugerir a resposta.",
  entrada: z.object({
    busca: z.string().trim().min(2).max(80).optional().describe("Nome ou telefone do candidato."),
    negocio: z.string().trim().min(1).max(300).optional().describe("Link do negócio no Bwipo (com deal=NÚMERO) ou o número do negócio."),
    id_conversa: z.string().trim().regex(/^[A-Za-z0-9_-]{6,64}$/).optional().describe("Conversa escolhida quando a busca encontrar mais de uma."),
    limite_mensagens: z.number().int().min(5).max(50).default(30),
  }).strict().refine((e) => Boolean(e.busca || e.negocio || e.id_conversa), { message: "Informe busca (nome ou telefone), negocio (link ou número) ou id_conversa." }),
  saida: z.object({
    encontrada: z.boolean(),
    negocio: z.object({ numero: z.number().int(), titulo: z.string().nullable(), etapa: z.string().nullable(), funil: z.string().nullable(), contato: z.string().nullable() }).strict().nullable(),
    conversa: saidaConversa.nullable(),
    opcoes: z.array(saidaConversa),
    mensagens: z.array(saidaMensagem),
    conversa_anterior: z.object({ conversa: saidaConversa, mensagens: z.array(saidaMensagem) }).strict().nullable().optional(),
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
    let encontrados: ConversaCrm[];
    if (entrada.id_conversa && !entrada.busca && !negocio) {
      // Só o id: procura nas conversas lidas do CRM (abertas e resolvidas recentes), com o mesmo recorte.
      const [abertas, resolvidas] = await Promise.all([servico.conversasAbertas(), servico.conversasResolvidas()]);
      encontrados = [...abertas.lista, ...resolvidas.lista].filter((c) => c.id === entrada.id_conversa && podeVer(c, atendenteId)).slice(0, 1);
    } else {
      encontrados = (await servico.conversas({ atendenteId, status: "todas", busca: negocio ? undefined : entrada.busca, contatoId: negocio?.contatoId, limite: 10, fila: true })).itens;
    }
    const itens = [...encontrados].sort((a, b) => String(b.lastMessageAt ?? "").localeCompare(String(a.lastMessageAt ?? "")));
    // Pelo negócio, a conversa mais recente do contato é lida e as demais ficam como opções.
    const escolhida = entrada.id_conversa ? itens.find((c) => c.id === entrada.id_conversa) : itens[0];
    const negocioSaida = negocio && itens.length ? { numero: negocio.numero, titulo: limpar(negocio.titulo, 120), etapa: limpar(negocio.etapa, 80), funil: limpar(negocio.funil, 80), contato: limpar(negocio.contato, 120) } : null;
    if (!escolhida) {
      return {
        dados: {
          encontrada: false, conversa: null, opcoes: itens.map(conversaResumo), ...vazio,
          aviso: itens.length
            ? "O id informado não está entre os seus atendimentos. Escolha uma das opções e repita com id_conversa."
            : negocio ? `O negócio #${negocio.numero} não tem conversa atribuída a você no CRM.` : "Nenhuma conversa sua no CRM com esse nome ou telefone.",
        },
      };
    }
    const anterior = itens.find((c) => c.id !== escolhida.id);
    const [r, rAnterior] = await Promise.all([
      servico.mensagens(escolhida.id, entrada.limite_mensagens),
      anterior ? servico.mensagens(anterior.id, 15).catch(() => null) : Promise.resolve(null),
    ]);
    const mensagens = mapearMensagens(r.messages);
    const mensagensAnterior = rAnterior ? mapearMensagens(rAnterior.messages) : [];
    return {
      dados: {
        encontrada: true, negocio: negocioSaida, conversa: conversaResumo(escolhida), opcoes: itens.filter((c) => c.id !== escolhida.id).map(conversaResumo), mensagens,
        conversa_anterior: anterior && mensagensAnterior.length ? { conversa: conversaResumo(anterior), mensagens: mensagensAnterior } : null,
        mais_antigas_omitidas: Boolean(r.hasMore),
        pode_responder: typeof r.canReply === "boolean" ? r.canReply : null,
        janela_whatsapp_ate: r.session?.active ? dataHora(r.session.expiresAt) : null,
        aviso: AVISO_CRM + (r.session && r.session.active === false ? " A janela de 24 h do WhatsApp está fechada: será preciso um modelo aprovado para retomar." : ""),
      },
    };
  },
});


// ---------------------------------------------------------------- funil: etapas, volumes e quem está esperando resposta

const normal = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const FINAIS = new Set(["ganho", "perdido"]);

/** Executa no máximo `n` tarefas ao mesmo tempo (o CRM não gosta de rajadas). */
async function emLotes<T, R>(itens: T[], n: number, f: (item: T) => Promise<R>): Promise<R[]> {
  const saida: R[] = new Array(itens.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, itens.length) }, async () => {
    while (i < itens.length) { const atual = i++; saida[atual] = await f(itens[atual]); }
  }));
  return saida;
}

async function acharFunil(ctx: ContextoFerramenta, nome: string) {
  const servico = ctx.servicos.crmAtendimento;
  if (!servico) throw new AppError(503, "CRM_INDISPONIVEL", "Integração com o CRM não configurada no servidor.");
  const funis = await servico.funis();
  const alvo = normal(nome);
  const funil = funis.find((f) => normal(f.nome) === alvo) ?? funis.find((f) => normal(f.nome).includes(alvo));
  if (!funil) throw new AppError(404, "FUNIL_NAO_ENCONTRADO", `Funil "${nome}" não encontrado. Funis: ${funis.map((f) => f.nome).join(", ")}.`);
  return { servico, funil, funis };
}

export const crmFunil = definir({
  nome: "crm_funil",
  titulo: "Funil do CRM: etapas e volume",
  descricao:
    "Mostra os funis (pipelines) do CRM Bwipo e, para o funil pedido, as etapas em ordem com a quantidade de negócios ABERTOS em cada uma. " +
    "Use para 'situação das filas', 'quantos candidatos em cada etapa' ou para descobrir o nome exato das etapas antes de crm_sem_resposta. " +
    "Sem `funil`, lista só os funis e as etapas (sem contagem).",
  modulo: "crm", paginas: [], consumo: "servico_externo", limitePorHora: 60,
  finalidade: "Ver o volume de negócios por etapa do funil.",
  entrada: z.object({ funil: z.string().trim().min(2).max(80).optional().describe("Nome do funil (ex.: Candidaturas).") }).strict(),
  saida: z.object({
    funis: z.array(z.object({
      nome: z.string(), numero: z.number().int().nullable(), total_abertos: z.number().int().nullable(),
      etapas: z.array(z.object({ nome: z.string(), abertos: z.number().int().nullable(), automatica: z.boolean() }).strict()),
    }).strict()),
    aviso: saidaAviso,
  }).strict(),
  async executar(ctx, entrada) {
    await recorte(ctx); // exige vínculo (ou administrador), como as demais ferramentas de CRM
    if (!entrada.funil) {
      const servico = ctx.servicos.crmAtendimento!;
      const funis = await servico.funis();
      return { dados: { funis: funis.map((f) => ({ nome: f.nome, numero: f.numero, total_abertos: null, etapas: f.etapas.map((e) => ({ nome: e.nome, abertos: null, automatica: etapaAutomatica(e.nome) })) })), aviso: "Informe `funil` para ver a quantidade por etapa." } };
    }
    const { servico, funil } = await acharFunil(ctx, entrada.funil);
    const etapas = funil.etapas.filter((e) => !FINAIS.has(normal(e.nome)));
    const contagens = await emLotes(etapas, 6, (e) => servico.contarAbertos(e.id));
    return {
      dados: {
        funis: [{
          nome: funil.nome, numero: funil.numero, total_abertos: contagens.reduce((a, b) => a + b, 0),
          etapas: etapas.map((e, i) => ({ nome: e.nome, abertos: contagens[i], automatica: etapaAutomatica(e.nome) })),
        }],
        aviso: "Volume = negócios abertos por etapa (estoque da fila), não necessariamente sem resposta. Ganho e Perdido ficam de fora. " +
          "Etapas com automatica=true são só de automação (CRM + agente de IA: captação, resumo do currículo, cruzamento com vagas; Ativações = criação de leads e disparos): ninguém da operação atende nelas.",
      },
    };
  },
});

// ---------------------------------------------------------------- trabalho pelo pipeline (cards e seus donos)
// A equipe trabalha no kanban do CRM, não no inbox: o consultor move o card à mão e o DONO do card é quem atende.
// O status da conversa (aberta/resolvida) não tem significado para eles; vale a ÚLTIMA mensagem da conversa mais recente.

/** Colaborador vê os próprios cards e os sem dono (fila); administrador (atendenteId null) vê todos. */
function podeVerCard(n: NegocioCrm, atendenteId: string | null): boolean {
  if (!atendenteId) return true;
  const dono = n.ownerId ?? n.owner?.id ?? null;
  return !dono || dono === atendenteId;
}

/** Conversa mais recente de cada contato, aberta ou resolvida (o status não importa para a equipe). */
async function ultimaConversaPorContato(servico: NonNullable<ContextoFerramenta["servicos"]["crmAtendimento"]>) {
  const [abertas, resolvidas] = await Promise.all([servico.conversasAbertas(), servico.conversasResolvidas()]);
  const porContato = new Map<string, ConversaCrm>();
  for (const c of [...abertas.lista, ...resolvidas.lista]) {
    const contato = c.contact?.id;
    if (!contato) continue;
    const atual = porContato.get(contato);
    if (!atual || String(c.lastMessageAt ?? "") > String(atual.lastMessageAt ?? "")) porContato.set(contato, c);
  }
  return { porContato, atualizadoEm: abertas.atualizadoEm };
}

const horasDesde = (iso: string | null | undefined, agora: number) => {
  const t = Date.parse(iso ?? "");
  return Number.isFinite(t) ? Math.round(((agora - t) / 3_600_000) * 10) / 10 : null;
};

export const crmSemResposta = definir({
  nome: "crm_sem_resposta",
  titulo: "Quem está esperando resposta no funil",
  descricao:
    "Lista os cards do funil do CRM Bwipo cujo candidato mandou a ÚLTIMA mensagem (está esperando resposta da equipe), nas etapas pedidas, " +
    "do que espera há MAIS tempo para o mais recente, com etapa, há quanto tempo espera, dono do card, trecho da última mensagem e o LINK do card no Bwipo. " +
    "Use para 'leads sem resposta', 'quem está esperando', 'mais antigos sem retorno'. `depois_da_etapa` = só as etapas posteriores a ela " +
    "(ex.: 'Atendimento Candidatura'); ou `etapas` com os nomes. Sem `etapas`, considera só as etapas em que a operação atende (as de automação ficam de fora). Atenção: a etapa 'Candidatura aguardando resposta' significa que a EQUIPE já respondeu " +
    "e espera o candidato; um card ali aparece aqui só se o candidato voltou a escrever. Mostre o link de cada um e ofereça ler a conversa e sugerir a " +
    "resposta (crm_conversa_candidato com negocio = o número). Colaborador vê os próprios cards e os sem dono; administrador vê todos.",
  modulo: "crm", paginas: [], consumo: "servico_externo", limitePorHora: 30,
  finalidade: "Priorizar quem está há mais tempo sem resposta.",
  entrada: z.object({
    funil: z.string().trim().min(2).max(80).default("Candidaturas"),
    depois_da_etapa: z.string().trim().min(2).max(80).optional().describe("Considera só as etapas posteriores a esta."),
    etapas: z.array(z.string().trim().min(2).max(80)).max(20).optional().describe("Nomes das etapas a considerar."),
    limite: z.number().int().min(1).max(25).default(15),
  }).strict(),
  saida: z.object({
    funil: z.string(),
    etapas_consideradas: z.array(z.string()),
    total_aguardando: z.number().int(),
    por_etapa: z.array(z.object({ etapa: z.string(), aguardando: z.number().int() }).strict()),
    itens: z.array(z.object({
      contato: z.string().nullable(), negocio: z.number().int(), etapa: z.string(), aguardando_desde: z.string().nullable(),
      horas_esperando: z.number().nullable(), atendente: z.string().nullable(), nao_lidas: z.number().int(),
      ultima_mensagem: z.string().nullable(), link_bwipo: z.string().url(),
    }).strict()),
    atualizado_em: z.string(),
    aviso: saidaAviso,
  }).strict(),
  async executar(ctx, entrada) {
    const { atendenteId } = await recorte(ctx);
    const { servico, funil } = await acharFunil(ctx, entrada.funil);
    let etapas = funil.etapas.filter((e) => !FINAIS.has(normal(e.nome)));
    if (entrada.etapas?.length) {
      const pedidas = entrada.etapas.map(normal);
      etapas = etapas.filter((e) => pedidas.some((p) => normal(e.nome) === p || normal(e.nome).includes(p)));
    } else {
      // Sem etapas pelo nome: só as da operação (as automáticas ninguém atende).
      etapas = etapas.filter((e) => etapaDaOperacao(e.nome));
      if (entrada.depois_da_etapa) {
        const alvo = normal(entrada.depois_da_etapa);
        const base = funil.etapas.find((e) => normal(e.nome) === alvo) ?? funil.etapas.find((e) => normal(e.nome).includes(alvo));
        if (!base) throw new AppError(404, "ETAPA_NAO_ENCONTRADA", `Etapa "${entrada.depois_da_etapa}" não encontrada. Etapas: ${funil.etapas.map((e) => e.nome).join(" > ")}.`);
        etapas = etapas.filter((e) => e.posicao > base.posicao);
      }
    }
    if (!etapas.length) throw new AppError(404, "ETAPA_NAO_ENCONTRADA", `Nenhuma etapa encontrada. Etapas: ${funil.etapas.map((e) => e.nome).join(" > ")}.`);

    const [cards, conversas] = await Promise.all([servico.cardsDoFunil(funil), ultimaConversaPorContato(servico)]);
    const nomeEtapa = new Map(etapas.map((e) => [e.id, e.nome]));
    const agora = Date.now();
    const itens: Array<z.infer<typeof itemSemResposta>> = [];
    const contagem = new Map<string, number>();
    for (const n of cards.lista) {
      const etapa = n.stageId ? nomeEtapa.get(n.stageId) : undefined;
      if (!etapa || !podeVerCard(n, atendenteId) || typeof n.number !== "number") continue;
      const c = n.contactId ? conversas.porContato.get(n.contactId) : undefined;
      if (!c || c.lastMessageDirection !== "in") continue;
      const desde = dataHora(c.lastInboundAt ?? c.lastMessageAt);
      contagem.set(etapa, (contagem.get(etapa) ?? 0) + 1);
      itens.push({
        contato: limpar(c.contact?.name ?? n.contact?.name, 120), negocio: n.number, etapa, aguardando_desde: desde,
        horas_esperando: horasDesde(desde, agora),
        atendente: limpar(n.owner?.name ?? c.assignedTo?.name, 80), nao_lidas: Number(c.unreadCount ?? 0),
        ultima_mensagem: trecho(c.lastInboundPreview?.content ?? c.lastMessagePreview?.content, 160), link_bwipo: servico.linkNegocio(funil.numero, n.number),
      });
    }
    itens.sort((a, b) => String(a.aguardando_desde ?? "9").localeCompare(String(b.aguardando_desde ?? "9")));
    return {
      dados: {
        funil: funil.nome,
        etapas_consideradas: etapas.map((e) => e.nome),
        total_aguardando: itens.length,
        por_etapa: etapas.map((e) => ({ etapa: e.nome, aguardando: contagem.get(e.nome) ?? 0 })),
        itens: itens.slice(0, entrada.limite),
        atualizado_em: conversas.atualizadoEm,
        aviso: AVISO_CRM + (atendenteId ? " Inclui os seus cards e os sem dono; cards de outros consultores não aparecem." : "") +
          " 'Aguardando' = a última mensagem da conversa mais recente do contato foi do candidato (aberta ou resolvida no CRM, tanto faz). Ordem: quem espera há mais tempo primeiro.",
      },
    };
  },
});

const itemSemResposta = z.object({
  contato: z.string().nullable(), negocio: z.number().int(), etapa: z.string(), aguardando_desde: z.string().nullable(),
  horas_esperando: z.number().nullable(), atendente: z.string().nullable(), nao_lidas: z.number().int(),
  ultima_mensagem: z.string().nullable(), link_bwipo: z.string(),
});

// ---------------------------------------------------------------- desempenho do consultor (pelos cards do pipeline)

const metricaAtendente = z.object({
  atendente: z.string(),
  total_cards: z.number().int(),
  cards_por_etapa: z.array(z.object({ etapa: z.string(), cards: z.number().int() }).strict()),
  aguardando_resposta: z.number().int(),
  aguardando_mais_de_24h: z.number().int(),
  espera_mais_antiga_horas: z.number().nullable(),
  sem_conversa: z.number().int(),
  com_interacao_no_periodo: z.number().int(),
  novos_no_periodo: z.number().int(),
}).strict();

export const crmDesempenho = definir({
  nome: "crm_desempenho",
  titulo: "Desempenho no atendimento (CRM)",
  descricao:
    "Indicadores do consultor pelos CARDS que ele é dono no funil do CRM Bwipo (a equipe trabalha pelo pipeline, movendo os cards à mão): " +
    "cards por etapa, quantos estão esperando resposta da equipe (a última mensagem foi do candidato) e há mais de 24 h, a espera mais antiga, " +
    "cards sem conversa, cards com interação e cards novos no período (padrão: 7 dias; máx. 14), e os que esperam há mais tempo, com link. " +
    "Use para 'analise meu desempenho', 'como foi minha semana', 'como está minha fila'. Colaborador vê os PRÓPRIOS números; administrador vê " +
    "os de toda a equipe (ou de um `atendente`). Deixe claro o que é do consultor e o que é geral. Não há tempo médio de resposta nem histórico " +
    "de movimentação dos cards (a API do CRM não fornece).",
  modulo: "crm", paginas: [], consumo: "servico_externo", limitePorHora: 30,
  finalidade: "Acompanhar o próprio desempenho no atendimento.",
  entrada: z.object({
    dias: z.number().int().min(1).max(14).default(7),
    atendente: z.string().trim().min(2).max(80).optional().describe("Só administrador: nome do consultor."),
    funil: z.string().trim().min(2).max(80).default("Candidaturas"),
  }).strict(),
  saida: z.object({
    funil: z.string(),
    periodo: z.object({ de: z.string(), ate: z.string() }).strict(),
    atendentes: z.array(metricaAtendente),
    maiores_esperas: z.array(z.object({
      contato: z.string().nullable(), atendente: z.string().nullable(), etapa: z.string(), horas_esperando: z.number().nullable(),
      negocio: z.number().int().nullable(), link_bwipo: z.string().nullable(), id_conversa: z.string(), ultima_mensagem: z.string().nullable(),
    }).strict()),
    atualizado_em: z.string(),
    aviso: saidaAviso,
  }).strict(),
  async executar(ctx, entrada) {
    const { atendenteId, atendenteNome } = await recorte(ctx);
    const { servico, funil } = await acharFunil(ctx, entrada.funil);
    const agora = Date.now();
    const desde = agora - entrada.dias * 86_400_000;
    const [cards, conversas] = await Promise.all([servico.cardsDoFunil(funil), ultimaConversaPorContato(servico)]);
    const nomeEtapa = new Map(funil.etapas.map((e) => [e.id, e.nome]));
    const ordemEtapa = new Map(funil.etapas.map((e) => [e.nome, e.posicao]));
    const donoDe = (n: NegocioCrm) => n.ownerId ?? n.owner?.id ?? null;

    let alvo: Array<{ id: string; nome: string }>;
    if (atendenteId) {
      alvo = [{ id: atendenteId, nome: atendenteNome ?? "Você" }];
    } else {
      const nomes = new Map<string, string>();
      for (const n of cards.lista) { const d = donoDe(n); if (d && etapaDaOperacao((n.stageId && nomeEtapa.get(n.stageId)) || "")) nomes.set(d, n.owner?.name ?? nomes.get(d) ?? "?"); }
      alvo = [...nomes].map(([id, nome]) => ({ id, nome }));
      if (entrada.atendente) {
        const p = normal(entrada.atendente);
        const todos = alvo;
        alvo = alvo.filter((a) => normal(a.nome).includes(p));
        if (!alvo.length) throw new AppError(404, "ATENDENTE_NAO_ENCONTRADO", `Consultor "${entrada.atendente}" não encontrado. Donos de cards: ${todos.map((a) => a.nome).sort().join(", ")}.`);
      }
    }

    const esperas: Array<{ n: NegocioCrm; c: ConversaCrm; h: number; etapa: string; dono: string }> = [];
    const linhas = alvo.map((a) => {
      const meus = cards.lista.filter((n) => donoDe(n) === a.id && etapaDaOperacao((n.stageId && nomeEtapa.get(n.stageId)) || ""));
      const porEtapa = new Map<string, number>();
      let aguardando = 0, mais24 = 0, semConversa = 0, interacao = 0, novos = 0;
      let maisAntiga: number | null = null;
      for (const n of meus) {
        const etapa = (n.stageId && nomeEtapa.get(n.stageId)) || "?";
        porEtapa.set(etapa, (porEtapa.get(etapa) ?? 0) + 1);
        if (Date.parse(n.createdAt ?? "") >= desde) novos++;
        const c = n.contactId ? conversas.porContato.get(n.contactId) : undefined;
        if (!c) { semConversa++; if (Date.parse(n.lastInteractionAt ?? "") >= desde) interacao++; continue; }
        if (Date.parse(n.lastInteractionAt ?? c.lastMessageAt ?? "") >= desde || Date.parse(c.lastMessageAt ?? "") >= desde) interacao++;
        if (c.lastMessageDirection === "in") {
          const h = horasDesde(c.lastInboundAt ?? c.lastMessageAt, agora);
          aguardando++;
          if (h !== null) { if (h > 24) mais24++; maisAntiga = Math.max(maisAntiga ?? 0, h); esperas.push({ n, c, h, etapa, dono: a.nome }); }
        }
      }
      return {
        atendente: a.nome, total_cards: meus.length,
        cards_por_etapa: [...porEtapa].map(([etapa, cards]) => ({ etapa, cards })).sort((x, y) => (ordemEtapa.get(x.etapa) ?? 99) - (ordemEtapa.get(y.etapa) ?? 99)),
        aguardando_resposta: aguardando, aguardando_mais_de_24h: mais24, espera_mais_antiga_horas: maisAntiga,
        sem_conversa: semConversa, com_interacao_no_periodo: interacao, novos_no_periodo: novos,
      };
    }).sort((x, y) => y.total_cards - x.total_cards);

    esperas.sort((a, b) => b.h - a.h);
    return {
      dados: {
        funil: funil.nome,
        periodo: { de: new Date(desde).toISOString(), ate: new Date(agora).toISOString() },
        atendentes: linhas,
        maiores_esperas: esperas.slice(0, 5).map(({ n, c, h, etapa, dono }) => ({
          contato: limpar(c.contact?.name ?? n.contact?.name, 120), atendente: limpar(dono, 80), etapa, horas_esperando: h,
          negocio: typeof n.number === "number" ? n.number : null,
          link_bwipo: typeof n.number === "number" ? servico.linkNegocio(funil.numero, n.number) : null,
          id_conversa: c.id, ultima_mensagem: trecho(c.lastInboundPreview?.content ?? c.lastMessagePreview?.content, 160),
        })),
        atualizado_em: cards.atualizadoEm,
        aviso: AVISO_CRM + " Conta os cards ABERTOS no funil de que o consultor é dono, só nas etapas em que a operação atende (automação, Ganho e Perdido ficam de fora). " +
          "'Aguardando resposta' = a última mensagem da conversa mais recente do contato foi do candidato. 'Com interação' = card ou conversa com " +
          "movimento no período. O CRM não informa quando um card mudou de etapa, então não há contagem de cards movidos.",
      },
    };
  },
});

export const ferramentasCrm = [crmMeuUsuario, crmMeusAtendimentos, crmConversaCandidato, crmFunil, crmSemResposta, crmDesempenho];
