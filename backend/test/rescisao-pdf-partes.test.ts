import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildRescisaoPdf, type RescisaoPdfDados } from "../src/lib/rescisao-pdf.js";

const dados: RescisaoPdfDados = {
  titulo: "Rescisão de estágio", candidato: "Estagiária Teste", cpf: "000.000.000-00", emailCandidato: "a@example.com", celular: "—",
  empresa: "Mercado Teste", cnpj: "—", responsavelEmpresa: "Gerente Teste", instituicao: "E.E. Teste", diretor: "Diretora Teste",
  cargo: "Operador de Caixa", modalidade: "Estágio", cargaHoraria: "30", salario: "R$ 800,00", inicio: "25/11/2026", fimPrevisto: "—",
  demissao: "02/12/2026", motivo: "Pedido do estagiário", avaliacao: "Bom", atividades: "Atendimento", cidade: "São Paulo",
};

function textoDoPdf(pdf: Buffer) {
  const arquivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rescisao-")), "r.pdf");
  fs.writeFileSync(arquivo, pdf);
  return execFileSync("pdftotext", ["-layout", arquivo, "-"], { encoding: "utf8" });
}

const temPdftotext = (() => { try { execFileSync("pdftotext", ["-v"], { stdio: "ignore" }); return true; } catch { return false; } })();

test("rescisão com responsável legal: nome nas partes e na assinatura", { skip: !temPdftotext && "sem pdftotext" }, async () => {
  const texto = textoDoPdf(await buildRescisaoPdf({ ...dados, responsavelLegal: "Mãe Teste" }));
  assert.equal((texto.match(/responsável legal/gi) ?? []).length, 2, "uma vez nas partes e uma na linha de assinatura");
  assert.match(texto, /Mãe Teste/);
});

test("sem responsável legal o documento fica como antes", { skip: !temPdftotext && "sem pdftotext" }, async () => {
  const texto = textoDoPdf(await buildRescisaoPdf(dados));
  assert.doesNotMatch(texto, /responsável legal/i);
});
