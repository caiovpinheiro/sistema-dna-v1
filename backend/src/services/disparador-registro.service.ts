import { AppError } from "../lib/errors.js";
import { CrmApiError } from "../origem/crm-dna.js";
import { normalizePhone } from "../origem/phone.js";
import { many, one, type Db } from "../repositories/sql.js";
import { comRitmoPadrao, DESTINO, type CrmFn, type ResultadoCriar } from "./disparador.service.js";

/** Quantas pessoas por chamada de "Consultar andamento" (a tela manda em lotes). */
export const LIMITE_ANDAMENTO = 50;

export type LoteResumo = {
  id: string;
  criadoEm: string;
  criadoPor: string;
  etiqueta: string | null;
  arquivo: string | null;
  funil: string;
  fase: string;
  andamentoEm: string | null;
  total: number;
  criados: number;
  jaEstavam: number;
  erros: number;
  responderam: number;
  conferidos: number;
};

export type PessoaRegistro = {
  id: string;
  telefone: string;
  nome: string | null;
  status: ResultadoCriar["status"];
  motivo: string | null;
  contatoId: string | null;
  dealId: string | null;
  criadoEm: string;
  dealNumero: number | null;
  funilNumero: number | null;
  funilAtual: string | null;
  etapaAtual: string | null;
  statusDeal: string | null;
  respondeu: boolean | null;
  resposta: string | null;
  respondeuEm: string | null;
  ultimaMensagemEm: string | null;
  atendente: string | null;
  andamentoEm: string | null;
  andamentoErro: string | null;
  link: string | null;
};

type LinhaPessoa = {
  id: string; telefone: string; nome: string | null; status: ResultadoCriar["status"]; motivo: string | null; contato_id: string | null; deal_id: string | null;
  criado_em: Date; deal_numero: number | null; funil_numero: number | null; funil_atual: string | null; etapa_atual: string | null; status_deal: string | null;
  respondeu: boolean | null; resposta: string | null; respondeu_em: Date | null; ultima_mensagem_em: Date | null; atendente: string | null;
  andamento_em: Date | null; andamento_erro: string | null;
};

type CrmDealDetalhe = { id: string; number?: number; status?: string | null; stage?: { name?: string | null; pipeline?: { name?: string | null; number?: number } | null } | null };
type CrmConversa = { id: string; lastInboundAt?: string | null; lastMessageAt?: string | null; contact?: { id?: string } | null; assignedTo?: { name?: string | null } | null };
type CrmMensagem = { createdAt?: string; direction?: string; messageType?: string; content?: string | null; isPrivate?: boolean };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const iso = (data: Date | null) => (data ? data.toISOString() : null);

function texto(valor: unknown) {
  return typeof valor === "string" ? valor.trim() : "";
}

/** Link do negócio no Bwipo (o mesmo formato usado no atendimento). */
export function linkDeal(dealNumero: number | null, funilNumero: number | null, env: Record<string, string | undefined> = process.env) {
  if (!dealNumero) return null;
  const base = (env.CRM_DNA_APP_URL || "https://dnawork.bwipo.com").replace(/\/+$/, "");
  return `${base}/pipeline?${funilNumero ? `pipeline=${funilNumero}&` : ""}deal=${dealNumero}`;
}

function pessoa(linha: LinhaPessoa): PessoaRegistro {
  return {
    id: linha.id,
    telefone: linha.telefone,
    nome: linha.nome,
    status: linha.status,
    motivo: linha.motivo,
    contatoId: linha.contato_id,
    dealId: linha.deal_id,
    criadoEm: linha.criado_em.toISOString(),
    dealNumero: linha.deal_numero,
    funilNumero: linha.funil_numero,
    funilAtual: linha.funil_atual,
    etapaAtual: linha.etapa_atual,
    statusDeal: linha.status_deal,
    respondeu: linha.respondeu,
    resposta: linha.resposta,
    respondeuEm: iso(linha.respondeu_em),
    ultimaMensagemEm: iso(linha.ultima_mensagem_em),
    atendente: linha.atendente,
    andamentoEm: iso(linha.andamento_em),
    andamentoErro: linha.andamento_erro,
    link: linkDeal(linha.deal_numero, linha.funil_numero),
  };
}

/** Texto curto da resposta (botão ou mensagem), sem quebras. */
function resumoResposta(mensagem: CrmMensagem) {
  const conteudo = texto(mensagem.content).replace(/\s+/g, " ");
  if (conteudo) return conteudo.slice(0, 300);
  return mensagem.messageType ? `[${mensagem.messageType}]` : "[mensagem]";
}

/**
 * Registro do Disparador pelo CRM no banco do sistema: lotes (cada "Criar"), as pessoas com o resultado e o
 * andamento lido do CRM (etapa atual do deal, se respondeu depois do envio, primeira resposta e atendente).
 */
export class DisparadorRegistroService {
  constructor(
    private readonly db: Db,
    private readonly crm: CrmFn = comRitmoPadrao,
  ) {}

  async criarLote(input: { idUsuario: string | null; criadoPor: string; etiqueta?: string; arquivo?: string }) {
    const linha = await one<{ id: string }>(this.db, `
      INSERT INTO dna_work.disparador_lote (id_usuario, criado_por, etiqueta, arquivo, funil, fase)
      VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      // O admin do ambiente entra com sub "bootstrap-admin" (não é uuid): fica só o e-mail.
      [input.idUsuario && UUID.test(input.idUsuario) ? input.idUsuario : null, input.criadoPor.slice(0, 200), texto(input.etiqueta).slice(0, 80) || null, texto(input.arquivo).slice(0, 200) || null, DESTINO.funil, DESTINO.fase]);
    return { id: linha!.id };
  }

  private async exigirLote(id: string) {
    const lote = await one<{ id: string }>(this.db, "SELECT id FROM dna_work.disparador_lote WHERE id = $1", [id]);
    if (!lote) throw new AppError(404, "LOTE_NAO_ENCONTRADO", "Envio não encontrado. Atualize a página.");
  }

  /** Grava (ou atualiza, se o mesmo telefone voltar no lote) o resultado de cada pessoa. */
  async salvar(loteId: string, itens: Array<{ telefone: string; nome?: string }>, resultados: ResultadoCriar[]) {
    await this.exigirLote(loteId);
    const nomes = new Map(itens.map((item) => [item.telefone, texto(item.nome)]));
    for (const r of resultados) {
      const telefone = (normalizePhone(r.telefone) || r.telefone.replace(/\D/g, "") || r.telefone).slice(0, 20);
      await this.db.query(`
        INSERT INTO dna_work.disparador_pessoa (id_lote, telefone, nome, status, motivo, contato_id, deal_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT (id_lote, telefone) DO UPDATE SET
          nome = COALESCE(EXCLUDED.nome, disparador_pessoa.nome), status = EXCLUDED.status, motivo = EXCLUDED.motivo,
          contato_id = COALESCE(EXCLUDED.contato_id, disparador_pessoa.contato_id), deal_id = COALESCE(EXCLUDED.deal_id, disparador_pessoa.deal_id)`,
        [loteId, telefone, (nomes.get(r.telefone) || "").slice(0, 160) || null, r.status, r.motivo, r.contatoId, r.dealId]);
    }
  }

  async listarLotes(limite = 100): Promise<LoteResumo[]> {
    const linhas = await many<{
      id: string; criado_em: Date; criado_por: string; etiqueta: string | null; arquivo: string | null; funil: string; fase: string; andamento_em: Date | null;
      total: string; criados: string; ja_estavam: string; erros: string; responderam: string; conferidos: string;
    }>(this.db, `
      SELECT l.id, l.criado_em, l.criado_por, l.etiqueta, l.arquivo, l.funil, l.fase, l.andamento_em,
        count(p.id) AS total,
        count(p.id) FILTER (WHERE p.status = 'criado') AS criados,
        count(p.id) FILTER (WHERE p.status = 'ja_estava') AS ja_estavam,
        count(p.id) FILTER (WHERE p.status = 'erro') AS erros,
        count(p.id) FILTER (WHERE p.respondeu) AS responderam,
        count(p.id) FILTER (WHERE p.andamento_em IS NOT NULL) AS conferidos
      FROM dna_work.disparador_lote l
      LEFT JOIN dna_work.disparador_pessoa p ON p.id_lote = l.id
      GROUP BY l.id
      ORDER BY l.criado_em DESC
      LIMIT $1`, [limite]);
    return linhas.map((l) => ({
      id: l.id, criadoEm: l.criado_em.toISOString(), criadoPor: l.criado_por, etiqueta: l.etiqueta, arquivo: l.arquivo, funil: l.funil, fase: l.fase,
      andamentoEm: iso(l.andamento_em), total: Number(l.total), criados: Number(l.criados), jaEstavam: Number(l.ja_estavam), erros: Number(l.erros),
      responderam: Number(l.responderam), conferidos: Number(l.conferidos),
    }));
  }

  async lote(id: string) {
    const [resumo] = (await this.listarLotes(1_000)).filter((l) => l.id === id);
    if (!resumo) throw new AppError(404, "LOTE_NAO_ENCONTRADO", "Envio não encontrado.");
    const pessoas = await many<LinhaPessoa>(this.db, `
      SELECT * FROM dna_work.disparador_pessoa WHERE id_lote = $1
      ORDER BY (status = 'criado') DESC, respondeu DESC NULLS LAST, nome NULLS LAST, telefone`, [id]);
    return { ...resumo, pessoas: pessoas.map(pessoa) };
  }

  /** Para a conferência: em qual envio anterior cada telefone (normalizado) já ganhou deal pelo disparador. */
  async jaEnviados(telefones: string[]): Promise<Map<string, { loteId: string; em: string }>> {
    const lista = [...new Set(telefones.filter(Boolean))];
    if (!lista.length) return new Map();
    const linhas = await many<{ telefone: string; id_lote: string; criado_em: Date }>(this.db, `
      SELECT DISTINCT ON (telefone) telefone, id_lote, criado_em FROM dna_work.disparador_pessoa
      WHERE status = 'criado' AND telefone = ANY($1::text[])
      ORDER BY telefone, criado_em DESC`, [lista]);
    return new Map(linhas.map((l) => [l.telefone, { loteId: l.id_lote, em: l.criado_em.toISOString() }]));
  }

  /**
   * Lê no CRM o andamento das pessoas pedidas (só as que ganharam deal neste lote) e grava: etapa/status do deal
   * (ou "APAGADO"), se houve mensagem recebida depois da criação, a primeira resposta, a última mensagem e o atendente.
   */
  async andamento(loteId: string, ids: string[]) {
    await this.exigirLote(loteId);
    const linhas = await many<LinhaPessoa>(this.db, `
      SELECT * FROM dna_work.disparador_pessoa
      WHERE id_lote = $1 AND id = ANY($2::uuid[]) AND status = 'criado'`, [loteId, ids]);
    const saida: PessoaRegistro[] = [];
    for (let i = 0; i < linhas.length; i += 6) {
      saida.push(...(await Promise.all(linhas.slice(i, i + 6).map((linha) => this.andamentoDe(linha)))));
    }
    await this.db.query("UPDATE dna_work.disparador_lote SET andamento_em = now() WHERE id = $1", [loteId]);
    return saida;
  }

  private async andamentoDe(linha: LinhaPessoa): Promise<PessoaRegistro> {
    const desde = linha.criado_em.getTime() - 60_000;
    const novo: Partial<LinhaPessoa> = {};
    try {
      if (linha.deal_id) {
        try {
          const resposta = await this.crm<CrmDealDetalhe | { deal?: CrmDealDetalhe }>(`/api/deals/${encodeURIComponent(linha.deal_id)}`);
          const deal = ("deal" in resposta && resposta.deal ? resposta.deal : resposta) as CrmDealDetalhe;
          Object.assign(novo, {
            deal_numero: typeof deal.number === "number" ? deal.number : null,
            funil_numero: typeof deal.stage?.pipeline?.number === "number" ? deal.stage.pipeline.number : null,
            funil_atual: texto(deal.stage?.pipeline?.name) || null,
            etapa_atual: texto(deal.stage?.name) || null,
            status_deal: texto(deal.status).toUpperCase().slice(0, 12) || null,
          });
        } catch (error) {
          if (!(error instanceof CrmApiError && error.status === 404)) throw error;
          Object.assign(novo, { etapa_atual: null, status_deal: "APAGADO" });
        }
      }
      const conversas = (await this.crm<{ items?: CrmConversa[] }>(`/api/conversations?search=${encodeURIComponent(linha.telefone)}&perPage=5`)).items ?? [];
      const conversa = conversas.find((c) => linha.contato_id && c.contact?.id === linha.contato_id) ?? conversas[0];
      const recebida = conversa?.lastInboundAt ? Date.parse(conversa.lastInboundAt) : NaN;
      Object.assign(novo, {
        atendente: texto(conversa?.assignedTo?.name) || null,
        ultima_mensagem_em: conversa?.lastMessageAt ? new Date(conversa.lastMessageAt) : null,
        respondeu: Number.isFinite(recebida) && recebida >= desde,
        resposta: null,
        respondeu_em: null,
      });
      if (conversa && novo.respondeu) {
        const mensagens = (await this.crm<{ messages?: CrmMensagem[] }>(`/api/conversations/${encodeURIComponent(conversa.id)}/messages?perPage=50`)).messages ?? [];
        const primeira = mensagens
          .filter((m) => m.direction === "in" && !m.isPrivate && m.createdAt && Date.parse(m.createdAt) >= desde)
          .sort((a, b) => Date.parse(a.createdAt!) - Date.parse(b.createdAt!))[0];
        novo.resposta = primeira ? resumoResposta(primeira) : null;
        novo.respondeu_em = primeira?.createdAt ? new Date(primeira.createdAt) : new Date(recebida);
      }
      novo.andamento_erro = null;
    } catch (error) {
      novo.andamento_erro = (error instanceof Error ? error.message : "Falha ao ler o CRM.").slice(0, 300);
    }
    const atualizada = await one<LinhaPessoa>(this.db, `
      UPDATE dna_work.disparador_pessoa SET
        deal_numero = CASE WHEN $2 THEN $3 ELSE deal_numero END,
        funil_numero = CASE WHEN $2 THEN $4 ELSE funil_numero END,
        funil_atual = CASE WHEN $2 THEN $5 ELSE funil_atual END,
        etapa_atual = CASE WHEN $2 THEN $6 ELSE etapa_atual END,
        status_deal = CASE WHEN $2 THEN $7 ELSE status_deal END,
        respondeu = CASE WHEN $8 THEN $9 ELSE respondeu END,
        resposta = CASE WHEN $8 THEN $10 ELSE resposta END,
        respondeu_em = CASE WHEN $8 THEN $11 ELSE respondeu_em END,
        ultima_mensagem_em = CASE WHEN $8 THEN $12 ELSE ultima_mensagem_em END,
        atendente = CASE WHEN $8 THEN $13 ELSE atendente END,
        andamento_erro = $14,
        andamento_em = now()
      WHERE id = $1 RETURNING *`, [
      linha.id,
      "status_deal" in novo, novo.deal_numero ?? null, novo.funil_numero ?? null, novo.funil_atual ?? null, novo.etapa_atual ?? null, novo.status_deal ?? null,
      "respondeu" in novo, novo.respondeu ?? null, novo.resposta ?? null, novo.respondeu_em ?? null, novo.ultima_mensagem_em ?? null, novo.atendente ?? null,
      novo.andamento_erro ?? null,
    ]);
    return pessoa(atualizada!);
  }
}

