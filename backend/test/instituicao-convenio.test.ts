import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { ligarBancoEmbutido } from "./apoio/banco-embutido.js";
import { INICIAR_UTF8 } from "./esquema-legado.js";
import { InstituicaoService } from "../src/services/instituicao.service.js";
import { LegadoService } from "../src/services/legado.service.js";

const port = 55481;
const embedded = new EmbeddedPostgres({
  databaseDir: fs.mkdtempSync(path.join(os.tmpdir(), "dnawork-instituicao-")),
  user: "postgres", password: "postgres", port, persistent: false, initdbFlags: INICIAR_UTF8,
});
let db: pg.Pool;
let service: InstituicaoService;

before(async () => {
  await ligarBancoEmbutido(embedded, { port, user: "postgres", password: "postgres" });
  db = new pg.Pool({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
  // Formato da cópia do sistema antigo: ids sem sequência, nomes legados com erro de digitação.
  await db.query(`
    CREATE SCHEMA dna_work;
    CREATE TABLE dna_work.instituicao (id_instiduicao int PRIMARY KEY, razao_social text NOT NULL, nome_fantasia text, cnpj text, telefone text,
      email text, tipo_encino text, parece int, bairro text, cidade text, uf text);
    CREATE TABLE dna_work.instituicao_convenio (id_convenio int PRIMARY KEY, id_intituicao int, convenio int, data_inicio date, data_termino date);
  `);
  service = new InstituicaoService(db);
});

after(async () => {
  await db?.end();
  await embedded.stop();
});

test("cadastrar conveniada grava o convênio e a consulta mostra Conveniada", async () => {
  const criada = await service.criar({ razao_social: "Universidade Paulista", nome_fantasia: "Unip", tipo_ensino: "Ensino Superior", cnpj_inep: "35567164", conveniada: "Sim", convenio_inicio: "2026-12-01" });
  assert.equal(criada.id, "1");
  const { rows } = await db.query("SELECT id_convenio, id_intituicao, convenio, data_inicio::text, data_termino FROM dna_work.instituicao_convenio");
  assert.deepEqual(rows, [{ id_convenio: 1, id_intituicao: 1, convenio: 1, data_inicio: "2026-12-01", data_termino: null }]);
  const lista = await new LegadoService(db as never).instituicoes({ conveniada: "Sim" });
  assert.equal(lista.meta.total, 1);
  assert.equal(lista.data[0].id, "1");
  assert.equal(lista.data[0].conveniada, "1");
});

test("cadastrar sem convênio não cria linha de convênio", async () => {
  const criada = await service.criar({ razao_social: "Escola Estadual Sem Convênio", tipo_ensino: "Ensino Médio", conveniada: "Não" });
  assert.equal(criada.id, "2");
  const { rowCount } = await db.query("SELECT 1 FROM dna_work.instituicao_convenio WHERE id_intituicao = 2");
  assert.equal(rowCount, 0);
});

test("ficha devolve os campos pelo nome do formulário e o convênio atual", async () => {
  const ficha = await service.buscar("1");
  assert.equal(ficha.dados.razao_social, "Universidade Paulista");
  assert.equal(ficha.dados.tipo_ensino, "Ensino Superior");
  assert.equal(ficha.dados.cnpj_inep, "35567164");
  assert.equal(ficha.convenio.conveniada, "Sim");
  assert.equal(ficha.convenio.data_inicio, "2026-12-01");
  assert.ok(ficha.sem_coluna.includes("mantenedora"));
  await assert.rejects(service.buscar("999"), /não encontrada/);
});

test("editar muda os dados, limpa campo apagado e atualiza o convênio sem criar outro", async () => {
  await service.atualizar("1", { razao_social: "Universidade Paulista - Unip", telefone: "", uf: "sp", conveniada: "Não" });
  const ficha = await service.buscar("1");
  assert.equal(ficha.dados.razao_social, "Universidade Paulista - Unip");
  assert.equal(ficha.dados.uf, "SP");
  assert.equal(ficha.convenio.conveniada, "Não");
  const { rows } = await db.query("SELECT convenio FROM dna_work.instituicao_convenio WHERE id_intituicao = 1");
  assert.deepEqual(rows, [{ convenio: 0 }]);

  await service.atualizar("2", { conveniada: "Sim", convenio_inicio: "2026-01-01", convenio_termino: "2027-12-31" });
  const outra = await service.buscar("2");
  assert.equal(outra.convenio.conveniada, "Sim");
  assert.equal(outra.convenio.data_termino, "2027-12-31");
  const ids = await db.query("SELECT id_convenio FROM dna_work.instituicao_convenio ORDER BY 1");
  assert.deepEqual(ids.rows.map((linha) => linha.id_convenio), [1, 2]);
});

test("editar com CNPJ de outra instituição é recusado; o próprio CNPJ passa", async () => {
  await assert.rejects(service.atualizar("2", { cnpj_inep: "35.567.164" }), /Já existe uma instituição/);
  await service.atualizar("1", { cnpj_inep: "35567164" });
});
