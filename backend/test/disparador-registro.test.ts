import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after, before } from "node:test";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { ligarBancoEmbutido } from "./apoio/banco-embutido.js";
import { INICIAR_UTF8 } from "./esquema-legado.js";
import { CrmApiError } from "../src/origem/crm-dna.js";
import { DisparadorRegistroService } from "../src/services/disparador-registro.service.js";
import type { CrmFn } from "../src/services/disparador.service.js";

const port = 55461;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// Com DISPARADOR_TEST_DATABASE_URL usa um Postgres já ligado (banco descartável); sem ele, sobe o embutido.
const urlExterna = process.env.DISPARADOR_TEST_DATABASE_URL;
const embedded = urlExterna ? null : new EmbeddedPostgres({
  databaseDir: fs.mkdtempSync(path.join(os.tmpdir(), "dnawork-disparador-")),
  user: "postgres", password: "postgres", port, persistent: false, initdbFlags: INICIAR_UTF8,
});
let db: pg.Pool;

before(async () => {
  if (embedded) await ligarBancoEmbutido(embedded, { port, user: "postgres", password: "postgres" });
  db = urlExterna ? new pg.Pool({ connectionString: urlExterna }) : new pg.Pool({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
  await db.query("DROP SCHEMA IF EXISTS dna_work CASCADE");
  await db.query("CREATE SCHEMA dna_work");
  await db.query(fs.readFileSync(path.join(root, "prisma/migrations/20261202120000_disparador_registro/migration.sql"), "utf8"));
});

after(async () => {
  await db?.end();
  await embedded?.stop();
});

test("registro: lote, pessoas, já enviados e andamento lido do CRM", async () => {
  const agora = Date.now();
  const depois = (s: number) => new Date(agora + s * 1000).toISOString();
  const chamadas: string[] = [];
  const crm = (async (caminho: string) => {
    chamadas.push(caminho);
    if (caminho === "/api/deals/d1") return { id: "d1", number: 88315, status: "OPEN", stage: { name: "Candidatura aguardando resposta", pipeline: { name: "Candidaturas", number: 2 } } };
    if (caminho === "/api/deals/d2") return { deal: { id: "d2", number: 90001, status: "OPEN", stage: { name: "Ativações", pipeline: { name: "Candidaturas", number: 2 } } } };
    if (caminho === "/api/deals/d3") throw new CrmApiError("Negócio não encontrado.", 404);
    if (caminho.startsWith("/api/conversations?search=5511945010493")) {
      return { items: [{ id: "outra", contact: { id: "x" } }, { id: "cv1", contact: { id: "c1" }, lastInboundAt: depois(9), lastMessageAt: depois(60), assignedTo: { name: "Eduardo Maia" } }] };
    }
    if (caminho.startsWith("/api/conversations?search=5541984941906")) return { items: [{ id: "cv2", contact: { id: "c2" }, lastInboundAt: depois(-86_400), lastMessageAt: depois(1) }] };
    if (caminho.startsWith("/api/conversations?search=")) return { items: [] };
    if (caminho.startsWith("/api/conversations/cv1/messages")) {
      return { messages: [
        { createdAt: depois(1), direction: "out", messageType: "template", content: "Olá, Caio!" },
        { createdAt: depois(5), direction: "in", isPrivate: true, content: "nota" },
        { createdAt: depois(9), direction: "in", messageType: "interactive", content: "Tenho interesse" },
        { createdAt: depois(30), direction: "in", messageType: "text", content: "Qual o horário?" },
      ] };
    }
    throw new Error(`inesperado ${caminho}`);
  }) as CrmFn;
  const registro = new DisparadorRegistroService(db, crm);

  const { id: loteId } = await registro.criarLote({ idUsuario: "bootstrap-admin", criadoPor: "admin@teste", etiqueta: "Cruzeiro", arquivo: "ativacao.xlsx" });
  await registro.salvar(loteId, [{ telefone: "(11) 94501-0493", nome: "Caio" }, { telefone: "41984941906", nome: "Talita" }, { telefone: "21999990000" }, { telefone: "31988887777" }, { telefone: "abc" }], [
    { telefone: "(11) 94501-0493", status: "criado", contatoId: "c1", dealId: "d1", motivo: null },
    { telefone: "41984941906", status: "criado", contatoId: "c2", dealId: "d2", motivo: null },
    { telefone: "21999990000", status: "criado", contatoId: "c3", dealId: "d3", motivo: null },
    { telefone: "31988887777", status: "ja_estava", contatoId: null, dealId: "d9", motivo: "Já tem deal em Ganho · B2B; nada foi alterado." },
    { telefone: "abc", status: "erro", contatoId: null, dealId: null, motivo: "Telefone inválido (use DDD + número)." },
  ]);

  const [resumo] = await registro.listarLotes();
  assert.equal(resumo.id, loteId);
  assert.equal(resumo.criadoPor, "admin@teste");
  assert.equal(resumo.etiqueta, "Cruzeiro");
  assert.deepEqual([resumo.total, resumo.criados, resumo.jaEstavam, resumo.erros, resumo.responderam, resumo.conferidos], [5, 3, 1, 1, 0, 0]);

  // Só quem ganhou deal pelo disparador conta como "já enviado".
  const enviados = await registro.jaEnviados(["5511945010493", "5531988887777", "5500000000000"]);
  assert.deepEqual([...enviados.keys()], ["5511945010493"]);
  assert.equal(enviados.get("5511945010493")?.loteId, loteId);

  const lote = await registro.lote(loteId);
  const ids = lote.pessoas.map((p) => p.id);
  const resultado = await registro.andamento(loteId, ids);
  assert.equal(resultado.length, 3, "só as pessoas criadas são consultadas");
  const porTelefone = new Map(resultado.map((p) => [p.telefone, p]));

  const caio = porTelefone.get("5511945010493")!;
  assert.equal(caio.etapaAtual, "Candidatura aguardando resposta");
  assert.equal(caio.statusDeal, "OPEN");
  assert.equal(caio.respondeu, true);
  assert.equal(caio.resposta, "Tenho interesse");
  assert.equal(caio.atendente, "Eduardo Maia");
  assert.equal(caio.link, "https://dnawork.bwipo.com/pipeline?pipeline=2&deal=88315");
  assert.equal(caio.nome, "Caio");

  const talita = porTelefone.get("5541984941906")!;
  assert.equal(talita.etapaAtual, "Ativações");
  assert.equal(talita.respondeu, false, "mensagem recebida antes do envio não conta");
  assert.equal(talita.resposta, null);

  const apagado = porTelefone.get("5521999990000")!;
  assert.equal(apagado.statusDeal, "APAGADO");
  assert.equal(apagado.respondeu, false);
  assert.equal(apagado.andamentoErro, null);

  // Mensagens só são lidas de quem respondeu.
  assert.equal(chamadas.filter((c) => c.includes("/messages")).length, 1);

  const [depoisDoAndamento] = await registro.listarLotes();
  assert.equal(depoisDoAndamento.responderam, 1);
  assert.equal(depoisDoAndamento.conferidos, 3);
  assert.ok(depoisDoAndamento.andamentoEm);

  // Falha do CRM fica registrada na pessoa sem apagar o andamento anterior.
  const comErro = new DisparadorRegistroService(db, (async () => { throw new CrmApiError("CRM fora", 502); }) as CrmFn);
  const [falhou] = await comErro.andamento(loteId, [caio.id]);
  assert.equal(falhou.andamentoErro, "CRM fora");
  assert.equal(falhou.resposta, "Tenho interesse");
  assert.equal(falhou.etapaAtual, "Candidatura aguardando resposta");

  await assert.rejects(registro.salvar("00000000-0000-4000-8000-000000000000", [], []), /Envio não encontrado/);
});
