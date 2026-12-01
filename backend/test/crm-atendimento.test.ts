import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test, { after, before } from "node:test";
import { CrmAtendimentoService, nomeCorresponde } from "../src/crm-atendimento/servico.js";
import { criarAmbiente, criarIntegracao, criarUsuario, loginBootstrap, obterTokens, requisicaoInterna, type Ambiente, type UsuarioTeste } from "./mcp-suporte.js";

// Atendimento no CRM Bwipo pelas ferramentas MCP, contra um CRM falso que imita os endpoints reais
// (GET /api/conversations com assignedToId/status/search e GET /api/conversations/:id/messages) e exige a chave.

const CHAVE = "chave-crm-de-teste";
const EDU = { id: "u-edu", name: "Eduardo Maia", type: "HUMAN" };
const DIO = { id: "u-dio", name: "Diogo Alves", type: "HUMAN" };
const KET = { id: "u-ket", name: "Ketly Carvalho", type: "HUMAN" };
const IA = { id: "u-ia", name: "Atendente - Candidaturas", type: "AI" };
const conversa = (id: string, atendente: typeof EDU, contato: string, extra: Record<string, unknown> = {}) => ({
  id, status: "OPEN", channel: "whatsapp", unreadCount: 2, lastMessageAt: "2026-11-30T10:00:00.000Z", lastMessageDirection: "in",
  assignedToId: atendente.id, assignedTo: atendente, contact: { id: `ct-${id}`, name: contato, phone: "5511988887777" },
  lastMessagePreview: { content: "Oi, meu telefone é 11 98888-7777", direction: "in" }, ...extra,
});
const FILA_IA = Array.from({ length: 300 }, (_, i) => conversa(`conv-fila-${i}`, IA, `Fila ${i}`, { lastMessageDirection: "out" }));
const CONVERSAS = [
  ...FILA_IA,
  conversa("conv-maria", EDU, "Maria Souza", { lastInboundAt: "2026-11-29T08:00:00.000Z" }),
  conversa("conv-maria-antiga", EDU, "Maria Souza", { status: "RESOLVED", lastMessageAt: "2026-11-20T10:00:00.000Z", lastMessageDirection: "out", closedAt: new Date(Date.now() - 10 * 86_400_000).toISOString(), contact: { id: "ct-conv-maria", name: "Maria Souza", phone: "5511988887777" } }),
  conversa("conv-joao", EDU, "João Lima", { status: "RESOLVED", lastMessageDirection: "out", closedAt: new Date().toISOString() }),
  conversa("conv-paula", DIO, "Paula Rocha", { lastInboundAt: "2026-11-27T08:00:00.000Z" }),
  conversa("conv-ket", KET, "Carlos Dias"),
  conversa("conv-ia", IA, "Robô Teste", { lastInboundAt: "2026-11-28T08:00:00.000Z" }),
];
let filtroFunciona = false; // o CRM real ignora assignedToId
let crm: http.Server;
let amb: Ambiente;
let edu: UsuarioTeste; let ketly: UsuarioTeste; let ze: UsuarioTeste;
let tEdu: string; let tKetly: string; let tZe: string;
let admin: string;
const SLUG = "crm";
const FERRAMENTAS = ["crm_meu_usuario", "crm_meus_atendimentos", "crm_conversa_candidato", "crm_funil", "crm_sem_resposta", "crm_desempenho"];

before(async () => {
  crm = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const json = (status: number, corpo: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(corpo)); };
    if (req.headers.authorization !== `Bearer ${CHAVE}`) return json(401, { message: "Não autorizado." });
    const msgs = /^\/api\/conversations\/([^/]+)\/messages$/.exec(url.pathname);
    if (msgs) {
      return json(200, {
        messages: [
          { id: "m1", content: "Olá! Vi a vaga de atendente. Meu e-mail é maria@exemplo.com", createdAt: "2026-11-30T09:00:00.000Z", direction: "in", messageType: "text", senderName: "Maria", authorType: "human" },
          { id: "m2", content: "Distribuído para Eduardo", createdAt: "2026-11-30T09:00:01.000Z", direction: "out", messageType: "event:distribuicao", authorType: "system" },
          { id: "m3", content: "Oi Maria! Qual seu bairro?", createdAt: "2026-11-30T09:01:00.000Z", direction: "out", messageType: "text", senderName: "Eduardo Maia", authorType: "human" },
          { id: "m4", content: "Lembrar de pedir o currículo", createdAt: "2026-11-30T09:02:00.000Z", direction: "out", messageType: "note", senderName: "Eduardo Maia", authorType: "human" },
          { id: "m5", content: "Moro na Mooca. Quanto paga?", createdAt: "2026-11-30T09:03:00.000Z", direction: "in", messageType: "text", senderName: "Maria", authorType: "human" },
        ],
        hasMore: false, canReply: true, session: { active: true, expiresAt: "2026-12-01T09:03:00.000Z" }, conversaPedida: msgs[1],
      });
    }
    if (url.pathname === "/api/pipelines") {
      return json(200, [{ id: "p-cand", number: 2, name: "Candidaturas", stages: [
        { id: "s-ia", name: "Atendimento IA - Inicial", position: 1 },
        { id: "s-atend", name: "Atendimento Candidatura", position: 4 },
        { id: "s-aguard", name: "Candidatura aguardando resposta", position: 5 },
        { id: "s-entrev", name: "Entrevista agendada", position: 9 },
        { id: "s-ganho", name: "Ganho", position: 15 },
      ] }, { id: "p-b2b", number: 3, name: "B2B", stages: [{ id: "s-prospect", name: "Prospect", position: 0 }] }]);
    }
    if (url.pathname === "/api/deals" && url.searchParams.get("stageId")) {
      const porEtapa = [
        { id: "d1", number: 86915, contactId: "ct-conv-maria", stageId: "s-aguard", contact: { name: "Maria Souza" }, ownerId: EDU.id, owner: { id: EDU.id, name: EDU.name }, createdAt: new Date().toISOString() },
        { id: "d2", number: 50001, contactId: "ct-conv-joao", stageId: "s-aguard", contact: { name: "João Lima" }, ownerId: EDU.id, owner: { id: EDU.id, name: EDU.name }, createdAt: "2026-10-01T10:00:00.000Z" },
        { id: "d3", number: 77001, contactId: "ct-conv-paula", stageId: "s-entrev", contact: { name: "Paula Rocha" }, ownerId: DIO.id, owner: { id: DIO.id, name: DIO.name } },
        { id: "d4", number: 90001, contactId: "ct-conv-ia", stageId: "s-entrev", contact: { name: "Robô Teste" }, ownerId: null, owner: null },
        { id: "d5", number: 60001, contactId: "ct-conv-ket", stageId: "s-atend", contact: { name: "Carlos Dias" }, ownerId: KET.id, owner: { id: KET.id, name: KET.name } },
        { id: "d7", number: 10001, contactId: "ct-conv-ia", stageId: "s-ia", contact: { name: "Robô Teste" }, ownerId: null, owner: null },
        { id: "d6", number: 60002, contactId: "ct-sem-conversa", stageId: "s-atend", contact: { name: "Sem Conversa" }, ownerId: KET.id, owner: { id: KET.id, name: KET.name } },
      ].filter((d) => d.stageId === url.searchParams.get("stageId"));
      const perPage = Number(url.searchParams.get("perPage") ?? 30);
      return json(200, { items: porEtapa.slice(0, perPage), total: porEtapa.length, hasMore: false });
    }
    if (url.pathname === "/api/deals") {
      const negocios = [
        { id: "d-maria", number: 86915, title: "Maria Souza", status: "OPEN", contactId: "ct-conv-maria", contact: { name: "Maria Souza" }, stage: { name: "Atendimento", pipeline: { name: "Candidatos" } } },
        { id: "d-paula", number: 77001, title: "Paula Rocha", status: "OPEN", contactId: "ct-conv-paula", contact: { name: "Paula Rocha" }, stage: { name: "Seletivo", pipeline: { name: "Candidatos" } } },
        { id: "d-outro", number: 869150, title: "Outro", status: "OPEN", contactId: "ct-x", contact: { name: "Outro" }, stage: null },
      ];
      const busca = url.searchParams.get("search") ?? "";
      return json(200, { items: negocios.filter((d) => String(d.number).includes(busca)) });
    }
    if (url.pathname === "/api/conversations") {
      let itens = CONVERSAS;
      const contato = url.searchParams.get("contactId");
      if (contato) itens = itens.filter((c) => c.contact.id === contato);
      const atendente = url.searchParams.get("assignedToId");
      if (atendente && filtroFunciona) itens = itens.filter((c) => c.assignedToId === atendente);
      const status = url.searchParams.get("status");
      if (status) itens = itens.filter((c) => c.status === status);
      const busca = url.searchParams.get("search")?.toLowerCase();
      if (busca) itens = itens.filter((c) => c.contact.name.toLowerCase().includes(busca) || c.contact.phone.includes(busca));
      const inicio = Number(url.searchParams.get("cursor") ?? 0);
      const fim = inicio + Math.min(200, Number(url.searchParams.get("perPage") ?? 30));
      return json(200, { items: itens.slice(inicio, fim), hasMore: fim < itens.length, nextCursor: fim < itens.length ? String(fim) : null });
    }
    return json(404, { message: "não encontrado" });
  });
  await new Promise<void>((ok) => crm.listen(0, "127.0.0.1", ok));
  const crmUrl = `http://127.0.0.1:${(crm.address() as AddressInfo).port}`;

  amb = await criarAmbiente({ CRM_DNA_API_URL: crmUrl, CRM_DNA_API_TOKEN: CHAVE });
  edu = await criarUsuario(amb, "Eduardo Maia", []);
  ketly = await criarUsuario(amb, "Ketly Carvalho da Silva", []);
  ze = await criarUsuario(amb, "José Ninguém", []);
  const integ = await criarIntegracao(amb, SLUG, { ferramentas: FERRAMENTAS, usuarios: [{ id: edu.id }, { id: ketly.id }, { id: ze.id }] });
  tEdu = (await obterTokens(amb, edu, integ.recurso)).access_token;
  tKetly = (await obterTokens(amb, ketly, integ.recurso)).access_token;
  tZe = (await obterTokens(amb, ze, integ.recurso)).access_token;
  admin = await loginBootstrap(amb);
});
after(async () => {
  await amb?.fechar();
  await new Promise((ok) => crm?.close(ok));
});

async function chamar(token: string, ferramenta: string, argumentos: unknown = {}) {
  const r = await requisicaoInterna(amb, { slug: SLUG, operacao: "executar", token, corpo: { ferramenta, argumentos } });
  const j = r.json() as any;
  return { status: r.statusCode, dados: j.data?.structuredContent, erro: j.error?.code as string | undefined, falhou: j.data?.isError === true, texto: j.data?.content?.[0]?.text as string | undefined, corpo: r.body };
}

test("correspondência de nomes: o nome do CRM contido no do painel, sem acento, primeiro nome igual", () => {
  assert.equal(nomeCorresponde("Ketly Carvalho", "Ketly Carvalho da Silva"), true);
  assert.equal(nomeCorresponde("Isabeli", "Isabeli Elias Ferreira Campos"), true);
  assert.equal(nomeCorresponde("Ana Flavia", "Ana Flávia Pereira de Carvalho"), true);
  assert.equal(nomeCorresponde("Ketolyn", "Ketolyn Cristina de Paulo Gonçalves"), true);
  assert.equal(nomeCorresponde("Eduardo Maia", "Eduardha Mendes"), false);
  assert.equal(nomeCorresponde("Diogo Alves", "Diogo"), false);
  assert.equal(nomeCorresponde("Ketly Carvalho", "Ketolyn Carvalho"), false);
});

test("vínculo automático pelo nome e recorte: cada atendente só vê as próprias conversas", async () => {
  const eu = await chamar(tEdu, "crm_meu_usuario");
  assert.equal(eu.status, 200, eu.corpo);
  assert.deepEqual([eu.dados.vinculado, eu.dados.atendente, eu.dados.origem], [true, "Eduardo Maia", "auto"]);
  assert.equal((await chamar(tKetly, "crm_meu_usuario")).dados.atendente, "Ketly Carvalho");

  const abertas = await chamar(tEdu, "crm_meus_atendimentos", { status: "abertas" });
  assert.deepEqual(abertas.dados.conversas.map((c: any) => c.contato), ["Maria Souza"]);
  assert.equal(abertas.dados.conversas[0].aguardando_resposta, true);
  assert.match(abertas.dados.conversas[0].ultima_mensagem, /\[telefone removido\]/);
  assert.ok(!abertas.corpo.includes("98888-7777") && !abertas.corpo.includes("5511988887777"), "telefone nunca sai");
  const todas = await chamar(tEdu, "crm_meus_atendimentos", {});
  assert.deepEqual(todas.dados.conversas.map((c: any) => c.contato).sort(), ["João Lima", "Maria Souza", "Maria Souza"]);

  // Mesmo se um dia o CRM passar a respeitar o filtro, o resultado é o mesmo.
  filtroFunciona = true;
  const defesa = await chamar(tEdu, "crm_meus_atendimentos", { status: "todas" });
  filtroFunciona = false;
  assert.deepEqual(defesa.dados.conversas.map((c: any) => c.contato).sort(), ["João Lima", "Maria Souza", "Maria Souza"]);
});

test("conversa do candidato: cronológica, autores corretos, dados mascarados; conversa de outro atendente nunca é lida", async () => {
  const r = await chamar(tEdu, "crm_conversa_candidato", { busca: "maria" });
  assert.equal(r.status, 200, r.corpo);
  assert.equal(r.dados.encontrada, true);
  assert.deepEqual(r.dados.mensagens.map((m: any) => m.autor), ["candidato", "sistema", "atendente", "nota_interna", "candidato"]);
  assert.equal(r.dados.mensagens[2].nome, "Eduardo Maia");
  assert.match(r.dados.mensagens[0].texto, /\[e-mail removido\]/);
  assert.ok(!r.corpo.includes("maria@exemplo.com"));
  assert.equal(r.dados.pode_responder, true);
  assert.equal(r.dados.janela_whatsapp_ate, "2026-12-01T09:03:00.000Z");
  // Duas conversas da Maria: continua a MAIS RECENTE, sem perguntar, e traz a anterior como contexto.
  assert.equal(r.dados.conversa.id_conversa, "conv-maria");
  assert.equal(r.dados.conversa_anterior.conversa.id_conversa, "conv-maria-antiga");
  assert.ok(r.dados.conversa_anterior.mensagens.length > 0);
  assert.deepEqual(r.dados.opcoes.map((o: any) => o.id_conversa), ["conv-maria-antiga"]);

  // Paula é atendida pelo Diogo: o Eduardo não acha, nem informando o id da conversa.
  const alheia = await chamar(tEdu, "crm_conversa_candidato", { busca: "paula" });
  assert.deepEqual([alheia.dados.encontrada, alheia.dados.opcoes.length, alheia.dados.mensagens.length], [false, 0, 0]);
  const forcada = await chamar(tEdu, "crm_conversa_candidato", { busca: "paula", id_conversa: "conv-paula" });
  assert.deepEqual([forcada.dados.encontrada, forcada.dados.mensagens.length], [false, 0]);
});

test("sem vínculo: colaborador é bloqueado; o administrador corrige o vínculo na tela e o acesso passa a valer", async () => {
  const bloqueado = await chamar(tZe, "crm_meus_atendimentos", {});
  assert.equal(bloqueado.falhou, true);
  assert.match(String(bloqueado.texto), /não está vinculado a um atendente do CRM/);
  assert.equal(bloqueado.dados, undefined, "nenhum dado sai sem vínculo");
  assert.equal((await chamar(tZe, "crm_meu_usuario")).dados.vinculado, false);

  const painel = await amb.app.inject({ method: "GET", url: "/api/v1/configuracoes/assistente/crm-vinculos", headers: { cookie: admin } });
  assert.equal(painel.statusCode, 200, painel.body);
  const p = painel.json().data;
  assert.deepEqual(p.atendentes.map((a: any) => a.nome), ["Diogo Alves", "Eduardo Maia", "Ketly Carvalho"], "só humanos (a IA fica de fora)");
  assert.equal(p.usuarios.find((u: any) => u.id === ze.id).vinculo, null);

  const put = await amb.app.inject({ method: "PUT", url: `/api/v1/configuracoes/assistente/crm-vinculos/${ze.id}`, headers: { cookie: admin, origin: "https://painel.test.local" }, payload: { crm_usuario_id: "u-dio" } });
  assert.equal(put.statusCode, 200, put.body);
  const agora = await chamar(tZe, "crm_meus_atendimentos", {});
  assert.deepEqual(agora.dados.conversas.map((c: any) => c.contato), ["Paula Rocha"]);
  // Atendente que não existe no CRM é recusado.
  const ruim = await amb.app.inject({ method: "PUT", url: `/api/v1/configuracoes/assistente/crm-vinculos/${ze.id}`, headers: { cookie: admin, origin: "https://painel.test.local" }, payload: { crm_usuario_id: "u-xxx" } });
  assert.equal(ruim.statusCode, 422);
  // Colaborador comum não acessa a administração.
  assert.equal((await amb.app.inject({ method: "GET", url: "/api/v1/configuracoes/assistente/crm-vinculos", headers: { cookie: edu.cookie } })).statusCode, 403);
});

test("Acessos: o administrador promove e rebaixa; ninguém tira o próprio admin; o admin do ambiente é protegido", async () => {
  const patch = (cookie: string, id: string, corpo: Record<string, unknown>) =>
    amb.app.inject({ method: "PATCH", url: `/api/v1/configuracoes/usuarios/${id}`, headers: { cookie, origin: "https://painel.test.local" }, payload: { ativo: true, paginas: [], ...corpo } });
  assert.equal((await amb.app.inject({ method: "GET", url: "/api/v1/configuracoes/acessos", headers: { cookie: ketly.cookie } })).statusCode, 403);
  assert.equal((await patch(admin, ketly.id, { admin: true })).statusCode, 200);
  const me = await amb.app.inject({ method: "GET", url: "/api/v1/auth/me", headers: { cookie: ketly.cookie } });
  assert.equal(me.json().data.admin, true);
  assert.equal((await amb.app.inject({ method: "GET", url: "/api/v1/configuracoes/acessos", headers: { cookie: ketly.cookie } })).statusCode, 200, "agora administra");
  // A própria Ketly não pode se rebaixar.
  const proprio = await patch(ketly.cookie, ketly.id, { admin: false });
  assert.equal(proprio.statusCode, 409);
  assert.equal(proprio.json().error.code, "PROPRIO_ADMIN");
  // O admin do ambiente rebaixa a Ketly e mantém as páginas informadas.
  assert.equal((await patch(admin, ketly.id, { admin: false, paginas: ["vagas"] })).statusCode, 200);
  const lista = (await amb.app.inject({ method: "GET", url: "/api/v1/configuracoes/acessos", headers: { cookie: admin } })).json().data.usuarios;
  const k = lista.find((u: any) => u.id === ketly.id);
  assert.deepEqual([k.admin, k.paginas], [false, ["vagas"]]);
  const protegido = lista.find((u: any) => u.protegido);
  assert.ok(protegido, "o admin do ambiente aparece marcado como protegido");
  assert.equal((await patch(admin, protegido.id, { admin: false })).statusCode, 409);
});

test("pelo link do Bwipo (deal=NÚMERO): acha o negócio exato e lê a conversa do contato, só se for do atendente", async () => {
  const link = "https://dnawork.bwipo.com/pipeline?sort=interaction_oldest&pipeline=2&deal=86915";
  const r = await chamar(tEdu, "crm_conversa_candidato", { negocio: link });
  assert.equal(r.status, 200, r.corpo);
  assert.equal(r.dados.encontrada, true);
  assert.deepEqual(r.dados.negocio, { numero: 86915, titulo: "Maria Souza", etapa: "Atendimento", funil: "Candidatos", contato: "Maria Souza" });
  assert.equal(r.dados.conversa.contato, "Maria Souza");
  assert.ok(r.dados.mensagens.length > 0);
  // Só o número também funciona.
  assert.equal((await chamar(tEdu, "crm_conversa_candidato", { negocio: "86915" })).dados.encontrada, true);
  // Negócio de outro atendente (Paula, do Diogo): não lê nem revela os dados do negócio.
  const alheio = await chamar(tEdu, "crm_conversa_candidato", { negocio: "https://dnawork.bwipo.com/pipeline?deal=77001" });
  assert.deepEqual([alheio.dados.encontrada, alheio.dados.negocio, alheio.dados.mensagens.length], [false, null, 0]);
  assert.match(alheio.dados.aviso, /não tem conversa atribuída a você/);
  // Número inexistente e entrada sem número.
  assert.match((await chamar(tEdu, "crm_conversa_candidato", { negocio: "deal=123456" })).dados.aviso, /Nenhum negócio #123456/);
  assert.match((await chamar(tEdu, "crm_conversa_candidato", { negocio: "link sem número" })).dados.aviso, /Não reconheci o número/);
  // Sem busca nem negócio: argumentos inválidos.
  assert.equal((await chamar(tEdu, "crm_conversa_candidato", {})).falhou, true);
});

test("funil: volume por etapa e quem espera resposta há mais tempo, com link do Bwipo, recortado (próprios + fila) e completo para o admin", async () => {
  const funil = await chamar(tEdu, "crm_funil", { funil: "candidaturas" });
  assert.equal(funil.status, 200, funil.corpo);
  assert.deepEqual(funil.dados.funis[0].etapas.map((e: any) => [e.nome, e.abertos]), [["Atendimento IA - Inicial", 1], ["Atendimento Candidatura", 2], ["Candidatura aguardando resposta", 2], ["Entrevista agendada", 2]]);
  assert.equal(funil.dados.funis[0].total_abertos, 7);
  assert.deepEqual(funil.dados.funis[0].etapas.filter((e: any) => e.automatica).map((e: any) => e.nome), ["Atendimento IA - Inicial"]);

  const edu = await chamar(tEdu, "crm_sem_resposta", { funil: "Candidaturas", depois_da_etapa: "Atendimento Candidatura" });
  assert.equal(edu.status, 200, edu.corpo);
  assert.deepEqual(edu.dados.etapas_consideradas, ["Candidatura aguardando resposta", "Entrevista agendada"]);
  // Fila da IA (mais antiga) e a própria Maria; Paula (do Diogo) fica de fora; João não está esperando (última mensagem foi da equipe).
  assert.deepEqual(edu.dados.itens.map((i: any) => i.contato), ["Robô Teste", "Maria Souza"]);
  assert.equal(edu.dados.itens[0].link_bwipo, "https://dnawork.bwipo.com/pipeline?pipeline=2&deal=90001");
  assert.equal(edu.dados.itens[1].negocio, 86915);
  assert.ok(edu.dados.itens[0].horas_esperando > 0);

  // Administrador vê todos, inclusive a Paula (a mais antiga).
  await amb.db.query("UPDATE dna_work.app_usuario SET admin = true WHERE id = $1", [ze.id]);
  const adm = await chamar(tZe, "crm_sem_resposta", { depois_da_etapa: "atendimento candidatura" });
  assert.deepEqual(adm.dados.itens.map((i: any) => i.contato), ["Paula Rocha", "Robô Teste", "Maria Souza"]);
  // Sem filtro de etapa: só as etapas da operação (o card na etapa da IA não entra, nem repete o contato).
  const todasOp = await chamar(tZe, "crm_sem_resposta", {});
  assert.deepEqual(todasOp.dados.etapas_consideradas, ["Atendimento Candidatura", "Candidatura aguardando resposta", "Entrevista agendada"]);
  assert.deepEqual(todasOp.dados.itens.map((i: any) => i.negocio), [77001, 90001, 86915, 60001]);
  // Pedida pelo nome, a etapa automática entra.
  assert.deepEqual((await chamar(tZe, "crm_sem_resposta", { etapas: ["Atendimento IA"] })).dados.itens.map((i: any) => i.negocio), [10001]);
  await amb.db.query("UPDATE dna_work.app_usuario SET admin = false WHERE id = $1", [ze.id]);

  // Etapa ou funil inexistente: erro claro com os nomes válidos.
  const ruim = await chamar(tEdu, "crm_sem_resposta", { depois_da_etapa: "nao existe" });
  assert.equal(ruim.falhou, true);
  assert.match(String(ruim.texto), /Etapas: Atendimento IA - Inicial > Atendimento Candidatura > /);
  // Conversa da fila (IA) pode ser lida pelo colaborador; a do Diogo não.
  assert.equal((await chamar(tEdu, "crm_conversa_candidato", { negocio: "90001" })).dados.encontrada, false, "90001 não está no fake de busca por número");
  assert.equal((await chamar(tEdu, "crm_conversa_candidato", { busca: "robô" })).dados.encontrada, true);
});

test("quem tem POUCAS conversas entre milhares também vê as suas (o CRM ignora assignedToId) e o desempenho do período", async () => {
  // Ketly: 1 conversa, depois de 300 da IA. Antes vinha vazio.
  const minhas = await chamar(tKetly, "crm_meus_atendimentos", {});
  assert.equal(minhas.status, 200, minhas.corpo);
  assert.deepEqual(minhas.dados.conversas.map((c: any) => c.contato), ["Carlos Dias"]);

  const d = await chamar(tKetly, "crm_desempenho", {});
  assert.equal(d.status, 200, d.corpo);
  assert.equal(d.dados.atendentes.length, 1, "colaborador vê só os próprios números");
  const k = d.dados.atendentes[0];
  assert.deepEqual([k.atendente, k.total_cards, k.aguardando_resposta, k.sem_conversa], ["Ketly Carvalho", 2, 1, 1]);
  assert.deepEqual(k.cards_por_etapa, [{ etapa: "Atendimento Candidatura", cards: 2 }]);
  assert.deepEqual(d.dados.maiores_esperas.map((e: any) => [e.contato, e.etapa, e.negocio]), [["Carlos Dias", "Atendimento Candidatura", 60001]]);
  assert.equal(d.dados.maiores_esperas[0].link_bwipo, "https://dnawork.bwipo.com/pipeline?pipeline=2&deal=60001");
  assert.ok(!d.corpo.includes("Paula"), "nada de outro atendente");

  // Lê a conversa só pelo id que veio do desempenho; a de outro atendente, não.
  const pelaId = await chamar(tKetly, "crm_conversa_candidato", { id_conversa: d.dados.maiores_esperas[0].id_conversa });
  assert.equal(pelaId.dados.encontrada, true);
  assert.equal((await chamar(tKetly, "crm_conversa_candidato", { id_conversa: "conv-paula" })).dados.encontrada, false);

  // Administrador: a equipe toda (só humanos), ou um atendente pelo nome; a conversa resolvida conta no período.
  await amb.db.query("UPDATE dna_work.app_usuario SET admin = true WHERE id = $1", [ze.id]);
  const equipe = await chamar(tZe, "crm_desempenho", { dias: 7 });
  assert.deepEqual(equipe.dados.atendentes.map((a: any) => a.atendente).sort(), ["Diogo Alves", "Eduardo Maia", "Ketly Carvalho"]);
  const eduardo = (await chamar(tZe, "crm_desempenho", { atendente: "eduardo" })).dados.atendentes[0];
  // João: última conversa resolvida e com mensagem da equipe -> não está esperando; Maria: sim. Só o card da Maria é novo na semana.
  assert.deepEqual([eduardo.total_cards, eduardo.aguardando_resposta, eduardo.novos_no_periodo], [2, 1, 1]);
  assert.match(String((await chamar(tZe, "crm_desempenho", { atendente: "fulano" })).texto), /Donos de cards: Diogo Alves, Eduardo Maia, Ketly Carvalho/);
  await amb.db.query("UPDATE dna_work.app_usuario SET admin = false WHERE id = $1", [ze.id]);
});

test("bloco \"Quais pessoas estão sem resposta?\": etapas do funil com a contagem dos cards do colaborador (próprios + sem dono)", async () => {
  const svc = new CrmAtendimentoService(amb.db);
  const ketlyEtapas = await svc.etapasParaUsuario({ id: ketly.id, nome: "Ketly Carvalho da Silva" }, false);
  assert.equal(ketlyEtapas.funil, "Candidaturas");
  assert.equal(ketlyEtapas.recorte, "proprios");
  assert.deepEqual(ketlyEtapas.etapas.map((e) => [e.nome, e.cards]), [["Atendimento Candidatura", 2], ["Candidatura aguardando resposta", 0], ["Entrevista agendada", 1]], "Ganho fica de fora; o card sem dono (IA) conta");
  const adm = await svc.etapasParaUsuario({ id: ze.id, nome: "José Ninguém" }, true);
  assert.deepEqual(adm.etapas.map((e) => e.cards), [2, 2, 2]);
  const semVinculo = await svc.etapasParaUsuario({ id: "00000000-0000-4000-8000-000000000000", nome: "Fulano Inexistente" }, false);
  assert.equal(semVinculo.recorte, "sem_vinculo");
  assert.deepEqual(semVinculo.etapas.map((e) => e.cards), [null, null, null]);
});
