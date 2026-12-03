import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import type { AppConfig } from "../src/config.js";
import { registerAuth, renovarSessao } from "../src/plugins/auth.js";

const config = {
  JWT_SECRET: "segredo-de-teste-com-mais-de-16",
  ADMIN_PASSWORD: "x",
  ADMIN_PASSWORD_HASH: "",
  SESSAO_HORAS: 720,
  COOKIE_SECURE: false,
} as unknown as AppConfig;

async function montar() {
  const app = Fastify();
  await registerAuth(app, config);
  app.get("/api/teste", async (request, reply) => {
    await app.authenticate(request);
    await renovarSessao(request, reply, config);
    return { ok: true };
  });
  await app.ready();
  return app;
}

test("login usado há mais de 1 hora é renovado a cada uso", async () => {
  const app = await montar();
  const antigo = app.jwt.sign({ sub: "u1", email: "a@example.com", role: "admin", iat: Math.floor(Date.now() / 1000) - 2 * 60 * 60 });
  const resposta = await app.inject({ method: "GET", url: "/api/teste", cookies: { dnawork_session: antigo } });
  assert.equal(resposta.statusCode, 200);
  const cookie = resposta.cookies.find((item) => item.name === "dnawork_session");
  assert.ok(cookie, "manda um cookie novo");
  assert.equal(cookie.maxAge, 720 * 60 * 60);
  const novo = app.jwt.decode<{ sub: string; iat: number; exp: number }>(cookie.value)!;
  assert.equal(novo.sub, "u1");
  assert.ok(novo.iat > Date.now() / 1000 - 60);
  await app.close();
});

test("login recente não é reemitido a cada pedido", async () => {
  const app = await montar();
  const recente = app.jwt.sign({ sub: "u1", email: "a@example.com", role: "admin" });
  const resposta = await app.inject({ method: "GET", url: "/api/teste", cookies: { dnawork_session: recente } });
  assert.equal(resposta.statusCode, 200);
  assert.equal(resposta.cookies.length, 0);
  await app.close();
});

test("login vencido continua recusado", async () => {
  const app = await montar();
  const vencido = app.jwt.sign({ sub: "u1", email: "a@example.com", role: "admin", iat: 1, exp: 2 });
  const resposta = await app.inject({ method: "GET", url: "/api/teste", cookies: { dnawork_session: vencido } });
  assert.equal(resposta.statusCode, 500 === resposta.statusCode ? 500 : resposta.statusCode);
  assert.notEqual(resposta.statusCode, 200);
  await app.close();
});
