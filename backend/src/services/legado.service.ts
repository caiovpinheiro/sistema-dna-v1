import { buildRelatorioGrupoPdf, type SecaoRelatorioGrupo } from "../lib/relatorio-grupo-pdf.js";
import type { Db } from "../repositories/sql.js";
import { many, one, REGIME_SQL } from "../repositories/sql.js";
import { condicaoPorPalavras, palavrasDaBusca } from "../lib/busca-texto.js";
import type { AppConfig } from "../config.js";
import { textoHtml } from "../lib/email-modelo.js";
import { enviarEmailMailjet } from "../lib/mailjet.js";
import { AppError } from "../lib/errors.js";
import { notasSugeridas } from "../lib/nota-fiscal.js";
import { classifyRegime, primeiroEmail } from "../lib/normalize.js";
import { randomUUID } from "node:crypto";
import { buscarConferencia, concluirConferencia, conferenciaAguardando, marcarAprovacao, registrarConferencia, temContestacaoAberta } from "../lib/conferencia.js";

type Pagina = { page: number; pageSize: number };

/** Linha do relatório de faturamento (calculada ou editada na tela). */
export type ItemRelatorio = {
  nome: string | null;
  cargo: string | null;
  modalidade: string | null;
  inicio: string | null;
  situacao: string;
  valor: number;
  /** Só no relatório consolidado: a unidade (filial) de onde vem a linha. */
  unidade?: string | null;
  /** Data do desligamento (como no cadastro, AAAA/MM/DD), só em quem saiu. Linha salva antes desta coluna não tem. */
  desligamento?: string | null;
};

/** Chave do relatório salvo: o consolidado da matriz fica separado do relatório só dela. */
function chaveSalva(idEmpresa: string, consolidado: boolean) {
  return consolidado ? `${idEmpresa}#consolidado` : idEmpresa;
}

function totalDe(itens: Array<{ valor: number }>) {
  return Math.round(itens.reduce((soma, item) => soma + (Number(item.valor) || 0), 0) * 100) / 100;
}

function corte(page: number, pageSize: number) {
  const pagina = Number.isFinite(page) && page > 0 ? page : 1;
  const tamanho = Number.isFinite(pageSize) && pageSize > 0 ? Math.min(pageSize, 100) : 50;
  return { pagina, tamanho, offset: (pagina - 1) * tamanho };
}

function texto(value: string | undefined) {
  return value?.trim() ?? "";
}

function statusFatura(status: number | null) {
  if (status === 1) return "Faturado";
  if (status === 2) return "Parcial";
  return "Aberta";
}

function aceitaStatus(filtro: string, status: number | null) {
  if (!filtro) return true;
  if (filtro === "3") return status !== 1;
  if (filtro === "0") return status == null || status === 0;
  if (filtro === "1") return status === 1;
  if (filtro === "2") return status === 2;
  return true;
}

function numero(expr: string) {
  return `CASE WHEN replace(coalesce(${expr}, ''), ',', '.') ~ '^[0-9]+(\\.[0-9]+)?$' THEN replace(${expr}, ',', '.')::numeric ELSE 0 END`;
}

/** Valor de cada contratação pelo cadastro antigo: valor da vaga (vaga_valores) e, sem ele, o da empresa (faturamento_empresa). */
const VALOR_LEGADO = `
  COALESCE(
    CASE WHEN vv.cobra_recorrente::text = '1' THEN ${numero("vv.valor_recorrente")} END,
    CASE WHEN fe.cobra_recorrente::text = '1' THEN ${numero("fe.valor")} END,
    0
  )
  + CASE WHEN cv.data_contratacao LIKE $4 || '%' THEN
      CASE WHEN upper(coalesce(vv.tipo_selecao, fe.tipo_selecao, '')) = 'P'
           THEN ${numero("v.salario")} * ${numero("coalesce(nullif(vv.valor_selecao, ''), fe.valor_selecao)")} / 100
           ELSE ${numero("coalesce(nullif(vv.valor_selecao, ''), fe.valor_selecao)")}
      END
    ELSE 0 END
`;

/**
 * Preço do contrato (public.valor_empresas, alias ve) na frente do cadastro antigo, quando a modalidade está conferida:
 * estágio = taxa mensal por estagiário + taxa de R&S no mês da contratação;
 * CLT = no mês da contratação, % do salário ou valor fixo. Sem preço conferido, vale o cálculo antigo.
 */
const VALOR_CONTRATO = `
  COALESCE(
    CASE WHEN v.tipo_vaga::text = '1' AND ve.est_status = 'ok' AND ve.est_mensal IS NOT NULL THEN
      ve.est_mensal + CASE WHEN cv.data_contratacao LIKE $4 || '%' THEN coalesce(ve.est_rs, 0) ELSE 0 END
    END,
    CASE WHEN v.tipo_vaga::text = '2' AND ve.clt_status = 'ok' AND ve.clt_valor IS NOT NULL THEN
      CASE WHEN cv.data_contratacao LIKE $4 || '%' THEN
        CASE WHEN ve.clt_modelo = 'Percentual' THEN ${numero("v.salario")} * ve.clt_valor / 100 ELSE ve.clt_valor END
      ELSE 0 END
    END,
    (${VALOR_LEGADO})
  )
`;

/**
 * Filtro da situação da vaga herdado do sistema antigo (vaga aberta, cancelada etc. não fatura).
 * Contratação ativa (status 1) fatura sempre: a vaga pode ter ficado "aberta" (contratação feita no sistema antigo)
 * ou ter sido cancelada depois, e a pessoa continua trabalhando.
 * Contratação encerrada com rescisão (data de demissão diferente da data de contratação) também fatura,
 * só no mês da rescisão (o filtro de datas cuida disso). Desistência é gravada com demissão = contratação e não fatura.
 */
const VAGA_FATURAVEL = `(cv.status::text = '1'
  OR (cv.status::text = '2' AND cv.data_demicao ~ '^[0-9]{4}/[0-9]{2}/[0-9]{2}$' AND cv.data_demicao <> cv.data_contratacao)
  OR v.status::text NOT IN ('5', '4', '3', '0', '6'))`;

function periodo(mes: string, ano: string) {
  const mesNum = Number(mes);
  const anoNum = Number(ano);
  const anterior = mesNum === 1 ? { mes: 12, ano: anoNum - 1 } : { mes: mesNum - 1, ano: anoNum };
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    data10e20: `${ano}/${pad(mesNum)}/`,
    data30: `${ano}/${pad(mesNum)}/30`,
    dataInicio10e20: `${anterior.ano}/${pad(anterior.mes)}/`,
    dataInicio30: `${anterior.ano}/${pad(anterior.mes)}/30`,
  };
}

function vencimentoDia10(ano: string, mes: string) {
  const mesNum = Number(mes);
  const anoNum = Number(ano);
  const seguinte = mesNum === 12 ? { mes: 1, ano: anoNum + 1 } : { mes: mesNum + 1, ano: anoNum };
  return `${seguinte.ano}-${String(seguinte.mes).padStart(2, "0")}-10`;
}

/** `relatorio`: só o e-mail do relatório (sem Asaas). `boleto`: gera o boleto (e a nota) e envia relatório e boleto. */
export type ModoEnvio = "relatorio" | "boleto";

/** Texto de `cobranca_email` do envio só do relatório; os outros envios do mês contam como boleto enviado. */
export const TEXTO_SO_RELATORIO = "Relatório (sem boleto)";

/** Corpo do e-mail do faturamento: a tabela do relatório e, quando há, o vencimento e o link do boleto. */
export function emailDoRelatorio(input: {
  empresa: string | null;
  mes: string;
  ano: string;
  itens: ItemRelatorio[];
  total: number;
  boleto: { url: string | null; vencimento: string } | null;
}) {
  const celula = "padding:6px 8px;border-bottom:1px solid #e5e7eb";
  const comUnidade = input.itens.some((linha) => linha.unidade);
  const corpo = input.itens.map((linha) => `
          <tr>
            ${comUnidade ? `<td style="${celula}">${textoHtml(linha.unidade ?? "")}</td>` : ""}
            <td style="${celula}">${textoHtml(linha.nome ?? "")}</td>
            <td style="${celula}">${textoHtml(linha.cargo ?? "")}</td>
            <td style="${celula}">${textoHtml(linha.modalidade ?? "")}</td>
            <td style="${celula}">${textoHtml(linha.situacao)}</td>
            <td style="${celula}">R$ ${linha.valor.toFixed(2).replace(".", ",")}</td>
          </tr>
        `).join("");
  const competencia = `${textoHtml(input.mes)}/${textoHtml(input.ano)}`;
  const abertura = input.boleto
    ? `<p>Segue o relatório de faturamento de ${competencia} e o boleto para pagamento.</p>`
    : `<p>Segue o relatório de faturamento de ${competencia} para conferência. Ele também está no portal da empresa, em Faturas, como "Em conferência": se algo não estiver correto, conteste por lá ou responda este e-mail. O boleto será enviado depois da conferência.</p>`;
  const rodape = input.boleto
    ? `<p><strong>Total: R$ ${input.total.toFixed(2).replace(".", ",")}</strong><br>Vencimento: ${input.boleto.vencimento.split("-").reverse().join("/")}</p>
          <p><a href="${textoHtml(input.boleto.url ?? "")}">Abrir boleto</a></p>`
    : `<p><strong>Total: R$ ${input.total.toFixed(2).replace(".", ",")}</strong></p>`;
  return `
          <p>Prezado(a) ${textoHtml(input.empresa ?? "Empresa")},</p>
          ${abertura}
          <table style="border-collapse:collapse;width:100%;max-width:720px">
            <tr>
              ${comUnidade ? `<td style="padding:6px 8px;font-weight:bold">Unidade</td>` : ""}
              <td style="padding:6px 8px;font-weight:bold">Candidato</td>
              <td style="padding:6px 8px;font-weight:bold">Cargo</td>
              <td style="padding:6px 8px;font-weight:bold">Modalidade</td>
              <td style="padding:6px 8px;font-weight:bold">Situação</td>
              <td style="padding:6px 8px;font-weight:bold">Valor</td>
            </tr>
            ${corpo}
          </table>
          ${rodape}
          <p>Atenciosamente,<br>Financeiro<br>DNA Work</p>
        `;
}

export class LegadoService {
  constructor(private readonly db: Db) {}

  async faturamento(query: { empresa?: string; fechamento?: string; mes?: string; ano?: string; status?: string; page?: number; pageSize?: number }) {
    const mes = texto(query.mes) || String(new Date().getMonth() + 1).padStart(2, "0");
    const ano = texto(query.ano) || String(new Date().getFullYear());
    const datas = periodo(mes, ano);
    const empresa = texto(query.empresa);
    const fechamento = texto(query.fechamento);
    const empresas = await many<{
      id_empresa: string;
      razao_social: string | null;
      nome_fantasia: string | null;
      cnpj: string | null;
      datafechamento: string | null;
      tipo: string;
      matriz: string | null;
      usa_asaas: string | null;
      itens: number;
      valor: string;
    }>(this.db, `
      SELECT e.id_empresa::text AS id_empresa,
             e.razao_social, e.nome_fantasia, e.cnpj,
             e.datafechamento::text AS datafechamento,
             CASE WHEN e.tipo_empresa::text = '1' THEN 'Matriz' ELSE 'Filial' END AS tipo,
             e.matriz::text AS matriz,
             e.usa_asaas::text AS usa_asaas,
             count(*) FILTER (WHERE (${VALOR_CONTRATO}) > 0)::int AS itens,
             round(coalesce(sum(${VALOR_CONTRATO}), 0), 2)::text AS valor
      FROM dna_work.conratacaovaga cv
      JOIN dna_work.vaga v ON v.id_vaga = cv.id_vaga
      JOIN dna_work.empresa e ON v.id_empresa = e.id_empresa
      JOIN dna_work.faturamento_empresa fe ON fe.id_empresa = e.id_empresa AND fe.modalidade_vaga::text = v.tipo_vaga::text
      LEFT JOIN dna_work.vaga_valores vv ON vv.comparador::text = v.comparador::text
      LEFT JOIN public.valor_empresas ve ON ve.id_empresa = e.id_empresa::text
      WHERE (
        cv.data_demicao IS NULL OR btrim(cv.data_demicao) = ''
        OR (
          cv.data_demicao ~ '^[0-9]{4}/[0-9]{2}/[0-9]{2}$'
          AND CASE WHEN e.datafechamento::text LIKE '30' THEN cv.data_demicao >= $1
               ELSE cv.data_demicao >= ($2 || e.datafechamento::text) END
          AND cv.data_demicao <> cv.data_contratacao
        )
      )
      AND (
        CASE WHEN e.datafechamento::text LIKE '30' THEN cv.data_contratacao <= $3
             ELSE cv.data_contratacao <= ($4 || e.datafechamento::text) END
        OR CASE WHEN e.datafechamento::text LIKE '30' THEN cv.datainicio <= $3
                ELSE cv.datainicio <= ($4 || e.datafechamento::text) END
      )
      AND ${VAGA_FATURAVEL}
      AND (
        vv.comparador IS NOT NULL
        OR cv.datainicio IS NULL OR btrim(cv.datainicio) = ''
        OR cv.datainicio <= to_char((date_trunc('month', to_date(replace($4, '/', '-') || '01', 'YYYY-MM-DD')) + interval '1 month' - interval '1 day' + interval '3 day')::date, 'YYYY/MM/DD')
      )
      AND e.sede::text = '10'
      AND e.usa_asaas::text IN ('1', '2')
      -- Empresa inativa não entra no faturamento (ex.: Distribuidora Pomini, inativa com contrato ainda aberto).
      AND e.status::text = '1'
      AND ($5 = '' OR trim(e.datafechamento::text) = $5 OR ltrim(trim(e.datafechamento::text), '0') = ltrim($5, '0'))
      AND ${condicaoPorPalavras(["e.razao_social", "e.nome_fantasia"], "$6", ["e.cnpj"])}
      GROUP BY e.id_empresa, e.razao_social, e.nome_fantasia, e.cnpj, e.datafechamento, e.tipo_empresa, e.matriz, e.usa_asaas
      ORDER BY e.razao_social
    `, [datas.dataInicio30, datas.dataInicio10e20, datas.data30, datas.data10e20, fechamento, palavrasDaBusca(empresa)]);

    const ids = empresas.map((item) => item.id_empresa);
    const matrizesFora = [...new Set(empresas.filter((item) => item.usa_asaas === "2" && item.matriz && !ids.includes(item.matriz)).map((item) => item.matriz as string))];
    const todosIds = [...ids, ...matrizesFora];
    const faturas = todosIds.length ? await many<{ id_empresa: string; status_fatura: number | null; valor: string | null }>(this.db, `
      SELECT id_empresa::text AS id_empresa,
             max(status_fatura) AS status_fatura,
             sum(CASE WHEN replace(coalesce(valor_final, ''), ',', '.') ~ '^[0-9]+(\\.[0-9]+)?$'
                      THEN replace(valor_final, ',', '.')::numeric ELSE 0 END)::text AS valor
      FROM dna_work.fatura
      WHERE ltrim(mes::text, '0') = ltrim($1, '0') AND ano::text = $2 AND id_empresa::text = ANY($3::text[])
      GROUP BY id_empresa
    `, [mes, ano, todosIds]) : [];
    // Último envio do mês, separado em "só o relatório" e "com o boleto" (este também vale como relatório enviado).
    const envios = ids.length ? await many<{ id_empresa: string; relatorio: string | null; boleto: string | null }>(this.db, `
      SELECT id_empresa::text AS id_empresa,
             (array_agg(data::text ORDER BY id DESC))[1] AS relatorio,
             (array_agg(data::text ORDER BY id DESC) FILTER (WHERE coalesce(texto, '') NOT LIKE $4))[1] AS boleto
      FROM dna_work.cobranca_email
      WHERE ano::text = $1 AND ltrim(mes::text, '0') = ltrim($2, '0') AND id_empresa::text = ANY($3::text[])
      GROUP BY id_empresa
    `, [ano, mes, ids, `${TEXTO_SO_RELATORIO}%`]) : [];
    // Boleto do mês no Asaas (pago vem pelo webhook) e o relatório em conferência no portal (aprovado pela empresa?).
    const cobrancas = ids.length ? await many<{ id_empresa: string; situacao: string; data_pagamento: string | null; vencimento: string | null; url_pagamento: string | null }>(this.db, `
      SELECT DISTINCT ON (id_empresa) id_empresa::text AS id_empresa, situacao, data_pagamento::text AS data_pagamento,
             vencimento::text AS vencimento, url_pagamento
      FROM dna_work.cobranca_asaas
      WHERE id_empresa::text = ANY($1::text[])
        AND descricao ~ '^Faturamento [0-9]+/[0-9]{4}([^0-9]|$)'
        AND ltrim(substring(descricao from '^Faturamento ([0-9]+)/'), '0') = ltrim($2, '0')
        AND substring(descricao from '^Faturamento [0-9]+/([0-9]{4})') = $3
      ORDER BY id_empresa, (situacao = 'cancelada'), vencimento DESC
    `, [ids, mes, ano]).catch(() => []) : [];
    const conferencias = ids.length ? await many<{ id_empresa: string; situacao: string; aprovado_em: string | null; aprovado_por: string | null }>(this.db, `
      SELECT DISTINCT ON (id_empresa) id_empresa, situacao, aprovado_em::text AS aprovado_em, aprovado_por
      FROM dna_work.faturamento_conferencia
      WHERE id_empresa = ANY($1::text[]) AND mes = $2 AND ano = $3
      ORDER BY id_empresa, consolidado
    `, [ids, Number(mes), Number(ano)]).catch(() => []) : [];
    const cobrancaPorEmpresa = new Map(cobrancas.map((item) => [item.id_empresa, item]));
    const conferenciaPorEmpresa = new Map(conferencias.map((item) => [item.id_empresa, item]));
    const faturaPorEmpresa = new Map(faturas.map((item) => [item.id_empresa, item]));
    const envioPorEmpresa = new Map(envios.map((item) => [item.id_empresa, item]));
    // Relatório salvo sem enviar vale na frente do calculado (linhas e total).
    const editados = await this.relatoriosEditados(ids, mes, ano);
    for (const item of empresas) {
      const salvo = editados.get(item.id_empresa);
      if (salvo) { item.valor = String(salvo.total); item.itens = salvo.itens.length; }
    }
    const filtro = texto(query.status);
    const itens = empresas.filter((item) => aceitaStatus(filtro, faturaPorEmpresa.get(item.id_empresa)?.status_fatura ?? null) && Number(item.valor) > 0).map((item) => {
      const fatura = faturaPorEmpresa.get(item.id_empresa);
      return {
        editado: editados.has(item.id_empresa),
        id_empresa: item.id_empresa,
        razao_social: item.razao_social,
        nome_fantasia: item.nome_fantasia,
        cnpj: item.cnpj,
        tipo: item.tipo,
        datafechamento: item.datafechamento,
        itens: item.itens,
        valor: Number(item.valor),
        status: statusFatura(fatura?.status_fatura ?? null),
        envio: envioPorEmpresa.get(item.id_empresa)?.relatorio ?? null,
        envio_boleto: envioPorEmpresa.get(item.id_empresa)?.boleto ?? null,
        boleto: cobrancaPorEmpresa.get(item.id_empresa) ?? null,
        conferencia: conferenciaPorEmpresa.get(item.id_empresa) ?? null,
      };
    });
    const matrizBase = matrizesFora.length ? await many<{ id_empresa: string; razao_social: string | null; nome_fantasia: string | null; cnpj: string | null; datafechamento: string | null }>(this.db, `
      SELECT id_empresa::text AS id_empresa, razao_social, nome_fantasia, cnpj, datafechamento::text AS datafechamento
      FROM dna_work.empresa WHERE id_empresa::text = ANY($1::text[])
      ORDER BY razao_social
    `, [matrizesFora]) : [];
    const matriz = matrizBase.filter((item) => aceitaStatus(filtro, faturaPorEmpresa.get(item.id_empresa)?.status_fatura ?? null)).map((item) => ({
      razao_social: item.razao_social,
      nome_fantasia: item.nome_fantasia,
      cnpj: item.cnpj,
      datafechamento: item.datafechamento,
      status: statusFatura(faturaPorEmpresa.get(item.id_empresa)?.status_fatura ?? null),
    }));
    const { pagina, tamanho, offset } = corte(query.page ?? 1, query.pageSize ?? 50);
    const totalReceber = itens.reduce((soma, item) => soma + (item.valor ?? 0), 0);
    return {
      data: { matriz, itens: itens.slice(offset, offset + tamanho) },
      meta: { total: itens.length, page: pagina, pageSize: tamanho, totalReceber },
    };
  }

  async faturasAbertas() {
    const row = await one<{ quantidade: number; valor: string }>(this.db, `
      SELECT count(*)::int AS quantidade,
             round(coalesce(sum(CASE WHEN replace(coalesce(valor_final, ''), ',', '.') ~ '^[0-9]+(\\.[0-9]+)?$'
                  THEN replace(valor_final, ',', '.')::numeric ELSE 0 END), 0), 2)::text AS valor
      FROM dna_work.fatura
      WHERE status_fatura IS DISTINCT FROM 1
        AND coalesce(tipo_fatura, '') <> 'Subfatura'
    `);
    return { quantidade: row?.quantidade ?? 0, valor: Number(row?.valor ?? 0) };
  }

  /**
   * Unidades do relatório consolidado: a matriz e as filiais cobradas por ela
   * (matriz = id da matriz, usa_asaas 2, sede 10). Sem consolidar, só a própria empresa.
   */
  private async unidadesDoRelatorio(idEmpresa: string, consolidado: boolean) {
    if (!consolidado) return [idEmpresa];
    const filiais = await many<{ id: string }>(this.db, `
      SELECT id_empresa::text AS id FROM dna_work.empresa
      WHERE matriz::text = $1 AND id_empresa::text <> $1 AND usa_asaas::text = '2' AND sede::text = '10'
    `, [idEmpresa]);
    return [idEmpresa, ...filiais.map((filial) => filial.id)];
  }

  async relatorioEmpresa(idEmpresa: string, mes: string, ano: string, consolidado = false) {
    const datas = periodo(mes, ano);
    const unidades = await this.unidadesDoRelatorio(idEmpresa, consolidado);
    const empresa = await one<{ nome: string | null; cnpj: string | null; email: string | null; email_financeiro: string | null; fechamento: string | null }>(this.db, `
      SELECT coalesce(nome_fantasia, razao_social) AS nome, cnpj, email, email_financeiro, datafechamento::text AS fechamento
      FROM dna_work.empresa WHERE id_empresa = $1
    `, [idEmpresa]);
    if (!empresa) throw new AppError(404, "EMPRESA_NAO_ENCONTRADA", "Empresa não encontrada.");
    const linhas = await many<{
      nome: string | null; cargo: string | null; modalidade: string | null; inicio: string | null; demissao: string | null; valor: string; unidade: string | null;
    }>(this.db, `
      SELECT c.nome, v.cargo, m.descricao AS modalidade, cv.datainicio AS inicio, cv.data_demicao AS demissao,
             btrim(coalesce(e.nome_fantasia, e.razao_social)) AS unidade,
             round((${VALOR_CONTRATO}), 2)::text AS valor
      FROM dna_work.conratacaovaga cv
      JOIN dna_work.vaga v ON v.id_vaga = cv.id_vaga
      JOIN dna_work.empresa e ON v.id_empresa = e.id_empresa
      JOIN dna_work.faturamento_empresa fe ON fe.id_empresa = e.id_empresa AND fe.modalidade_vaga::text = v.tipo_vaga::text
      LEFT JOIN dna_work.vaga_valores vv ON vv.comparador::text = v.comparador::text
      LEFT JOIN public.valor_empresas ve ON ve.id_empresa = e.id_empresa::text
      LEFT JOIN dna_work.candidato c ON c.id_candidato = cv.id_candidato
      LEFT JOIN dna_work.modalidade_vaga m ON m.id = v.tipo_vaga
      WHERE e.id_empresa::text = ANY($5::text[])
        AND (
          cv.data_demicao IS NULL OR btrim(cv.data_demicao) = ''
          OR (
            cv.data_demicao ~ '^[0-9]{4}/[0-9]{2}/[0-9]{2}$'
            AND CASE WHEN e.datafechamento::text LIKE '30' THEN cv.data_demicao >= $1
                 ELSE cv.data_demicao >= ($2 || e.datafechamento::text) END
            AND cv.data_demicao <> cv.data_contratacao
          )
        )
        AND (
          CASE WHEN e.datafechamento::text LIKE '30' THEN cv.data_contratacao <= $3
               ELSE cv.data_contratacao <= ($4 || e.datafechamento::text) END
          OR CASE WHEN e.datafechamento::text LIKE '30' THEN cv.datainicio <= $3
                  ELSE cv.datainicio <= ($4 || e.datafechamento::text) END
        )
        AND ${VAGA_FATURAVEL}
      AND (
        vv.comparador IS NOT NULL
        OR cv.datainicio IS NULL OR btrim(cv.datainicio) = ''
        OR cv.datainicio <= to_char((date_trunc('month', to_date(replace($4, '/', '-') || '01', 'YYYY-MM-DD')) + interval '1 month' - interval '1 day' + interval '3 day')::date, 'YYYY/MM/DD')
      )
        AND (${VALOR_CONTRATO}) > 0
      ORDER BY ${consolidado ? "unidade, " : ""}c.nome
    `, [datas.dataInicio30, datas.dataInicio10e20, datas.data30, datas.data10e20, unidades]);
    const itens: ItemRelatorio[] = linhas.map((linha) => ({
      nome: linha.nome,
      cargo: linha.cargo,
      modalidade: linha.modalidade,
      inicio: linha.inicio,
      situacao: linha.demissao ? "Desligado" : "Ativo",
      valor: Number(linha.valor),
      ...(linha.demissao ? { desligamento: linha.demissao } : {}),
      ...(consolidado ? { unidade: linha.unidade } : {}),
    }));
    return {
      empresa: empresa.nome,
      cnpj: empresa.cnpj,
      email: primeiroEmail(empresa.email_financeiro, empresa.email),
      fechamento: empresa.fechamento,
      itens,
      total: itens.reduce((soma, item) => soma + item.valor, 0),
    };
  }

  /** Tabela do relatório editado e salvo sem enviar (uma linha por empresa e competência). Só no Postgres do sistema. */
  private tabelaEditados: Promise<void> | null = null;
  private garantirEditados() {
    this.tabelaEditados ??= this.db.query(`
      CREATE TABLE IF NOT EXISTS dna_work.faturamento_relatorio_editado (
        id_empresa text NOT NULL,
        mes smallint NOT NULL,
        ano smallint NOT NULL,
        itens jsonb NOT NULL,
        atualizado_em timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (id_empresa, mes, ano)
      )
    `).then(() => undefined).catch((error: unknown) => { this.tabelaEditados = null; throw error; });
    return this.tabelaEditados;
  }

  /** Relatórios salvos sem enviar no mês, por empresa. */
  async relatoriosEditados(ids: string[], mes: string, ano: string) {
    const mapa = new Map<string, { itens: ItemRelatorio[]; total: number; atualizado_em: string }>();
    if (!ids.length || !/^\d{1,2}$/.test(mes) || !/^\d{4}$/.test(ano)) return mapa;
    await this.garantirEditados();
    const rows = await many<{ id_empresa: string; itens: ItemRelatorio[]; atualizado_em: string }>(this.db, `
      SELECT id_empresa, itens, atualizado_em::text AS atualizado_em
      FROM dna_work.faturamento_relatorio_editado
      WHERE mes = $1 AND ano = $2 AND id_empresa = ANY($3::text[])
    `, [Number(mes), Number(ano), ids]);
    for (const row of rows) {
      mapa.set(row.id_empresa, { itens: row.itens, total: totalDe(row.itens), atualizado_em: row.atualizado_em });
    }
    return mapa;
  }

  /** Relatório calculado + o salvo (se houver). `itens`/`total` já são os que valem (salvos na frente). */
  async relatorioComEdicao(idEmpresa: string, mes: string, ano: string, consolidado = false) {
    const calculado = await this.relatorioEmpresa(idEmpresa, mes, ano, consolidado);
    const chave = chaveSalva(idEmpresa, consolidado);
    const salvo = (await this.relatoriosEditados([chave], mes, ano)).get(chave) ?? null;
    return {
      ...calculado,
      consolidado,
      calculado: { itens: calculado.itens, total: calculado.total },
      editado: salvo ? { atualizado_em: salvo.atualizado_em } : null,
      itens: salvo ? salvo.itens : calculado.itens,
      total: salvo ? salvo.total : calculado.total,
    };
  }

  /**
   * Relatório do grupo em PDF: uma seção por cobrança escolhida (filial e competência), com as linhas que valem no
   * relatório dela (as salvas sem enviar, se houver, senão as calculadas). No consolidado, uma seção por unidade.
   */
  async relatorioGrupoPdf(titulo: string, cobrancas: Array<{ empresa: string; mes: string; ano: string; consolidado?: boolean }>) {
    const competencias = new Set(cobrancas.map((item) => `${item.mes.padStart(2, "0")}/${item.ano}`));
    const secoes: SecaoRelatorioGrupo[] = [];
    for (const item of cobrancas) {
      const relatorio = await this.relatorioComEdicao(item.empresa, item.mes, item.ano, Boolean(item.consolidado));
      // Linha salva sem a data de saída: pega a do calculado, pelo nome.
      const saida = new Map(relatorio.calculado.itens.filter((linha) => linha.desligamento).map((linha) => [chaveNome(linha.nome), linha.desligamento]));
      const linhas = relatorio.itens.map((linha) => ({ ...linha, desligamento: linha.desligamento ?? saida.get(chaveNome(linha.nome)) ?? null }));
      const competencia = competencias.size > 1 ? ` · ${item.mes.padStart(2, "0")}/${item.ano}` : "";
      const cnpj = cnpjBr(relatorio.cnpj);
      if (item.consolidado) {
        const unidades = new Map<string, typeof linhas>();
        for (const linha of linhas) {
          const nome = nomeDaFilial(linha.unidade ?? relatorio.empresa);
          unidades.set(nome, [...(unidades.get(nome) ?? []), linha]);
        }
        for (const [unidade, doGrupo] of unidades) secoes.push({ titulo: `${unidade}${competencia}`, linhas: doGrupo });
      } else {
        secoes.push({ titulo: `${nomeDaFilial(relatorio.empresa)}${cnpj ? ` — CNPJ ${cnpj}` : ""}${competencia}`, linhas });
      }
    }
    return buildRelatorioGrupoPdf({ titulo, subtitulo: "DNA Work · Departamento Financeiro", secoes });
  }

  async salvarRelatorio(idEmpresa: string, mes: string, ano: string, itens: ItemRelatorio[], consolidado = false) {
    if (!/^\d{1,2}$/.test(mes) || !/^\d{4}$/.test(ano)) throw new AppError(422, "COMPETENCIA_INVALIDA", "Mês ou ano inválido.");
    const empresa = await one<{ id: string }>(this.db, `SELECT id_empresa::text AS id FROM dna_work.empresa WHERE id_empresa::text = $1`, [idEmpresa]);
    if (!empresa) throw new AppError(404, "EMPRESA_NAO_ENCONTRADA", "Empresa não encontrada.");
    await this.garantirEditados();
    const row = await one<{ atualizado_em: string }>(this.db, `
      INSERT INTO dna_work.faturamento_relatorio_editado (id_empresa, mes, ano, itens, atualizado_em)
      VALUES ($1, $2, $3, $4::jsonb, now())
      ON CONFLICT (id_empresa, mes, ano) DO UPDATE SET itens = EXCLUDED.itens, atualizado_em = now()
      RETURNING atualizado_em::text AS atualizado_em
    `, [chaveSalva(idEmpresa, consolidado), Number(mes), Number(ano), JSON.stringify(itens)]);
    return { atualizado_em: row?.atualizado_em ?? null, total: totalDe(itens), linhas: itens.length };
  }

  async descartarRelatorio(idEmpresa: string, mes: string, ano: string, consolidado = false) {
    if (!/^\d{1,2}$/.test(mes) || !/^\d{4}$/.test(ano)) throw new AppError(422, "COMPETENCIA_INVALIDA", "Mês ou ano inválido.");
    await this.garantirEditados();
    await this.db.query(`DELETE FROM dna_work.faturamento_relatorio_editado WHERE id_empresa = $1 AND mes = $2 AND ano = $3`, [chaveSalva(idEmpresa, consolidado), Number(mes), Number(ano)]);
    return { descartado: true };
  }

  async sugerirNotas(idEmpresa: string, mes: string, ano: string, valor: number, consolidado = false) {
    const relatorio = await this.relatorioComEdicao(idEmpresa, mes, ano, consolidado);
    const partes = { estagio: 0, clt: 0 };
    for (const item of relatorio.itens) {
      const regime = classifyRegime(item.modalidade);
      if (regime === "clt") partes.clt += item.valor;
      else if (regime === "estagio") partes.estagio += item.valor;
    }
    return notasSugeridas(valor, partes);
  }

  /**
   * Envio do faturamento em dois passos (a criação do boleto no Asaas já emite a nota fiscal):
   * - `relatorio`: só o e-mail com o relatório para a empresa conferir. Não toca no Asaas.
   * - `boleto`: cria (ou reaproveita) o boleto do mês, o que emite a nota, e envia o e-mail com o relatório e o boleto.
   * `cobranca_email` guarda os dois envios; o do relatório sozinho tem o texto `Relatório (sem boleto) M/AAAA`.
   */
  async enviarRelatorios(
    config: AppConfig,
    ids: string[],
    mes: string,
    ano: string,
    boleto: (input: { idEmpresa: string; valor: number; vencimento: string; descricao: string; itens?: ItemRelatorio[] }) => Promise<{ id?: string; url: string | null; vencimento: string }>,
    ajuste?: { idEmpresa: string; itens: Array<{ nome: string | null; cargo: string | null; modalidade: string | null; inicio?: string | null; situacao: string; valor: number; unidade?: string | null }> } | null,
    consolidado = false,
    modo: ModoEnvio = "boleto",
  ) {
    const enviados: string[] = [];
    const boletos: string[] = [];
    const pulados: string[] = [];
    const falhas: Array<{ empresa: string | null; motivo: string }> = [];
    const mailjetPronto = Boolean(config.MAILJET_API_KEY && config.MAILJET_SECRET_KEY);
    const hoje = new Date();
    const data = `${hoje.getFullYear()}/${String(hoje.getMonth() + 1).padStart(2, "0")}/${String(hoje.getDate()).padStart(2, "0")}`;
    const descricao = `Faturamento ${mes}/${ano}`;
    for (const id of ids) {
      const relatorio = await this.relatorioComEdicao(id, mes, ano, consolidado).catch((error: unknown) => {
        falhas.push({ empresa: id, motivo: error instanceof Error ? error.message : "Não foi possível montar o relatório." });
        return null;
      });
      if (!relatorio) continue;
      if (ajuste && ajuste.idEmpresa === id) {
        relatorio.itens = ajuste.itens.map((item) => ({
          nome: item.nome,
          cargo: item.cargo,
          modalidade: item.modalidade,
          inicio: item.inicio ?? null,
          situacao: item.situacao,
          valor: item.valor,
          ...(consolidado ? { unidade: item.unidade ?? null } : {}),
        }));
        relatorio.total = Math.round(ajuste.itens.reduce((soma, item) => soma + item.valor, 0) * 100) / 100;
      }
      const email = primeiroEmail(relatorio.email);
      if (!email) {
        falhas.push({ empresa: relatorio.empresa, motivo: "Sem e-mail financeiro." });
        continue;
      }
      if (relatorio.total <= 0) {
        falhas.push({ empresa: relatorio.empresa, motivo: "Não há valor a cobrar neste mês." });
        continue;
      }
      // Relatório sozinho: não repete se já foi qualquer envio no mês. Boleto: não repete se o boleto já foi enviado.
      if (await this.jaEnviado(id, mes, ano, modo)) {
        pulados.push(relatorio.empresa || id);
        continue;
      }
      // Relatório em conferência no portal: com contestação sem resposta, o boleto espera.
      const conferencia = modo === "boleto" ? await conferenciaAguardando(this.db, id, mes, ano, consolidado) : null;
      if (conferencia && await temContestacaoAberta(this.db, conferencia)) {
        falhas.push({ empresa: relatorio.empresa, motivo: "A empresa contestou o relatório pelo portal: responda a contestação antes de gerar o boleto." });
        continue;
      }
      try {
        let cobranca: { id?: string; url: string | null; vencimento: string } | null = null;
        if (modo === "boleto") {
          cobranca = await boleto({ idEmpresa: id, valor: relatorio.total, vencimento: vencimentoDia10(ano, mes), descricao, itens: relatorio.itens });
          if (!cobranca.url) {
            falhas.push({ empresa: relatorio.empresa, motivo: "O Asaas não devolveu o link do boleto." });
            continue;
          }
          boletos.push(relatorio.empresa || id);
          if (conferencia && cobranca.id) await concluirConferencia(this.db, conferencia, cobranca.id);
        }
        if (!mailjetPronto) {
          falhas.push({ empresa: relatorio.empresa, motivo: `${cobranca ? "Boleto gerado. " : ""}Falta MAILJET_API_KEY e MAILJET_SECRET_KEY no servidor para enviar o e-mail.` });
          continue;
        }
        if (await this.jaEnviado(id, mes, ano, modo)) {
          pulados.push(relatorio.empresa || id);
          continue;
        }
        await enviarEmailMailjet({
          apiKey: config.MAILJET_API_KEY,
          secret: config.MAILJET_SECRET_KEY,
          fromEmail: "financeiro@dnawork.ai",
          fromName: "Financeiro DNA Work",
          to: [{ email, nome: relatorio.empresa || "Empresa" }],
          subject: cobranca ? `Relatório e boleto DNA Work ${mes}/${ano}` : `Relatório de faturamento DNA Work ${mes}/${ano}`,
          html: emailDoRelatorio({ empresa: relatorio.empresa, mes, ano, itens: relatorio.itens, total: relatorio.total, boleto: cobranca }),
        });
        await this.db.query(`
          INSERT INTO dna_work.cobranca_email (id, id_empresa, ano, mes, data, texto)
          SELECT coalesce(max(id), 0) + 1, $1, $2, $3, $4, $5
          FROM dna_work.cobranca_email
        `, [id, ano, mes, data, cobranca ? `Relatório e boleto ${mes}/${ano}` : `${TEXTO_SO_RELATORIO} ${mes}/${ano}`]);
        // Só o relatório: fica no portal da empresa como fatura "Em conferência", com as linhas enviadas.
        if (!cobranca) await registrarConferencia(this.db, { id: randomUUID(), idEmpresa: id, mes, ano, consolidado, itens: relatorio.itens, valor: relatorio.total });
        enviados.push(relatorio.empresa || id);
      } catch (error) {
        falhas.push({ empresa: relatorio.empresa, motivo: error instanceof Error ? error.message : "Não foi possível enviar." });
      }
    }
    return { enviados: enviados.length, boletos: boletos.length, pulados: pulados.length, empresas: enviados, falhas };
  }

  /**
   * A empresa aprovou pelo portal o relatório em conferência: gera na hora o boleto (que emite a nota) com exatamente
   * as linhas que ela conferiu e manda o e-mail do boleto, igual ao "Gerar boleto e nota" do Faturamento.
   */
  async aprovarConferencia(
    config: AppConfig,
    idConferencia: string,
    usuario: string,
    boleto: Parameters<LegadoService["enviarRelatorios"]>[4],
  ) {
    const conferencia = await buscarConferencia(this.db, idConferencia);
    if (!conferencia) throw new AppError(404, "CONFERENCIA_NAO_ENCONTRADA", "Relatório não encontrado.");
    if (conferencia.situacao !== "aguardando") throw new AppError(409, "BOLETO_JA_GERADO", "O boleto deste relatório já foi gerado.");
    if (await temContestacaoAberta(this.db, idConferencia)) {
      throw new AppError(409, "CONTESTACAO_ABERTA", "Há uma contestação deste relatório esperando resposta da DNA Work. O boleto sai depois da resposta.");
    }
    const mes = String(conferencia.mes);
    const ano = String(conferencia.ano);
    let gerado: { id?: string; url: string | null; vencimento: string } | null = null;
    const resposta = await this.enviarRelatorios(config, [conferencia.id_empresa], mes, ano, async (input) => {
      gerado = await boleto(input);
      return gerado;
    }, { idEmpresa: conferencia.id_empresa, itens: conferencia.itens }, conferencia.consolidado, "boleto");
    const cobranca = gerado as { id?: string; url: string | null; vencimento: string } | null;
    if (!cobranca?.url) {
      throw new AppError(422, "BOLETO_NAO_GERADO", resposta.falhas[0]?.motivo ?? (resposta.pulados ? "O boleto deste mês já foi enviado." : "Não foi possível gerar o boleto."));
    }
    await marcarAprovacao(this.db, idConferencia, usuario);
    return { url: cobranca.url, vencimento: cobranca.vencimento, valor: conferencia.valor, emailEnviado: resposta.enviados > 0 };
  }

  /** Há envio que impede este? `relatorio`: qualquer envio no mês. `boleto`: um envio que não foi só o relatório. */
  private async jaEnviado(id: string, mes: string, ano: string, modo: ModoEnvio) {
    const linha = await one<{ data: string }>(this.db, `
      SELECT data::text AS data
      FROM dna_work.cobranca_email
      WHERE id_empresa::text = $1
        AND ano::text = $2
        AND ltrim(coalesce(mes::text, ''), '0') = ltrim($3, '0')
        AND ($4 = 'relatorio' OR coalesce(texto, '') NOT LIKE $5)
      ORDER BY id DESC
      LIMIT 1
    `, [id, ano, mes, modo, `${TEXTO_SO_RELATORIO}%`]);
    return Boolean(linha);
  }

  async procfy(query: { de?: string; ate?: string; status?: string; tipoData?: string; sistema?: string; page?: number; pageSize?: number; exportar?: boolean }) {
    const tipo = ["vencimento_fatura", "data_pg", "data_cadastro"].includes(texto(query.tipoData)) ? texto(query.tipoData) : "vencimento_fatura";
    const sistema = texto(query.sistema) || "ambos";
    if (sistema === "disc") {
      return { data: [], meta: { total: 0, page: 1, pageSize: query.pageSize ?? 50, totalReceber: 0 } };
    }
    const de = texto(query.de).replaceAll("-", "/");
    const ate = texto(query.ate).replaceAll("-", "/");
    const status = tipo === "data_pg" ? "1" : texto(query.status);
    const { pagina, tamanho, offset } = query.exportar
      ? { pagina: 1, tamanho: 5000, offset: 0 }
      : corte(query.page ?? 1, query.pageSize ?? 50);
    const dataExpr = `replace(f.${tipo}::text, '-', '/')`;
    const where = `
      WHERE ($1 = '' OR ${dataExpr} >= $1)
        AND ($2 = '' OR ${dataExpr} <= $2 || '/31')
        AND (
          $3 = ''
          OR ($3 = '0' AND coalesce(nullif(btrim(f.status_fatura::text), ''), '0') = '0')
          OR ($3 <> '0' AND f.status_fatura::text = $3)
        )
        AND coalesce(f.tipo_fatura, '') <> 'Subfatura'
    `;
    const params = [de ? `${de}/01` : "", ate, status];
    const total = await one<{ total: number; valor: string }>(this.db, `
      SELECT count(*)::int AS total,
             coalesce(sum(${numero("f.valor_final")}), 0)::text AS valor
      FROM dna_work.fatura f
      JOIN dna_work.empresa e ON e.id_empresa = f.id_empresa
      ${where}
    `, params);
    const itens = await one<{ ok: string | null }>(this.db, `SELECT to_regclass('dna_work.fatura_contratacao')::text AS ok`);
    const join = itens?.ok
      ? `LEFT JOIN LATERAL (
           SELECT coalesce(sum(CASE WHEN fc.item = 'Selecao' THEN ${numero("fc.valor")} ELSE 0 END), 0)::text AS recrutamento,
                  coalesce(sum(CASE WHEN fc.item = 'Recorrente' THEN ${numero("fc.valor_periodico")}
                                    WHEN fc.item = 'Software' THEN ${numero("fc.valor")} ELSE 0 END), 0)::text AS recorrente
           FROM dna_work.fatura_contratacao fc
           WHERE fc.id_fatura::text = f.id_fatura::text
         ) itens ON true`
      : `LEFT JOIN LATERAL (SELECT '0' AS recrutamento, '0' AS recorrente) itens ON true`;
    const rows = await many<{
      id: string; razao_social: string | null; nome_fantasia: string | null; cnpj: string | null;
      tipo_fatura: string | null; tipo_cobranca: string | null; parcela: string | null;
      vencimento: string | null; valor: string | null; desconto: string | null;
      forma_pg: string | null; data_pg: string | null; status_fatura: number | null;
      recrutamento: string | null; recorrente: string | null;
    }>(this.db, `
      SELECT f.id_fatura::text AS id, e.razao_social, e.nome_fantasia, e.cnpj,
             f.tipo_fatura, f.tipo_cobranca, f.parcela, f.vencimento_fatura AS vencimento,
             f.valor_final AS valor, f.desconto, f.forma_pg, f.data_pg, f.status_fatura,
             itens.recrutamento, itens.recorrente
      FROM dna_work.fatura f
      JOIN dna_work.empresa e ON e.id_empresa = f.id_empresa
      ${join}
      ${where}
      ORDER BY f.vencimento_fatura DESC NULLS LAST, e.razao_social
      LIMIT $4 OFFSET $5
    `, [...params, tamanho, offset]);
    return {
      data: rows.map((item) => this.linhaProcfy(item)),
      meta: { total: total?.total ?? 0, page: pagina, pageSize: tamanho, totalReceber: Number(total?.valor ?? 0) },
    };
  }

  async planilhaProcfy(query: { de?: string; ate?: string; status?: string; tipoData?: string; sistema?: string }) {
    const { data } = await this.procfy({ ...query, exportar: true });
    const celula = (valor: string) => valor.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    const dinheiro = (valor: number) => valor.toFixed(2).replace(".", ",");
    const linhas = data.map((item) => [
      item.razao_social ?? "",
      item.nome_fantasia ?? "",
      item.tipo ?? "",
      dinheiro(item.valor),
      dinheiro(item.recorrente),
      dinheiro(item.recrutamento),
      dinheiro(item.desconto),
      (item.parcela ?? "").replaceAll("/", " de "),
      item.vencimento ? (() => {
        const [ano, mes, dia] = item.vencimento.slice(0, 10).replaceAll("/", "-").split("-");
        return ano && mes && dia && ano.length >= 4 ? `${dia}/${mes}/${ano}` : item.vencimento;
      })() : "",
    ]);
    const cabecalho = ["Razão Social", "Nome Fantasia", "Tipo", "Valor da Fatura", "Valor Recorrente", "Valor Recrutamento", "Desconto", "Parcela", "Vencimento"];
    const tabela = [cabecalho, ...linhas]
      .map((colunas) => `<tr>${colunas.map((coluna) => `<td>${celula(coluna)}</td>`).join("")}</tr>`)
      .join("");
    return `<html><head><meta charset="utf-8"></head><body><table border="1">${tabela}</table></body></html>`;
  }

  async procfyFatura(id: string) {
    const fatura = await one<{
      empresa: string | null; razao: string | null; cnpj: string | null;
      valor: string | null; desconto: string | null; parcela: string | null; vencimento: string | null;
    }>(this.db, `
      SELECT coalesce(e.nome_fantasia, e.razao_social) AS empresa, e.razao_social AS razao, e.cnpj,
             f.valor_final AS valor, f.desconto, f.parcela, f.vencimento_fatura AS vencimento
      FROM dna_work.fatura f
      JOIN dna_work.empresa e ON e.id_empresa = f.id_empresa
      WHERE f.id_fatura::text = $1
    `, [id]);
    if (!fatura) throw new AppError(404, "FATURA_NAO_ENCONTRADA", "Fatura não encontrada.");
    const tem = await one<{ ok: string | null }>(this.db, `SELECT to_regclass('dna_work.fatura_contratacao')::text AS ok`);
    const itens = tem?.ok ? await many<{ item: string | null; nome: string | null; cargo: string | null; valor: string | null; periodico: string | null }>(this.db, `
      SELECT fc.item, c.nome, v.cargo, fc.valor, fc.valor_periodico AS periodico
      FROM dna_work.fatura_contratacao fc
      LEFT JOIN dna_work.conratacaovaga cv ON cv.id_contratacao::text = fc.id_contratacao::text
      LEFT JOIN dna_work.candidato c ON c.id_candidato = cv.id_candidato
      LEFT JOIN dna_work.vaga v ON v.id_vaga = cv.id_vaga
      WHERE fc.id_fatura::text = $1
      ORDER BY c.nome
    `, [id]) : [];
    return {
      empresa: fatura.empresa,
      razao: fatura.razao,
      cnpj: fatura.cnpj,
      valor: this.valorProcfy(fatura.valor),
      desconto: this.valorProcfy(fatura.desconto),
      parcela: fatura.parcela,
      vencimento: fatura.vencimento,
      itens: itens.map((item) => ({
        tipo: item.item === "Selecao" ? "Recrutamento" : item.item || "",
        nome: item.nome,
        cargo: item.cargo,
        valor: this.valorProcfy(item.item === "Recorrente" ? item.periodico : item.valor),
      })),
    };
  }

  private linhaProcfy(item: {
    id: string; razao_social: string | null; nome_fantasia: string | null; cnpj: string | null;
    tipo_fatura: string | null; tipo_cobranca: string | null; parcela: string | null;
    vencimento: string | null; valor: string | null; desconto: string | null;
    forma_pg: string | null; data_pg: string | null; status_fatura: number | null;
    recrutamento: string | null; recorrente: string | null;
  }) {
    const parcelado = Boolean(item.parcela && item.parcela !== "1/1");
    const valor = this.valorProcfy(item.valor);
    const recrutamento = parcelado ? (item.tipo_cobranca === "Recrutamento" ? valor : 0) : this.valorProcfy(item.recrutamento);
    const recorrente = parcelado ? (item.tipo_cobranca === "Recrutamento" ? 0 : valor) : this.valorProcfy(item.recorrente);
    const partes = [recorrente > 0 ? "Recorrente" : "", recrutamento > 0 ? "Recrutamento" : ""].filter(Boolean);
    return {
      id: item.id,
      razao_social: item.razao_social,
      nome_fantasia: item.nome_fantasia,
      cnpj: item.cnpj,
      tipo: parcelado ? (item.tipo_cobranca || "") : (partes.join(" / ") || item.tipo_cobranca || item.tipo_fatura),
      vencimento: item.vencimento,
      valor,
      recorrente,
      recrutamento,
      desconto: this.valorProcfy(item.desconto),
      parcela: item.parcela,
      forma_pg: item.status_fatura === 2 ? "Cancelado" : item.forma_pg,
      data_pg: item.status_fatura === 2 ? null : item.data_pg,
      status: item.status_fatura === 1 ? "Paga" : item.status_fatura === 2 ? "Cancelada" : "Aberta",
    };
  }

  private valorProcfy(valor: string | null | undefined) {
    if (valor == null || valor === "") return 0;
    const numeroValor = Number(String(valor).replace(",", "."));
    return Number.isFinite(numeroValor) ? numeroValor : 0;
  }

  async comissao(query: { empresa?: string; consultor?: string; mes?: string; ano?: string; status?: string; page?: number; pageSize?: number }) {
    const { pagina, tamanho, offset } = corte(query.page ?? 1, query.pageSize ?? 50);
    const empresa = texto(query.empresa);
    const consultor = texto(query.consultor);
    const mes = texto(query.mes);
    const ano = texto(query.ano);
    const status = texto(query.status);
    const where = `
      WHERE ${condicaoPorPalavras(["p.nome_fantasia", "p.razao_social"], "$1", ["p.cnpj"])}
        AND ($2 = '' OR p.usuario::text ILIKE $2 OR p."VendedorBase"::text ILIKE $2 OR p.treinamento::text ILIKE $2)
        AND ($3 = '' OR ltrim(p.mes::text, '0') = ltrim($3, '0'))
        AND ($4 = '' OR p.ano::text = $4)
        AND ($5 = '' OR ($5 = '1' AND coalesce(p.data_pg_comissao, '') <> '') OR ($5 = '0' AND coalesce(p.data_pg_comissao, '') = ''))
    `;
    const params = [palavrasDaBusca(empresa), consultor && consultor !== "todos" ? `%${consultor}%` : "", mes, ano, status];
    const total = await one<{ total: number; valor: string }>(this.db, `
      SELECT count(*)::int AS total,
             coalesce(sum(CASE WHEN replace(p."ValorFinalComissao"::text, ',', '.') ~ '^[0-9]+(\\.[0-9]+)?$'
                               THEN replace(p."ValorFinalComissao"::text, ',', '.')::numeric ELSE 0 END), 0)::text AS valor
      FROM dna_work.pagamento_comissao p
      ${where}
    `, params);
    const rows = await many<{
      nome_fantasia: string | null; cnpj: string | null; vencimento_fatura: string | null; data_pg_comissao: string | null;
      valor: string | null; usuario: string | null; vendedor: string | null; treinamento: string | null; itens: number; status_boleto: number | null;
    }>(this.db, `
      SELECT p.nome_fantasia, p.cnpj, p.vencimento_fatura, p.data_pg_comissao,
             p."ValorFinalComissao"::text AS valor, p.usuario, p."VendedorBase" AS vendedor, p.treinamento,
             (SELECT count(*)::int FROM dna_work.pagamento_comissao_vagas v WHERE v.id_pagamento::text = p.id::text) AS itens,
             f.status_fatura AS status_boleto
      FROM dna_work.pagamento_comissao p
      LEFT JOIN dna_work.fatura f ON f.id_fatura::text = p.id_fatura::text
      ${where}
      ORDER BY p.ano DESC, p.mes DESC, p.nome_fantasia
      LIMIT $6 OFFSET $7
    `, [...params, tamanho, offset]);
    return {
      data: rows.map((item) => ({
        nome_fantasia: item.nome_fantasia,
        cnpj: item.cnpj,
        vencimento: item.vencimento_fatura,
        data_pg: item.data_pg_comissao,
        status_boleto: item.status_boleto === 1 ? "Pago" : item.status_boleto === 0 ? "Aberto" : "—",
        itens: item.itens,
        vendedor: item.vendedor || (item.usuario == null ? null : String(item.usuario)),
        treinamento: item.treinamento,
        valor: item.valor != null && item.valor !== "" ? Number(String(item.valor).replace(",", ".")) : null,
        status: item.data_pg_comissao ? "Pago" : "Aberta",
      })),
      meta: { total: total?.total ?? 0, page: pagina, pageSize: tamanho, totalReceber: Number(total?.valor ?? 0) },
    };
  }

  async comissaoEmpresas(query: { empresa?: string; consultor?: string; mes?: string; ano?: string; status?: string; page?: number; pageSize?: number }) {
    const { pagina, tamanho, offset } = corte(query.page ?? 1, query.pageSize ?? 50);
    const empresa = texto(query.empresa);
    const consultor = texto(query.consultor);
    const mes = texto(query.mes);
    const ano = texto(query.ano);
    const status = texto(query.status);
    const where = `
      WHERE coalesce(e.forma_comissao, '') <> ''
        AND ${condicaoPorPalavras(["e.nome_fantasia", "e.razao_social"], "$1", ["e.cnpj"])}
        AND ($2 = '' OR u.u_nome ILIKE $2)
        AND ($3 = '' OR e.data_adicao::text LIKE $4 || '/' || lpad($3, 2, '0') || '%' OR e.data_adicao::text LIKE $4 || '-' || lpad($3, 2, '0') || '%')
        AND ($5 = '' OR ($5 = '1' AND pg.id IS NOT NULL) OR ($5 = '0' AND pg.id IS NULL))
    `;
    const params = [palavrasDaBusca(empresa), consultor && consultor !== "todos" ? `%${consultor}%` : "", mes, ano || String(new Date().getFullYear()), status];
    const total = await one<{ total: number; valor: string }>(this.db, `
      SELECT count(*)::int AS total,
             coalesce(sum(CASE WHEN replace(coalesce(e.valor_comisao_empresa::text, ''), ',', '.') ~ '^[0-9]+(\\.[0-9]+)?$'
                               THEN replace(e.valor_comisao_empresa::text, ',', '.')::numeric ELSE 0 END), 0)::text AS valor
      FROM dna_work.empresa e
      LEFT JOIN dna_work.usuario u ON u.u_id::text = e.usuario::text
      LEFT JOIN dna_work.fatura_pagamento_comissao_empresa pg
        ON pg.id_empresa::text = e.id_empresa::text
       AND ($3 = '' OR ltrim(pg.mes::text, '0') = ltrim($3, '0'))
       AND pg.ano::text = $4
      ${where}
    `, params);
    const rows = await many<{
      nome_fantasia: string | null; vendedor: string | null; data_adicao: string | null;
      primeira_contratacao: string | null; primeira_vaga: string | null; tipo: string | null; valor: string | null; pago: number | null;
    }>(this.db, `
      SELECT e.nome_fantasia, u.u_nome AS vendedor, e.data_adicao::text AS data_adicao,
             (SELECT min(c.data_contratacao) FROM dna_work.vaga v JOIN dna_work.conratacaovaga c ON c.id_vaga = v.id_vaga WHERE v.id_empresa = e.id_empresa) AS primeira_contratacao,
             (SELECT min(v.dataabertura) FROM dna_work.vaga v WHERE v.id_empresa = e.id_empresa) AS primeira_vaga,
             e.forma_comissao AS tipo, e.valor_comisao_empresa::text AS valor,
             pg.id AS pago
      FROM dna_work.empresa e
      LEFT JOIN dna_work.usuario u ON u.u_id::text = e.usuario::text
      LEFT JOIN dna_work.fatura_pagamento_comissao_empresa pg
        ON pg.id_empresa::text = e.id_empresa::text
       AND ($3 = '' OR ltrim(pg.mes::text, '0') = ltrim($3, '0'))
       AND pg.ano::text = $4
      ${where}
      ORDER BY e.nome_fantasia
      LIMIT $6 OFFSET $7
    `, [...params, tamanho, offset]);
    return {
      data: rows.map((item) => ({
        nome_fantasia: item.nome_fantasia,
        vendedor: item.vendedor,
        data_cadastro: item.data_adicao,
        primeira_contratacao: item.primeira_contratacao,
        primeira_vaga: item.primeira_vaga,
        tipo: item.tipo,
        valor: item.valor != null && item.valor !== "" ? Number(String(item.valor).replace(",", ".")) : null,
        status: item.pago ? "Pago" : "Aberta",
      })),
      meta: { total: total?.total ?? 0, page: pagina, pageSize: tamanho, totalReceber: Number(total?.valor ?? 0) },
    };
  }

  async holerite(query: { empresa?: string; mes?: string; ano?: string; page?: number; pageSize?: number }) {
    const mes = texto(query.mes) || String(new Date().getMonth() + 1).padStart(2, "0");
    const ano = texto(query.ano) || String(new Date().getFullYear());
    const inicio = `${ano}/${mes.padStart(2, "0")}/01`;
    const proximoMes = Number(mes) === 12 ? 1 : Number(mes) + 1;
    const proximoAno = Number(mes) === 12 ? Number(ano) + 1 : Number(ano);
    const fim = `${proximoAno}/${String(proximoMes).padStart(2, "0")}/01`;
    const empresa = texto(query.empresa);
    const { pagina, tamanho, offset } = corte(query.page ?? 1, query.pageSize ?? 50);
    // Ativos em algum dia do mês: começaram antes do mês seguinte e não saíram antes do dia 1 (datas AAAA/MM/DD).
    const where = `
      WHERE cv.datainicio < $2
        AND (cv.data_demicao IS NULL OR cv.data_demicao = '' OR cv.data_demicao >= $1)
        AND ${condicaoPorPalavras(["e.razao_social", "e.nome_fantasia"], "$3", ["e.cnpj"])}
    `;
    const params = [inicio, fim, palavrasDaBusca(empresa)];
    const total = await one<{ total: number }>(this.db, `
      SELECT count(*)::int AS total FROM (
        SELECT e.id_empresa
        FROM dna_work.conratacaovaga cv
        JOIN dna_work.vaga v ON v.id_vaga = cv.id_vaga
        JOIN dna_work.empresa e ON e.id_empresa = v.id_empresa
        ${where}
        GROUP BY e.id_empresa
      ) lista
    `, params);
    const rows = await many<{ id_empresa: string; cnpj: string | null; razao_social: string | null; nome_fantasia: string | null; candidatos: number; estagiarios: number }>(this.db, `
      SELECT e.id_empresa::text AS id_empresa, e.cnpj, e.razao_social, e.nome_fantasia, count(DISTINCT cv.id_candidato)::int AS candidatos,
             count(DISTINCT cv.id_candidato) FILTER (WHERE ${REGIME_SQL} LIKE '%estagio%')::int AS estagiarios
      FROM dna_work.conratacaovaga cv
      JOIN dna_work.vaga v ON v.id_vaga = cv.id_vaga
      LEFT JOIN dna_work.modalidade_vaga m ON m.id = v.tipo_vaga
      JOIN dna_work.empresa e ON e.id_empresa = v.id_empresa
      ${where}
      GROUP BY e.id_empresa, e.cnpj, e.razao_social, e.nome_fantasia
      ORDER BY e.nome_fantasia
      LIMIT $4 OFFSET $5
    `, [...params, tamanho, offset]);
    return { data: rows, meta: { total: total?.total ?? 0, page: pagina, pageSize: tamanho } };
  }

  async documentos(query: { modalidade?: string; empresa?: string; documento?: string; candidato?: string; de?: string; ate?: string; page?: number; pageSize?: number }) {
    const { pagina, tamanho, offset } = corte(query.page ?? 1, query.pageSize ?? 20);
    const modalidade = texto(query.modalidade);
    const empresa = texto(query.empresa);
    const documento = texto(query.documento);
    const candidato = texto(query.candidato);
    const de = texto(query.de).replaceAll("-", "/");
    const ate = texto(query.ate).replaceAll("-", "/");
    const where = `
      WHERE cg.status::text NOT IN ('3')
        AND cd.tipo = 'Candidato'
        AND cd.devolucao::text = '1'
        AND (cg.devolvido::text = '0' OR cg.devolvido IS NULL)
        AND ($1 = '' OR $1 = 'Todos' OR mv.descricao ILIKE $1)
        AND ${condicaoPorPalavras(["e.razao_social", "e.nome_fantasia"], "$2", ["e.cnpj"])}
        AND ($3 = '' OR $3 = 'Todos' OR cd.nome ILIKE $3)
        AND ${condicaoPorPalavras(["c.nome"], "$4", ["c.cpf"])}
        AND ($5 = '' OR vencimento >= $5)
        AND ($6 = '' OR vencimento <= $6)
    `;
    const params = [
      modalidade && modalidade !== "Todos" ? modalidade : "",
      palavrasDaBusca(empresa),
      documento && documento !== "Todos" ? `%${documento}%` : "",
      palavrasDaBusca(candidato),
      de,
      ate,
    ];
    const vencimento = `
      CASE
        WHEN cd.recisao::text = '1' AND cv.status::text = '2' THEN cv.data_demicao
        WHEN cd.recisao::text = '1' THEN cg.datafim
        WHEN cg.data ~ '^[0-9]{4}/[0-9]{2}/[0-9]{2}$' AND cd.dias::text ~ '^[0-9]+$'
          THEN to_char(to_date(cg.data, 'YYYY/MM/DD') + cd.dias::int, 'YYYY/MM/DD')
        ELSE cg.datafim
      END
    `;
    const from = `
      FROM dna_work.contratos_gerados cg
      JOIN dna_work.candidato c ON c.id_candidato = cg.id_candidato
      JOIN dna_work.contratos_diversos cd ON cd.id_contrato::text = cg.id_contrato::text
      JOIN dna_work.conratacaovaga cv ON cv.id_vaga::text = cg.vaga::text AND cv.id_candidato::text = c.id_candidato::text
      JOIN dna_work.vaga v ON v.id_vaga::text = cv.id_vaga::text
      JOIN dna_work.empresa e ON e.id_empresa::text = v.id_empresa::text
      LEFT JOIN dna_work.modalidade_vaga mv ON mv.id::text = v.tipo_vaga::text
      LEFT JOIN dna_work.assinatura_digital ad ON ad.id_contratogerado::text = cg.id_contratogerado::text
    `;
    const total = await one<{ total: number }>(this.db, `
      SELECT count(*)::int AS total FROM (
        SELECT cg.id_contratogerado, ${vencimento} AS vencimento
        ${from}
        ${where}
        GROUP BY cg.id_contratogerado, c.nome, cd.nome, e.nome_fantasia, e.razao_social, cg.datainicio, cv.datainicio, cv.status, v.tipo_vaga, mv.descricao, ad.id, e.instrucao, cd.recisao, cv.data_demicao, cg.datafim, cg.data, cd.dias
      ) lista
    `, params);
    const rows = await many<{
      nome: string | null; assinatura: string | null; vencimento: string | null; datainicio: string | null;
      modalidade: string | null; documento: string | null; empresa: string | null; status: string | null; instrucao: string | null;
    }>(this.db, `
      SELECT c.nome,
             CASE WHEN ad.id IS NULL THEN 'Manual' ELSE 'Digital' END AS assinatura,
             ${vencimento} AS vencimento,
             coalesce(cg.datainicio, cv.datainicio) AS datainicio,
             mv.descricao AS modalidade,
             cd.nome AS documento,
             coalesce(e.nome_fantasia, e.razao_social) AS empresa,
             CASE WHEN cv.status::text = '1' THEN 'Ativo' WHEN cv.status::text = '2' THEN 'Encerrado' ELSE cv.status::text END AS status,
             e.instrucao
      ${from}
      ${where}
      GROUP BY cg.id_contratogerado, c.nome, cd.nome, e.nome_fantasia, e.razao_social, cg.datainicio, cv.datainicio, cv.status, mv.descricao, ad.id, e.instrucao, cd.recisao, cv.data_demicao, cg.datafim, cg.data, cd.dias
      ORDER BY vencimento NULLS LAST, c.nome
      LIMIT $7 OFFSET $8
    `, [...params, tamanho, offset]);
    const hoje = new Date().toISOString().slice(0, 10).replaceAll("-", "/");
    return {
      data: rows.map((item) => {
        const vencimento = item.vencimento ?? "";
        const atraso = /^\d{4}\/\d{2}\/\d{2}$/.test(vencimento) && vencimento < hoje
          ? Math.round((Date.parse(hoje.replaceAll("/", "-")) - Date.parse(vencimento.replaceAll("/", "-"))) / 86400000)
          : 0;
        return { ...item, atraso };
      }),
      meta: { total: total?.total ?? 0, page: pagina, pageSize: tamanho },
    };
  }

  async modelos(query: { nome?: string; cargo?: string; modalidade?: string; page?: number; pageSize?: number }) {
    const { pagina, tamanho, offset } = corte(query.page ?? 1, query.pageSize ?? 50);
    const nome = texto(query.nome);
    const cargo = texto(query.cargo);
    const modalidade = texto(query.modalidade);
    const where = `
      WHERE ($1 = '' OR m.nome ILIKE $1)
        AND ($2 = '' OR m.cargo ILIKE $2)
        AND ($3 = '' OR $3 = 'Todos' OR mv.descricao ILIKE $3)
    `;
    const params = [nome ? `%${nome}%` : "", cargo ? `%${cargo}%` : "", modalidade && modalidade !== "Todos" ? modalidade : ""];
    const total = await one<{ total: number }>(this.db, `
      SELECT count(*)::int AS total
      FROM dna_work.vaga_modelo m
      LEFT JOIN dna_work.modalidade_vaga mv ON mv.id::text = m.tipo_vaga::text
      ${where}
    `, params);
    const rows = await many<{ id_modelo: number; nome: string | null; cargo: string | null; tipo: string | null }>(this.db, `
      SELECT m.id_modelo, m.nome, m.cargo, mv.descricao AS tipo
      FROM dna_work.vaga_modelo m
      LEFT JOIN dna_work.modalidade_vaga mv ON mv.id::text = m.tipo_vaga::text
      ${where}
      ORDER BY m.nome
      LIMIT $4 OFFSET $5
    `, [...params, tamanho, offset]);
    return { data: rows, meta: { total: total?.total ?? 0, page: pagina, pageSize: tamanho } };
  }

  async modelo(id: number) {
    return one<{
      id_modelo: number; nome: string | null; cargo: string | null; tipo_vaga: number | null; tipo: string | null;
      salario: string | null; km: string | null; atribuicaoes: string | null; atribu_contrato: string | null;
      requisitos_desejaveis: string | null; destaque: string | null;
    }>(this.db, `
      SELECT m.id_modelo, m.nome, m.cargo, m.tipo_vaga, mv.descricao AS tipo,
             m.salario::text AS salario, m.km::text AS km, m.atribuicaoes, m.atribu_contrato,
             m.requisitos_desejaveis, m.destaque
      FROM dna_work.vaga_modelo m
      LEFT JOIN dna_work.modalidade_vaga mv ON mv.id::text = m.tipo_vaga::text
      WHERE m.id_modelo = $1
    `, [id]);
  }

  async instituicoes(query: { q?: string; ensino?: string; conveniada?: string; cidade?: string; uf?: string; page?: number; pageSize?: number }) {
    const { pagina, tamanho, offset } = corte(query.page ?? 1, query.pageSize ?? 20);
    const q = texto(query.q);
    const ensino = texto(query.ensino);
    const conveniada = texto(query.conveniada);
    const cidade = texto(query.cidade);
    const uf = texto(query.uf);
    const where = `
      WHERE ${condicaoPorPalavras(["i.razao_social", "i.nome_fantasia", "i.email"], "$1", ["i.cnpj", "i.telefone"])}
        AND ($2 = '' OR $2 = 'Todos' OR i.tipo_encino = $2)
        AND ($3 = '' OR $3 = 'Todas' OR ($3 = 'Sim' AND c.convenio::text = '1') OR ($3 IN ('Não', 'Nao') AND (c.convenio::text = '0' OR c.convenio IS NULL)))
        AND ($4 = '' OR i.cidade ILIKE $4)
        AND ($5 = '' OR i.uf ILIKE $5)
    `;
    const params = [palavrasDaBusca(q), ensino, conveniada, cidade ? `%${cidade}%` : "", uf ? `%${uf}%` : ""];
    const joins = `
      FROM dna_work.instituicao i
      LEFT JOIN LATERAL (
        SELECT convenio, data_inicio, data_termino
        FROM dna_work.instituicao_convenio c
        WHERE c.id_intituicao = i.id_instiduicao
        ORDER BY c.id_convenio DESC
        LIMIT 1
      ) c ON true
    `;
    const total = await one<{ total: number }>(this.db, `SELECT count(*)::int AS total ${joins} ${where}`, params);
    const rows = await many<{
      id: string | null; conveniada: string | null; data_inicio: string | null; data_termino: string | null; tipo_encino: string | null;
      parece: string | null; cnpj: string | null; razao_social: string | null; nome_fantasia: string | null;
      bairro: string | null; cidade: string | null; uf: string | null;
    }>(this.db, `
      SELECT i.id_instiduicao::text AS id, c.convenio::text AS conveniada, c.data_inicio, c.data_termino, i.tipo_encino, i.parece::text AS parece,
             i.cnpj, i.razao_social, i.nome_fantasia, i.bairro, i.cidade, i.uf
      ${joins}
      ${where}
      ORDER BY i.nome_fantasia NULLS LAST, i.razao_social
      LIMIT $6 OFFSET $7
    `, [...params, tamanho, offset]);
    return { data: rows, meta: { total: total?.total ?? 0, page: pagina, pageSize: tamanho } };
  }
}

/** Nome para comparar linhas (sem acento, maiúscula e espaços repetidos). */
function chaveNome(nome: string | null | undefined) {
  return String(nome ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

/** "26155319000180" vira "26.155.319/0001-80"; outro formato fica como veio. */
function cnpjBr(cnpj: string | null | undefined) {
  const digitos = String(cnpj ?? "").replace(/\D/g, "");
  return digitos.length === 14 ? digitos.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : String(cnpj ?? "").trim();
}

/** "Supermercados Confianca ( Loja 2)" vira "Loja 2": o que está entre parênteses no fim é o nome da filial. */
function nomeDaFilial(nome: string | null | undefined) {
  const texto = String(nome ?? "").replace(/\s+/g, " ").trim();
  const filial = texto.match(/\(\s*([^()]{3,})\s*\)\s*$/)?.[1]?.trim();
  return filial || texto;
}
