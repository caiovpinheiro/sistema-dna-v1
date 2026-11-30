import assert from "node:assert/strict";
import test from "node:test";
import {
  LIMITES_PADRAO, arrastandoArquivos, bytesParaBase64, formatarTamanho, imagensDaColagem, lerImagens, limitesAnexos, nomesDosTipos, validarImagens,
} from "../src/lib/anexos.ts";
import { anexosDe, interpretarEventoChat, urlAnexo } from "../src/lib/assistente.ts";

const MB = 1024 * 1024;
const arq = (name: string, type: string, size: number) => ({ name, type, size });

test("limitesAnexos: usa o que veio do /estado e cai no padrão do contrato no que faltar ou vier errado", () => {
  assert.deepEqual(limitesAnexos(undefined), LIMITES_PADRAO);
  assert.deepEqual(limitesAnexos({ max_imagens: 2, max_mb: 1.5, tipos: ["image/png"] }), { max_imagens: 2, max_mb: 1.5, tipos: ["image/png"] });
  assert.deepEqual(limitesAnexos({ max_imagens: 0, max_mb: "4", tipos: ["text/plain", 3] }), LIMITES_PADRAO);
  assert.equal(limitesAnexos({ max_imagens: 3.7 }).max_imagens, 3);
});

test("nomesDosTipos e formatarTamanho", () => {
  assert.equal(nomesDosTipos(LIMITES_PADRAO.tipos), "PNG, JPEG, WebP ou GIF");
  assert.equal(nomesDosTipos(["image/png"]), "PNG");
  assert.equal(nomesDosTipos(["image/png", "image/avif"]), "PNG ou AVIF");
  assert.equal(formatarTamanho(350 * 1024), "350 KB");
  assert.equal(formatarTamanho(10), "1 KB");
  assert.equal(formatarTamanho(1.25 * MB), "1,3 MB");
});

test("validarImagens: aceita tipo certo dentro do tamanho, recusa o resto com aviso", () => {
  const { aceitas, erros } = validarImagens([
    arq("a.png", "image/png", MB),
    arq("b.bmp", "image/bmp", 10),
    arq("c.jpg", "image/jpeg", 5 * MB),
    arq("d.webp", "image/webp", 4 * MB), // exatamente no limite: passa
    arq("", "application/pdf", 10),
  ], 0, LIMITES_PADRAO);
  assert.deepEqual(aceitas.map((a) => a.name), ["a.png", "d.webp"]);
  assert.equal(erros.length, 3);
  assert.match(erros[0], /“b\.bmp” não é uma imagem aceita \(PNG, JPEG, WebP ou GIF\)/);
  assert.match(erros[1], /“c\.jpg” tem 5,0 MB; o limite é 4 MB por imagem/);
  assert.match(erros[2], /^A imagem não é uma imagem aceita/);
});

test("validarImagens: conta as que já estão no campo e avisa quantas ficaram de fora", () => {
  const novos = [arq("1.png", "image/png", 1), arq("2.png", "image/png", 1), arq("3.png", "image/png", 1)];
  const r = validarImagens(novos, 2, LIMITES_PADRAO);
  assert.deepEqual(r.aceitas.map((a) => a.name), ["1.png", "2.png"]);
  assert.deepEqual(r.erros, ["Cada mensagem aceita até 4 imagens; 1 ficou de fora."]);
  const cheio = validarImagens(novos, 4, LIMITES_PADRAO);
  assert.deepEqual(cheio.aceitas, []);
  assert.deepEqual(cheio.erros, ["Cada mensagem aceita até 4 imagens; 3 ficaram de fora."]);
  assert.deepEqual(validarImagens([], 0, LIMITES_PADRAO), { aceitas: [], erros: [] });
  assert.deepEqual(validarImagens(novos, 0, { ...LIMITES_PADRAO, max_imagens: 1 }).erros, ["Cada mensagem aceita até 1 imagem; 2 ficaram de fora."]);
});

const item = (kind: string, type: string, arquivo: string | null = null) => ({ kind, type, getAsFile: () => arquivo });

test("imagensDaColagem: pega só os arquivos de imagem; texto puro na área de transferência vence", () => {
  assert.deepEqual(imagensDaColagem([item("file", "image/png", "print.png"), item("string", "text/html"), item("file", "application/pdf", "x.pdf")]), ["print.png"]);
  assert.deepEqual(imagensDaColagem([item("file", "image/png", "a"), item("file", "image/gif", "b")]), ["a", "b"]);
  // Células do Excel vêm como texto e como imagem: cola o texto.
  assert.deepEqual(imagensDaColagem([item("string", "text/plain"), item("file", "image/png", "celulas.png")]), []);
  // Imagem de tipo não aceito também volta, para a validação avisar.
  assert.deepEqual(imagensDaColagem([item("file", "image/bmp", "x.bmp")]), ["x.bmp"]);
  assert.deepEqual(imagensDaColagem([item("file", "image/png", null)]), []);
  assert.deepEqual(imagensDaColagem(null), []);
  assert.deepEqual(imagensDaColagem({ length: 1, 0: item("file", "image/jpeg", "y") }), ["y"], "aceita ArrayLike como o DataTransferItemList");
});

test("arrastandoArquivos", () => {
  assert.equal(arrastandoArquivos(["text/plain", "Files"]), true);
  assert.equal(arrastandoArquivos(["text/uri-list"]), false);
  assert.equal(arrastandoArquivos(null), false);
});

test("bytesParaBase64 e lerImagens: base64 puro, sem prefixo data:, inclusive acima do tamanho de um bloco", async () => {
  assert.equal(bytesParaBase64(new TextEncoder().encode("ação")), Buffer.from("ação").toString("base64"));
  assert.equal(bytesParaBase64(new Uint8Array()), "");
  const grande = new Uint8Array(100_003).map((_, i) => i % 251);
  assert.equal(bytesParaBase64(grande), Buffer.from(grande).toString("base64"));

  const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
  const gif = new Blob([new TextEncoder().encode("GIF89a")], { type: "image/gif" });
  const lidas = await lerImagens([png, gif]);
  assert.deepEqual(lidas, [{ mime: "image/png", dados: "iVBORw==" }, { mime: "image/gif", dados: "R0lGODlh" }]);
  assert.ok(lidas.every((i) => !i.dados.startsWith("data:")));
});

test("anexos no contrato: anexosDe, evento mensagem_usuario e urlAnexo", () => {
  assert.deepEqual(anexosDe([{ id: "a1", mime: "image/png", tamanho: 10 }, { mime: "x" }, null, { id: "a2" }]),
    [{ id: "a1", mime: "image/png", tamanho: 10 }, { id: "a2", mime: "", tamanho: 0 }]);
  assert.deepEqual(anexosDe("nada"), []);
  assert.deepEqual(interpretarEventoChat({ evento: "mensagem_usuario", dados: '{"id":"m1","conteudo":"","criado_em":"2026-11-30T10:00:00Z","anexos":[{"id":"a1","mime":"image/png","tamanho":3}]}' }),
    { tipo: "mensagem_usuario", id: "m1", conteudo: "", criado_em: "2026-11-30T10:00:00Z", anexos: [{ id: "a1", mime: "image/png", tamanho: 3 }] });
  const semAnexos = interpretarEventoChat({ evento: "mensagem_usuario", dados: '{"id":"m2","conteudo":"oi"}' });
  assert.deepEqual(semAnexos && semAnexos.tipo === "mensagem_usuario" ? semAnexos.anexos : null, []);
  assert.equal(urlAnexo("a b"), "/api/v1/assistente/anexos/a%20b");
});
