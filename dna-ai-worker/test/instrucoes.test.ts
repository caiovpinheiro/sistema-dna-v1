import assert from "node:assert/strict";
import test from "node:test";
import { REGRAS_FIXAS, TOM_COMERCIAL, montarInstrucoes } from "../src/orquestrador.js";

const corpo = (instrucoes: string) => ({ instrucoes, usuario: { primeiro_nome: "Ana" } }) as never;

test("instruções: institucional, depois o tom comercial, e as regras de segurança por último (prevalecem)", () => {
  const texto = montarInstrucoes(corpo("Você é o DNA AI."), []);
  const [inst, tom, regras] = [texto.indexOf("Você é o DNA AI."), texto.indexOf(TOM_COMERCIAL), texto.indexOf(REGRAS_FIXAS)];
  assert.ok(inst === 0 && tom > inst && regras > tom, "ordem: institucional < tom < regras");
  assert.match(texto, /chamada para ação/);
  assert.match(texto, /2 opções curtas/);
});

test("instruções: o tom comercial vale mesmo sem instrução institucional configurada", () => {
  const texto = montarInstrucoes(corpo(""), []);
  assert.ok(texto.startsWith(TOM_COMERCIAL));
  assert.ok(texto.includes(REGRAS_FIXAS));
});
