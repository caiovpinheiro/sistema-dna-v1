import type { Pool } from "pg";
import { AppError } from "../lib/errors.js";
import type { ItemCobranca } from "./asaas.service.js";

/**
 * Contestações de fatura abertas pelas empresas no portal (dna_work.fatura_contestacao, a mesma tabela do portal).
 * Aqui a DNA Work acompanha e responde: em análise, aceita ou recusada, sempre com a resposta que a empresa vê.
 * Aceitar com valores por linha muda o boleto no Asaas (AsaasService.ajustarValor) e refaz a nota fiscal.
 */
export const SITUACOES = ["aberta", "em_analise", "aceita", "recusada"] as const;
export type SituacaoContestacao = (typeof SITUACOES)[number];

type LinhaContestada = {
  indice?: number; nome: string; cargo: string; modalidade: string; valor: number; comentario: string;
  valorSugerido?: number | null; valorAceito?: number | null;
};
export type AjustarCobranca = (idCobranca: string, itens: ItemCobranca[]) => Promise<{ valor: number; valorAnterior: number; vencimento: string; avisos: string[] }>;

export class ContestacaoService {
  constructor(private readonly db: Pool) {}

  private tabela: Promise<void> | null = null;
  private garantir() {
    this.tabela ??= this.db.query(`
      CREATE TABLE IF NOT EXISTS dna_work.fatura_contestacao (
        id uuid PRIMARY KEY,
        id_cobranca uuid NOT NULL,
        id_empresa varchar(40) NOT NULL,
        id_usuario varchar(40),
        itens jsonb NOT NULL DEFAULT '[]'::jsonb,
        motivo text NOT NULL,
        valor_esperado numeric(12,2),
        situacao varchar(20) NOT NULL DEFAULT 'aberta',
        resposta text,
        respondido_por varchar(255),
        criado_em timestamptz NOT NULL DEFAULT now(),
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        respondido_em timestamptz
      );
      ALTER TABLE dna_work.fatura_contestacao ADD COLUMN IF NOT EXISTS valor_aceito numeric(12,2);
    `).then(() => undefined).catch((erro: unknown) => { this.tabela = null; throw erro; });
    return this.tabela;
  }

  async listar(filtro: { situacao?: string }) {
    await this.garantir();
    const abertas = filtro.situacao === "pendentes";
    const params: unknown[] = [];
    const onde = abertas ? "WHERE fc.situacao IN ('aberta', 'em_analise')"
      : filtro.situacao && (SITUACOES as readonly string[]).includes(filtro.situacao) ? `WHERE fc.situacao = $${params.push(filtro.situacao)}` : "";
    const rows = await this.db.query(`
      SELECT fc.id::text, fc.id_cobranca::text, fc.id_empresa, fc.itens, fc.motivo, fc.valor_esperado::float8 AS valor_esperado,
             fc.valor_aceito::float8 AS valor_aceito, fc.situacao, fc.resposta, fc.respondido_por, fc.criado_em::text, fc.respondido_em::text,
             coalesce(e.nome_fantasia, e.razao_social) AS empresa, e.cnpj,
             c.descricao AS fatura, c.valor::float8 AS valor_fatura, c.vencimento::text AS vencimento, c.situacao AS situacao_fatura
      FROM dna_work.fatura_contestacao fc
      LEFT JOIN dna_work.empresa e ON e.id_empresa = fc.id_empresa
      LEFT JOIN dna_work.cobranca_asaas c ON c.id = fc.id_cobranca
      ${onde}
      ORDER BY CASE WHEN fc.situacao IN ('aberta', 'em_analise') THEN 0 ELSE 1 END, fc.criado_em DESC
      LIMIT 300
    `, params);
    return rows.rows;
  }

  async pendentes() {
    await this.garantir();
    // Usado pelo sino do topo: quantas esperam resposta, quantas ninguém abriu ainda e as mais recentes.
    const [contagem, recentes] = await Promise.all([
      this.db.query<{ total: number; novas: number }>(`
        SELECT count(*)::int AS total, count(*) FILTER (WHERE situacao = 'aberta')::int AS novas
        FROM dna_work.fatura_contestacao WHERE situacao IN ('aberta', 'em_analise')`),
      this.db.query<{ id: string; empresa: string | null; fatura: string | null; situacao: string; criado_em: string }>(`
        SELECT fc.id::text, coalesce(e.nome_fantasia, e.razao_social) AS empresa, c.descricao AS fatura, fc.situacao, fc.criado_em::text
        FROM dna_work.fatura_contestacao fc
        LEFT JOIN dna_work.empresa e ON e.id_empresa = fc.id_empresa
        LEFT JOIN dna_work.cobranca_asaas c ON c.id = fc.id_cobranca
        WHERE fc.situacao IN ('aberta', 'em_analise')
        ORDER BY (fc.situacao = 'aberta') DESC, fc.criado_em DESC
        LIMIT 6`),
    ]);
    return { total: contagem.rows[0]?.total ?? 0, novas: contagem.rows[0]?.novas ?? 0, itens: recentes.rows };
  }

  /**
   * Responde a contestação. Ao aceitar, `linhas` traz o valor aceito de cada linha contestada (pela posição na
   * contestação); se algum valor mudar, o boleto é ajustado no Asaas antes de gravar a resposta. Se o Asaas recusar,
   * nada é gravado e a contestação continua aberta.
   */
  async responder(id: string, input: { situacao: SituacaoContestacao; resposta?: string; linhas?: Array<{ posicao: number; valor: number }> }, quem: string, ajustar?: AjustarCobranca) {
    await this.garantir();
    const resposta = (input.resposta ?? "").trim();
    const final = input.situacao === "aceita" || input.situacao === "recusada";
    if (final && resposta.length < 5) throw new AppError(422, "RESPOSTA_OBRIGATORIA", "Escreva a resposta para a empresa (ela vê no portal).");
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      const atual = (await client.query<{ situacao: string; id_cobranca: string; itens: LinhaContestada[] }>(
        "SELECT situacao, id_cobranca::text AS id_cobranca, itens FROM dna_work.fatura_contestacao WHERE id::text = $1 FOR UPDATE",
        [id],
      )).rows[0];
      if (!atual) throw new AppError(404, "NAO_ENCONTRADO", "Contestação não encontrada.");
      if (atual.situacao === "aceita" || atual.situacao === "recusada") {
        throw new AppError(409, "CONTESTACAO_ENCERRADA", "Esta contestação já foi respondida.");
      }
      const linhasContestacao = [...(atual.itens ?? [])];
      let valorAceito: number | null = null;
      let ajuste: Awaited<ReturnType<AjustarCobranca>> | null = null;
      if (input.situacao === "aceita" && input.linhas?.length) {
        const cobranca = (await client.query<{ situacao: string; valor: number; itens: ItemCobranca[] | null }>(
          "SELECT situacao, valor::float8 AS valor, itens FROM dna_work.cobranca_asaas WHERE id::text = $1",
          [atual.id_cobranca],
        )).rows[0];
        if (!cobranca) throw new AppError(404, "NAO_ENCONTRADO", "A cobrança desta contestação não existe mais.");
        const itensCobranca = (cobranca.itens ?? []).map((item) => ({ ...item }));
        let mudou = false;
        for (const pedido of input.linhas) {
          const linha = linhasContestacao[pedido.posicao];
          if (!linha) throw new AppError(422, "LINHA_INVALIDA", "Linha da contestação não encontrada.");
          const valor = Math.round(pedido.valor * 100) / 100;
          if (!Number.isFinite(valor) || valor < 0) throw new AppError(422, "VALOR_INVALIDO", `Valor inválido para ${linha.nome}.`);
          // A linha da cobrança: pela posição gravada; contestações antigas (sem posição), por nome e valor.
          const posicao = linha.indice != null && itensCobranca[linha.indice]?.nome === linha.nome ? linha.indice
            : itensCobranca.findIndex((item) => item.nome === linha.nome && Number(item.valor) === Number(linha.valor));
          if (posicao < 0) throw new AppError(409, "RELATORIO_MUDOU", `A linha de ${linha.nome} não está mais no relatório da fatura.`);
          linhasContestacao[pedido.posicao] = { ...linha, valorAceito: valor };
          if (Math.abs(Number(itensCobranca[posicao].valor) - valor) >= 0.005) {
            itensCobranca[posicao] = { ...itensCobranca[posicao], valor_original: itensCobranca[posicao].valor_original ?? Number(itensCobranca[posicao].valor), valor };
            mudou = true;
          }
        }
        if (mudou) {
          if (!ajustar) throw new AppError(503, "AJUSTE_INDISPONIVEL", "Ajuste de cobrança indisponível.");
          if (cobranca.situacao !== "aberta") throw new AppError(409, "COBRANCA_NAO_ABERTA", "Esta fatura já foi paga ou cancelada: o boleto não pode mudar de valor. Aceite sem mudar os valores e combine o acerto com a empresa.");
          ajuste = await ajustar(atual.id_cobranca, itensCobranca);
          valorAceito = ajuste.valor;
        } else {
          valorAceito = cobranca.valor;
        }
      }
      await client.query(`
        UPDATE dna_work.fatura_contestacao
        SET situacao = $2, resposta = COALESCE(NULLIF($3, ''), resposta), respondido_por = $4, atualizado_em = now(),
            respondido_em = CASE WHEN $5 THEN now() ELSE respondido_em END,
            itens = $6::jsonb, valor_aceito = COALESCE($7, valor_aceito)
        WHERE id::text = $1
      `, [id, input.situacao, resposta, quem, final, JSON.stringify(linhasContestacao), valorAceito]);
      await client.query("COMMIT");
      const item = (await this.listar({})).find((linha) => linha.id === id);
      return { ...item, ajuste };
    } catch (erro) {
      await client.query("ROLLBACK");
      throw erro;
    } finally {
      client.release();
    }
  }
}
