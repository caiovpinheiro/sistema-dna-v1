import assert from "node:assert/strict";
import test from "node:test";
import { filtrarVagas, idCurto, localizacao, type VagaSeletor } from "../src/components/seletor-vaga-dossie.tsx";

const detalhes = { codigo: null, razaoSocial: null, bairro: null, cidade: null, uf: null, turno: null, horario: null, salario: null, beneficios: null, escolaridade: null, posicoes: null, disponiveis: null };
const vagas: VagaSeletor[] = [
  { id: "aaaaaaaa-1111", cargo: "Operador de Loja", empresa: "Paraná Supermercados - Parque Mikai", tipo: "Estágio", local: "Jundiapeba, Mogi das Cruzes SP", endereco: "Rua A, 10 · CEP 08750-000",
    detalhes: { ...detalhes, codigo: "45821", bairro: "Jundiapeba", cidade: "Mogi das Cruzes", uf: "SP", turno: "Manhã", razaoSocial: "Paraná Supermercados Ltda" } },
  { id: "bbbbbbbb-2222", cargo: "Operador de Loja", empresa: "Paraná Supermercados - Parque Mikai 2", tipo: "Estágio", local: "Parque Mikai, Guarulhos SP",
    detalhes: { ...detalhes, bairro: "Parque Mikai", cidade: "Guarulhos", uf: "SP", turno: "Tarde" } },
  { id: "cccccccc-3333", cargo: "Repositor", empresa: "Supermercados Confiança - Loja 03", tipo: "CLT", local: "", detalhes: undefined },
];

test("seletor de vagas: ID curto é o código do cadastro ou o começo do id", () => {
  assert.equal(idCurto(vagas[0]), "#45821");
  assert.equal(idCurto(vagas[1]), "#bbbbbbbb");
});

test("seletor de vagas: localização com bairro, cidade e UF; sem partes usa o local do servidor", () => {
  assert.equal(localizacao(vagas[0]), "Jundiapeba, Mogi das Cruzes/SP");
  assert.equal(localizacao({ local: "Centro, São Paulo SP", detalhes: undefined }), "Centro, São Paulo SP");
});

test("seletor de vagas: busca por texto, rua, CEP, código e razão social; filtros de tipo, cidade e turno", () => {
  const ids = (filtro: Partial<Parameters<typeof filtrarVagas>[1]>) => filtrarVagas(vagas, { texto: "", tipo: "", cidade: "", turno: "", ...filtro }).map((vaga) => vaga.id.slice(0, 1));
  assert.deepEqual(ids({}), ["a", "b", "c"]);
  assert.deepEqual(ids({ texto: "operador mikai" }), ["a", "b"]);
  assert.deepEqual(ids({ texto: "08750" }), ["a"]);
  assert.deepEqual(ids({ texto: "45821" }), ["a"]);
  assert.deepEqual(ids({ texto: "parana ltda" }), ["a"]);
  assert.deepEqual(ids({ tipo: "CLT" }), ["c"]);
  assert.deepEqual(ids({ cidade: "Guarulhos" }), ["b"]);
  assert.deepEqual(ids({ turno: "Manhã" }), ["a"]);
  // Vagas parecidas continuam separadas (nada é juntado).
  assert.equal(filtrarVagas(vagas, { texto: "Operador de Loja", tipo: "", cidade: "", turno: "" }).length, 2);
});
