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
  id: string; status?: string; channel?: string; unreadCount?: number; lastMessageAt?: string | null; lastMessageDirection?: string | null;
  assignedToId?: string | null; assignedTo?: { id?: string; name?: string; type?: string } | null;
  contact?: { id?: string; name?: string | null } | null;
  lastMessagePreview?: { content?: string | null; direction?: string | null } | null;
};
type ListaConversas = { items?: ConversaCrm[]; hasMore?: boolean; nextCursor?: string | null };
type MensagemCrm = { id?: string; content?: string | null; createdAt?: string; direction?: string; messageType?: string; senderName?: string | null; authorType?: string };
type NegocioCrm = {
  id?: string; number?: number; title?: string | null; status?: string | null; contactId?: string | null;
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
  async conversas(filtro: { atendenteId: string | null; status: "abertas" | "todas"; busca?: string; contatoId?: string; limite: number }) {
    const params = new URLSearchParams({ perPage: String(filtro.limite) });
    if (filtro.atendenteId) params.set("assignedToId", filtro.atendenteId);
    if (filtro.status === "abertas") params.set("status", "OPEN");
    if (filtro.busca) params.set("search", filtro.busca);
    if (filtro.contatoId) params.set("contactId", filtro.contatoId);
    const lista = await this.req<ListaConversas>(`/api/conversations?${params}`);
    // Defesa extra: mesmo que o CRM ignore o filtro, nada de outro atendente sai daqui.
    const itens = (lista.items ?? []).filter((c) => !filtro.atendenteId || c.assignedToId === filtro.atendenteId || c.assignedTo?.id === filtro.atendenteId);
    return { itens, temMais: Boolean(lista.hasMore) };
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
