import assert from "node:assert/strict";
import test from "node:test";
import { classificarLink } from "../src/lib/links.ts";
import { analisar, trechos } from "../src/lib/markdown.ts";

const ORIGEM = "https://interno.dnawork.ai";

test("caminhos do painel são internos", () => {
  assert.deepEqual(classificarLink("/vagas/123"), { tipo: "interno", caminho: "/vagas/123" });
  assert.deepEqual(classificarLink("/candidatos/abc-1?aba=docs#x"), { tipo: "interno", caminho: "/candidatos/abc-1?aba=docs#x" });
  assert.deepEqual(classificarLink(`${ORIGEM}/empresas/9`, ORIGEM), { tipo: "interno", caminho: "/empresas/9" });
});

test("outros sites são externos", () => {
  assert.deepEqual(classificarLink("https://exemplo.com/a"), { tipo: "externo", href: "https://exemplo.com/a" });
  assert.deepEqual(classificarLink("https://exemplo.com/a", ORIGEM), { tipo: "externo", href: "https://exemplo.com/a" });
  assert.deepEqual(classificarLink("mailto:contato@exemplo.com"), { tipo: "externo", href: "mailto:contato@exemplo.com" });
});

test("perigosos ou ambíguos viram null", () => {
  for (const href of ["javascript:alert(1)", " JaVaScRiPt:alert(1)", "data:text/html,<script>", "//evil.com/x", "/\\evil.com", "/a b", "vagas/1", "", "ftp://x.com"]) {
    assert.equal(classificarLink(href), null, href);
  }
});

test("Markdown: links internos só com a opção; sem ela continua só http(s)/mailto", () => {
  const com = trechos("[Vaga 123](/vagas/123)", 0, { linksInternos: true });
  assert.deepEqual(com[0], { tipo: "link", href: "/vagas/123", filhos: [{ tipo: "texto", texto: "Vaga 123" }], interno: true });
  const sem = trechos("[Vaga 123](/vagas/123)");
  assert.deepEqual(sem, [{ tipo: "texto", texto: "Vaga 123" }]);
  const perigoso = trechos("[x](javascript:alert(1))", 0, { linksInternos: true });
  assert.ok(perigoso.every((t) => t.tipo === "texto"));
});

test("Markdown: tabela GFM com alinhamento e barra escapada", () => {
  const b = analisar("Vagas abertas:\n\n| Vaga | Empresa | Salário |\n|:---|:---:|---:|\n| Auxiliar | ACME \\| Filial | R$ 1.500 |\n| Estágio | Beta |\n\nFim.");
  assert.deepEqual(b.map((x) => x.tipo), ["paragrafo", "tabela", "paragrafo"]);
  const t = b[1] as Extract<(typeof b)[number], { tipo: "tabela" }>;
  assert.deepEqual(t.alinhamentos, ["esquerda", "centro", "direita"]);
  assert.equal(t.linhas.length, 2);
  assert.deepEqual(t.linhas[0][1], [{ tipo: "texto", texto: "ACME | Filial" }]);
  assert.deepEqual(t.linhas[1][2], [], "linha curta é completada com célula vazia");
});
