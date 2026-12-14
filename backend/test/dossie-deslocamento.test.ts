import assert from "node:assert/strict";
import test from "node:test";
import type { Pool } from "pg";
import { calcularDeslocamento, escolherRotas, horaDeEntrada, proximoDiaUtil, textoDoDeslocamento } from "../src/lib/dossie/deslocamento.js";
import { DossieService, type CandidatoDados, type CrmFn } from "../src/services/dossie.service.js";

// Rotas do caso real (Jardim Primavera → Barra Funda): o Maps mostra 41–47 min, não 1h56.
const directions = {
  status: "OK",
  routes: [
    { legs: [{ duration: { value: 2520 }, steps: [{ travel_mode: "WALKING" }, { travel_mode: "TRANSIT", transit_details: { line: { short_name: "9500-10" } } }, { travel_mode: "TRANSIT", transit_details: { line: { short_name: "975A-10" } } }, { travel_mode: "WALKING" }] }] },
    { legs: [{ duration: { value: 2460 }, steps: [{ travel_mode: "TRANSIT", transit_details: { line: { short_name: "211L-10" } } }, { travel_mode: "TRANSIT", transit_details: { line: { short_name: "917M-10" } } }] }] },
    { legs: [{ duration: { value: 2820 }, steps: [{ travel_mode: "WALKING" }, { travel_mode: "TRANSIT", transit_details: { line: { short_name: "978A-10" } } }, { travel_mode: "WALKING" }] }] },
  ],
};

test("hora de entrada sai do horário da vaga; sem horário, 08:00", () => {
  assert.equal(horaDeEntrada("2=09:30-18:00;3=09:30-18:00"), "09:30");
  assert.equal(horaDeEntrada("texto=Seg a sex, 14:00 às 20:00"), "14:00");
  assert.equal(horaDeEntrada(null), "08:00");
});

test("chegada no próximo dia útil, no horário de São Paulo", () => {
  // Sexta 2026-12-11 15:00 em SP → segunda 2026-12-14 08:00 SP = 11:00 UTC.
  assert.equal(proximoDiaUtil(new Date("2026-12-11T18:00:00Z"), "08:00").toISOString(), "2026-12-14T11:00:00.000Z");
  // Segunda → terça.
  assert.equal(proximoDiaUtil(new Date("2026-12-14T13:00:00Z"), "09:30").toISOString(), "2026-12-15T12:30:00.000Z");
});

test("principal é a mais rápida; alternativa é a de menos conduções, se não for muito mais lenta", () => {
  const rotas = [{ minutos: 42, linhas: ["a", "b"] }, { minutos: 41, linhas: ["c", "d"] }, { minutos: 47, linhas: ["e"] }, { minutos: 80, linhas: [] }];
  const escolha = escolherRotas(rotas);
  assert.deepEqual(escolha?.principal, { minutos: 41, linhas: ["c", "d"] });
  assert.deepEqual(escolha?.alternativa, { minutos: 47, linhas: ["e"] });
  assert.equal(escolherRotas([]), null);
  assert.equal(textoDoDeslocamento({ minutos: 116, linhas: ["x", "y", "z"] }, null, "08:00"),
    "Transporte público, calculado pelo Google Maps para chegar às 08:00 em dia útil: cerca de 1h56 porta a porta, com 3 conduções (2 baldeações) (linhas x, y, z).");
});

test("calcula pelo Directions em modo transporte, chegando no horário; Directions negado cai para a Routes API", async () => {
  const urls: string[] = [];
  const fetcher = async (url: string) => { urls.push(url); return new Response(JSON.stringify(directions), { status: 200 }); };
  const r = await calcularDeslocamento({ origem: "02756-000, Brasil", destino: "R. Dr. Alfredo de Castro, 200 - 01155-060, Brasil", horario: null, chave: "k", agora: new Date("2026-12-14T13:00:00Z"), fetcher });
  assert.equal(r?.principal.minutos, 41);
  assert.deepEqual(r?.alternativa, { minutos: 47, linhas: ["978A-10"] });
  assert.match(r!.texto, /cerca de 41 min porta a porta, com 2 conduções \(1 baldeação\) \(linhas 211L-10, 917M-10\)\. Alternativa: cerca de 47 min, com 1 condução \(sem baldeação\)\./);
  const url = new URL(urls[0]);
  assert.equal(url.searchParams.get("mode"), "transit");
  assert.equal(url.searchParams.get("arrival_time"), String(Date.parse("2026-12-15T11:00:00Z") / 1000));

  const pedidos: Array<{ url: string; init?: RequestInit }> = [];
  const negado = async (url: string, init?: RequestInit) => {
    pedidos.push({ url, init });
    if (url.includes("maps.googleapis.com")) return new Response(JSON.stringify({ status: "REQUEST_DENIED" }), { status: 200 });
    return new Response(JSON.stringify({ routes: [{ duration: "2700s", legs: [{ steps: [{ travelMode: "WALK" }, { travelMode: "TRANSIT", transitDetails: { transitLine: { nameShort: "978A-10" } } }] }] }] }), { status: 200 });
  };
  const viaRoutes = await calcularDeslocamento({ origem: "a", destino: "b", chave: "k", fetcher: negado });
  assert.equal(pedidos[1].url, "https://routes.googleapis.com/directions/v2:computeRoutes");
  assert.equal(JSON.parse(String(pedidos[1].init?.body)).travelMode, "TRANSIT");
  assert.deepEqual(viaRoutes?.principal, { minutos: 45, linhas: ["978A-10"] });

  assert.equal(await calcularDeslocamento({ origem: "a", destino: "b", chave: "", fetcher }), null);
  assert.equal(await calcularDeslocamento({ origem: "a", destino: "b", chave: "k", fetcher: async () => { throw new Error("rede"); } }), null);
});

const vaga = {
  id: "101", cargo: "Operador de Telemarketing", tipo_vaga: 2, atividades: null, descricao: null, requisitos: null, horario: "2=08:00-14:20",
  cargo_descricao: null, cargo_requisitos: null, nome_fantasia: "Loja X", local: "Barra Funda - São Paulo / SP", logradouro: "R. Dr. Alfredo de Castro", numero: "200",
  complemento: null, empresa_cep: "01155060", empresa_id: "7",
};
const linha = {
  id: 1, dealId: "deal-1", telefone: 5511999990000, resumo_cv: "Estoquista.", nome: "João", cep: "2756000", info_conducoes: "1h56, 3 conduções",
  id_vaga_escolhida: "999",
} as unknown as CandidatoDados;
const db = {
  async query(sql: string, params: unknown[] = []) {
    if (sql.includes("FROM public.candidatos_dados")) return { rows: [linha] };
    if (sql.includes("FROM public.vaga v")) return { rows: params[0] === "101" ? [{ ...vaga, id: "101" }] : [] };
    throw new Error(`consulta inesperada: ${sql}`);
  },
} as unknown as Pool;
const semCrm: CrmFn = async () => ({}) as never;
const config = { OPENAI_API_KEY: "sk", OPENAI_API_URL: "https://openai.test/v1", LUNA_MODEL: "m", LUNA_TIMEOUT_MS: 10_000 };

function fetcherCom(maps: unknown) {
  const prompts: string[] = [];
  const mapsUrls: string[] = [];
  const fetcher = async (url: string, init?: RequestInit) => {
    if (url.startsWith("https://viacep.com.br/")) return new Response(JSON.stringify({ erro: true }), { status: 200 });
    if (url.includes("googleapis.com")) { mapsUrls.push(url); return new Response(JSON.stringify(maps), { status: 200 }); }
    prompts.push(JSON.parse(String(init?.body)).input[0].content.at(-1).text);
    return new Response(JSON.stringify({ output: [{ type: "message", content: [{ type: "output_text", text: "Perfil: João" }] }] }), { status: 200 });
  };
  return { fetcher, prompts, mapsUrls };
}

test("dossiê troca o info_conducoes gravado pelo trajeto calculado até a vaga escolhida", async () => {
  const f = fetcherCom(directions);
  const servico = new DossieService(db, { ...config, GOOGLE_MAPS_API_KEY: "k" }, semCrm, f.fetcher, () => new Date("2026-12-14T13:00:00Z"));
  const r = await servico.gerar({ vagaId: "101", dealId: "deal-1" });
  assert.equal(r.deslocamento.origem, "google");
  const url = new URL(f.mapsUrls[0]);
  assert.equal(url.searchParams.get("origin"), "02756-000, Brasil");
  assert.equal(url.searchParams.get("destination"), "R. Dr. Alfredo de Castro, 200 - Barra Funda, São Paulo SP - 01155-060, Brasil");
  assert.match(f.prompts[0], /cerca de 41 min porta a porta/);
  assert.doesNotMatch(f.prompts[0], /1h56/);
});

test("sem cálculo, o info_conducoes de outra vaga não vai para a IA", async () => {
  const f = fetcherCom({ status: "ZERO_RESULTS" });
  const servico = new DossieService(db, { ...config, GOOGLE_MAPS_API_KEY: "k" }, semCrm, f.fetcher);
  const r = await servico.gerar({ vagaId: "101", dealId: "deal-1" });
  assert.deepEqual(r.deslocamento, { origem: "nenhum", texto: null });
  assert.doesNotMatch(f.prompts[0], /info_conducoes|1h56/);
});
