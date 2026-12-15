import { GASTOS_C6, GASTOS_C6_PERIODO } from "./gastos-c6.js";

/** Mês no formato AAAA-MM. */
export type Mes = string;

export type ReceitaMes = { mes: Mes; faturado: number; pago: number; aberto: number; cobrancas: number; fonte: "legado" | "asaas" | null };
export type GastoMes = { mes: Mes; total: number | null; categorias: Array<{ categoria: string; valor: number }> };
export type PreenchidasMes = { mes: Mes; total: number; clt: number; estagio: number; outras: number };
export type ContagemMes = { mes: Mes; total: number };

/** Linhas cruas que o service lê do banco (uma por mês, ou por mês e modalidade). */
export type DadosRelatorio = {
  receitaLegado: Array<{ mes: Mes; faturado: number | string; pago: number | string; cobrancas: number | string }>;
  receitaAsaas: Array<{ mes: Mes; faturado: number | string; pago: number | string; cobrancas: number | string }>;
  contratacoes: Array<{ mes: Mes; tipo: string | null; total: number | string }>;
  vagasFechadas: Array<{ mes: Mes; total: number | string }>;
  demissoes: Array<{ mes: Mes; total: number | string }>;
  vagasAbertas: Array<{ mes: Mes; total: number | string }>;
  vagasEmAberto: number | string;
};

const MES_RE = /^(\d{4})-(\d{2})$/;

export function mesValido(mes: string): boolean {
  const m = MES_RE.exec(mes);
  return Boolean(m && Number(m[2]) >= 1 && Number(m[2]) <= 12);
}

/** `quantos` meses terminando em `mes`, do mais recente ao mais antigo: ["2026-11", "2026-10", "2026-09"]. */
export function mesesAte(mes: Mes, quantos = 3): Mes[] {
  const m = MES_RE.exec(mes);
  if (!m) throw new Error(`Mês inválido: ${mes}`);
  const base = Number(m[1]) * 12 + Number(m[2]) - 1;
  return Array.from({ length: quantos }, (_, i) => {
    const total = base - i;
    return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
  });
}

/** Último mês já encerrado no fuso de São Paulo (em 15/12/2026, "2026-11"). */
export function ultimoMesFechado(agora = new Date()): Mes {
  const [ano, mes] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" })
    .format(agora).split("-").map(Number);
  return mesesAte(`${ano}-${String(mes).padStart(2, "0")}`, 2)[1];
}

/** Variação percentual de `anterior` para `atual`; null quando não dá para comparar. */
export function variacao(atual: number | null, anterior: number | null): number | null {
  if (atual == null || anterior == null || anterior === 0) return null;
  return ((atual - anterior) / anterior) * 100;
}

const n = (valor: number | string | null | undefined) => {
  const numero = Number(valor ?? 0);
  return Number.isFinite(numero) ? numero : 0;
};
const centavos = (valor: number) => Math.round(valor * 100) / 100;

function porMes<T extends { mes: Mes }>(linhas: T[]) {
  const mapa = new Map<Mes, T[]>();
  for (const linha of linhas) mapa.set(linha.mes, [...(mapa.get(linha.mes) ?? []), linha]);
  return mapa;
}

/**
 * Receita por mês de referência. Do faturamento novo (Asaas, a partir de out/2026) quando o mês tem cobrança lá;
 * senão do faturamento antigo. As duas fontes nunca somam no mesmo mês.
 */
export function receitaDoMes(mes: Mes, dados: Pick<DadosRelatorio, "receitaLegado" | "receitaAsaas">): ReceitaMes {
  const asaas = dados.receitaAsaas.filter((l) => l.mes === mes);
  const legado = dados.receitaLegado.filter((l) => l.mes === mes);
  const linhas = asaas.length ? asaas : legado;
  const fonte = asaas.length ? "asaas" : legado.length ? "legado" : null;
  const faturado = centavos(linhas.reduce((s, l) => s + n(l.faturado), 0));
  const pago = centavos(linhas.reduce((s, l) => s + n(l.pago), 0));
  return { mes, faturado, pago, aberto: centavos(faturado - pago), cobrancas: linhas.reduce((s, l) => s + n(l.cobrancas), 0), fonte };
}

export function gastoDoMes(mes: Mes, gastos = GASTOS_C6): GastoMes {
  const linha = gastos.find((g) => g.mes === mes);
  if (!linha) return { mes, total: null, categorias: [] };
  const categorias = Object.entries(linha.categorias).map(([categoria, valor]) => ({ categoria, valor })).sort((a, b) => b.valor - a.valor);
  return { mes, total: centavos(categorias.reduce((s, c) => s + c.valor, 0)), categorias };
}

/** Monta o relatório do mês `mes` comparando com os dois anteriores (M, M-1, M-2), como no Informe mensal. */
export function montarRelatorio(mes: Mes, dados: DadosRelatorio, gastos = GASTOS_C6) {
  const meses = mesesAte(mes, 3);
  const contratacoes = porMes(dados.contratacoes);
  const contar = (linhas: Array<{ mes: Mes; total: number | string }>) => meses.map((m) => ({ mes: m, total: linhas.filter((l) => l.mes === m).reduce((s, l) => s + n(l.total), 0) }));

  const receita = meses.map((m) => receitaDoMes(m, dados));
  const gasto = meses.map((m) => gastoDoMes(m, gastos));
  const comGasto = gasto.filter((g) => g.total != null);
  const ultimoGasto = gastos.length ? gastos[gastos.length - 1].mes : null;

  return {
    mes,
    meses,
    financeiro: {
      receita,
      gasto,
      resultado: meses.map((m, i) => ({ mes: m, valor: gasto[i].total == null ? null : centavos(receita[i].faturado - gasto[i].total!) })),
      burnRate: comGasto.length ? { valor: centavos(comGasto.reduce((s, g) => s + g.total!, 0) / comGasto.length), meses: comGasto.length } : null,
      // Runway precisa do saldo da conta, que só virá com a API Saldo & Extrato do C6.
      runway: null,
      // De quando são os dados do C6 (a tela mostra o período) e o último mês com gasto.
      gastoPeriodo: GASTOS_C6_PERIODO,
      gastoAte: ultimoGasto,
    },
    operacional: {
      preenchidas: meses.map((m): PreenchidasMes => {
        const linhas = contratacoes.get(m) ?? [];
        const soma = (tipos: string[] | null) => linhas.filter((l) => (tipos ? tipos.includes(String(l.tipo)) : !["1", "2"].includes(String(l.tipo)))).reduce((s, l) => s + n(l.total), 0);
        const estagio = soma(["1"]);
        const clt = soma(["2"]);
        const outras = soma(null);
        return { mes: m, total: estagio + clt + outras, clt, estagio, outras };
      }),
      demissoes: contar(dados.demissoes),
      vagasAbertas: contar(dados.vagasAbertas),
      vagasFechadas: contar(dados.vagasFechadas),
      vagasEmAberto: n(dados.vagasEmAberto),
    },
  };
}

export type RelatorioMensal = ReturnType<typeof montarRelatorio>;
