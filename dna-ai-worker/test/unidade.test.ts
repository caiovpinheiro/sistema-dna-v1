import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Limitador } from "../src/limitador.js";
import { MAX_FERRAMENTAS, cabecalhosDe, limparSchema, montarFerramentas, textoDoResultado, type Conexao } from "../src/mcp.js";
import { lerSse } from "../src/openai.js";

const conexao = (prefixo: string, nomes: string[]): Conexao => ({
  integracao: { id: prefixo, nome: prefixo, prefixo, url: "http://127.0.0.1/mcp", autenticacao: { tipo: "nenhuma" } },
  client: null as never,
  ferramentas: nomes.map((name) => ({ name, inputSchema: { type: "object", properties: {} } })),
});

describe("Unidade", () => {
  it("nomes de função: sanitização, 64 caracteres e colisões", () => {
    const longo = "x".repeat(80);
    const { ferramentas, mapa } = montarFerramentas([conexao("dna.ext", ["buscar vagas", longo, longo]), conexao("dna_ext", ["buscar_vagas"])]);
    for (const f of ferramentas) assert.match(f.name, /^[a-zA-Z0-9_-]{1,64}$/);
    assert.equal(ferramentas[0].name, "dna_ext__buscar_vagas");
    assert.equal(new Set(ferramentas.map((f) => f.name)).size, 4, "nomes únicos");
    assert.equal(mapa.get(ferramentas[3].name)?.nomeMcp, "buscar_vagas");
    assert.equal(mapa.get(ferramentas[3].name)?.conexao.integracao.prefixo, "dna_ext");
  });

  it("limite de 128 ferramentas", () => {
    const nomes = Array.from({ length: 100 }, (_, i) => `f${i}`);
    const { ferramentas, descartadas } = montarFerramentas([conexao("a", nomes), conexao("b", nomes)]);
    assert.equal(ferramentas.length, MAX_FERRAMENTAS);
    assert.equal(descartadas, 72);
  });

  it("schema: garante type object e remove pattern (sem tocar em propriedade chamada pattern)", () => {
    assert.deepEqual(limparSchema(undefined), { type: "object", properties: {} });
    const s = limparSchema({
      $schema: "http://json-schema.org/draft-07/schema#",
      properties: { pattern: { type: "string", pattern: "^a" }, lista: { type: "array", items: { type: "string", pattern: "\\d" } }, u: { anyOf: [{ type: "string", pattern: "x" }, { type: "null" }] } },
      required: ["pattern"],
    });
    assert.deepEqual(s, {
      type: "object",
      properties: { pattern: { type: "string" }, lista: { type: "array", items: { type: "string" } }, u: { anyOf: [{ type: "string" }, { type: "null" }] } },
      required: ["pattern"],
    });
  });

  it("resultado MCP: junta textos e trunca em ~30 KB", () => {
    assert.equal(textoDoResultado({ content: [{ type: "text", text: "a" }, { type: "text", text: "b" }] }), "a\nb");
    assert.match(textoDoResultado({ content: [{ type: "text", text: "sem permissão" }], isError: true }), /^ERRO DA FERRAMENTA/);
    const grande = textoDoResultado({ content: [{ type: "text", text: "x".repeat(100_000) }] });
    assert.ok(grande.length < 30_100);
    assert.match(grande, /truncado/);
  });

  it("ambiente: só DNA_AI_MCP_*", () => {
    const integ = (variavel: string) => ({ id: "1", nome: "n", prefixo: "p", url: "http://x", autenticacao: { tipo: "ambiente" as const, variavel } });
    assert.deepEqual(cabecalhosDe(integ("DNA_AI_MCP_X"), { DNA_AI_MCP_X: "abc" }), { authorization: "Bearer abc" });
    assert.throws(() => cabecalhosDe(integ("OPENAI_API_KEY"), { OPENAI_API_KEY: "abc" }));
    assert.throws(() => cabecalhosDe(integ("DNA_AI_MCP_"), { DNA_AI_MCP_: "abc" }));
    assert.throws(() => cabecalhosDe(integ("DNA_AI_MCP_X"), {}));
  });

  it("parser SSE: CRLF, várias linhas de data e comentários", async () => {
    const bruto = ": comentario\r\nevent: a\r\ndata: {\"x\":\r\ndata: 1}\r\n\r\ndata: fim\n\n";
    const corpo = new ReadableStream<Uint8Array>({
      start(c) { for (const ch of bruto) c.enqueue(new TextEncoder().encode(ch)); c.close(); },
    });
    const lidos = [];
    for await (const e of lerSse(corpo)) lidos.push(e);
    assert.deepEqual(lidos, [{ event: "a", data: "{\"x\":\n1}" }, { event: undefined, data: "fim" }]);
  });

  it("limitador: fila com prazo e repasse de vaga", async () => {
    const l = new Limitador(1, 1, 50);
    assert.equal(await l.adquirir(), true);
    const esperando = l.adquirir();
    assert.equal(await l.adquirir(), false, "fila cheia");
    l.liberar();
    assert.equal(await esperando, true);
    assert.equal(l.ativos, 1);
    assert.equal(await l.adquirir(), false, "prazo da fila esgota");
    l.liberar();
    assert.equal(l.ativos, 0);
  });
});
