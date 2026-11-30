import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { buildGateway, type Gateway } from "../src/app.js";
import { lerConfig } from "../src/config.js";

// Comportamento do gateway diante da sondagem do ChatGPT (sem corpo JSON-RPC) e de métodos que ele não implementa.
// Nenhuma dessas requisições chega ao monólito, então o teste não precisa de banco nem de certificados.

const HOST = "mcp.exemplo.test";
const URL_MCP = "/mcp/mcpinterno";
const TOKEN = "t".repeat(40);

let g: Gateway;
before(async () => {
  const cfg = lerConfig({
    NODE_ENV: "test", LOG_LEVEL: "silent",
    MCP_PUBLIC_URL: `https://${HOST}`, MONOLITO_ISSUER_URL: "https://painel.exemplo.test", MONOLITO_INTERNAL_URL: "http://127.0.0.1:9",
    MCP_GATEWAY_KEY_ID: "gw1", MCP_GATEWAY_SECRET: "s".repeat(40), MCP_GATEWAY_INSEGURO: "1",
  } as NodeJS.ProcessEnv);
  g = await buildGateway(cfg);
});
after(async () => { await g.app.close(); });

const post = (opcoes: { token?: boolean; tipo?: string; corpo?: string }) => g.app.inject({
  method: "POST", url: URL_MCP,
  headers: {
    host: HOST, accept: "application/json, text/event-stream",
    ...(opcoes.tipo ? { "content-type": opcoes.tipo } : {}),
    ...(opcoes.token ? { authorization: `Bearer ${TOKEN}` } : {}),
  },
  ...(opcoes.corpo !== undefined ? { payload: opcoes.corpo } : {}),
});

test("sondagem sem token e sem JSON-RPC válido recebe o desafio OAuth (401 + WWW-Authenticate), não 415/400", async () => {
  const casos: Array<[string, { tipo?: string; corpo?: string }]> = [
    ["sem corpo e sem Content-Type", {}],
    ["corpo vazio com application/json", { tipo: "application/json", corpo: "" }],
    ["text/plain", { tipo: "text/plain", corpo: "ping" }],
    ["outro tipo", { tipo: "application/octet-stream", corpo: "abc" }],
    ["JSON inválido", { tipo: "application/json", corpo: "{nao-e-json" }],
    ["JSON que não é JSON-RPC", { tipo: "application/json", corpo: JSON.stringify({ ola: 1 }) }],
    ["lote", { tipo: "application/json", corpo: JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "ping" }]) }],
  ];
  for (const [nome, c] of casos) {
    const r = await post(c);
    assert.equal(r.statusCode, 401, nome);
    assert.match(String(r.headers["www-authenticate"]), /^Bearer resource_metadata="https:\/\/mcp\.exemplo\.test\/\.well-known\/oauth-protected-resource\/mcp\/mcpinterno"$/, nome);
    assert.equal(r.json().error.code, "TOKEN_AUSENTE", nome);
  }
});

test("com token, corpo ausente ou inválido continua sendo erro de requisição (415/400)", async () => {
  assert.equal((await post({ token: true })).statusCode, 415);
  assert.equal((await post({ token: true, tipo: "text/plain", corpo: "x" })).statusCode, 415);
  assert.equal((await post({ token: true, tipo: "application/json", corpo: "" })).statusCode, 415);
  assert.equal((await post({ token: true, tipo: "application/json", corpo: "{x" })).statusCode, 400);
  assert.equal((await post({ token: true, tipo: "application/json", corpo: JSON.stringify([]) })).statusCode, 400);
});

test("método que o gateway não implementa (server/discover): erro JSON-RPC 'método não encontrado' com HTTP 200", async () => {
  const r = await post({ token: true, tipo: "application/json", corpo: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "server/discover" }) });
  assert.equal(r.statusCode, 200);
  assert.deepEqual({ id: r.json().id, code: r.json().error.code, jsonrpc: r.json().jsonrpc }, { id: 7, code: -32601, jsonrpc: "2.0" });
  const aviso = await post({ token: true, tipo: "application/json", corpo: JSON.stringify({ jsonrpc: "2.0", method: "algo/novo" }) });
  assert.equal(aviso.statusCode, 202, "sem id é notificação: aceita sem resposta");
});

test("método desconhecido sem token continua exigindo OAuth (a descoberta pública é só initialize/ping/tools/list)", async () => {
  const r = await post({ tipo: "application/json", corpo: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "server/discover" }) });
  assert.equal(r.statusCode, 401);
  assert.match(String(r.headers["www-authenticate"]), /resource_metadata=/);
});

test("GET e DELETE continuam 405 e o slug inválido continua 404", async () => {
  assert.equal((await g.app.inject({ method: "GET", url: URL_MCP, headers: { host: HOST } })).statusCode, 405);
  assert.equal((await g.app.inject({ method: "DELETE", url: URL_MCP, headers: { host: HOST } })).statusCode, 405);
  assert.equal((await g.app.inject({ method: "POST", url: "/mcp/Inválido", headers: { host: HOST, "content-type": "application/json" }, payload: "{}" })).statusCode, 404);
});
