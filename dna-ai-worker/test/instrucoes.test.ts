import assert from "node:assert/strict";
import test from "node:test";
import { REGRAS_FIXAS, TOM_COMERCIAL, montarInstrucoes } from "../src/orquestrador.js";

const corpo = (instrucoes: string) => ({ instrucoes, usuario: { primeiro_nome: "Ana" } }) as never;

test("instruções: institucional, depois o tom comercial, e as regras de segurança por último (prevalecem)", () => {
  const texto = montarInstrucoes(corpo("Você é o DNA AI."), []);
  const [inst, tom, regras] = [texto.indexOf("Você é o DNA AI."), texto.indexOf(TOM_COMERCIAL), texto.indexOf(REGRAS_FIXAS)];
  assert.ok(inst === 0 && tom > inst && regras > tom, "ordem: institucional < tom < regras");
});

test("tom: escreve como o ChatGPT — o pedido do usuário manda, uma versão, sem dados nem chamada extra", () => {
  // O que o usuário pede (formato, tamanho, quantidade de versões) vem antes do estilo padrão.
  assert.match(TOM_COMERCIAL, /formato, tamanho, quantidade de versões/);
  assert.match(TOM_COMERCIAL, /vale mais do que qualquer orientação abaixo/);
  // "Mais persuasivo" é uma versão só, no mesmo formato.
  assert.match(TOM_COMERCIAL, /uma única versão nova/);
  assert.doesNotMatch(TOM_COMERCIAL, /2 opções/);
  // Só os dados que o usuário deu: nada de consultar a vaga nem acrescentar empresa, loja, bairro ou valor.
  assert.match(TOM_COMERCIAL, /Use só as informações que o usuário deu/);
  assert.match(TOM_COMERCIAL, /empresa, loja, bairro, salário/);
  assert.doesNotMatch(TOM_COMERCIAL, /consulte a vaga nas ferramentas para trazer/);
  // Sem chamada para ação, emoji ou negrito que o usuário não pediu.
  assert.match(TOM_COMERCIAL, /chamada para ação só quando o usuário pedir/i);
  assert.match(TOM_COMERCIAL, /sem emojis e sem \*negrito\*/);
  assert.doesNotMatch(TOM_COMERCIAL, /Me responde aqui/);
});

test("instruções: o tom comercial vale mesmo sem instrução institucional configurada", () => {
  const texto = montarInstrucoes(corpo(""), []);
  assert.ok(texto.startsWith(TOM_COMERCIAL));
  assert.ok(texto.includes(REGRAS_FIXAS));
});
