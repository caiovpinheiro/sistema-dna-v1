import assert from "node:assert/strict";
import test from "node:test";
import { interpretarEventoChat } from "../src/lib/assistente.ts";
import { criarLeitorSse, dadosJson, lerSse } from "../src/lib/sse.ts";

test("eventos completos: event + data, linha em branco despacha", () => {
  const sse = criarLeitorSse();
  const eventos = sse.push('event: inicio\ndata: {"id_mensagem":"m1","modelo":"gpt"}\n\nevent: texto\ndata: {"delta":"Olá"}\n\n');
  assert.deepEqual(eventos, [
    { evento: "inicio", dados: '{"id_mensagem":"m1","modelo":"gpt"}' },
    { evento: "texto", dados: '{"delta":"Olá"}' },
  ]);
});

test("pedaços cortados em qualquer ponto, inclusive entre \\r e \\n", () => {
  const bruto = 'event: texto\r\ndata: {"delta":"a"}\r\n\r\nevent: fim\r\ndata: {"estado":"completa"}\r\n\r\n';
  for (let corte = 1; corte < bruto.length; corte++) {
    const sse = criarLeitorSse();
    const eventos = [...sse.push(bruto.slice(0, corte)), ...sse.push(bruto.slice(corte)), ...sse.fim()];
    assert.deepEqual(eventos.map((e) => e.evento), ["texto", "fim"], `corte em ${corte}`);
    assert.equal(eventos[0].dados, '{"delta":"a"}');
  }
});

test("comentários, várias linhas de data, evento padrão e evento sem linha em branco final", () => {
  const sse = criarLeitorSse();
  const eventos = sse.push(": keep-alive\n\ndata: um\ndata: dois\n\nevent: aviso\ndata:sem-espaco\n\nevent: erro\ndata: {}");
  assert.deepEqual(eventos, [
    { evento: "message", dados: "um\ndois" },
    { evento: "aviso", dados: "sem-espaco" },
  ]);
  assert.deepEqual(sse.fim(), [], "evento sem a linha em branco final é descartado, como no EventSource");
});

test("lerSse lê um ReadableStream de bytes com UTF-8 partido", async () => {
  const bytes = new TextEncoder().encode('event: texto\ndata: {"delta":"ação"}\n\n');
  const corpo = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i += 3) c.enqueue(bytes.slice(i, i + 3));
      c.close();
    },
  });
  const eventos = [];
  for await (const e of lerSse(corpo)) eventos.push(e);
  assert.equal(eventos.length, 1);
  assert.deepEqual(dadosJson(eventos[0]), { delta: "ação" });
});

test("interpretarEventoChat: eventos do contrato e descarte do que não serve", () => {
  assert.deepEqual(interpretarEventoChat({ evento: "texto", dados: '{"delta":"x"}' }), { tipo: "texto", delta: "x" });
  assert.deepEqual(interpretarEventoChat({ evento: "fim", dados: '{"id_mensagem":"m","estado":"interrompida","titulo":"Vagas"}' }), { tipo: "fim", id_mensagem: "m", estado: "interrompida", titulo: "Vagas" });
  assert.deepEqual(interpretarEventoChat({ evento: "ferramenta", dados: '{"nome":"buscar_vagas","integracao":"i","estado":"executando","rotulo":"Consultando vagas…"}' }),
    { tipo: "ferramenta", nome: "buscar_vagas", integracao: "i", estado: "executando", rotulo: "Consultando vagas…" });
  assert.equal(interpretarEventoChat({ evento: "texto", dados: "não é json" }), null);
  assert.equal(interpretarEventoChat({ evento: "desconhecido", dados: "{}" }), null);
  assert.equal(interpretarEventoChat({ evento: "erro", dados: "{}" })?.tipo, "erro");
});
