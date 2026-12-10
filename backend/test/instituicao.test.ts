import assert from "node:assert/strict";
import test from "node:test";
import { paginasDaApi } from "../src/lib/paginas.js";
import { estaConveniada, mapaDeColunas, montarAtualizacao, montarGravacao, valorDoCampo } from "../src/services/instituicao.service.js";

test("nova instituição: grava só nas colunas que existem e devolve o que ficou sem coluna", () => {
  const colunas = new Set(["id_instiduicao", "razao_social", "nome_fantasia", "cnpj", "tipo_encino", "email", "telefone", "cep", "logradouro", "cidade", "uf", "representante_legal", "responsavel"]);
  const { valores, ignorados } = montarGravacao({
    tipo_ensino: "Ensino Médio",
    razao_social: "Escola Freire &amp; Pinho",
    cnpj_inep: "12.345.678/0001-90",
    telefone: "(11) 3333-4444",
    cep: "03981-060",
    logradouro: "Rua Serra do Navio",
    uf: "sp",
    diretor: "Ana Diretora",
    mantenedora: "Fundação X",
    latitude: "",
  }, colunas);
  assert.equal(valores.get("tipo_encino"), "Ensino Médio");
  assert.equal(valores.get("razao_social"), "Escola Freire & Pinho");
  assert.equal(valores.get("cnpj"), "12.345.678/0001-90");
  assert.equal(valores.get("telefone"), "1133334444");
  assert.equal(valores.get("cep"), "03981060");
  assert.equal(valores.get("uf"), "SP");
  assert.equal(valores.get("responsavel"), "Ana Diretora");
  assert.deepEqual(ignorados, ["mantenedora"]);
  assert.equal(valores.has("latitude"), false);
});

test("valores vazios não entram e nomes perdem entidades HTML", () => {
  assert.equal(valorDoCampo("nome_fantasia", "  "), "");
  assert.equal(valorDoCampo("nome_fantasia", "A &quot;B&quot;"), "A \"B\"");
  assert.equal(valorDoCampo("diretor_cpf", "123.456.789-09"), "12345678909");
});

test("gravar instituição exige a página de cadastro; listar aceita as duas", () => {
  assert.deepEqual(paginasDaApi("/api/v1/instituicoes/nova"), ["instituicoes-nova"]);
  assert.deepEqual(paginasDaApi("/api/v1/instituicoes"), ["instituicoes", "instituicoes-nova"]);
});

test("edição: campo apagado vira NULL, campo ausente não entra e sem coluna só avisa se tiver valor", () => {
  const colunas = new Set(["id_instiduicao", "razao_social", "nome_fantasia", "telefone", "uf"]);
  const { valores, ignorados } = montarAtualizacao({ razao_social: "Escola Nova", telefone: "", uf: "rj", mantenedora: "Fundação", diretor: "" }, colunas);
  assert.equal(valores.get("razao_social"), "Escola Nova");
  assert.equal(valores.get("telefone"), null);
  assert.equal(valores.get("uf"), "RJ");
  assert.equal(valores.has("nome_fantasia"), false);
  assert.deepEqual(ignorados, ["mantenedora"]);
});

test("cada campo do formulário cai numa coluna só, a primeira que existe", () => {
  const mapa = mapaDeColunas(new Set(["tipo_encino", "responsavel", "cnpj", "estado"]));
  assert.equal(mapa.get("tipo_ensino"), "tipo_encino");
  assert.equal(mapa.get("diretor"), "responsavel");
  assert.equal(mapa.get("cnpj_inep"), "cnpj");
  assert.equal(mapa.get("uf"), "estado");
  assert.equal(mapa.has("mantenedora"), false);
});

test("convênio: só 1 é conveniada", () => {
  assert.equal(estaConveniada("1"), true);
  assert.equal(estaConveniada(1), true);
  assert.equal(estaConveniada("0"), false);
  assert.equal(estaConveniada(null), false);
});

test("ficha e edição de instituição usam a permissão da consulta", () => {
  assert.deepEqual(paginasDaApi("/api/v1/instituicoes/123"), ["instituicoes", "instituicoes-nova"]);
});
