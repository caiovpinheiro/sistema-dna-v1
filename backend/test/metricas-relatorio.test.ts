import assert from "node:assert/strict";
import test from "node:test";
import { gastoDoMes, mesValido, mesesAte, montarRelatorio, receitaDoMes, ultimoMesFechado, variacao, type DadosRelatorio } from "../src/lib/metricas/relatorio.js";

const VAZIO: DadosRelatorio = { receitaLegado: [], receitaAsaas: [], contratacoes: [], vagasFechadas: [], demissoes: [], vagasAbertas: [], vagasEmAberto: 0 };

test("relatório: meses M, M-1, M-2 atravessando a virada do ano", () => {
  assert.deepEqual(mesesAte("2026-11"), ["2026-11", "2026-10", "2026-09"]);
  assert.deepEqual(mesesAte("2026-01"), ["2026-01", "2025-12", "2025-11"]);
  assert.equal(mesValido("2026-13"), false);
  assert.equal(mesValido("2026-02"), true);
});

test("relatório: último mês fechado no fuso de São Paulo", () => {
  assert.equal(ultimoMesFechado(new Date("2026-12-15T12:00:00Z")), "2026-11");
  // 1º/01 às 01h UTC ainda é 31/12 em São Paulo: o último fechado é novembro.
  assert.equal(ultimoMesFechado(new Date("2027-01-01T01:00:00Z")), "2026-11");
  assert.equal(ultimoMesFechado(new Date("2026-01-10T12:00:00Z")), "2025-12");
});

test("relatório: variação percentual", () => {
  assert.equal(variacao(110, 100), 10);
  assert.equal(variacao(null, 100), null);
  assert.equal(variacao(10, 0), null);
});

test("relatório: receita usa o Asaas quando o mês tem cobrança lá, senão o faturamento antigo", () => {
  const dados = {
    receitaLegado: [{ mes: "2026-10", faturado: "500", pago: "500", cobrancas: 1 }, { mes: "2026-09", faturado: 32423, pago: "30424", cobrancas: "52" }],
    receitaAsaas: [{ mes: "2026-10", faturado: "33343", pago: 32848, cobrancas: 53 }],
  };
  assert.deepEqual(receitaDoMes("2026-10", dados), { mes: "2026-10", faturado: 33343, pago: 32848, aberto: 495, cobrancas: 53, fonte: "asaas" });
  assert.deepEqual(receitaDoMes("2026-09", dados), { mes: "2026-09", faturado: 32423, pago: 30424, aberto: 1999, cobrancas: 52, fonte: "legado" });
  assert.equal(receitaDoMes("2026-08", dados).fonte, null);
});

test("relatório: gasto do C6 por categoria, null fora do período importado", () => {
  const gastos = [{ mes: "2026-11", categorias: { "Aluguel": 100, "Pessoas": 300.5 } }];
  assert.deepEqual(gastoDoMes("2026-11", gastos), { mes: "2026-11", total: 400.5, categorias: [{ categoria: "Pessoas", valor: 300.5 }, { categoria: "Aluguel", valor: 100 }] });
  assert.deepEqual(gastoDoMes("2026-12", gastos), { mes: "2026-12", total: null, categorias: [] });
});

test("relatório: monta financeiro e operacional dos três meses", () => {
  const gastos = [{ mes: "2026-10", categorias: { Pessoas: 1000 } }, { mes: "2026-11", categorias: { Pessoas: 2000 } }];
  const r = montarRelatorio("2026-11", {
    ...VAZIO,
    receitaAsaas: [{ mes: "2026-11", faturado: 3000, pago: 2500, cobrancas: 2 }],
    contratacoes: [
      { mes: "2026-11", tipo: "1", total: 26 }, { mes: "2026-11", tipo: "2", total: "17" },
      { mes: "2026-10", tipo: "1", total: 30 }, { mes: "2026-10", tipo: null, total: 1 },
    ],
    vagasFechadas: [{ mes: "2026-11", total: 39 }],
    demissoes: [{ mes: "2026-11", total: 28 }, { mes: "2026-09", total: "32" }],
    vagasAbertas: [{ mes: "2026-10", total: 80 }],
    vagasEmAberto: "52",
  }, gastos);
  assert.deepEqual(r.meses, ["2026-11", "2026-10", "2026-09"]);
  assert.deepEqual(r.financeiro.resultado, [{ mes: "2026-11", valor: 1000 }, { mes: "2026-10", valor: -1000 }, { mes: "2026-09", valor: null }]);
  assert.deepEqual(r.financeiro.burnRate, { valor: 1500, meses: 2 });
  assert.equal(r.financeiro.runway, null);
  assert.equal(r.financeiro.gastoAte, "2026-11");
  assert.deepEqual(r.operacional.preenchidas[0], { mes: "2026-11", total: 43, clt: 17, estagio: 26, outras: 0 });
  assert.deepEqual(r.operacional.preenchidas[1], { mes: "2026-10", total: 31, clt: 0, estagio: 30, outras: 1 });
  assert.deepEqual(r.operacional.demissoes.map((d) => d.total), [28, 0, 32]);
  assert.deepEqual(r.operacional.vagasAbertas.map((d) => d.total), [0, 80, 0]);
  assert.deepEqual(r.operacional.vagasFechadas.map((d) => d.total), [39, 0, 0]);
  assert.equal(r.operacional.vagasEmAberto, 52);
});
