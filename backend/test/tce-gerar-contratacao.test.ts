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
import { emptyManual, type Concedente } from "../src/lib/tce-fields.js";
import { CandidatoRepository } from "../src/repositories/candidato.repository.js";
import { ContratacaoRepository } from "../src/repositories/contratacao.repository.js";
import { EmpresaRepository } from "../src/repositories/empresa.repository.js";
import { ProcessoRepository } from "../src/repositories/processo.repository.js";
import { VagaRepository } from "../src/repositories/vaga.repository.js";
import { ContratacaoService } from "../src/services/contratacao.service.js";
import { ProcessoService } from "../src/services/processo.service.js";
import { TceService, type GerarTceInput } from "../src/services/tce.service.js";
import { TermoService } from "../src/services/termo.service.js";

/**
 * Gerar o TCE pelo candidato e pelo botão "Gerar TCE" da contratação dá no mesmo:
 * o termo fica ligado a uma contratação ativa do estagiário na empresa concedente.
 */
const port = 55471;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const embedded = new EmbeddedPostgres({
  databaseDir: fs.mkdtempSync(path.join(os.tmpdir(), "dnawork-tce-gerar-")),
  user: "postgres", password: "postgres", port, persistent: false, initdbFlags: ["--encoding=UTF8"],
});
let db: pg.Pool;
let tce: TceService;

const config = {
  CONTRATACAO_STATUS_ATIVO: 1,
  CONTRATACAO_STATUS_ENCERRADO: 2,
  CONTRATACAO_STATUS_DESFEITO: 3,
  COLABORADOR_STATUS_ATIVO: 1,
  COLABORADOR_STATUS_INATIVO: 0,
  VAGA_STATUS_OCUPADA: 1,
  ALLOW_MULTIPLE_ACTIVE_LINKS: false,
  PDF_STORAGE_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "dnawork-tce-pdf-")),
} as unknown as AppConfig;

const concedente: Concedente = { razao_social: "Mercado Teste Ltda", cnpj: "11.222.333/0001-81", endereco: "Rua A, 1", cep: "01000-000", cidade: "São Paulo", estado: "SP", email: "rh@mercado.teste", representante: "Ana" };

function entrada(extra: Partial<GerarTceInput> = {}, campos: Record<string, string> = {}): GerarTceInput {
  return {
    empresaId: "e1",
    escolaId: null,
    concedente,
    campos: { ...emptyManual(), nome: "Klara Teste", cpf: "123.456.789-09", estagio_inicio: "2026-12-14", estagio_termino: "2027-06-30", ...campos },
    ...extra,
  };
}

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

after(async () => {
  await db?.end();
  await embedded.stop();
});

async function cenario() {
  await db.query(`
    TRUNCATE dna_work.processo_movimento, dna_work.processo_seletivo, dna_work.termo_estagio, public.tces, public.candidato_documentos,
      dna_work.colaborador, dna_work.conratacaovaga, dna_work.vaga, dna_work.candidato, dna_work.empresa, dna_work.api_idempotencia CASCADE;
    INSERT INTO dna_work.empresa (id_empresa, razao_social) VALUES ('e1', 'Mercado Teste Ltda'), ('e2', 'Outra Empresa Ltda');
    INSERT INTO dna_work.candidato (id_candidato, nome, cpf, colaborador) VALUES ('c1', 'Klara Teste', '123.456.789-09', 0);
    INSERT INTO dna_work.vaga (id_vaga, id_empresa, cargo, tipo_vaga, status, quantidade_posicoes)
      VALUES ('v1', 'e1', 'Estagiário de Loja', 1, 0, 1), ('v2', 'e2', 'Estagiário', 1, 0, 1);
  `);
}

async function contratacoesDe(idCandidato: string) {
  return (await db.query("SELECT id_contratacao, id_vaga, id_empresa, status, datainicio, datafim FROM dna_work.conratacaovaga WHERE id_candidato = $1 ORDER BY id_contratacao", [idCandidato])).rows;
}

test("pelo candidato, sem contratação: lança a contratação na vaga escolhida e liga o termo a ela", async () => {
  await cenario();
  const termo = await tce.gerar(entrada({ idCandidato: "c1", idVaga: "v1" }));
  const lista = await contratacoesDe("c1");
  assert.equal(lista.length, 1);
  assert.equal(lista[0].id_vaga, "v1");
  assert.equal(lista[0].id_empresa, "e1");
  assert.equal(lista[0].status, 1);
  assert.equal(lista[0].datainicio, "2026/12/14");
  assert.equal(lista[0].datafim, "2027/06/30");
  assert.equal(termo.id_contratacao, lista[0].id_contratacao);
  assert.equal((await db.query("SELECT colaborador FROM dna_work.candidato WHERE id_candidato = 'c1'")).rows[0].colaborador, 1);
  assert.equal((await db.query("SELECT status FROM dna_work.vaga WHERE id_vaga = 'v1'")).rows[0].status, 1);
});

test("pelo botão da contratação: usa a contratação dela e não lança outra", async () => {
  await cenario();
  await db.query(`INSERT INTO dna_work.conratacaovaga (id_contratacao, id_vaga, id_candidato, id_empresa, status, datainicio, data_contratacao)
    VALUES (50, 'v1', 'c1', 'e1', 1, '2026/12/01', '2026/11/28')`);
  const termo = await tce.gerar(entrada({ idContratacao: 50, idCandidato: "c1" }));
  assert.equal(termo.id_contratacao, 50);
  assert.equal((await contratacoesDe("c1")).length, 1);
});

test("pelo candidato que já tem contratação ativa na empresa: liga a ela, mesmo com vaga escolhida", async () => {
  await cenario();
  await db.query(`INSERT INTO dna_work.conratacaovaga (id_contratacao, id_vaga, id_candidato, id_empresa, status, datainicio, data_contratacao)
    VALUES (60, 'v1', 'c1', 'e1', 1, '2026/12/01', '2026/11/28')`);
  const termo = await tce.gerar(entrada({ idCandidato: "c1", idVaga: "v1" }));
  assert.equal(termo.id_contratacao, 60);
  assert.equal((await contratacoesDe("c1")).length, 1);
});

test("sem candidato escolhido, acha o estagiário pelo CPF digitado", async () => {
  await cenario();
  const termo = await tce.gerar(entrada({ idVaga: "v1" }));
  const lista = await contratacoesDe("c1");
  assert.equal(lista.length, 1);
  assert.equal(termo.id_contratacao, lista[0].id_contratacao);
});

test("contratação encerrada não serve: lança uma nova", async () => {
  await cenario();
  await db.query(`INSERT INTO dna_work.conratacaovaga (id_contratacao, id_vaga, id_candidato, id_empresa, status, datainicio, data_demicao, data_contratacao)
    VALUES (70, 'v1', 'c1', 'e1', 2, '2025/01/10', '2025/06/30', '2025/01/05')`);
  const termo = await tce.gerar(entrada({ idCandidato: "c1", idVaga: "v1" }));
  assert.notEqual(termo.id_contratacao, 70);
  assert.equal((await contratacoesDe("c1")).filter((linha) => linha.status === 1).length, 1);
  const preenchido = await tce.candidatoParaTce("c1");
  assert.equal(preenchido.idContratacao, termo.id_contratacao, "o preenchimento pelo candidato traz a contratação ativa");
});

test("o preenchimento pelo candidato não liga a uma contratação encerrada", async () => {
  await cenario();
  await db.query(`INSERT INTO dna_work.conratacaovaga (id_contratacao, id_vaga, id_candidato, id_empresa, status, datainicio, data_demicao, data_contratacao)
    VALUES (80, 'v1', 'c1', 'e1', 2, '2025/01/10', '2025/06/30', '2025/01/05')`);
  const preenchido = await tce.candidatoParaTce("c1");
  assert.equal(preenchido.idContratacao, null);
});

test("sem contratação ativa e sem vaga: recusa e não grava nada", async () => {
  await cenario();
  await assert.rejects(tce.gerar(entrada({ idCandidato: "c1" })), (erro: { code?: string }) => erro.code === "VAGA_OBRIGATORIA");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM dna_work.termo_estagio")).rows[0].n, 0);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.tces")).rows[0].n, 0);
  assert.equal((await contratacoesDe("c1")).length, 0);
});

test("estagiário que não está cadastrado: recusa", async () => {
  await cenario();
  await assert.rejects(tce.gerar(entrada({ idVaga: "v1" }, { cpf: "999.999.999-99" })), (erro: { code?: string }) => erro.code === "CANDIDATO_OBRIGATORIO");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM dna_work.termo_estagio")).rows[0].n, 0);
});

test("vaga de outra empresa: recusa e não grava nada", async () => {
  await cenario();
  await assert.rejects(tce.gerar(entrada({ idCandidato: "c1", idVaga: "v2" })), (erro: { code?: string }) => erro.code === "EMPRESA_DIVERGENTE");
  assert.equal((await contratacoesDe("c1")).length, 0);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM dna_work.termo_estagio")).rows[0].n, 0);
});

test("sem início do estágio: recusa antes de lançar a contratação", async () => {
  await cenario();
  await assert.rejects(tce.gerar(entrada({ idCandidato: "c1", idVaga: "v1" }, { estagio_inicio: "", estagio_termino: "" })), (erro: { code?: string }) => erro.code === "INICIO_OBRIGATORIO");
  assert.equal((await contratacoesDe("c1")).length, 0);
});
