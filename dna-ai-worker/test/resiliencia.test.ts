import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { aguardar, corpoBase, enviar, eventos, iterarEventos, subirOpenAIFalsa, subirWorker, texto, type OpenAIFalsa } from "./suporte.js";

describe("Resiliência", () => {
  let openai: OpenAIFalsa;
  before(async () => { openai = await subirOpenAIFalsa(); });
  after(async () => { await openai.fechar(); });

  it("cliente aborta → worker aborta o stream da OpenAI e libera a vaga", async () => {
    const w = await subirWorker({ OPENAI_API_URL: openai.url });
    try {
      const fechadasAntes = openai.fechadasPeloCliente;
      const ctrl = new AbortController();
      const res = await enviar(w.base, corpoBase({ modelo: "m-infinito" }), { signal: ctrl.signal });
      assert.equal(res.status, 200);
      const it = iterarEventos(res);
      for (;;) {
        const { value, done } = await it.next();
        assert.ok(!done, "stream terminou cedo");
        if (value.event === "texto") break;
      }
      assert.equal(w.worker.estado.limitador.ativos, 1);
      ctrl.abort();
      await it.return(undefined).catch(() => undefined);
      await aguardar(() => openai.fechadasPeloCliente > fechadasAntes);
      await aguardar(() => w.worker.estado.limitador.ativos === 0);
    } finally { await w.parar(); }
  });

  it("timeout de geração → erro TIMEOUT e a OpenAI é abortada", async () => {
    const w = await subirWorker({ OPENAI_API_URL: openai.url });
    try {
      const fechadasAntes = openai.fechadasPeloCliente;
      const corpo = corpoBase({ modelo: "m-infinito" });
      (corpo.limites as any).timeout_geracao_ms = 1000;
      const evs = await eventos(await enviar(w.base, corpo));
      assert.deepEqual(evs.at(-1), { event: "erro", data: { codigo: "TIMEOUT", mensagem: evs.at(-1)!.data.mensagem } });
      assert.equal(texto(evs), "Começando...");
      await aguardar(() => openai.fechadasPeloCliente > fechadasAntes);
    } finally { await w.parar(); }
  });

  it("concorrência cheia (sem fila) → 503 OCUPADO com retry-after", async () => {
    const w = await subirWorker({ OPENAI_API_URL: openai.url, DNA_AI_MAX_CONCORRENCIA: "1", DNA_AI_FILA_MAX: "0" });
    try {
      const ctrl = new AbortController();
      const a = await enviar(w.base, corpoBase({ modelo: "m-infinito" }), { signal: ctrl.signal });
      const it = iterarEventos(a);
      await it.next(); // inicio: a vaga já está ocupada
      const b = await enviar(w.base, corpoBase());
      assert.equal(b.status, 503);
      assert.equal(b.headers.get("retry-after"), "5");
      assert.equal((await b.json()).error.code, "OCUPADO");
      const ready = await (await fetch(`${w.base}/ready`)).json();
      assert.equal(ready.ativos, 1);
      assert.equal(ready.maxConcorrencia, 1);
      ctrl.abort();
      await it.return(undefined).catch(() => undefined);
      await aguardar(() => w.worker.estado.limitador.ativos === 0);
      const c = await enviar(w.base, corpoBase());
      assert.equal(c.status, 200);
      assert.equal(texto(await eventos(c)), "Olá, Ana!");
    } finally { await w.parar(); }
  });

  it("fila: a segunda requisição espera a vaga e é atendida", async () => {
    const w = await subirWorker({ OPENAI_API_URL: openai.url, DNA_AI_MAX_CONCORRENCIA: "1", DNA_AI_FILA_MAX: "1" });
    try {
      const ctrl = new AbortController();
      const a = await enviar(w.base, corpoBase({ modelo: "m-infinito" }), { signal: ctrl.signal });
      const it = iterarEventos(a);
      await it.next();
      const bPromessa = enviar(w.base, corpoBase());
      setTimeout(() => { ctrl.abort(); void it.return(undefined).catch(() => undefined); }, 300);
      const b = await bPromessa;
      assert.equal(b.status, 200);
      assert.equal(texto(await eventos(b)), "Olá, Ana!");
    } finally { await w.parar(); }
  });

  it("OpenAI 429 → repete e conclui", async () => {
    const w = await subirWorker({ OPENAI_API_URL: openai.url });
    try {
      const antes = openai.requisicoes.length;
      openai.falhar429 = 1;
      const evs = await eventos(await enviar(w.base, corpoBase()));
      assert.equal(texto(evs), "Olá, Ana!");
      assert.deepEqual(evs.at(-1)!.data, { motivo: "completo" });
      assert.equal(openai.requisicoes.length - antes, 2);
    } finally { openai.falhar429 = 0; await w.parar(); }
  });

  it("OpenAI 429 persistente → no máximo 2 retentativas e erro LIMITE_OPENAI", async () => {
    const w = await subirWorker({ OPENAI_API_URL: openai.url });
    try {
      const antes = openai.requisicoes.length;
      openai.falhar429 = 10;
      const evs = await eventos(await enviar(w.base, corpoBase()));
      assert.equal(evs.at(-1)!.event, "erro");
      assert.equal(evs.at(-1)!.data.codigo, "LIMITE_OPENAI");
      assert.equal(openai.requisicoes.length - antes, 3);
    } finally { openai.falhar429 = 0; await w.parar(); }
  });

  it("OpenAI fora do ar (conexão recusada) → erro OPENAI_INDISPONIVEL", async () => {
    const w = await subirWorker({ OPENAI_API_URL: "http://127.0.0.1:1/v1" });
    try {
      const evs = await eventos(await enviar(w.base, corpoBase()));
      assert.deepEqual(evs.map((e) => e.event), ["inicio", "erro"]);
      assert.equal(evs[1].data.codigo, "OPENAI_INDISPONIVEL");
    } finally { await w.parar(); }
  });
});
