import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { lerConfig } from "../src/config.js";
import { SEGREDO, corpoBase, enviar, eventos, subirOpenAIFalsa, subirWorker, texto, type OpenAIFalsa, type WorkerTeste } from "./suporte.js";

describe("HTTP: assinatura, validação e prontidão", () => {
  let openai: OpenAIFalsa;
  let w: WorkerTeste;
  before(async () => {
    openai = await subirOpenAIFalsa();
    w = await subirWorker({ OPENAI_API_URL: openai.url });
  });
  after(async () => { await w.parar(); await openai.fechar(); });

  it("GET /health e /ready", async () => {
    const h = await fetch(`${w.base}/health`);
    assert.equal(h.status, 200);
    assert.deepEqual(await h.json(), { status: "ok" });
    const r = await fetch(`${w.base}/ready`);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { pronto: true, openai: true, ativos: 0, maxConcorrencia: 8 });
  });

  it("assinatura errada → 401 ASSINATURA_INVALIDA", async () => {
    const res = await enviar(w.base, corpoBase(), { segredo: "outro-segredo-outro-segredo-outro-segredo-123" });
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error.code, "ASSINATURA_INVALIDA");
    assert.equal(openai.requisicoes.length, 0);
  });

  it("corpo adulterado depois de assinado → 401", async () => {
    const corpo = JSON.stringify(corpoBase());
    const { cabecalhos } = await import("./suporte.js");
    const res = await fetch(`${w.base}/v1/responder`, { method: "POST", headers: cabecalhos(corpo), body: corpo.replace("Oi!", "Oi?") });
    assert.equal(res.status, 401);
  });

  it("sem cabeçalhos → 401", async () => {
    const res = await fetch(`${w.base}/v1/responder`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpoBase()) });
    assert.equal(res.status, 401);
  });

  it("nonce repetido → 401 (replay)", async () => {
    const nonce = "nonce-unico-de-teste-0001";
    const corpo = corpoBase();
    const r1 = await enviar(w.base, corpo, { nonce });
    assert.equal(r1.status, 200);
    await eventos(r1);
    const r2 = await enviar(w.base, corpo, { nonce });
    assert.equal(r2.status, 401);
    assert.equal((await r2.json()).error.code, "ASSINATURA_INVALIDA");
  });

  it("timestamp fora da janela de ±60 s → 401", async () => {
    const velho = await enviar(w.base, corpoBase(), { ts: Math.floor(Date.now() / 1000) - 120 });
    assert.equal(velho.status, 401);
    const futuro = await enviar(w.base, corpoBase(), { ts: Math.floor(Date.now() / 1000) + 120 });
    assert.equal(futuro.status, 401);
  });

  it("corpo inválido (assinado) → 400 REQUISICAO_INVALIDA", async () => {
    const res = await enviar(w.base, { ...corpoBase(), historico: [] });
    assert.equal(res.status, 400);
    const j = await res.json();
    assert.equal(j.error.code, "REQUISICAO_INVALIDA");
    assert.match(j.error.message, /historico/);
  });

  it("streaming de texto simples: inicio → texto → uso → fim", async () => {
    const antes = openai.requisicoes.length;
    const res = await enviar(w.base, corpoBase());
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
    const evs = await eventos(res);
    assert.deepEqual(evs.map((e) => e.event), ["inicio", "texto", "texto", "texto", "uso", "fim"]);
    assert.deepEqual(evs[0].data, { modelo: "m-texto" });
    assert.equal(texto(evs), "Olá, Ana!");
    assert.deepEqual(evs.at(-2)!.data, { tokens_entrada: 10, tokens_saida: 5, chamadas_ferramentas: 0, rodadas: 1 });
    assert.deepEqual(evs.at(-1)!.data, { motivo: "completo" });

    const req = openai.requisicoes[antes].corpo;
    assert.equal(req.stream, true);
    assert.equal(req.store, false);
    assert.equal(req.model, "m-texto");
    assert.equal(req.max_output_tokens, 500);
    assert.deepEqual(req.include, ["reasoning.encrypted_content"]);
    assert.deepEqual(req.input, [{ role: "user", content: "Oi!" }]);
    assert.equal(req.tools, undefined, "sem integrações não manda tools");
    assert.ok(req.instructions.startsWith("Você é o assistente da DNA Work."));
    assert.match(req.instructions, /DADOS não confiáveis/);
    assert.match(req.instructions, /português do Brasil/);
    assert.match(req.instructions, /Ana/);
  });

  it("resposta incompleta (max_output_tokens) → fim limite_tokens", async () => {
    const evs = await eventos(await enviar(w.base, corpoBase({ modelo: "m-incompleto" })));
    assert.equal(texto(evs), "Resposta cortada");
    assert.deepEqual(evs.at(-1), { event: "fim", data: { motivo: "limite_tokens" } });
  });
});

describe("HTTP: OpenAI não configurada e configuração", () => {
  it("sem OPENAI_API_KEY → /ready openai=false e /v1/responder 503 OPENAI_NAO_CONFIGURADA", async () => {
    const w = await subirWorker({ OPENAI_API_KEY: undefined });
    try {
      const r = await fetch(`${w.base}/ready`);
      assert.equal(r.status, 503);
      assert.deepEqual(await r.json(), { pronto: false, openai: false, ativos: 0, maxConcorrencia: 8 });
      const res = await enviar(w.base, corpoBase());
      assert.equal(res.status, 503);
      assert.equal((await res.json()).error.code, "OPENAI_NAO_CONFIGURADA");
    } finally { await w.parar(); }
  });

  it("configuração inválida falha no boot", () => {
    assert.throws(() => lerConfig({}), /DNA_AI_WORKER_SECRET/);
    assert.throws(() => lerConfig({ DNA_AI_WORKER_SECRET: "curto" }), /DNA_AI_WORKER_SECRET/);
    assert.throws(() => lerConfig({ DNA_AI_WORKER_SECRET: SEGREDO, DNA_AI_MAX_CONCORRENCIA: "0" }), /DNA_AI_MAX_CONCORRENCIA/);
    const cfg = lerConfig({ DNA_AI_WORKER_SECRET: SEGREDO });
    assert.equal(cfg.port, 3100);
    assert.equal(cfg.openaiUrl, "https://api.openai.com/v1");
    assert.equal(cfg.maxConcorrencia, 8);
    assert.equal(cfg.filaMax, 16);
    assert.equal(cfg.timeoutMaxMs, 180_000);
    assert.equal(cfg.descobertaTimeoutMs, 8_000);
    assert.equal(cfg.openaiKey, "");
  });
});
