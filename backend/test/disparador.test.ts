import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import { lerCsv, lerPlanilha } from "../src/lib/planilha.js";
import { CrmApiError } from "../src/origem/crm-dna.js";
import { DisparadorService, comRitmo, separarTelefones, type CrmFn } from "../src/services/disparador.service.js";

test("telefones colados: separadores variados, sem repetir o mesmo número", () => {
  assert.deepEqual(separarTelefones("(11) 97035-0419\n11970350419; 5541984941906,\t41 98494-1906\n\n"), ["(11) 97035-0419", "5541984941906"]);
});

test("CSV com ; e aspas, e xlsx com textos compartilhados e telefone numérico", async () => {
  const csv = lerCsv("Nome;Telefone;Cargo\n\"Ana; Souza\";11970350419;Atendente\nBruno;41984941906;\n");
  assert.deepEqual(csv.colunas, ["Nome", "Telefone", "Cargo"]);
  assert.deepEqual(csv.linhas, [["Ana; Souza", "11970350419", "Atendente"], ["Bruno", "41984941906", ""]]);

  const zip = new JSZip();
  zip.file("xl/workbook.xml", '<workbook><sheets><sheet name="Plan1" sheetId="1" r:id="rId1"/></sheets></workbook>');
  zip.file("xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file("xl/sharedStrings.xml", "<sst><si><t>Nome</t></si><si><t>Telefone</t></si><si><r><t>Ana </t></r><r><t>&amp; Cia</t></r></si></sst>");
  zip.file("xl/worksheets/sheet1.xml", '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>5.511970350419E12</v></c></row><row r="3"><c r="B3" t="inlineStr"><is><t>41 98494-1906</t></is></c></row></sheetData></worksheet>');
  const xlsx = await lerPlanilha("lista.xlsx", await zip.generateAsync({ type: "nodebuffer" }));
  assert.deepEqual(xlsx.colunas, ["Nome", "Telefone"]);
  assert.deepEqual(xlsx.linhas, [["Ana & Cia", "5511970350419"], ["", "41 98494-1906"]]);
});

function crmFalso(respostas: (path: string, init?: RequestInit) => unknown) {
  const chamadas: Array<{ path: string; metodo: string; corpo: unknown }> = [];
  const crm = (async (path: string, init?: RequestInit) => {
    chamadas.push({ path, metodo: init?.method ?? "GET", corpo: init?.body ? JSON.parse(String(init.body)) : null });
    return respostas(path, init);
  }) as CrmFn;
  return { crm, chamadas };
}

const PIPELINES = [{ id: "p1", name: "Candidaturas", isDefault: true, stages: [{ id: "s2", name: "Ativações", position: 1 }, { id: "s1", name: "Lead de Entrada", position: 0 }] }];

test("verificar: existe, não existe e telefone inválido", async () => {
  const { crm } = crmFalso((path) => {
    if (path.startsWith("/api/contacts?phone=5511970350419")) return { items: [{ id: "c1", name: "Mateus" }] };
    if (path.startsWith("/api/contacts")) return { items: [] };
    if (path.startsWith("/api/deals?contactPhone=5511970350419")) return { items: [{ id: "d1", title: "Negócio", status: "LOST", stage: { id: "s1", name: "Lead", pipeline: { id: "p1", name: "Candidaturas" } } }, { id: "d2", status: "OPEN", stage: { id: "s2", name: "Ativações", pipeline: { id: "p1", name: "Candidaturas" } } }] };
    return { items: [] };
  });
  const [mateus, novo, ruim] = await new DisparadorService(crm, {}).verificar(["(11) 97035-0419", "41984941906", "123"]);
  assert.equal(mateus.existe, true);
  assert.equal(mateus.contato?.nome, "Mateus");
  assert.deepEqual(mateus.deals.map((d) => d.id), ["d2", "d1"]);
  assert.equal(novo.existe, false);
  assert.equal(novo.normalizado, "5541984941906");
  assert.equal(ruim.valido, false);
});

const PIPELINES_COM_OUTRO = [{ id: "p0", name: "B2B", stages: [{ id: "x1", name: "Ativações", position: 0 }, { id: "x9", name: "Perdido", position: 9, isLost: true }] }, ...PIPELINES];

test("criar: só quem não tem deal ou só tem perdidos; sempre em Candidaturas > Ativações com utm e etiqueta", async () => {
  const { crm, chamadas } = crmFalso((path, init) => {
    if (path === "/api/pipelines") return PIPELINES_COM_OUTRO;
    if (path.startsWith("/api/custom-fields")) return [];
    if (path === "/api/tags" && (init?.method ?? "GET") === "GET") return [{ id: "t1", name: "Ativação Dezembro" }];
    // aberto em outro funil
    if (path.startsWith("/api/deals?contactPhone=5511970350419")) return { items: [{ id: "d9", status: "OPEN", stage: { id: "x1", name: "Ativações", pipeline: { id: "p0", name: "B2B" } } }] };
    // ganho
    if (path.startsWith("/api/deals?contactPhone=5521999990000")) return { items: [{ id: "d8", status: "WON", stage: { id: "s1", name: "Ganho" } }] };
    // só perdidos (por status e por fase de perda)
    if (path.startsWith("/api/deals?contactPhone=5541984941906")) return { items: [{ id: "d7", status: "LOST" }, { id: "d6", status: "OPEN", stage: { id: "x9", name: "Perdido" } }] };
    if (path.startsWith("/api/deals?")) return { items: [] };
    if (path === "/api/leads") return { contact: { id: "c2" }, deal: { id: "d2" } };
    return {};
  });
  const itens = [{ telefone: "41984941906", nome: "Talita", campos: [{ fieldId: "f1", value: "Atendente" }, { fieldId: "f2", value: " " }] }, { telefone: "11970350419" }, { telefone: "21999990000" }, { telefone: "abc" }];
  const r = await new DisparadorService(crm, {}).criar({ itens, origem: "teste", tag: "ativacao dezembro" });
  assert.deepEqual(r.map((x) => x.status), ["criado", "ja_estava", "ja_estava", "erro"]);
  assert.equal(r[0].motivo, null);
  assert.equal(r[1].motivo, "Já tem deal em Ativações · B2B; nada foi alterado.");
  const lead = chamadas.filter((c) => c.path === "/api/leads");
  assert.equal(lead.length, 1);
  assert.deepEqual(lead[0].corpo, { contact: { name: "Talita", phone: "+5541984941906", lifecycleStage: "LEAD", source: "teste", adUtmSource: "disparador" }, deal: { stageId: "s2", title: "Negócio Talita", customFields: [{ fieldId: "f1", value: "Atendente" }] } });
  assert.ok(chamadas.some((c) => c.path === "/api/contacts/c2" && c.metodo === "PUT" && JSON.stringify(c.corpo) === '{"adUtmSource":"disparador"}'));
  // Nada é movido nem alterado em quem já tem deal.
  assert.equal(chamadas.some((c) => c.metodo === "PUT" && c.path.startsWith("/api/deals/")), false);
  const tags = chamadas.filter((c) => c.path.startsWith("/api/deals/") && c.path.endsWith("/tags"));
  assert.deepEqual(tags.map((c) => [c.path, c.corpo]), [["/api/deals/d2/tags", { tagId: "t1" }]]);
  assert.equal(chamadas.some((c) => c.path === "/api/tags" && c.metodo === "POST"), false);
});

test("criar: etiqueta nova é criada; sem Candidaturas > Ativações recusa", async () => {
  const { crm, chamadas } = crmFalso((path, init) => {
    if (path === "/api/pipelines") return PIPELINES;
    if (path.startsWith("/api/custom-fields")) return [];
    if (path === "/api/tags") return (init?.method ?? "GET") === "GET" ? [] : { id: "t9" };
    if (path.startsWith("/api/deals?")) return { items: [] };
    if (path === "/api/leads") return { contact: { id: "c3", adUtmSource: "disparador" }, deal: { id: "d3" } };
    return {};
  });
  const r = await new DisparadorService(crm, {}).criar({ itens: [{ telefone: "41984941906" }], origem: "teste", tag: "lote-teste" });
  assert.equal(r[0].status, "criado");
  assert.deepEqual(chamadas.find((c) => c.path === "/api/tags" && c.metodo === "POST")?.corpo, { name: "lote-teste", color: "#0e7490" });
  assert.ok(chamadas.some((c) => c.path === "/api/deals/d3/tags"));
  // O CRM já gravou o utm no /api/leads: não precisa do PUT no contato.
  assert.equal(chamadas.some((c) => c.path === "/api/contacts/c3"), false);

  const { crm: semDestino } = crmFalso((path) => (path === "/api/pipelines" ? [{ id: "p0", name: "B2B", stages: [{ id: "x1", name: "Prospect" }] }] : []));
  await assert.rejects(new DisparadorService(semDestino, {}).criar({ itens: [{ telefone: "41984941906" }], origem: "t" }), /Candidaturas/);
});

test("disparar: etiqueta nos contatos, campanha filtrada pela etiqueta e lançamento", async () => {
  const { crm, chamadas } = crmFalso((path) => {
    if (path === "/api/tags") return { id: "t1" };
    if (path === "/api/integrations/campaigns") return { campaign: { id: "camp1" } };
    return {};
  });
  const r = await new DisparadorService(crm, { BWIPO_CANAL_DISPARO_ID: "ch1" }).disparar({ contatoIds: ["c1", "c2", "c1"], template: "ativacao_vaga", idioma: "pt_BR", nome: "" });
  assert.equal(r.campanhaId, "camp1");
  assert.equal(r.contatos, 2);
  const campanha = chamadas.find((c) => c.path === "/api/integrations/campaigns")?.corpo as Record<string, unknown>;
  assert.equal(campanha.channelId, "ch1");
  assert.deepEqual(campanha.filters, { tagIds: ["t1"] });
  assert.equal(campanha.templateName, "ativacao_vaga");
  assert.deepEqual(chamadas.map((c) => c.path), ["/api/tags", "/api/contacts/c1/tags", "/api/contacts/c2/tags", "/api/integrations/campaigns", "/api/integrations/campaigns/camp1/launch"]);
});

test("sem canal configurado usa o canal da última conversa", async () => {
  const { crm, chamadas } = crmFalso((path) => (path === "/api/tags" ? { id: "t1" } : path === "/api/integrations/campaigns" ? { campaign: { id: "x" } } : {}));
  await new DisparadorService(crm, {}).disparar({ contatoIds: ["c1"], template: "t", idioma: "pt_BR", nome: "" });
  const campanha = chamadas.find((c) => c.path === "/api/integrations/campaigns")?.corpo as Record<string, unknown>;
  assert.equal(campanha.useLastConversationChannel, true);
  assert.equal("channelId" in campanha, false);
});

test("ritmo do CRM: espaça as chamadas e tenta de novo no 429", async () => {
  const esperas: number[] = [];
  let falhas = 1;
  const base = (async (path: string) => {
    if (path === "/limite" && falhas-- > 0) throw new CrmApiError("Too many requests", 429);
    if (path === "/erro") throw new CrmApiError("ruim", 500);
    return { ok: path };
  }) as CrmFn;
  const crm = comRitmo(base, 1000, async (ms) => { esperas.push(ms); });
  assert.deepEqual(await Promise.all([crm("/a"), crm("/b")]), [{ ok: "/a" }, { ok: "/b" }]);
  assert.ok(esperas.length >= 1 && esperas.every((ms) => ms > 0 && ms <= 1000), `esperas: ${esperas}`);
  esperas.length = 0;
  assert.deepEqual(await crm("/limite"), { ok: "/limite" });
  assert.ok(esperas.includes(5000));
  await assert.rejects(crm("/erro"), /ruim/);
});

test("verificar: usa o contato que vem no deal sem consultar /api/contacts", async () => {
  const { crm, chamadas } = crmFalso((path) => (path.startsWith("/api/deals?") ? { items: [{ id: "d1", status: "OPEN", contact: { id: "c7", name: "Caio" } }] } : { items: [] }));
  const [r] = await new DisparadorService(crm, {}).verificar(["11945010493"]);
  assert.deepEqual(r.contato, { id: "c7", nome: "Caio" });
  assert.equal(r.existe, true);
  assert.equal(chamadas.some((c) => c.path.startsWith("/api/contacts")), false);
});
