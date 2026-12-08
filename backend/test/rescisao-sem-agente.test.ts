import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after, before } from "node:test";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { ligarBancoEmbutido } from "./apoio/banco-embutido.js";
import type { AppConfig } from "../src/config.js";
import { CandidatoRepository } from "../src/repositories/candidato.repository.js";
import { ContratacaoRepository } from "../src/repositories/contratacao.repository.js";
import { EmpresaRepository } from "../src/repositories/empresa.repository.js";
import { ProcessoRepository } from "../src/repositories/processo.repository.js";
import { VagaRepository } from "../src/repositories/vaga.repository.js";
import { ContratacaoService } from "../src/services/contratacao.service.js";
import { ProcessoService } from "../src/services/processo.service.js";

/**
 * A rescisão é assinada como o TCE: candidato, empresa e escola. A DNA Work (agente de integração) não entra na lista
 * de quem assina nem vai para a ZapSign, mesmo que uma rescisão antiga tenha gravado o "Agente" nos assinantes.
 */
const port = 55473;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const embedded = new EmbeddedPostgres({
  databaseDir: fs.mkdtempSync(path.join(os.tmpdir(), "dnawork-rescisao-agente-")),
  user: "postgres", password: "postgres", port, persistent: false, initdbFlags: ["--encoding=UTF8"],
});
let db: pg.Pool;
let contratacoes: ContratacaoService;

const config = {
  CONTRATACAO_STATUS_ATIVO: 1,
  CONTRATACAO_STATUS_ENCERRADO: 2,
  CONTRATACAO_STATUS_DESFEITO: 3,
  COLABORADOR_STATUS_ATIVO: 1,
  COLABORADOR_STATUS_INATIVO: 0,
  VAGA_STATUS_OCUPADA: 1,
  ALLOW_MULTIPLE_ACTIVE_LINKS: false,
  ZAPSIGN_API_URL: "https://zapsign.teste",
  ZAPSIGN_API_TOKEN: "token-de-teste",
  ZAPSIGN_USER_TOKEN: "",
  ZAPSIGN_AGENTE_ID: "",
  MAILJET_API_KEY: "chave-de-teste",
  MAILJET_SECRET_KEY: "segredo-de-teste",
  MAILJET_FROM: "documentos@dnawork.teste",
  MAILJET_FROM_NAME: "DNA Work",
} as unknown as AppConfig;

before(async () => {
  await ligarBancoEmbutido(embedded, { port, user: "postgres", password: "postgres" });
  db = new pg.Pool({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
  await db.query(fs.readFileSync(path.join(root, "database/schema/local-dev.sql"), "utf8"));
  await db.query(fs.readFileSync(path.join(root, "prisma/migrations/20261025013000_processo_seletivo/migration.sql"), "utf8"));
  await db.query(`
    CREATE TABLE IF NOT EXISTS dna_work.agente_integracao (id serial PRIMARY KEY, nome_fantasia text, razao_social text, email text);
    INSERT INTO dna_work.agente_integracao (nome_fantasia, email) VALUES ('Agente Matriz', 'pessoa@dnawork.teste');
    CREATE TABLE IF NOT EXISTS dna_work.emails (id_email serial PRIMARY KEY, assunto text, texto text);
    CREATE TABLE IF NOT EXISTS dna_work.servidor_email (id serial PRIMARY KEY, remetente_jetmail text);
    CREATE TABLE IF NOT EXISTS dna_work.emailsvinculo (id serial PRIMARY KEY, descricao text, id_email int, conta_email text);
    INSERT INTO dna_work.emails (id_email, assunto, texto) VALUES
      (1, 'Olá @Nome-Assinatura-Digital', 'Assine @Documento-Nome: @Link-Assinatura-Digital @Variaveis-Candidato'),
      (2, 'Olá @Nome-Assinatura-Digital', 'Empresa, assine @Documento-Nome: @Link-Assinatura-Digital');
    INSERT INTO dna_work.emailsvinculo (descricao, id_email) VALUES ('Assinatura Digital Candidato', 1), ('Assinatura Digital Empresa', 2);
  `);
  const candidatos = new CandidatoRepository(1, 2);
  const vagas = new VagaRepository(1, [2]);
  const processos = new ProcessoService(db, new ProcessoRepository(), vagas, candidatos, new EmpresaRepository());
  contratacoes = new ContratacaoService(db, new ContratacaoRepository(), vagas, candidatos, config, { missing: [] } as never, processos);
});

after(async () => {
  await db?.end();
  await embedded.stop();
});

async function demitido() {
  await db.query(`
    TRUNCATE dna_work.processo_movimento, dna_work.processo_seletivo, dna_work.colaborador, dna_work.conratacaovaga,
      dna_work.vaga, dna_work.candidato, dna_work.empresa, dna_work.api_idempotencia CASCADE;
    INSERT INTO dna_work.empresa (id_empresa, razao_social, email, responsavel) VALUES ('e1', 'Mercado Teste Ltda', 'rh@mercado.teste', 'Ana Gerente');
    INSERT INTO dna_work.candidato (id_candidato, nome, cpf, email, colaborador) VALUES ('c1', 'Klara Teste', '123.456.789-09', 'klara@candidato.teste', 0);
    INSERT INTO dna_work.vaga (id_vaga, id_empresa, cargo, tipo_vaga, status, quantidade_posicoes) VALUES ('v1', 'e1', 'Estagiário', 1, 0, 1);
  `);
  const criada = await contratacoes.create({ id_candidato: "c1", id_vaga: "v1", id_empresa: "e1", data_inicio: "2026-01-05" }, `teste:${Date.now()}`);
  const id = (criada.body as { data: { id_contratacao: number } }).data.id_contratacao;
  await contratacoes.encerrar(id, { data_encerramento: "2026-06-30", motivo: "Término do contrato", resumo: "Atendimento." });
  return id;
}

test("quem assina a rescisão: candidato e empresa, sem a DNA Work", async () => {
  const id = await demitido();
  const { assinantes } = await contratacoes.rescisao(id);
  assert.deepEqual(assinantes.map((item) => item.papel), ["Candidato", "Empresa"]);
});

test("Agente gravado numa rescisão antiga é ignorado", async () => {
  const id = await demitido();
  await contratacoes.editarRescisao(id, {
    data_encerramento: "2026-06-30",
    motivo: "Término do contrato",
    assinantes: [
      { papel: "Empresa", nome: "Novo Gerente", email: "novo@mercado.teste" },
      { papel: "Agente", nome: "Ederson", email: "ederson@dnawork.teste" },
    ],
  });
  const { assinantes } = await contratacoes.rescisao(id);
  assert.deepEqual(assinantes.map((item) => item.papel), ["Candidato", "Empresa"]);
  assert.equal(assinantes[1].nome, "Novo Gerente");
});

test("envio para a ZapSign não leva a DNA Work", async () => {
  const id = await demitido();
  const original = globalThis.fetch;
  let enviado: { signers: Array<{ name: string; email: string; external_id: string }> } | null = null;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).includes("/api/v1/docs/") && init?.method === "POST") {
      enviado = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ token: "doc-1", status: "pending", signers: enviado!.signers.map((s, i) => ({ ...s, token: `s${i}`, status: "new" })) }), { status: 200 });
    }
    return new Response(JSON.stringify({ token: "doc-1", status: "pending", signers: [] }), { status: 200 });
  }) as typeof fetch;
  try {
    await contratacoes.solicitarAssinatura(id);
  } finally {
    globalThis.fetch = original;
  }
  assert.ok(enviado);
  assert.deepEqual(enviado!.signers.map((s) => s.external_id), ["Candidato", "Empresa"]);
  assert.ok(!enviado!.signers.some((s) => /dnawork/i.test(s.email)));
});

test("mesmo e-mail para candidato e empresa: cada um fica com o seu papel", async () => {
  const id = await demitido();
  await contratacoes.editarRescisao(id, {
    data_encerramento: "2026-06-30",
    motivo: "Término do contrato",
    assinantes: [
      { papel: "Candidato", nome: "Klara Teste", email: "mesmo@teste.teste" },
      { papel: "Empresa", nome: "Ana Gerente", email: "mesmo@teste.teste" },
    ],
  });
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const corpo = init?.body ? JSON.parse(String(init.body)) : null;
    const signers = (corpo?.signers ?? [{ name: "Klara Teste", email: "mesmo@teste.teste", external_id: "Candidato" }, { name: "Ana Gerente", email: "mesmo@teste.teste", external_id: "Empresa" }])
      .map((s: object, i: number) => ({ ...s, token: `s${i}`, status: "new" }));
    return new Response(JSON.stringify({ token: "doc-2", status: "pending", signers }), { status: 200 });
  }) as typeof fetch;
  try {
    const envio = await contratacoes.solicitarAssinatura(id);
    assert.deepEqual(envio.signatarios.map((s: { papel: string }) => s.papel), ["Candidato", "Empresa"]);
  } finally {
    globalThis.fetch = original;
  }
});

test("ao enviar para assinatura, cada parte recebe o e-mail com o seu link", async () => {
  const id = await demitido();
  const original = globalThis.fetch;
  const emails: Array<{ para: string; html: string }> = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const corpo = init?.body ? JSON.parse(String(init.body)) : null;
    if (String(url).includes("mailjet")) {
      for (const m of corpo.Messages) emails.push({ para: m.To[0].Email, html: m.HTMLPart });
      return new Response(JSON.stringify({ Messages: [{ Status: "success" }] }), { status: 200 });
    }
    const signers = (corpo?.signers ?? [{ name: "Klara Teste", email: "klara@candidato.teste", external_id: "Candidato" }, { name: "Ana Gerente", email: "rh@mercado.teste", external_id: "Empresa" }])
      .map((s: { external_id: string }) => ({ ...s, token: `t-${s.external_id}`, status: "new", sign_url: `https://zapsign.teste/verificar/${s.external_id}` }));
    return new Response(JSON.stringify({ token: "doc-3", status: "pending", signers }), { status: 200 });
  }) as typeof fetch;
  try {
    const envio = await contratacoes.solicitarAssinatura(id);
    assert.equal(envio.email_enviado, true);
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(emails.map((e) => e.para).sort(), ["klara@candidato.teste", "rh@mercado.teste"]);
  assert.ok(emails.find((e) => e.para === "klara@candidato.teste")!.html.includes("https://zapsign.teste/verificar/Candidato"));
  assert.ok(emails.find((e) => e.para === "rh@mercado.teste")!.html.includes("https://zapsign.teste/verificar/Empresa"));
});
