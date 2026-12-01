import type { Pool } from "pg";
import { crmRequest } from "../origem/crm-dna.js";
import { AppError } from "../lib/errors.js";

/**
 * Atendimento no CRM Bwipo pela chave de integração do servidor (CRM_DNA_API_TOKEN), SEMPRE recortado pelo atendente
 * vinculado ao colaborador logado. A chave nunca sai do monólito. Endpoints reais usados (só leitura):
 *   GET /api/conversations?assignedToId=&status=&search=&perPage=&cursor=   (lista; traz assignedTo {id, name, type})
 *   GET /api/conversations/:id/messages?perPage=                             (mensagens, da mais antiga para a mais nova)
 * O CRM não libera /api/users para a chave de integração: o vínculo colaborador ↔ atendente é por nome (ou manual).
 */
export type CrmFn = <T>(caminho: string) => Promise<T>;

export type Atendente = { id: string; nome: string; tipo: string };
export type Vinculo = { crm_usuario_id: string; crm_nome: string | null; origem: "auto" | "manual" };

type ConversaCrm = {
  id: string; status?: string; channel?: string; unreadCount?: number; lastMessageAt?: string | null; lastInboundAt?: string | null; lastMessageDirection?: string | null;
  assignedToId?: string | null; assignedTo?: { id?: string; name?: string; type?: string } | null;
  contact?: { id?: string; name?: string | null } | null;
  hasHumanReply?: boolean; createdAt?: string | null; closedAt?: string | null; updatedAt?: string | null;
  lastMessagePreview?: { content?: string | null; direction?: string | null } | null;
  lastInboundPreview?: { content?: string | null } | null;
};
type ListaConversas = { items?: ConversaCrm[]; hasMore?: boolean; nextCursor?: string | null };
type MensagemCrm = { id?: string; content?: string | null; createdAt?: string; direction?: string; messageType?: string; senderName?: string | null; authorType?: string };
type PipelineCrm = { id?: string; number?: number; name?: string; stages?: Array<{ id?: string; name?: string; position?: number }> };
export type { NegocioCrm };
export type Funil = { id: string; numero: number | null; nome: string; etapas: Array<{ id: string; nome: string; posicao: number }> };
type NegocioCrm = {
  id?: string; number?: number; title?: string | null; status?: string | null; contactId?: string | null; stageId?: string | null; lastInteractionAt?: string | null;
  ownerId?: string | null; owner?: { id?: string; name?: string | null } | null; createdAt?: string | null; updatedAt?: string | null;
  contact?: { name?: string | null } | null; stage?: { name?: string | null; pipeline?: { name?: string | null } | null } | null;
};
export type Negocio = { id: string; numero: number; titulo: string | null; status: string | null; contatoId: string; contato: string | null; etapa: string | null; funil: string | null };
type Mensagens = { messages?: MensagemCrm[]; hasMore?: boolean; canReply?: boolean; session?: { active?: boolean; expiresAt?: string | null } | null };

/** Minúsculas, sem acento e com espaços simples. */
export function normalizarNome(nome: string): string {
  return nome.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim();
}

/** O nome do CRM ("Ketly Carvalho") está contido, palavra a palavra e em ordem, no nome do painel ("Ketly Carvalho da Silva")? */
export function nomeCorresponde(nomeCrm: string, nomePainel: string): boolean {
  const crm = normalizarNome(nomeCrm).split(" ").filter(Boolean);
  const painel = normalizarNome(nomePainel).split(" ").filter(Boolean);
  if (!crm.length || crm[0] !== painel[0]) return false; // o primeiro nome precisa bater
  let i = 0;
  for (const parte of painel) if (parte === crm[i]) i += 1;
  return i === crm.length;
}

/**
 * Etapas só de automação (CRM + agente de IA): captação dos dados, resumo do currículo e cruzamento com as vagas (Lead de Entrada,
 * Atendimento IA - Inicial, Match de Vagas - Início) e criação de leads/disparos de WhatsApp (Ativações). Ninguém da operação
 * atende nelas: ficam fora dos blocos e das listas da operação, salvo se pedidas pelo nome.
 */
const ETAPAS_AUTOMATICAS = [/^lead de entrada$/, /^atendimento ia\b/, /^match de vagas\b/, /^ativacoes$/];
const semAcento = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
export function etapaAutomatica(nome: string): boolean {
  const n = semAcento(nome);
  return ETAPAS_AUTOMATICAS.some((r) => r.test(n));
}
/** Etapa em que a operação trabalha: nem automática, nem final (Ganho/Perdido). */
export function etapaDaOperacao(nome: string): boolean {
  return !etapaAutomatica(nome) && !/^(ganho|perdido)$/.test(semAcento(nome));
}

/** Pode ver a conversa? Administrador (atendenteId null) vê todas; os demais, as próprias e as da FILA (IA ou sem atendente). */
export function podeVer(c: ConversaCrm, atendenteId: string | null): boolean {
  if (!atendenteId) return true;
  if (c.assignedToId === atendenteId || c.assignedTo?.id === atendenteId) return true;
  return !c.assignedTo?.id || (c.assignedTo.type !== undefined && c.assignedTo.type !== "HUMAN");
}

export class CrmAtendimentoService {
  private cacheAtendentes: { quando: number; lista: Atendente[] } | null = null;

  constructor(private readonly db: Pool, private readonly crm: CrmFn = crmRequest) {}

  /** Chamada ao CRM com erro controlado (o modelo e a tela recebem uma mensagem clara, nunca detalhes da chave). */
  private async req<T>(caminho: string): Promise<T> {
    try {
      return await this.crm<T>(caminho);
    } catch (erro) {
      const status = Number((erro as { status?: number }).status ?? 0);
      if (status === 401 || status === 403) throw new AppError(503, "CRM_SEM_PERMISSAO", "A chave do CRM não tem permissão para esta consulta.");
      if (erro instanceof AppError) throw erro;
      throw new AppError(503, "CRM_INDISPONIVEL", "O CRM não respondeu agora. Tente de novo em instantes.");
    }
  }

  /** Atendentes humanos que aparecem nas conversas do CRM (cache de 10 min). */
  async atendentes(): Promise<Atendente[]> {
    if (this.cacheAtendentes && Date.now() - this.cacheAtendentes.quando < 600_000) return this.cacheAtendentes.lista;
    const porId = new Map<string, Atendente>();
    let cursor: string | null = null;
    for (let pagina = 0; pagina < 15; pagina += 1) {
      const params = new URLSearchParams({ perPage: "100" });
      if (cursor) params.set("cursor", cursor);
      const lista = await this.req<ListaConversas>(`/api/conversations?${params}`);
      for (const c of lista.items ?? []) {
        const a = c.assignedTo;
        if (a?.id && a.name && a.type === "HUMAN") porId.set(a.id, { id: a.id, nome: a.name, tipo: a.type });
      }
      if (!lista.hasMore || !lista.nextCursor) break;
      cursor = lista.nextCursor;
    }
    const resultado = [...porId.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
    this.cacheAtendentes = { quando: Date.now(), lista: resultado };
    return resultado;
  }

  async vinculoSalvo(usuarioId: string): Promise<Vinculo | null> {
    const { rows } = await this.db.query("SELECT crm_usuario_id, crm_nome, origem FROM dna_work.crm_usuario_vinculo WHERE id_usuario = $1", [usuarioId]);
    return (rows[0] as Vinculo | undefined) ?? null;
  }

  /** Vínculo do colaborador: o salvo; senão tenta pelo nome (só se houver exatamente um atendente correspondente) e grava. */
  async vinculoDe(usuario: { id: string; nome: string }): Promise<Vinculo | null> {
    const salvo = await this.vinculoSalvo(usuario.id);
    if (salvo) return salvo;
    const candidatos = (await this.atendentes()).filter((a) => nomeCorresponde(a.nome, usuario.nome));
    if (candidatos.length !== 1) return null;
    const [a] = candidatos;
    await this.db.query(
      `INSERT INTO dna_work.crm_usuario_vinculo (id_usuario, crm_usuario_id, crm_nome, origem) VALUES ($1, $2, $3, 'auto')
       ON CONFLICT (id_usuario) DO NOTHING`,
      [usuario.id, a.id, a.nome],
    );
    return { crm_usuario_id: a.id, crm_nome: a.nome, origem: "auto" };
  }

  /** Administrador: define (ou remove, com null) o vínculo manual. */
  async definirVinculo(usuarioId: string, crmUsuarioId: string | null) {
    if (!crmUsuarioId) {
      await this.db.query("DELETE FROM dna_work.crm_usuario_vinculo WHERE id_usuario = $1", [usuarioId]);
      return null;
    }
    const atendente = (await this.atendentes()).find((a) => a.id === crmUsuarioId);
    if (!atendente) throw new AppError(422, "ATENDENTE_DESCONHECIDO", "Atendente não encontrado nas conversas do CRM.");
    await this.db.query(
      `INSERT INTO dna_work.crm_usuario_vinculo (id_usuario, crm_usuario_id, crm_nome, origem, atualizado_em) VALUES ($1, $2, $3, 'manual', now())
       ON CONFLICT (id_usuario) DO UPDATE SET crm_usuario_id = EXCLUDED.crm_usuario_id, crm_nome = EXCLUDED.crm_nome, origem = 'manual', atualizado_em = now()`,
      [usuarioId, atendente.id, atendente.nome],
    );
    return { crm_usuario_id: atendente.id, crm_nome: atendente.nome, origem: "manual" as const };
  }

  /** Painel do administrador: cada colaborador com o vínculo (salvo ou sugerido pelo nome) e a lista de atendentes. */
  async painelVinculos() {
    const [{ rows: usuarios }, atendentes] = await Promise.all([
      this.db.query(
        `SELECT u.id::text AS id, u.nome, u.email, u.ativo, v.crm_usuario_id, v.crm_nome, v.origem
         FROM dna_work.app_usuario u LEFT JOIN dna_work.crm_usuario_vinculo v ON v.id_usuario = u.id ORDER BY u.ativo DESC, lower(u.nome)`,
      ),
      this.atendentes().catch(() => null),
    ]);
    return {
      crm_disponivel: atendentes !== null,
      atendentes: atendentes ?? [],
      usuarios: usuarios.map((u) => {
        const sugestoes = !u.crm_usuario_id && atendentes ? atendentes.filter((a) => nomeCorresponde(a.nome, u.nome)) : [];
        return {
          id: u.id, nome: u.nome, email: u.email, ativo: u.ativo,
          vinculo: u.crm_usuario_id ? { crm_usuario_id: u.crm_usuario_id, crm_nome: u.crm_nome, origem: u.origem } : null,
          sugestao: sugestoes.length === 1 ? { crm_usuario_id: sugestoes[0].id, crm_nome: sugestoes[0].nome } : null,
          ambiguo: sugestoes.length > 1,
        };
      }),
    };
  }

  /** Conversas do atendente (ou de todos, para o administrador sem filtro). */
  async conversas(filtro: { atendenteId: string | null; status: "abertas" | "todas"; busca?: string; contatoId?: string; limite: number; fila?: boolean }) {
    const doAtendente = (c: ConversaCrm) => c.assignedToId === filtro.atendenteId || c.assignedTo?.id === filtro.atendenteId;
    // Sem busca, as conversas de UM atendente vêm das conversas lidas (a API ignora assignedToId; antes vinha vazio
    // para quem tem poucas conversas entre milhares).
    if (filtro.atendenteId && !filtro.fila && !filtro.busca && !filtro.contatoId) {
      const [abertas, resolvidas] = await Promise.all([
        this.conversasAbertas(),
        filtro.status === "todas" ? this.conversasResolvidas() : Promise.resolve({ lista: [] as ConversaCrm[] }),
      ]);
      const minhas = [...abertas.lista, ...resolvidas.lista].filter(doAtendente)
        .sort((a, b) => String(b.lastMessageAt ?? "").localeCompare(String(a.lastMessageAt ?? "")));
      return { itens: minhas.slice(0, filtro.limite), temMais: minhas.length > filtro.limite };
    }
    const params = new URLSearchParams({ perPage: String(filtro.atendenteId ? Math.max(filtro.limite, 50) : filtro.limite) });
    if (filtro.status === "abertas") params.set("status", "OPEN");
    if (filtro.busca) params.set("search", filtro.busca);
    if (filtro.contatoId) params.set("contactId", filtro.contatoId);
    const lista = await this.req<ListaConversas>(`/api/conversations?${params}`);
    // Defesa extra: mesmo que o CRM ignore o filtro, nada de outro atendente sai daqui.
    const itens = (lista.items ?? []).filter((c) => (filtro.fila ? podeVer(c, filtro.atendenteId) : !filtro.atendenteId || doAtendente(c))).slice(0, filtro.limite);
    return { itens, temMais: Boolean(lista.hasMore) };
  }


  // ---------------------------------------------------------------- funil (pipelines, etapas e quem está esperando resposta)

  private cacheFunis: { quando: number; lista: Funil[] } | null = null;

  /** Link do negócio no Bwipo (o atendente clica e responde lá). */
  linkNegocio(funilNumero: number | null, negocioNumero: number): string {
    const base = (process.env.CRM_DNA_APP_URL || "https://dnawork.bwipo.com").replace(/\/+$/, "");
    return `${base}/pipeline?${funilNumero ? `pipeline=${funilNumero}&` : ""}deal=${negocioNumero}`;
  }

  /** Funis (pipelines) com as etapas em ordem. Cache de 10 min. */
  async funis(): Promise<Funil[]> {
    if (this.cacheFunis && Date.now() - this.cacheFunis.quando < 600_000) return this.cacheFunis.lista;
    const bruto = await this.req<unknown>("/api/pipelines");
    const lista = (Array.isArray(bruto) ? bruto : ((bruto as { items?: unknown[] })?.items ?? [])) as PipelineCrm[];
    const funis = lista.filter((p) => p.id && p.name).map((p) => ({
      id: String(p.id), numero: typeof p.number === "number" ? p.number : null, nome: String(p.name),
      etapas: (p.stages ?? []).filter((s) => s.id && s.name).map((s) => ({ id: String(s.id), nome: String(s.name), posicao: Number(s.position ?? 0) }))
        .sort((a, b) => a.posicao - b.posicao),
    }));
    this.cacheFunis = { quando: Date.now(), lista: funis };
    return funis;
  }

  /** Quantos negócios ABERTOS há na etapa (o CRM devolve o total). */
  async contarAbertos(etapaId: string): Promise<number> {
    const r = await this.req<{ total?: number }>(`/api/deals?stageId=${encodeURIComponent(etapaId)}&status=OPEN&perPage=1`);
    return Number(r.total ?? 0);
  }

  /** Negócios abertos de uma etapa (até `maximo`), com contato e número. O CRM aceita 500 por página. */
  async negociosAbertos(etapaId: string, maximo = 3000): Promise<NegocioCrm[]> {
    const todos: NegocioCrm[] = [];
    for (let pagina = 1; todos.length < maximo && pagina <= 10; pagina += 1) {
      const r = await this.req<{ items?: NegocioCrm[]; hasMore?: boolean }>(`/api/deals?stageId=${encodeURIComponent(etapaId)}&status=OPEN&perPage=500&page=${pagina}`);
      const lote = r.items ?? [];
      todos.push(...lote);
      if (!r.hasMore || lote.length < 500) break;
    }
    return todos.slice(0, maximo);
  }

  // A API do CRM IGNORA o filtro por atendente (assignedToId) e não filtra "aguardando resposta": para recortar por atendente
  // é preciso ler as conversas e filtrar aqui. Ler tudo leva ~20 s no CRM real (3.000+ abertas), mais que o limite de uma
  // ferramenta (medido: 10.000+ abertas, ~1 min); então cada leitura fica guardada (até 1 h) e é refeita em segundo plano quando tem
  // mais de 5 min e alguém consulta. Sem leitura nenhuma, espera até 15 s e, se não der, avisa para tentar de novo. Uma leitura é
  // feita ao subir o servidor (aquecer); depois, só quando alguém usa (sem varredura contínua).
  private instantaneos = new Map<string, { quando: number; lista: unknown[] }>();
  private lendo = new Map<string, Promise<unknown[]>>();

  private ler<T>(chave: string, ler: () => Promise<T[]>): Promise<T[]> {
    const andamento = this.lendo.get(chave) as Promise<T[]> | undefined;
    if (andamento) return andamento;
    const p = ler()
      .then((lista) => { this.instantaneos.set(chave, { quando: Date.now(), lista }); return lista; })
      .finally(() => { this.lendo.delete(chave); });
    this.lendo.set(chave, p);
    return p;
  }

  private async instantaneo<T>(chave: string, ler: () => Promise<T[]>, esperaMs: number): Promise<{ lista: T[]; atualizadoEm: string }> {
    const cache = this.instantaneos.get(chave) as { quando: number; lista: T[] } | undefined;
    const idade = cache ? Date.now() - cache.quando : Infinity;
    if (cache && idade < 60 * 60_000) {
      if (idade > 5 * 60_000) void this.ler(chave, ler).catch(() => undefined);
      return { lista: cache.lista, atualizadoEm: new Date(cache.quando).toISOString() };
    }
    const leitura = this.ler(chave, ler);
    let prazo: ReturnType<typeof setTimeout> | undefined;
    const tempo = new Promise<null>((ok) => { prazo = setTimeout(() => ok(null), esperaMs); });
    const lista = await Promise.race([leitura, tempo]).finally(() => clearTimeout(prazo));
    if (!lista) {
      leitura.catch(() => undefined);
      throw new AppError(503, "CRM_PREPARANDO", "Estou carregando os dados do CRM (primeira consulta depois de um tempo). Tente de novo em cerca de 1 minuto.");
    }
    return { lista, atualizadoEm: new Date(this.instantaneos.get(chave)?.quando ?? Date.now()).toISOString() };
  }

  /** Páginas de 200 conversas; `parar` decide, pela página lida, se não vale ler a próxima. */
  private async paginas(status: "OPEN" | "RESOLVED", maxPaginas: number, parar?: (lote: ConversaCrm[]) => boolean): Promise<ConversaCrm[]> {
    const todas: ConversaCrm[] = [];
    let cursor: string | null = null;
    for (let pagina = 0; pagina < maxPaginas; pagina += 1) {
      const params = new URLSearchParams({ perPage: "200", status });
      if (cursor) params.set("cursor", cursor);
      const lista = await this.req<ListaConversas>(`/api/conversations?${params}`);
      const lote = lista.items ?? [];
      todas.push(...lote);
      if (!lista.hasMore || !lista.nextCursor || parar?.(lote)) break;
      cursor = lista.nextCursor;
    }
    return todas;
  }

  /** Todas as conversas abertas (até 30.000). */
  conversasAbertas(esperaMs = 15_000) {
    return this.instantaneo("abertas", () => this.paginas("OPEN", 150), esperaMs);
  }

  /**
   * Todos os cards (negócios) ABERTOS de um funil, com a etapa. A equipe trabalha pelo pipeline: o consultor move o card
   * manualmente e o DONO do card (ownerId) é quem atende. Guardado como as conversas (atualiza em segundo plano).
   */
  async cardsDoFunil(funil: Funil, esperaMs = 15_000) {
    return this.instantaneo(`funil:${funil.id}`, async () => {
      const etapas = funil.etapas.filter((e) => !/^(ganho|perdido)$/i.test(e.nome.trim()));
      const porEtapa: NegocioCrm[][] = [];
      for (let i = 0; i < etapas.length; i += 4) {
        porEtapa.push(...await Promise.all(etapas.slice(i, i + 4).map((e) => this.negociosAbertos(e.id, 5000))));
      }
      return porEtapa.flatMap((lista, i) => lista.map((n) => ({ ...n, stageId: n.stageId ?? etapas[i].id })));
    }, esperaMs);
  }

  /**
   * Etapas do funil Candidaturas para o bloco "Quais pessoas estão sem resposta?" do DNA AI, com quantos cards o colaborador
   * tem em cada uma (próprios + sem dono; administrador: todos). Sem a leitura dos cards pronta em 3 s, vai sem contagem.
   */
  async etapasParaUsuario(usuario: { id: string; nome: string }, admin: boolean) {
    const funil = (await this.funis()).find((f) => /candidat/i.test(f.nome));
    if (!funil) return { funil: null, etapas: [], recorte: "todos" as const, contagem: false };
    const etapas = funil.etapas.filter((e) => etapaDaOperacao(e.nome));
    const vinculo = admin ? null : await this.vinculoDe(usuario).catch(() => null);
    const recorte = admin ? ("todos" as const) : vinculo ? ("proprios" as const) : ("sem_vinculo" as const);
    let cards: NegocioCrm[] | null = null;
    if (recorte !== "sem_vinculo") cards = await this.cardsDoFunil(funil, 3_000).then((r) => r.lista).catch(() => null);
    const meu = (n: NegocioCrm) => { const dono = n.ownerId ?? n.owner?.id ?? null; return admin || !dono || dono === vinculo?.crm_usuario_id; };
    return {
      funil: funil.nome,
      recorte,
      contagem: cards !== null,
      etapas: etapas.map((e) => ({ nome: e.nome, cards: cards ? cards.filter((n) => n.stageId === e.id && meu(n)).length : null })),
    };
  }

  /** Primeira leitura ao subir o servidor, para a primeira consulta não esperar. */
  aquecer(): void {
    void this.funis().then((fs) => { const c = fs.find((f) => /candidat/i.test(f.nome)); if (c) void this.cardsDoFunil(c, 0).catch(() => undefined); }).catch(() => undefined);
    void this.conversasAbertas(0).catch(() => undefined);
    void this.conversasResolvidas(0).catch(() => undefined);
  }

  /** Conversas resolvidas nos últimos 14 dias (a lista vem da mais recente para a mais antiga). */
  conversasResolvidas(esperaMs = 15_000) {
    const corte = Date.now() - 14 * 86_400_000;
    const recente = (c: ConversaCrm) => Date.parse(c.closedAt ?? c.updatedAt ?? c.lastMessageAt ?? "") >= corte;
    return this.instantaneo("resolvidas", async () => (await this.paginas("RESOLVED", 25, (lote) => !lote.some(recente))).filter(recente), esperaMs);
  }

  /** Negócio pelo NÚMERO exato (o mesmo do link do Bwipo: .../pipeline?...&deal=86915). */
  async negocioPorNumero(numero: number): Promise<Negocio | null> {
    const lista = await this.req<{ items?: NegocioCrm[] }>(`/api/deals?search=${numero}&perPage=10`);
    const d = (lista.items ?? []).find((item) => Number(item.number) === numero);
    if (!d?.id || !d.contactId) return null;
    return {
      id: d.id, numero, titulo: d.title ?? null, status: d.status ?? null, contatoId: d.contactId,
      contato: d.contact?.name ?? null, etapa: d.stage?.name ?? null, funil: d.stage?.pipeline?.name ?? null,
    };
  }

  async mensagens(conversaId: string, limite: number): Promise<Mensagens> {
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(conversaId)) throw new AppError(422, "CONVERSA_INVALIDA", "Conversa inválida.");
    return this.req<Mensagens>(`/api/conversations/${encodeURIComponent(conversaId)}/messages?perPage=${limite}`);
  }
}

export type { ConversaCrm, MensagemCrm };
