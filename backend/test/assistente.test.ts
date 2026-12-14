import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test, { after, before } from "node:test";
import {
  criarAmbiente, criarIntegracao, criarUsuario, loginBootstrap, requisicaoInterna, type Ambiente, type UsuarioTeste,
} from "./mcp-suporte.js";

// DNA AI no monólito: permissões, isolamento, limites, orçamento, histórico, SSE e o token MCP do próprio usuário.
// O worker é um servidor falso que confere a assinatura do contrato (docs/dna-ai/contrato.md) e simula o stream.

const SEGREDO = "segredo-do-worker-de-teste-0123456789-abcdef";
type Modo = "texto" | "lento" | "ocupado" | "integracao_falha" | "erro_timeout";
let modo: Modo = "texto";
const recebidos: Array<{ corpo: any; assinaturaOk: boolean; statusToken: number | null }> = [];
let fechouConexao = false;

let amb: Ambiente;
let base: string;
let worker: http.Server;
let workerUrl: string;
let ana: UsuarioTeste; // vinculada ao MCP interno e com a página "assistente"
let bia: UsuarioTeste; // com a página, sem vínculo no MCP
let caio: UsuarioTeste; // sem a página
let admin: string;

function assinaturaConfere(headers: http.IncomingHttpHeaders, corpo: string) {
  const ts = String(headers["x-dna-ai-timestamp"] ?? "");
  const nonce = String(headers["x-dna-ai-nonce"] ?? "");
  const hash = createHash("sha256").update(corpo).digest("hex");
  const esperado = createHmac("sha256", SEGREDO).update(`v1\n${ts}\n${nonce}\n${hash}`).digest("base64url");
  return esperado === headers["x-dna-ai-signature"] && Math.abs(Date.now() / 1000 - Number(ts)) < 60 && /^[A-Za-z0-9_-]{16,64}$/.test(nonce);
}

const sse = (res: http.ServerResponse, evento: string, dados: unknown) => res.write(`event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`);

before(async () => {
  worker = http.createServer((req, res) => {
    let corpo = "";
    req.on("data", (c) => { corpo += c; });
    req.on("end", async () => {
      const json = JSON.parse(corpo || "{}");
      const registro = { corpo: json, assinaturaOk: assinaturaConfere(req.headers, corpo), statusToken: null as number | null };
      recebidos.push(registro);
      if (!registro.assinaturaOk) { res.writeHead(401, { "content-type": "application/json" }); res.end('{"error":{"code":"ASSINATURA_INVALIDA"}}'); return; }
      if (modo === "ocupado") { res.writeHead(503, { "content-type": "application/json", "retry-after": "3" }); res.end('{"error":{"code":"OCUPADO"}}'); return; }
      // Usa o token recebido na API interna REAL do MCP (como o gateway faria): prova identidade e permissões.
      const interna = json.integracoes?.find((i: any) => i.autenticacao?.tipo === "bearer");
      if (interna) registro.statusToken = (await requisicaoInterna(amb, { slug: "recrutamento", operacao: "autenticar", token: interna.autenticacao.token })).statusCode;
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.on("close", () => { if (!res.writableFinished) fechouConexao = true; });
      sse(res, "inicio", { modelo: json.modelo });
      if (modo === "integracao_falha") sse(res, "integracao", { id: json.integracoes?.[0]?.id ?? "x", nome: "Bwipo", estado: "indisponivel", mensagem: "conexão recusada" });
      sse(res, "ferramenta", { id: "c1", integracao: interna?.id ?? "", nome: "buscar_vagas", estado: "executando" });
      sse(res, "ferramenta", { id: "c1", integracao: interna?.id ?? "", nome: "buscar_vagas", estado: "ok", duracao_ms: 12 });
      if (modo === "erro_timeout") {
        sse(res, "erro", { codigo: "TIMEOUT", mensagem: "A resposta demorou mais que o permitido e foi interrompida." });
        res.end();
        return;
      }
      if (modo === "lento") {
        sse(res, "texto", { delta: "Parte " });
        const t = setInterval(() => sse(res, "texto", { delta: "mais " }), 50);
        res.on("close", () => clearInterval(t));
        return;
      }
      sse(res, "texto", { delta: "Olá, " });
      sse(res, "texto", { delta: `${json.usuario.primeiro_nome}!` });
      sse(res, "uso", { tokens_entrada: 1000, tokens_saida: 500, chamadas_ferramentas: 1, rodadas: 2 });
      sse(res, "fim", { motivo: "completo" });
      res.end();
    });
  });
  await new Promise<void>((ok) => worker.listen(0, "127.0.0.1", ok));
  workerUrl = `http://127.0.0.1:${(worker.address() as AddressInfo).port}`;

  amb = await criarAmbiente({ DNA_AI_ENABLED: "1", DNA_AI_WORKER_URL: workerUrl, DNA_AI_WORKER_SECRET: SEGREDO, DNA_AI_TIMEOUT_MS: "20000" });
  await amb.app.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(amb.app.server.address() as AddressInfo).port}`;
  ana = await criarUsuario(amb, "Ana", ["assistente", "vagas"]);
  bia = await criarUsuario(amb, "Bia", ["assistente"]);
  caio = await criarUsuario(amb, "Caio", ["vagas"]);
  await criarIntegracao(amb, "recrutamento", { usuarios: [{ id: ana.id }] });
  admin = await loginBootstrap(amb);
  const r = await chamar(admin, "POST", "/api/v1/configuracoes/assistente/integracoes", {
    nome: "DNA Work", tipo: "interno", slug_interno: "recrutamento", autenticacao: "token_usuario", prefixo: "dna", ativa: true,
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
});
after(async () => {
  await amb?.fechar();
  await new Promise((ok) => worker?.close(ok));
});

async function chamar(cookie: string, metodo: string, caminho: string, corpo?: unknown) {
  const r = await fetch(`${base}${caminho}`, {
    method: metodo, headers: { cookie, origin: base, ...(corpo !== undefined ? { "content-type": "application/json" } : {}) },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  const texto = await r.text();
  let json: any = null;
  try { json = JSON.parse(texto); } catch { /* SSE */ }
  return { status: r.status, json, texto, tipo: r.headers.get("content-type") ?? "" };
}

function eventos(texto: string) {
  return texto.split(/\n\n/).filter(Boolean).map((b) => {
    const evento = /^event: (.+)$/m.exec(b)?.[1] ?? "";
    const dados = /^data: (.+)$/m.exec(b)?.[1];
    return { evento, dados: dados ? JSON.parse(dados) : null };
  });
}

const enviar = (cookie: string, conversa: string, conteudo: string, clienteId = randomUUID()) =>
  chamar(cookie, "POST", `/api/v1/assistente/conversas/${conversa}/mensagens`, { conteudo, cliente_id: clienteId });

test("permissões: sem a página 'assistente' é 403; com a página entra; /auth/me informa o recurso", async () => {
  assert.equal((await chamar(caio.cookie, "GET", "/api/v1/assistente/estado")).status, 403);
  const estado = await chamar(ana.cookie, "GET", "/api/v1/assistente/estado");
  assert.equal(estado.status, 200);
  assert.equal(estado.json.data.habilitado, true);
  assert.ok(estado.json.data.sugestoes.includes("Quais vagas temos disponíveis?"));
  const me = await chamar(ana.cookie, "GET", "/api/v1/auth/me");
  assert.equal(me.json.data.recursos.dna_ai, true);
  // A administração é só do administrador.
  assert.equal((await chamar(ana.cookie, "GET", "/api/v1/configuracoes/assistente")).status, 403);
});

test("conversa completa: SSE, gravação, assinatura do contrato, token MCP do próprio usuário (válido durante, revogado depois)", async () => {
  modo = "texto";
  const conversa = (await chamar(ana.cookie, "POST", "/api/v1/assistente/conversas", {})).json.data;
  const r = await enviar(ana.cookie, conversa.id, "Quais vagas temos disponíveis?");
  assert.equal(r.status, 200, r.texto);
  assert.match(r.tipo, /text\/event-stream/);
  const ev = eventos(r.texto);
  assert.deepEqual(ev.map((e) => e.evento), ["mensagem_usuario", "inicio", "ferramenta", "ferramenta", "texto", "texto", "fim"]);
  assert.equal(ev.filter((e) => e.evento === "texto").map((e) => e.dados.delta).join(""), "Olá, Ana!");
  assert.equal(ev[2].dados.rotulo, "Consultando buscar vagas");
  const fim = ev[ev.length - 1].dados;
  assert.equal(fim.estado, "completa");
  assert.equal(fim.titulo, "Quais vagas temos disponíveis?");

  const pedido = recebidos[recebidos.length - 1];
  assert.equal(pedido.assinaturaOk, true);
  assert.deepEqual(pedido.corpo.usuario, { id: ana.id, primeiro_nome: "Ana" }, "sem e-mail nem dados extras");
  assert.equal(pedido.corpo.historico.at(-1).conteudo, "Quais vagas temos disponíveis?");
  assert.equal(pedido.corpo.integracoes.length, 1);
  assert.equal(pedido.corpo.integracoes[0].prefixo, "dna");
  assert.equal(pedido.statusToken, 200, "o MCP interno aceita o token emitido para a Ana");
  // Depois da resposta o token é revogado.
  const tokenUsado = pedido.corpo.integracoes[0].autenticacao.token;
  assert.equal((await requisicaoInterna(amb, { slug: "recrutamento", operacao: "autenticar", token: tokenUsado })).statusCode, 401);

  // Histórico persistido (sobrevive a recarregar a página) e auditoria da ferramenta.
  const msgs = await chamar(ana.cookie, "GET", `/api/v1/assistente/conversas/${conversa.id}/mensagens`);
  assert.deepEqual(msgs.json.data.itens.map((m: any) => [m.papel, m.estado]), [["user", "completa"], ["assistant", "completa"]]);
  assert.equal(msgs.json.data.itens[1].conteudo, "Olá, Ana!");
  assert.deepEqual(msgs.json.data.itens[1].ferramentas, [{ nome: "buscar_vagas", integracao: "DNA Work", estado: "ok" }]);
  const exec = await amb.db.query("SELECT ferramenta, resultado, id_usuario::text AS u FROM dna_work.ai_execucao_ferramenta");
  assert.deepEqual(exec.rows.map((x) => [x.ferramenta, x.resultado, x.u]), [["buscar_vagas", "ok", ana.id]]);
  const uso = await amb.db.query("SELECT tokens_entrada, tokens_saida FROM dna_work.ai_mensagem WHERE papel = 'assistant'");
  assert.deepEqual([uso.rows[0].tokens_entrada, uso.rows[0].tokens_saida], [1000, 500]);

  // Continuidade: a próxima pergunta leva o histórico desta conversa.
  await enviar(ana.cookie, conversa.id, "E de estágio?");
  assert.deepEqual(recebidos.at(-1)!.corpo.historico.map((h: any) => h.papel), ["user", "assistant", "user"]);
  // Envio repetido (mesmo cliente_id) não grava de novo.
  const id = randomUUID();
  assert.equal((await enviar(ana.cookie, conversa.id, "Repetida", id)).status, 200);
  assert.equal((await enviar(ana.cookie, conversa.id, "Repetida", id)).status, 409);
});

test("isolamento: outro usuário não lista, não lê, não renomeia, não apaga, não dá feedback e não envia na conversa alheia", async () => {
  modo = "texto";
  const conversa = (await chamar(ana.cookie, "POST", "/api/v1/assistente/conversas", { titulo: "Privada" })).json.data;
  await enviar(ana.cookie, conversa.id, "Oi");
  const msgs = await chamar(ana.cookie, "GET", `/api/v1/assistente/conversas/${conversa.id}/mensagens`);
  const resposta = msgs.json.data.itens.find((m: any) => m.papel === "assistant");
  assert.ok(!(await chamar(bia.cookie, "GET", "/api/v1/assistente/conversas")).json.data.itens.some((c: any) => c.id === conversa.id));
  assert.equal((await chamar(bia.cookie, "GET", `/api/v1/assistente/conversas/${conversa.id}/mensagens`)).status, 404);
  assert.equal((await chamar(bia.cookie, "PATCH", `/api/v1/assistente/conversas/${conversa.id}`, { titulo: "x" })).status, 404);
  assert.equal((await chamar(bia.cookie, "DELETE", `/api/v1/assistente/conversas/${conversa.id}`)).status, 404);
  assert.equal((await chamar(bia.cookie, "POST", `/api/v1/assistente/mensagens/${resposta.id}/feedback`, { valor: -1 })).status, 404);
  assert.equal((await enviar(bia.cookie, conversa.id, "invadir")).status, 404);
  // A dona consegue tudo isso.
  assert.equal((await chamar(ana.cookie, "POST", `/api/v1/assistente/mensagens/${resposta.id}/feedback`, { valor: 1 })).status, 200);
  assert.equal((await chamar(ana.cookie, "PATCH", `/api/v1/assistente/conversas/${conversa.id}`, { titulo: "Renomeada" })).json.data.titulo, "Renomeada");
  assert.equal((await chamar(ana.cookie, "DELETE", `/api/v1/assistente/conversas/${conversa.id}`)).status, 200);
});

test("usuário sem vínculo no MCP interno: não recebe token, recebe aviso, e o assistente segue respondendo", async () => {
  modo = "texto";
  const conversa = (await chamar(bia.cookie, "POST", "/api/v1/assistente/conversas", {})).json.data;
  const r = await enviar(bia.cookie, conversa.id, "Quais vagas?");
  assert.equal(r.status, 200);
  const ev = eventos(r.texto);
  assert.ok(ev.some((e) => e.evento === "aviso" && /não está liberado/.test(e.dados.mensagem)));
  assert.equal(recebidos.at(-1)!.corpo.integracoes.length, 0, "nenhum token emitido para quem não tem vínculo");
  assert.equal(ev.at(-1)!.dados.estado, "completa");
});

test("integração indisponível vira aviso e fica registrada; regenerar troca a última resposta", async () => {
  modo = "integracao_falha";
  const conversa = (await chamar(ana.cookie, "POST", "/api/v1/assistente/conversas", {})).json.data;
  const r = await enviar(ana.cookie, conversa.id, "Cruze CRM e vagas");
  assert.ok(eventos(r.texto).some((e) => e.evento === "aviso" && /indisponível/.test(e.dados.mensagem)));
  const integ = await amb.db.query("SELECT ultimo_erro FROM dna_work.ai_integracao WHERE prefixo = 'dna'");
  assert.equal(integ.rows[0].ultimo_erro, "conexão recusada");
  modo = "texto";
  const antes = (await chamar(ana.cookie, "GET", `/api/v1/assistente/conversas/${conversa.id}/mensagens`)).json.data.itens;
  const regen = await chamar(ana.cookie, "POST", `/api/v1/assistente/conversas/${conversa.id}/regenerar`, { cliente_id: randomUUID() });
  assert.equal(regen.status, 200, regen.texto);
  const depois = (await chamar(ana.cookie, "GET", `/api/v1/assistente/conversas/${conversa.id}/mensagens`)).json.data.itens;
  assert.equal(depois.length, antes.length);
  assert.notEqual(depois.at(-1).id, antes.at(-1).id);
});

test("resposta com erro: ao reabrir mostra o motivo e \"Gerar de novo\" refaz a resposta", async () => {
  modo = "erro_timeout";
  const conversa = (await chamar(ana.cookie, "POST", "/api/v1/assistente/conversas", {})).json.data;
  const r = await enviar(ana.cookie, conversa.id, "Vagas abertas da padaria, com horário");
  assert.ok(eventos(r.texto).some((e) => e.evento === "erro"));
  const comErro = (await chamar(ana.cookie, "GET", `/api/v1/assistente/conversas/${conversa.id}/mensagens`)).json.data.itens;
  assert.equal(comErro.at(-1).estado, "erro");
  assert.match(comErro.at(-1).erro_mensagem, /demorou demais/);
  modo = "texto";
  const regen = await chamar(ana.cookie, "POST", `/api/v1/assistente/conversas/${conversa.id}/regenerar`, { cliente_id: randomUUID() });
  assert.equal(regen.status, 200, regen.texto);
  const depois = (await chamar(ana.cookie, "GET", `/api/v1/assistente/conversas/${conversa.id}/mensagens`)).json.data.itens;
  assert.equal(depois.length, comErro.length);
  assert.equal(depois.at(-1).estado, "completa");
  assert.equal(depois.at(-1).erro_mensagem, undefined);
});

test("interromper: a resposta parcial fica gravada como interrompida e o worker vê a conexão fechada; geração simultânea é recusada", async () => {
  modo = "lento";
  fechouConexao = false;
  const conversa = (await chamar(ana.cookie, "POST", "/api/v1/assistente/conversas", {})).json.data;
  const controle = new AbortController();
  const resposta = await fetch(`${base}/api/v1/assistente/conversas/${conversa.id}/mensagens`, {
    method: "POST", signal: controle.signal,
    headers: { cookie: ana.cookie, origin: base, "content-type": "application/json" },
    body: JSON.stringify({ conteudo: "Texto longo", cliente_id: randomUUID() }),
  });
  const leitor = resposta.body!.getReader();
  let lido = "";
  while (!lido.includes("Parte")) lido += new TextDecoder().decode((await leitor.read()).value);
  // Enquanto gera, outro envio do mesmo usuário é recusado.
  assert.equal((await enviar(ana.cookie, conversa.id, "outra")).status, 409);
  controle.abort();
  await new Promise((ok) => setTimeout(ok, 400));
  assert.equal(fechouConexao, true, "o worker percebe o cancelamento");
  const msgs = (await chamar(ana.cookie, "GET", `/api/v1/assistente/conversas/${conversa.id}/mensagens`)).json.data.itens;
  assert.equal(msgs.at(-1).estado, "interrompida");
  assert.match(msgs.at(-1).conteudo, /^Parte /);
  modo = "texto";
});

test("limites e orçamento valem no servidor; worker fora do ar não afeta o resto do sistema", async () => {
  modo = "texto";
  const cfg = (await chamar(admin, "GET", "/api/v1/configuracoes/assistente")).json.data;
  const salvar = (extra: Record<string, unknown>) => chamar(admin, "PUT", "/api/v1/configuracoes/assistente", {
    ativo: cfg.ativo, modelo: cfg.modelo, instrucoes: cfg.instrucoes, max_tokens_saida: cfg.max_tokens_saida, max_chamadas_ferramentas: cfg.max_chamadas_ferramentas,
    mensagens_por_dia: cfg.mensagens_por_dia, mensagens_por_minuto: 120, orcamento_mensal_usd: 0, preco_entrada_1m_usd: 0, preco_saida_1m_usd: 0,
    retencao_dias: cfg.retencao_dias, contexto_max_mensagens: cfg.contexto_max_mensagens, ...extra,
  });
  const conversa = (await chamar(bia.cookie, "POST", "/api/v1/assistente/conversas", {})).json.data;

  // Orçamento: com preço e um teto mínimo, a próxima mensagem estoura e é bloqueada (402).
  assert.equal((await salvar({ orcamento_mensal_usd: 0.01, preco_entrada_1m_usd: 10, preco_saida_1m_usd: 30 })).status, 200);
  assert.equal((await enviar(bia.cookie, conversa.id, "gasta")).status, 200);
  const bloqueada = await enviar(bia.cookie, conversa.id, "de novo");
  assert.equal(bloqueada.status, 402);
  assert.equal(bloqueada.json.error.code, "ORCAMENTO_ESGOTADO");

  // Limite por minuto.
  assert.equal((await salvar({ mensagens_por_minuto: 1 })).status, 200);
  const limitada = await enviar(bia.cookie, conversa.id, "rápido");
  assert.equal(limitada.status, 429);

  // Worker fora: 503 controlado, e o painel continua respondendo.
  await salvar({});
  const url = amb.config.DNA_AI_WORKER_URL;
  amb.config.DNA_AI_WORKER_URL = "http://127.0.0.1:1";
  const fora = await enviar(bia.cookie, conversa.id, "alguém aí?");
  assert.equal(fora.status, 503);
  assert.equal(fora.json.error.code, "DNA_AI_INDISPONIVEL");
  assert.equal((await chamar(bia.cookie, "GET", "/api/v1/auth/me")).status, 200);
  amb.config.DNA_AI_WORKER_URL = url;
  // Worker ocupado: 503 com o código certo.
  modo = "ocupado";
  assert.equal((await enviar(bia.cookie, conversa.id, "fila")).json.error.code, "OCUPADO");
  modo = "texto";
});

test("administração: validação das integrações, consumo por colaborador e status (sem segredo nas respostas)", async () => {
  const http1 = await chamar(admin, "POST", "/api/v1/configuracoes/assistente/integracoes", { nome: "Bwipo", tipo: "mcp_remoto", url: "http://inseguro.example/mcp", autenticacao: "nenhuma", prefixo: "bwipo", ativa: true });
  assert.equal(http1.status, 422);
  const env = await chamar(admin, "POST", "/api/v1/configuracoes/assistente/integracoes", { nome: "Bwipo", tipo: "mcp_remoto", url: "https://mcp.bwipo.example/mcp", autenticacao: "ambiente", variavel_ambiente: "OPENAI_API_KEY", prefixo: "bwipo", ativa: true });
  assert.equal(env.status, 422, "só variáveis DNA_AI_MCP_* (não deixa apontar outra credencial do servidor)");
  const okInteg = await chamar(admin, "POST", "/api/v1/configuracoes/assistente/integracoes", { nome: "Bwipo", tipo: "mcp_remoto", url: "https://mcp.bwipo.example/mcp", autenticacao: "ambiente", variavel_ambiente: "DNA_AI_MCP_BWIPO_TOKEN", prefixo: "bwipo", ativa: false });
  assert.equal(okInteg.status, 200, JSON.stringify(okInteg.json));
  assert.equal((await chamar(admin, "POST", "/api/v1/configuracoes/assistente/integracoes", { ...okInteg.json.data, id: undefined, ultimo_erro: undefined, ultimo_erro_em: undefined })).status, 409, "prefixo único");

  const consumo = await chamar(admin, "GET", "/api/v1/configuracoes/assistente/consumo");
  assert.equal(consumo.status, 200);
  assert.ok(consumo.json.data.totais.mensagens >= 5);
  assert.ok(consumo.json.data.por_usuario.some((u: any) => u.id === ana.id && u.chamadas_ferramentas >= 1));
  const status = await chamar(admin, "GET", "/api/v1/configuracoes/assistente/status");
  assert.equal(status.status, 200);
  assert.equal(status.json.data.flag.DNA_AI_ENABLED, true);
  assert.equal(status.json.data.mcp_interno_ligado, true);
  assert.ok(!JSON.stringify(status.json).includes(SEGREDO));
  assert.ok(!JSON.stringify((await chamar(admin, "GET", "/api/v1/configuracoes/assistente")).json).includes(SEGREDO));
});

// ---------------------------------------------------------------- imagens e conversas compartilhadas
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

test("imagens: vão ao worker só na pergunta atual, ficam guardadas e só o dono (ou quem lê a compartilhada) as vê", async () => {
  modo = "texto";
  const conversa = (await chamar(ana.cookie, "POST", "/api/v1/assistente/conversas", {})).json.data;
  const r = await chamar(ana.cookie, "POST", `/api/v1/assistente/conversas/${conversa.id}/mensagens`, { conteudo: "", cliente_id: randomUUID(), imagens: [{ mime: "image/png", dados: PNG }] });
  assert.equal(r.status, 200, r.texto);
  const ev = eventos(r.texto);
  const anexos = ev.find((e) => e.evento === "mensagem_usuario")!.dados.anexos;
  assert.equal(anexos.length, 1);
  const ultima = recebidos.at(-1)!.corpo.historico.at(-1);
  assert.deepEqual(ultima.imagens, [{ mime: "image/png", base64: PNG }]);
  assert.equal(ultima.conteudo, "Analise a imagem anexada.");
  // A próxima pergunta não reenvia a imagem; leva só a nota.
  await enviar(ana.cookie, conversa.id, "E agora?");
  const hist = recebidos.at(-1)!.corpo.historico;
  assert.ok(!hist.some((h: any) => h.imagens), "imagem antiga não é reenviada");
  assert.match(hist[0].conteudo, /\[imagem anexada anteriormente\]/);
  // Download: dona sim; outra pessoa não (conversa privada).
  const dono = await fetch(`${base}/api/v1/assistente/anexos/${anexos[0].id}`, { headers: { cookie: ana.cookie } });
  assert.equal(dono.status, 200);
  assert.equal(dono.headers.get("content-type"), "image/png");
  assert.equal(Buffer.from(await dono.arrayBuffer()).toString("base64"), PNG);
  assert.equal((await fetch(`${base}/api/v1/assistente/anexos/${anexos[0].id}`, { headers: { cookie: bia.cookie } })).status, 404);
  // Arquivo que não é a imagem declarada é recusado.
  const falsa = await chamar(ana.cookie, "POST", `/api/v1/assistente/conversas/${conversa.id}/mensagens`, { conteudo: "x", cliente_id: randomUUID(), imagens: [{ mime: "image/png", dados: Buffer.from("isto não é png").toString("base64") }] });
  assert.equal(falsa.status, 422);
});

test("compartilhar: colegas leem (somente leitura), copiam para continuar; deixar de compartilhar some para eles", async () => {
  modo = "texto";
  const conversa = (await chamar(ana.cookie, "POST", "/api/v1/assistente/conversas", {})).json.data;
  await chamar(ana.cookie, "POST", `/api/v1/assistente/conversas/${conversa.id}/mensagens`, { conteudo: "Veja esta tela", cliente_id: randomUUID(), imagens: [{ mime: "image/png", dados: PNG }] });
  assert.ok(!(await chamar(bia.cookie, "GET", "/api/v1/assistente/compartilhadas")).json.data.itens.some((c: any) => c.id === conversa.id));
  const compartilhar = await chamar(ana.cookie, "PATCH", `/api/v1/assistente/conversas/${conversa.id}`, { compartilhada: true });
  assert.equal(compartilhar.json.data.compartilhada, true);
  // Bia não consegue compartilhar/renomear a conversa da Ana.
  assert.equal((await chamar(bia.cookie, "PATCH", `/api/v1/assistente/conversas/${conversa.id}`, { compartilhada: false })).status, 404);

  const lista = (await chamar(bia.cookie, "GET", "/api/v1/assistente/compartilhadas")).json.data.itens;
  const item = lista.find((c: any) => c.id === conversa.id);
  assert.equal(item.dono.nome, "Ana");
  const leitura = (await chamar(bia.cookie, "GET", `/api/v1/assistente/conversas/${conversa.id}/mensagens`)).json.data;
  assert.deepEqual([leitura.conversa.sou_dono, leitura.conversa.compartilhada, leitura.conversa.dono.nome], [false, true, "Ana"]);
  const idImagem = leitura.itens[0].anexos[0].id;
  assert.equal((await fetch(`${base}/api/v1/assistente/anexos/${idImagem}`, { headers: { cookie: bia.cookie } })).status, 200, "imagem da compartilhada");
  // Somente leitura: enviar, regenerar e feedback continuam do dono.
  assert.equal((await enviar(bia.cookie, conversa.id, "posso?")).status, 404);
  assert.equal((await chamar(bia.cookie, "POST", `/api/v1/assistente/conversas/${conversa.id}/regenerar`, { cliente_id: randomUUID() })).status, 404);
  assert.equal((await chamar(bia.cookie, "POST", `/api/v1/assistente/mensagens/${leitura.itens[1].id}/feedback`, { valor: 1 })).status, 404);

  // Cópia: conversa nova da Bia, com as mensagens e a imagem, que ela pode continuar.
  const copia = (await chamar(bia.cookie, "POST", `/api/v1/assistente/conversas/${conversa.id}/copiar`)).json.data;
  assert.match(copia.titulo, /^Cópia de /);
  const minhas = (await chamar(bia.cookie, "GET", `/api/v1/assistente/conversas/${copia.id}/mensagens`)).json.data;
  assert.equal(minhas.conversa.sou_dono, true);
  assert.equal(minhas.itens.length, leitura.itens.length);
  assert.equal(minhas.itens[0].anexos.length, 1);
  assert.equal((await enviar(bia.cookie, copia.id, "Continuando")).status, 200);

  // Parou de compartilhar: some da lista e a leitura volta a ser 404.
  await chamar(ana.cookie, "PATCH", `/api/v1/assistente/conversas/${conversa.id}`, { compartilhada: false });
  assert.ok(!(await chamar(bia.cookie, "GET", "/api/v1/assistente/compartilhadas")).json.data.itens.some((c: any) => c.id === conversa.id));
  assert.equal((await chamar(bia.cookie, "GET", `/api/v1/assistente/conversas/${conversa.id}/mensagens`)).status, 404);
  assert.equal((await fetch(`${base}/api/v1/assistente/anexos/${idImagem}`, { headers: { cookie: bia.cookie } })).status, 404);
});

test("sem integração interna na aba: usa sozinho o MCP em que o colaborador está vinculado; sem nenhum, avisa", async () => {
  modo = "texto";
  await amb.db.query("DELETE FROM dna_work.ai_integracao WHERE tipo = 'interno'");
  const conversa = (await chamar(ana.cookie, "POST", "/api/v1/assistente/conversas", {})).json.data;
  const r = await enviar(ana.cookie, conversa.id, "Quais vagas temos?");
  assert.equal(r.status, 200, r.texto);
  const integ = recebidos.at(-1)!.corpo.integracoes;
  assert.equal(integ.length, 1);
  assert.equal(integ[0].prefixo, "dna");
  assert.equal(integ[0].autenticacao.tipo, "bearer");
  assert.equal(recebidos.at(-1)!.statusToken, 200, "token do próprio usuário aceito pelo MCP");
  // Bia não está vinculada a nenhuma integração MCP: recebe o aviso claro.
  const conversaBia = (await chamar(bia.cookie, "POST", "/api/v1/assistente/conversas", {})).json.data;
  const rb = await enviar(bia.cookie, conversaBia.id, "Quais vagas temos?");
  assert.ok(eventos(rb.texto).some((e) => e.evento === "aviso" && /Nenhuma fonte de dados/.test(e.dados.mensagem)));
});
