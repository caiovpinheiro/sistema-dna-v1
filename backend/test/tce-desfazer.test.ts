import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after, afterEach, before } from "node:test";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { ligarBancoEmbutido } from "./apoio/banco-embutido.js";
import { INICIAR_UTF8 } from "./esquema-legado.js";
import type { AppConfig } from "../src/config.js";
import { CandidatoRepository } from "../src/repositories/candidato.repository.js";
import { ContratacaoRepository } from "../src/repositories/contratacao.repository.js";
import { EmpresaRepository } from "../src/repositories/empresa.repository.js";
import { ProcessoRepository } from "../src/repositories/processo.repository.js";
import { VagaRepository } from "../src/repositories/vaga.repository.js";
import { ContratacaoService } from "../src/services/contratacao.service.js";
import { ProcessoService } from "../src/services/processo.service.js";
import { TceService } from "../src/services/tce.service.js";
import { TermoService } from "../src/services/termo.service.js";

const port = 55451;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const embedded = new EmbeddedPostgres({
  databaseDir: fs.mkdtempSync(path.join(os.tmpdir(), "dnawork-desfazer-")),
  user: "postgres", password: "postgres", port, persistent: false, initdbFlags: INICIAR_UTF8,
});
let db: pg.Pool;
let tce: TceService;
const fetchOriginal = globalThis.fetch;
const chamadasZap: string[] = [];

const config = {
  CONTRATACAO_STATUS_ATIVO: 1,
  CONTRATACAO_STATUS_ENCERRADO: 2,
  CONTRATACAO_STATUS_DESFEITO: 3,
  COLABORADOR_STATUS_ATIVO: 1,
  COLABORADOR_STATUS_INATIVO: 0,
  VAGA_STATUS_OCUPADA: 1,
  ZAPSIGN_API_URL: "https://zapsign.teste",
  ZAPSIGN_API_TOKEN: "token-teste",
} as unknown as AppConfig;

const TERMO = "11111111-1111-4111-8111-111111111111";
const TERMO_SEM_CONTRATACAO = "22222222-2222-4222-8222-222222222222";

before(async () => {
  await ligarBancoEmbutido(embedded, { port, user: "postgres", password: "postgres" });
  db = new pg.Pool({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
  await db.query(fs.readFileSync(path.join(root, "database/schema/local-dev.sql"), "utf8"));
  for (const migration of ["20261022140000_tce", "20261025013000_processo_seletivo", "20261109120000_candidato_documentos"]) {
    await db.query(fs.readFileSync(path.join(root, `prisma/migrations/${migration}/migration.sql`), "utf8"));
  }
  const candidatos = new CandidatoRepository(1, 2);
  const vagas = new VagaRepository(1, [2]);
  const processos = new ProcessoService(db, new ProcessoRepository(), vagas, candidatos, new EmpresaRepository());
  const contratacoes = new ContratacaoService(db, new ContratacaoRepository(), vagas, candidatos, config, { missing: [] } as never, processos);
  tce = new TceService(db, config, new TermoService(db, config), contratacoes);
});

afterEach(() => {
  globalThis.fetch = fetchOriginal;
  chamadasZap.length = 0;
});

after(async () => {
  await db?.end();
  await embedded.stop();
});

function zapResponde(status: number) {
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    chamadasZap.push(`${init?.method ?? "GET"} ${String(url).split("?")[0]}`);
    return new Response(status === 204 ? null : "{}", { status });
  }) as typeof fetch;
}

async function cenario() {
  await db.query(`
    TRUNCATE dna_work.processo_movimento, dna_work.processo_seletivo, dna_work.termo_estagio, public.tces, public.candidato_documentos,
      dna_work.colaborador, dna_work.conratacaovaga, dna_work.vaga, dna_work.candidato, dna_work.empresa CASCADE;
    INSERT INTO dna_work.empresa (id_empresa, razao_social) VALUES ('e1', 'Mercado Teste Ltda');
    INSERT INTO dna_work.candidato (id_candidato, nome, cpf, colaborador, id_empresa) VALUES ('c1', 'Klara Teste', '123.456.789-09', 1, 'e1');
    INSERT INTO dna_work.vaga (id_vaga, id_empresa, cargo, tipo_vaga, status, quantidade_posicoes) VALUES ('v1', 'e1', 'Estagiário', 1, 1, 1);
    INSERT INTO dna_work.conratacaovaga (id_contratacao, id_vaga, id_candidato, id_empresa, status, datainicio, data_contratacao)
      VALUES (10, 'v1', 'c1', 'e1', 1, '2026/12/10', '2026/12/01');
    INSERT INTO dna_work.colaborador (id_colaborador, id_candidato, id_empresa, status_colaborador, id_contratacao) VALUES ('col1', 'c1', 'e1', 1, 10);
    INSERT INTO dna_work.processo_seletivo (id, id_candidato, id_empresa, id_vaga, origem, data_recebimento, etapa, id_contratacao)
      VALUES ('33333333-3333-4333-8333-333333333333', 'c1', 'e1', 'v1', 'dnawork', '2026-11-20', 'contratado', 10);
    INSERT INTO dna_work.termo_estagio (id, id_contratacao, nome, status, zapsign_token, signatarios)
      VALUES ('${TERMO}', 10, 'TCE - Klara Teste', 'enviado', 'zap-123', '[]');
    INSERT INTO public.tces (id, empresa_id, empresa_nome, candidato_nome, payload, pdf_path)
      VALUES ('${TERMO_SEM_CONTRATACAO}', 'e1', 'Mercado Teste Ltda', 'Klara Teste', '{"campos":{"cpf":"12345678909"}}', 'x.pdf');
    INSERT INTO dna_work.termo_estagio (id, id_contratacao, nome, status, signatarios)
      VALUES ('${TERMO_SEM_CONTRATACAO}', NULL, 'TCE - Klara Teste', 'gerado', '[]');
  `);
}

test("a prévia mostra a contratação ligada ao termo e não muda nada", async () => {
  await cenario();
  const previa = await tce.previaDesfazer(TERMO);
  assert.equal(previa.contratacao?.id_contratacao, 10);
  assert.equal(previa.contratacao?.cargo, "Estagiário");
  assert.equal(previa.contratacao?.data_inicio, "2026-12-10");
  assert.equal(previa.zapsign, true);
  const { rows } = await db.query("SELECT status FROM dna_work.conratacaovaga WHERE id_contratacao = 10");
  assert.equal(rows[0].status, 1);
});

test("desfazer cancela na ZapSign, cancela o termo e desfaz a contratação sem rescisão", async () => {
  await cenario();
  zapResponde(204);
  const resultado = await tce.desfazer(TERMO, { idContratacao: 10, motivo: "Desistiu antes de começar" });
  assert.equal(resultado.status, "cancelado");
  assert.deepEqual(chamadasZap, ["DELETE https://zapsign.teste/api/v1/docs/zap-123/"]);

  const contratacao = (await db.query("SELECT status, data_demicao FROM dna_work.conratacaovaga WHERE id_contratacao = 10")).rows[0];
  assert.equal(contratacao.status, 3);
  assert.equal(contratacao.data_demicao, null);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM dna_work.rescisao_documento")).rows[0].n, 0);
  assert.equal((await db.query("SELECT status_colaborador FROM dna_work.colaborador WHERE id_contratacao = 10")).rows[0].status_colaborador, 0);
  assert.equal((await db.query("SELECT colaborador FROM dna_work.candidato WHERE id_candidato = 'c1'")).rows[0].colaborador, 0);
  assert.equal((await db.query("SELECT status FROM dna_work.vaga WHERE id_vaga = 'v1'")).rows[0].status, 0);
  const processo = (await db.query("SELECT etapa FROM dna_work.processo_seletivo")).rows[0];
  assert.equal(processo.etapa, "desistente");
  const movimento = (await db.query("SELECT observacao FROM dna_work.processo_movimento")).rows[0];
  assert.match(movimento.observacao, /sem rescisão.*Desistiu antes de começar/);
});

test("se a ZapSign recusar, nada muda", async () => {
  await cenario();
  zapResponde(500);
  await assert.rejects(tce.desfazer(TERMO, { idContratacao: 10, motivo: "" }), /ZapSign/);
  assert.equal((await db.query(`SELECT status FROM dna_work.termo_estagio WHERE id = '${TERMO}'`)).rows[0].status, "enviado");
  assert.equal((await db.query("SELECT status FROM dna_work.conratacaovaga WHERE id_contratacao = 10")).rows[0].status, 1);
});

test("documento que já sumiu da ZapSign (404) não impede desfazer", async () => {
  await cenario();
  zapResponde(404);
  const resultado = await tce.desfazer(TERMO, { idContratacao: 10, motivo: "" });
  assert.equal(resultado.status, "cancelado");
});

test("termo sem contratação ligada acha a contratação ativa do mesmo CPF na empresa do termo", async () => {
  await cenario();
  const previa = await tce.previaDesfazer(TERMO_SEM_CONTRATACAO);
  assert.equal(previa.contratacao?.id_contratacao, 10);
  assert.equal(previa.zapsign, false);
  zapResponde(500);
  const resultado = await tce.desfazer(TERMO_SEM_CONTRATACAO, { idContratacao: 10, motivo: "" });
  assert.equal(chamadasZap.length, 0, "termo não enviado não chama a ZapSign");
  assert.equal(resultado.status, "cancelado");
  assert.equal(resultado.id_contratacao, 10, "o termo fica ligado à contratação desfeita");
  assert.equal((await db.query("SELECT status FROM dna_work.conratacaovaga WHERE id_contratacao = 10")).rows[0].status, 3);
});

test("recusa termo assinado, já cancelado ou contratação diferente da prévia", async () => {
  await cenario();
  await assert.rejects(tce.desfazer(TERMO, { idContratacao: 99, motivo: "" }), (erro: { code?: string }) => erro.code === "CONTRATACAO_MUDOU");
  await db.query(`UPDATE dna_work.termo_estagio SET status = 'assinado' WHERE id = '${TERMO}'`);
  await assert.rejects(tce.previaDesfazer(TERMO), (erro: { code?: string }) => erro.code === "TERMO_ASSINADO");
  await db.query(`UPDATE dna_work.termo_estagio SET status = 'cancelado' WHERE id = '${TERMO}'`);
  await assert.rejects(tce.desfazer(TERMO, { idContratacao: 10, motivo: "" }), (erro: { code?: string }) => erro.code === "TERMO_CANCELADO");
});
