import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { TOKEN_MCP, corpoBase, enviar, eventos, portaLivre, subirMcpFalso, subirOpenAIFalsa, subirWorker, texto, type McpFalso, type OpenAIFalsa, type WorkerTeste } from "./suporte.js";

const integracao = (url: string, extra: Record<string, unknown> = {}) => ({
  id: randomUUID(), nome: "DNA Work (interno)", prefixo: "dna", url, autenticacao: { tipo: "bearer", token: TOKEN_MCP }, ...extra,
});

describe("Ferramentas MCP", () => {
  let openai: OpenAIFalsa;
  let mcp: McpFalso;
  let w: WorkerTeste;
  before(async () => {
    openai = await subirOpenAIFalsa();
    mcp = await subirMcpFalso();
    w = await subirWorker({ OPENAI_API_URL: openai.url, DNA_AI_DESCOBERTA_TIMEOUT_MS: "3000" });
  });
  after(async () => { await w.parar(); await mcp.fechar(); await openai.fechar(); });

  it("ida e volta de ferramenta: nomes com prefixo, eventos ferramenta e itens preservados", async () => {
    const antes = openai.requisicoes.length;
    const chamadasAntes = mcp.chamadas.length;
    const integ = integracao(mcp.url);
    const evs = await eventos(await enviar(w.base, corpoBase({ modelo: "m-ferramenta", integracoes: [integ] })));
    const tipos = evs.map((e) => e.event);
    assert.deepEqual(tipos, ["inicio", "ferramenta", "ferramenta", "texto", "texto", "uso", "fim"]);
    assert.deepEqual(evs[1].data, { id: "call_1", integracao: integ.id, nome: "buscar_vagas", estado: "executando" });
    assert.equal(evs[2].data.estado, "ok");
    assert.equal(evs[2].data.nome, "buscar_vagas");
    assert.equal(typeof evs[2].data.duracao_ms, "number");
    assert.equal(texto(evs), "Encontrei 2 vagas.");
    assert.deepEqual(evs.at(-2)!.data, { tokens_entrada: 50, tokens_saida: 15, chamadas_ferramentas: 1, rodadas: 2 });
    assert.deepEqual(evs.at(-1)!.data, { motivo: "completo" });

    // O MCP recebeu a chamada com o nome original e os argumentos.
    assert.deepEqual(mcp.chamadas.slice(chamadasAntes), [{ nome: "buscar_vagas", args: { termo: "dev" } }]);

    // Primeira requisição: ferramentas convertidas.
    const r1 = openai.requisicoes[antes].corpo;
    const nomes = r1.tools.map((t: any) => t.name).sort();
    assert.deepEqual(nomes, ["dna__buscar_conhecimento", "dna__buscar_vagas"]);
    const vagas = r1.tools.find((t: any) => t.name === "dna__buscar_vagas");
    assert.equal(vagas.type, "function");
    assert.equal(vagas.strict, false);
    assert.equal(vagas.description, "Busca vagas abertas.");
    assert.equal(vagas.parameters.type, "object");
    assert.deepEqual(vagas.parameters.properties.termo, { type: "string" }, "pattern removido");
    assert.equal(r1.parallel_tool_calls, true);

    // Segunda requisição: histórico + todos os itens da saída anterior + function_call_output.
    const r2 = openai.requisicoes[antes + 1].corpo;
    assert.deepEqual(r2.input[0], { role: "user", content: "Oi!" });
    assert.equal(r2.input[1].type, "reasoning");
    assert.equal(r2.input[1].encrypted_content, "conteudo-criptografado");
    assert.equal(r2.input[2].type, "function_call");
    assert.equal(r2.input[2].call_id, "call_1");
    assert.deepEqual(r2.input[3], { type: "function_call_output", call_id: "call_1", output: "2 vagas para dev" });
  });

  it("integração indisponível (porta fechada) → evento integracao; a conversa segue com a outra", async () => {
    const porta = await portaLivre();
    const ruim = integracao(`http://127.0.0.1:${porta}/mcp`, { nome: "Bwipo", prefixo: "bwipo" });
    const boa = integracao(mcp.url);
    const antes = openai.requisicoes.length;
    const evs = await eventos(await enviar(w.base, corpoBase({ modelo: "m-ferramenta", integracoes: [ruim, boa] })));
    const ind = evs.find((e) => e.event === "integracao");
    assert.ok(ind, "esperava evento integracao");
    assert.equal(ind.data.id, ruim.id);
    assert.equal(ind.data.nome, "Bwipo");
    assert.equal(ind.data.estado, "indisponivel");
    assert.equal(typeof ind.data.mensagem, "string");
    assert.equal(evs.filter((e) => e.event === "ferramenta" && e.data.estado === "ok").length, 1);
    assert.deepEqual(evs.at(-1)!.data, { motivo: "completo" });
    const r1 = openai.requisicoes[antes].corpo;
    assert.ok(r1.tools.every((t: any) => t.name.startsWith("dna__")));
    assert.match(r1.instructions, /Integrações indisponíveis nesta conversa.*Bwipo/);
  });

  it("token errado → integracao indisponível (401 do MCP)", async () => {
    const integ = integracao(mcp.url, { autenticacao: { tipo: "bearer", token: "token-errado-0123456789" } });
    const evs = await eventos(await enviar(w.base, corpoBase({ integracoes: [integ] })));
    const ind = evs.find((e) => e.event === "integracao");
    assert.equal(ind?.data.estado, "indisponivel");
    assert.match(ind?.data.mensagem, /negado/i);
    assert.deepEqual(evs.at(-1)!.data, { motivo: "completo" });
  });

  it("autenticação 'ambiente' lê DNA_AI_MCP_* e recusa outros nomes", async () => {
    process.env.DNA_AI_MCP_TESTE_TOKEN = TOKEN_MCP;
    process.env.OUTRA_VARIAVEL_TOKEN = TOKEN_MCP;
    try {
      const ok = integracao(mcp.url, { prefixo: "amb", autenticacao: { tipo: "ambiente", variavel: "DNA_AI_MCP_TESTE_TOKEN" } });
      const proibida = integracao(mcp.url, { nome: "Proibida", prefixo: "x1", autenticacao: { tipo: "ambiente", variavel: "OUTRA_VARIAVEL_TOKEN" } });
      const segredo = integracao(mcp.url, { nome: "Segredo", prefixo: "x2", autenticacao: { tipo: "ambiente", variavel: "OPENAI_API_KEY" } });
      const minuscula = integracao(mcp.url, { nome: "Minúscula", prefixo: "x3", autenticacao: { tipo: "ambiente", variavel: "DNA_AI_MCP_teste" } });
      const ausente = integracao(mcp.url, { nome: "Ausente", prefixo: "x4", autenticacao: { tipo: "ambiente", variavel: "DNA_AI_MCP_NAO_EXISTE" } });
      const antes = openai.requisicoes.length;
      const recusasAntes = mcp.recusas401;
      const evs = await eventos(await enviar(w.base, corpoBase({ modelo: "m-ferramenta", integracoes: [ok, proibida, segredo, minuscula, ausente] })));
      const indisponiveis = evs.filter((e) => e.event === "integracao").map((e) => e.data.nome).sort();
      assert.deepEqual(indisponiveis, ["Ausente", "Minúscula", "Proibida", "Segredo"]);
      // Recusadas antes de qualquer conexão (a credencial nem foi enviada).
      assert.equal(mcp.recusas401, recusasAntes);
      const r1 = openai.requisicoes[antes].corpo;
      assert.deepEqual(r1.tools.map((t: any) => t.name).sort(), ["amb__buscar_conhecimento", "amb__buscar_vagas"]);
      assert.equal(evs.filter((e) => e.event === "ferramenta" && e.data.estado === "ok").length, 1);
      assert.deepEqual(evs.at(-1)!.data, { motivo: "completo" });
    } finally {
      delete process.env.DNA_AI_MCP_TESTE_TOKEN;
      delete process.env.OUTRA_VARIAVEL_TOKEN;
    }
  });

  it("limite de chamadas de ferramentas: recusa excedentes com LIMITE e força resposta final", async () => {
    const antes = openai.requisicoes.length;
    const chamadasAntes = mcp.chamadas.length;
    const corpo = corpoBase({ modelo: "m-limite", integracoes: [integracao(mcp.url)] });
    (corpo.limites as any).max_chamadas_ferramentas = 3;
    const evs = await eventos(await enviar(w.base, corpo));
    assert.equal(mcp.chamadas.length - chamadasAntes, 3, "só 3 chamadas chegam ao MCP");
    const limite = evs.filter((e) => e.event === "ferramenta" && e.data.erro === "LIMITE");
    assert.equal(limite.length, 1);
    assert.equal(evs.filter((e) => e.event === "ferramenta" && e.data.estado === "ok").length, 3);
    assert.equal(texto(evs), "Resumo final.");
    assert.deepEqual(evs.at(-1)!.data, { motivo: "limite_ferramentas" });
    const uso = evs.filter((e) => e.event === "uso").at(-1)!.data;
    assert.equal(uso.chamadas_ferramentas, 3);
    assert.equal(uso.rodadas, 3);
    const reqs = openai.requisicoes.slice(antes).map((r) => r.corpo);
    assert.equal(reqs.length, 3);
    assert.equal(reqs[2].tool_choice, "none");
    // Toda function_call tem function_call_output (inclusive a recusada).
    const ultimo = reqs[2].input;
    const ids = ultimo.filter((i: any) => i.type === "function_call").map((i: any) => i.call_id).sort();
    const saidas = ultimo.filter((i: any) => i.type === "function_call_output").map((i: any) => i.call_id).sort();
    assert.deepEqual(saidas, ids);
    assert.ok(ultimo.some((i: any) => i.type === "function_call_output" && /"erro":"LIMITE"/.test(i.output)));
  });

  it("limite de rodadas → última chamada com tool_choice none e fim limite_rodadas", async () => {
    const antes = openai.requisicoes.length;
    const corpo = corpoBase({ modelo: "m-limite", integracoes: [integracao(mcp.url)] });
    (corpo.limites as any).max_rodadas = 1;
    const evs = await eventos(await enviar(w.base, corpo));
    assert.deepEqual(evs.at(-1)!.data, { motivo: "limite_rodadas" });
    const reqs = openai.requisicoes.slice(antes).map((r) => r.corpo);
    assert.equal(reqs.length, 2);
    assert.equal(reqs[1].tool_choice, "none");
  });

  it("include rejeitado pela API → repete sem include e lembra disso", async () => {
    const w2 = await subirWorker({ OPENAI_API_URL: openai.url });
    try {
      const antes = openai.requisicoes.length;
      const evs = await eventos(await enviar(w2.base, corpoBase({ modelo: "m-include" })));
      assert.equal(texto(evs), "Sem include.");
      const reqs = openai.requisicoes.slice(antes).map((r) => r.corpo);
      assert.equal(reqs.length, 2);
      assert.ok(reqs[0].include);
      assert.equal(reqs[1].include, undefined);
      await eventos(await enviar(w2.base, corpoBase({ modelo: "m-include" })));
      assert.equal(openai.requisicoes.length - antes, 3, "a segunda geração já vai sem include");
    } finally { await w2.parar(); }
  });
});
