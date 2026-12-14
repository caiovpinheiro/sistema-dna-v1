import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import { buildRelatorioGrupoPdf, dataBr, valorBr } from "../src/lib/relatorio-grupo-pdf.js";

test("datas e valores no formato do relatório", () => {
  assert.equal(dataBr("2026/09/07"), "07/09/2026");
  assert.equal(dataBr("2026-11-04"), "04/11/2026");
  assert.equal(dataBr("07/09/2026"), "07/09/2026");
  assert.equal(dataBr(null), "");
  assert.equal(valorBr(1100), "R$ 1.100,00");
});

test("PDF do grupo: várias filiais, quebra de página e caracteres fora da fonte padrão", async () => {
  const linha = (n: number) => ({
    nome: `Candidato ${n} Ação ﬁ`, cargo: "Operador de Loja", modalidade: "Estágio", inicio: "2026/05/06",
    situacao: n % 3 ? "Ativo" : "Desligado", desligamento: n % 3 ? null : "2026/11/04", valor: 110,
  });
  const pdf = await buildRelatorioGrupoPdf({
    titulo: "Relatório de faturamento 11/2026 – Confiança",
    subtitulo: "DNA Work · Departamento Financeiro",
    secoes: [
      { titulo: "Loja 01 Antártica — CNPJ 26.155.319/0001-80", linhas: Array.from({ length: 30 }, (_, i) => linha(i)) },
      { titulo: "Loja 2 — CNPJ 26.155.319/0002-60", linhas: Array.from({ length: 12 }, (_, i) => linha(i)) },
    ],
  });
  const doc = await PDFDocument.load(pdf);
  assert.ok(doc.getPageCount() >= 2);
  assert.equal(doc.getTitle(), "Relatório de faturamento 11/2026 – Confiança");
});
