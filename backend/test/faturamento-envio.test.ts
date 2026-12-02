import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, before, beforeEach } from "node:test";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { ligarBancoEmbutido } from "./apoio/banco-embutido.js";
import type { AppConfig } from "../src/config.js";
import { LegadoService, emailDoRelatorio, type ItemRelatorio } from "../src/services/legado.service.js";

// Relatório e boleto em dois passos: o boleto no Asaas já emite a nota fiscal, então o relatório sai antes, sem boleto.
const port = 55447;
const embedded = new EmbeddedPostgres({
  databaseDir: fs.mkdtempSync(path.join(os.tmpdir(), "dnawork-fat-envio-")),
  user: "postgres", password: "postgres", port, persistent: false,
});
let db: pg.Pool;

const EMPRESA = "aaaaaaaa-0000-0000-0000-0000000000f1";
const itens: ItemRelatorio[] = [
  { nome: "Pessoa A", cargo: "Operador", modalidade: "Estágio", inicio: "2026-10-01", situacao: "Ativo", valor: 150 },
  { nome: "Pessoa B", cargo: "Auxiliar", modalidade: "CLT", inicio: "2026-10-05", situacao: "Ativo", valor: 200 },
];

/** Relatório fixo, sem depender das tabelas do faturamento. */
class LegadoDeTeste extends LegadoService {
  override async relatorioComEdicao() {
    return { empresa: "Empresa Teste", cnpj: null, email: "financeiro@empresa.test", itens: itens.map((item) => ({ ...item })), total: 350 } as never;
  }
}

const config = { MAILJET_API_KEY: "chave", MAILJET_SECRET_KEY: "segredo" } as AppConfig;
let emails: Array<{ Subject: string; HTMLPart: string }> = [];
let boletosCriados = 0;
const boleto = async () => {
  boletosCriados += 1;
  return { url: "https://asaas.test/boleto/1", vencimento: "2026-12-10" };
};
const fetchOriginal = globalThis.fetch;

before(async () => {
  await ligarBancoEmbutido(embedded, { port, user: "postgres", password: "postgres" });
  db = new pg.Pool({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
  await db.query(`
    CREATE SCHEMA IF NOT EXISTS dna_work;
    CREATE TABLE dna_work.cobranca_email (id integer PRIMARY KEY, id_empresa varchar(40), ano varchar(4), mes varchar(2), data varchar(10), texto text);
  `);
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    emails.push(JSON.parse(init?.body ?? "{}").Messages[0]);
    return new Response(JSON.stringify({ Messages: [{ Status: "success" }] }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
});

after(async () => {
  globalThis.fetch = fetchOriginal;
  await db?.end();
  await embedded.stop();
});

beforeEach(async () => {
  emails = [];
  boletosCriados = 0;
  await db.query("DELETE FROM dna_work.cobranca_email");
});

test("só o relatório: não cria boleto, manda o e-mail sem link e marca o envio como 'sem boleto'", async () => {
  const legado = new LegadoDeTeste(db);
  const resposta = await legado.enviarRelatorios(config, [EMPRESA], "11", "2026", boleto, null, false, "relatorio");
  assert.equal(resposta.enviados, 1);
  assert.equal(resposta.boletos, 0);
  assert.equal(boletosCriados, 0, "não pode tocar no Asaas");
  assert.equal(emails.length, 1);
  assert.match(emails[0]!.Subject, /Relatório de faturamento/);
  assert.doesNotMatch(emails[0]!.HTMLPart, /Abrir boleto/);
  const { rows } = await db.query("SELECT texto FROM dna_work.cobranca_email");
  assert.deepEqual(rows.map((r) => r.texto), ["Relatório (sem boleto) 11/2026"]);
});

test("depois do relatório, o boleto ainda sai (e não repete o relatório sozinho)", async () => {
  const legado = new LegadoDeTeste(db);
  await legado.enviarRelatorios(config, [EMPRESA], "11", "2026", boleto, null, false, "relatorio");
  const repetido = await legado.enviarRelatorios(config, [EMPRESA], "11", "2026", boleto, null, false, "relatorio");
  assert.equal(repetido.pulados, 1);

  const comBoleto = await legado.enviarRelatorios(config, [EMPRESA], "11", "2026", boleto, null, false, "boleto");
  assert.equal(comBoleto.enviados, 1);
  assert.equal(comBoleto.boletos, 1);
  assert.equal(boletosCriados, 1);
  assert.match(emails.at(-1)!.HTMLPart, /Abrir boleto/);

  const segundo = await legado.enviarRelatorios(config, [EMPRESA], "11", "2026", boleto, null, false, "boleto");
  assert.equal(segundo.pulados, 1, "boleto já enviado não sai de novo");
  assert.equal(boletosCriados, 1);
});

test("modo padrão continua sendo relatório e boleto juntos (Contas a receber)", async () => {
  const legado = new LegadoDeTeste(db);
  const resposta = await legado.enviarRelatorios(config, [EMPRESA], "11", "2026", boleto);
  assert.equal(resposta.boletos, 1);
  const { rows } = await db.query("SELECT texto FROM dna_work.cobranca_email");
  assert.deepEqual(rows.map((r) => r.texto), ["Relatório e boleto 11/2026"]);
});

test("sem Mailjet, o relatório sozinho falha sem marcar envio", async () => {
  const legado = new LegadoDeTeste(db);
  const resposta = await legado.enviarRelatorios({ MAILJET_API_KEY: "", MAILJET_SECRET_KEY: "" } as AppConfig, [EMPRESA], "11", "2026", boleto, null, false, "relatorio");
  assert.equal(resposta.enviados, 0);
  assert.equal(resposta.falhas.length, 1);
  assert.doesNotMatch(resposta.falhas[0]!.motivo, /Boleto gerado/);
  assert.equal((await db.query("SELECT 1 FROM dna_work.cobranca_email")).rowCount, 0);
});

test("e-mail do relatório escapa HTML e mostra a unidade no consolidado", () => {
  const html = emailDoRelatorio({ empresa: "<b>X</b>", mes: "11", ano: "2026", itens: [{ ...itens[0]!, unidade: "Loja 2" }], total: 150, boleto: null });
  assert.match(html, /&lt;b&gt;X&lt;\/b&gt;/);
  assert.match(html, /Unidade/);
  assert.match(html, /O boleto será enviado em seguida/);
});
