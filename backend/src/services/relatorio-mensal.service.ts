import type { Pool } from "pg";
import { AppError } from "../lib/errors.js";
import { montarRelatorio, mesValido, mesesAte, ultimoMesFechado, type DadosRelatorio } from "../lib/metricas/relatorio.js";
import { CODIGOS_POR_STATUS } from "../lib/vaga-status.js";
import { many, one } from "../repositories/sql.js";
import { numero } from "./metricas.service.js";

/**
 * Mês (AAAA-MM) de uma data legada em texto "AAAA/MM/DD". Compara texto em vez de converter para data,
 * porque há datas impossíveis gravadas (ex.: mês 13) que derrubariam o to_date.
 */
const MES_LEGADO = (coluna: string) => `CASE WHEN ${coluna} ~ '^[0-9]{4}/[0-9]{2}' THEN replace(left(${coluna}, 7), '/', '-') END`;

/**
 * Relatório mensal (item 3 do Informe): receita, gasto do C6, vagas e colocações do mês e dos dois anteriores.
 * Só administrador (bloqueio de /api/v1/metricas em app.ts). Só leitura; não devolve dado pessoal.
 */
export class RelatorioMensalService {
  constructor(private readonly db: Pool, private readonly statusDesfeito = 3) {}

  async relatorio(filtro: { mes?: string } = {}, agora = new Date()) {
    const mes = filtro.mes ?? ultimoMesFechado(agora);
    if (!mesValido(mes)) throw new AppError(400, "MES_INVALIDO", "Informe o mês no formato AAAA-MM.");
    const meses = mesesAte(mes, 3);
    const desfeito = this.statusDesfeito;

    const [receitaLegado, receitaAsaas, contratacoes, vagasFechadas, demissoes, vagasAbertas, emAberto] = await Promise.all([
      // Faturamento antigo, por mês de referência. Sem as faturas "Matriz" (subfaturas de filial já somadas na fatura-mãe) e sem as canceladas.
      many<DadosRelatorio["receitaLegado"][number]>(this.db, `
        SELECT f.ano || '-' || lpad(f.mes, 2, '0') AS mes,
               count(*)::int AS cobrancas,
               sum(${numero("f.valor_final")}) AS faturado,
               sum(CASE WHEN f.status_fatura = 1 THEN ${numero("f.valor_final")} ELSE 0 END) AS pago
        FROM dna_work.fatura f
        WHERE coalesce(f.tipo_fatura, '') <> 'Matriz' AND f.status_fatura IS DISTINCT FROM 2
          AND f.ano || '-' || lpad(f.mes, 2, '0') = ANY($1::text[])
        GROUP BY 1`, [meses]),
      // Faturamento novo (Asaas): a referência vem da descrição "Faturamento MM/AAAA". Sem canceladas nem a cobrança de teste.
      many<DadosRelatorio["receitaAsaas"][number]>(this.db, `
        SELECT mes, count(*)::int AS cobrancas, sum(valor) AS faturado, sum(CASE WHEN situacao = 'paga' THEN valor ELSE 0 END) AS pago
        FROM (
          SELECT r[2] || '-' || lpad(r[1], 2, '0') AS mes, c.valor, c.situacao
          FROM dna_work.cobranca_asaas c, regexp_match(c.descricao, 'Faturamento (\\d{1,2})/(\\d{4})') r
          WHERE coalesce(c.situacao, '') <> 'cancelada' AND c.descricao NOT ILIKE 'TESTE%'
        ) x
        WHERE mes = ANY($1::text[])
        GROUP BY mes`, [meses]),
      // Vagas preenchidas: contratações registradas no mês, sem as desfeitas (com quem já foi demitido), por modalidade.
      many<DadosRelatorio["contratacoes"][number]>(this.db, `
        SELECT ${MES_LEGADO("cv.data_contratacao")} AS mes, v.tipo_vaga::text AS tipo, count(*)::int AS total
        FROM dna_work.conratacaovaga cv
        LEFT JOIN dna_work.vaga v ON v.id_vaga::text = cv.id_vaga::text
        WHERE cv.status IS DISTINCT FROM $2 AND ${MES_LEGADO("cv.data_contratacao")} = ANY($1::text[])
        GROUP BY 1, 2`, [meses, desfeito]),
      // Vagas fechadas: vagas diferentes que tiveram contratação no mês.
      many<DadosRelatorio["vagasFechadas"][number]>(this.db, `
        SELECT ${MES_LEGADO("cv.data_contratacao")} AS mes, count(DISTINCT cv.id_vaga)::int AS total
        FROM dna_work.conratacaovaga cv
        WHERE cv.status IS DISTINCT FROM $2 AND ${MES_LEGADO("cv.data_contratacao")} = ANY($1::text[])
        GROUP BY 1`, [meses, desfeito]),
      many<DadosRelatorio["demissoes"][number]>(this.db, `
        SELECT ${MES_LEGADO("cv.data_demicao")} AS mes, count(*)::int AS total
        FROM dna_work.conratacaovaga cv
        WHERE cv.status IS DISTINCT FROM $2 AND ${MES_LEGADO("cv.data_demicao")} = ANY($1::text[])
        GROUP BY 1`, [meses, desfeito]),
      // Vagas abertas no mês: pela data de abertura (sem ela, a data de inclusão no sistema).
      many<DadosRelatorio["vagasAbertas"][number]>(this.db, `
        SELECT coalesce(${MES_LEGADO("v.dataabertura")}, to_char(v.data_adicao, 'YYYY-MM')) AS mes, count(*)::int AS total
        FROM dna_work.vaga v
        WHERE coalesce(${MES_LEGADO("v.dataabertura")}, to_char(v.data_adicao, 'YYYY-MM')) = ANY($1::text[])
        GROUP BY 1`, [meses]),
      // Vagas em aberto hoje: o status "aberta" do sistema (mesma regra da página Vagas).
      one<{ total: number }>(this.db, "SELECT count(*)::int AS total FROM dna_work.vaga WHERE status = ANY($1::int[])", [CODIGOS_POR_STATUS.aberta]),
    ]);

    return {
      calculadoEm: agora.toISOString(),
      ...montarRelatorio(mes, { receitaLegado, receitaAsaas, contratacoes, vagasFechadas, demissoes, vagasAbertas, vagasEmAberto: emAberto?.total ?? 0 }),
    };
  }
}
