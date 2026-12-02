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
import { ContestacaoService } from "../src/services/contestacao.service.js";

// Relatório e boleto em dois passos: o boleto no Asaas já emite a nota fiscal, então o relatório sai antes, sem boleto.
const port = 55463;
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
const COBRANCA = "cccccccc-0000-0000-0000-0000000000c1";
const boleto = async () => {
  boletosCriados += 1;
  return { id: COBRANCA, url: "https://asaas.test/boleto/1", vencimento: "2026-12-10" };
};
const fetchOriginal = globalThis.fetch;

before(async () => {
  await ligarBancoEmbutido(embedded, { port, user: "postgres", password: "postgres" });
  db = new pg.Pool({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
  await db.query(`
    CREATE SCHEMA IF NOT EXISTS dna_work;
    CREATE TABLE dna_work.cobranca_email (id integer PRIMARY KEY, id_empresa varchar(40), ano varchar(4), mes varchar(2), data varchar(10), texto text);
    CREATE TABLE dna_work.fatura_contestacao (id uuid PRIMARY KEY, id_cobranca uuid NOT NULL, id_empresa varchar(40) NOT NULL, id_usuario varchar(40), itens jsonb NOT NULL DEFAULT '[]'::jsonb, motivo text NOT NULL DEFAULT '', valor_esperado numeric(12,2), situacao varchar(20) NOT NULL DEFAULT 'aberta', resposta text, respondido_por varchar(255), criado_em timestamptz NOT NULL DEFAULT now(), atualizado_em timestamptz NOT NULL DEFAULT now(), respondido_em timestamptz, valor_aceito numeric(12,2));
    CREATE TABLE dna_work.empresa (id_empresa varchar(40) PRIMARY KEY, nome_fantasia text, razao_social text, cnpj text);
    CREATE TABLE dna_work.cobranca_asaas (id uuid PRIMARY KEY, descricao text, valor numeric(12,2), vencimento date, situacao text, itens jsonb);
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
  await db.query("DELETE FROM dna_work.fatura_contestacao");
  await db.query("DELETE FROM dna_work.faturamento_conferencia").catch(() => undefined);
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
  assert.match(html, /portal da empresa, em Faturas/);
});

test("relatório enviado fica em conferência no portal; o boleto conclui e leva as contestações para a cobrança", async () => {
  const legado = new LegadoDeTeste(db);
  await legado.enviarRelatorios(config, [EMPRESA], "11", "2026", boleto, null, false, "relatorio");
  const conferencia = (await db.query("SELECT id::text, situacao, valor::float8 AS valor, jsonb_array_length(itens) AS linhas FROM dna_work.faturamento_conferencia")).rows[0];
  assert.deepEqual({ situacao: conferencia.situacao, valor: conferencia.valor, linhas: conferencia.linhas }, { situacao: "aguardando", valor: 350, linhas: 2 });
  await db.query("INSERT INTO dna_work.fatura_contestacao (id, id_cobranca, id_empresa, situacao) VALUES (gen_random_uuid(), $1, $2, 'aceita')", [conferencia.id, EMPRESA]);

  const resposta = await legado.enviarRelatorios(config, [EMPRESA], "11", "2026", boleto, null, false, "boleto");
  assert.equal(resposta.boletos, 1);
  const depois = (await db.query("SELECT situacao, id_cobranca::text FROM dna_work.faturamento_conferencia")).rows[0];
  assert.deepEqual(depois, { situacao: "boleto", id_cobranca: COBRANCA });
  const contestacao = (await db.query("SELECT id_cobranca::text FROM dna_work.fatura_contestacao")).rows[0];
  assert.equal(contestacao.id_cobranca, COBRANCA, "a contestação acompanha a fatura");
});

test("com contestação sem resposta no relatório em conferência, o boleto não sai", async () => {
  const legado = new LegadoDeTeste(db);
  await legado.enviarRelatorios(config, [EMPRESA], "11", "2026", boleto, null, false, "relatorio");
  const { id } = (await db.query("SELECT id::text FROM dna_work.faturamento_conferencia")).rows[0];
  await db.query("INSERT INTO dna_work.fatura_contestacao (id, id_cobranca, id_empresa, situacao) VALUES (gen_random_uuid(), $1, $2, 'em_analise')", [id, EMPRESA]);
  const resposta = await legado.enviarRelatorios(config, [EMPRESA], "11", "2026", boleto, null, false, "boleto");
  assert.equal(boletosCriados, 0);
  assert.match(resposta.falhas[0]!.motivo, /contestou o relatório/);
});

test("aceitar a contestação de um relatório em conferência muda o relatório do mês, sem tocar no boleto", async () => {
  const legado = new LegadoDeTeste(db);
  await legado.enviarRelatorios(config, [EMPRESA], "11", "2026", boleto, null, false, "relatorio");
  const { id: conferencia } = (await db.query("SELECT id::text FROM dna_work.faturamento_conferencia")).rows[0];
  const idContestacao = "dddddddd-0000-0000-0000-0000000000d1";
  await db.query(`INSERT INTO dna_work.fatura_contestacao (id, id_cobranca, id_empresa, itens, motivo, situacao)
    VALUES ($1, $2, $3, $4::jsonb, 'Pessoa A saiu', 'aberta')`,
  [idContestacao, conferencia, EMPRESA, JSON.stringify([{ indice: 0, nome: "Pessoa A", cargo: "Operador", modalidade: "Estágio", valor: 150, comentario: "saiu", valorSugerido: 100 }])]);

  const pendentes = await new ContestacaoService(db).listar({ situacao: "pendentes" });
  assert.equal(pendentes[0]!.situacao_fatura, "conferencia");
  assert.match(String(pendentes[0]!.fatura), /em conferência/);

  let salvo: { itens: Array<{ valor: number }>; mes: string } | null = null;
  const resposta = await new ContestacaoService(db).responder(idContestacao, { situacao: "aceita", resposta: "Certo, ajustado.", linhas: [{ posicao: 0, valor: 100 }] }, "teste",
    async () => { throw new Error("não pode mexer em boleto"); },
    async (alvo, itensAceitos) => { salvo = { itens: itensAceitos, mes: alvo.mes }; });
  assert.equal(resposta.ajuste?.valor, 300);
  assert.deepEqual(salvo, { itens: [{ ...itens[0]!, valor: 100, valor_original: 150 }, itens[1]!], mes: "11" });
  const depois = (await db.query("SELECT valor::float8 AS valor FROM dna_work.faturamento_conferencia")).rows[0];
  assert.equal(depois.valor, 300);
});

test("empresa aprova pelo portal: o boleto sai na hora com as linhas conferidas e fica registrado quem aprovou", async () => {
  const legado = new LegadoDeTeste(db);
  await legado.enviarRelatorios(config, [EMPRESA], "11", "2026", boleto, null, false, "relatorio");
  const { id } = (await db.query("SELECT id::text FROM dna_work.faturamento_conferencia")).rows[0];
  // A conferência foi ajustada (contestação aceita): o boleto usa estas linhas, não o relatório recalculado.
  await db.query("UPDATE dna_work.faturamento_conferencia SET itens = $2::jsonb, valor = 300 WHERE id::text = $1", [id, JSON.stringify([{ ...itens[0]!, valor: 100 }, itens[1]!])]);
  let valorDoBoleto = 0;
  const resposta = await legado.aprovarConferencia(config, id, "Portal empresa: fulano", async (input) => { valorDoBoleto = input.valor; return boleto(); });
  assert.equal(valorDoBoleto, 300);
  assert.equal(resposta.url, "https://asaas.test/boleto/1");
  assert.equal(resposta.emailEnviado, true);
  const depois = (await db.query("SELECT situacao, aprovado_por FROM dna_work.faturamento_conferencia")).rows[0];
  assert.deepEqual(depois, { situacao: "boleto", aprovado_por: "Portal empresa: fulano" });
  await assert.rejects(legado.aprovarConferencia(config, id, "x", boleto), /já foi gerado/);
});

test("empresa não aprova enquanto a contestação dela espera resposta", async () => {
  const legado = new LegadoDeTeste(db);
  await legado.enviarRelatorios(config, [EMPRESA], "11", "2026", boleto, null, false, "relatorio");
  const { id } = (await db.query("SELECT id::text FROM dna_work.faturamento_conferencia")).rows[0];
  await db.query("INSERT INTO dna_work.fatura_contestacao (id, id_cobranca, id_empresa, situacao) VALUES (gen_random_uuid(), $1, $2, 'aberta')", [id, EMPRESA]);
  await assert.rejects(legado.aprovarConferencia(config, id, "x", boleto), /contestação/);
  assert.equal(boletosCriados, 0);
});
