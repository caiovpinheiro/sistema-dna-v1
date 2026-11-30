import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { corpoBase, enviar, eventos, subirOpenAIFalsa, subirWorker, texto, type OpenAIFalsa, type WorkerTeste } from "./suporte.js";

// PNG 1x1 válido (base64).
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("Imagens na pergunta", () => {
  let openai: OpenAIFalsa;
  let w: WorkerTeste;
  before(async () => {
    openai = await subirOpenAIFalsa();
    w = await subirWorker({ OPENAI_API_URL: openai.url });
  });
  after(async () => { await w.parar(); await openai.fechar(); });

  it("a pergunta com imagem vai como input_text + input_image (data URL); as demais seguem em texto", async () => {
    const corpo = corpoBase({
      historico: [
        { papel: "user", conteudo: "Primeira pergunta" },
        { papel: "assistant", conteudo: "Resposta" },
        { papel: "user", conteudo: "O que tem nesta imagem?", imagens: [{ mime: "image/png", base64: PNG }] },
      ],
    });
    const r = await enviar(w.base, corpo);
    assert.equal(r.status, 200);
    assert.equal(texto(await eventos(r)), "Olá, Ana!");
    const input = openai.requisicoes.at(-1)!.corpo.input;
    assert.equal(input[0].content, "Primeira pergunta");
    assert.deepEqual(input[2].content, [
      { type: "input_text", text: "O que tem nesta imagem?" },
      { type: "input_image", image_url: `data:image/png;base64,${PNG}`, detail: "auto" },
    ]);
  });

  it("tipo de imagem fora da lista ou base64 inválido é recusado (400)", async () => {
    const tipo = await enviar(w.base, corpoBase({ historico: [{ papel: "user", conteudo: "x", imagens: [{ mime: "image/svg+xml", base64: PNG }] }] }));
    assert.equal(tipo.status, 400);
    const ruim = await enviar(w.base, corpoBase({ historico: [{ papel: "user", conteudo: "x", imagens: [{ mime: "image/png", base64: "não é base64!!" }] }] }));
    assert.equal(ruim.status, 400);
  });
});
