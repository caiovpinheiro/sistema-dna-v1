import assert from "node:assert/strict";
import test from "node:test";
import type { Pool } from "pg";
import { AppError } from "../src/lib/errors.js";
import { PROMPT_DOSSIE_CLT, PROMPT_DOSSIE_ESTAGIO } from "../src/lib/dossie/prompts.js";
import { DossieService, bairroCidadeDoCep, partesDoLocal, camposDoPainel, cepDaPessoa, completarComCrm, interpretarDossie, juntarLinhas, montarDadosDoCandidato, variacoesDoTelefone, type CandidatoDados, type CrmFn } from "../src/services/dossie.service.js";

const config = { OPENAI_API_KEY: "sk-teste", OPENAI_API_URL: "https://openai.test/v1", LUNA_MODEL: "luna-teste", LUNA_TIMEOUT_MS: 10_000 };

const vagaClt = {
  id: "101", cargo: "Atendente", tipo_vaga: 2, atividades: "Atendimento no balcão", descricao: null, requisitos: "Ensino médio",
  horario: null, cargo_descricao: null, cargo_requisitos: null, nome_fantasia: "Loja X", local: "Centro - São Paulo / SP", empresa_id: "7",
};
const vagaEstagio = { ...vagaClt, id: "202", cargo: "Estagiário administrativo", tipo_vaga: 1 };

const linha: CandidatoDados = {
  id: 1, created_at: "2026-11-11", dealId: "deal-1", telefone: 5511999990000, resumo_cv: "Atendente por 2 anos na Loja Y.", nome: "Maria Souza",
  cep: "01310000", sexo: "F", escolaridade: "Ensino médio completo", turno: null, idade: 22, tipo_de_vaga: "CLT",
  "teste comportamental": "Perfil analítico", info_conducoes: "40 min, 1 condução", descricao_vaga: "Vaga antiga", id_vaga_escolhida: "999",
  id_empresa: "1", resumo_entrevista: "",
};

function banco(opcoes: { vagas?: Array<typeof vagaClt & { vaga_id?: string }>; candidato?: CandidatoDados | null; outras?: CandidatoDados[]; semTabela?: boolean } = {}) {
  const consultas: string[] = [];
  const db = {
    async query(sql: string, params: unknown[] = []) {
      consultas.push(sql);
      if (sql.includes("FROM public.candidatos_dados")) {
        if (opcoes.semTabela) throw Object.assign(new Error("sem tabela"), { code: "42P01" });
        const telefones = (params[1] as string[] | undefined) ?? [];
        const todas = [...(opcoes.candidato ? [opcoes.candidato] : []), ...(opcoes.outras ?? [])];
        return { rows: todas.filter((linha) => linha.dealId === params[0] || telefones.includes(String(linha.telefone))) };
      }
      if (sql.includes("FROM public.vaga v")) {
        const vagas = opcoes.vagas ?? [vagaClt, vagaEstagio];
        return { rows: params.length ? vagas.filter((vaga) => vaga.id === params[0] || vaga.vaga_id === params[0]) : vagas };
      }
      throw new Error(`consulta inesperada: ${sql}`);
    },
  } as unknown as Pool;
  return { db, consultas };
}

function openai(texto: string) {
  const pedidos: Array<{ url: string; body: any }> = [];
  const fetcher = async (url: string, init?: RequestInit) => {
    // O bairro/cidade da pessoa vem do ViaCEP pelo CEP do cadastro.
    if (url.startsWith("https://viacep.com.br/")) {
      return new Response(JSON.stringify(url.includes("/01310000/") ? { bairro: "Bela Vista", localidade: "São Paulo", uf: "SP" } : { erro: true }), { status: 200 });
    }
    pedidos.push({ url, body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify({ output: [{ type: "message", content: [{ type: "output_text", text: texto }] }] }), { status: 200 });
  };
  return { fetcher, pedidos };
}

const semCrm: CrmFn = async () => { throw new Error("CRM não deveria ser chamado"); };

test("dados do candidato: tira telefone e CEP, troca a vaga pela escolhida e aplica as correções", () => {
  const dados = montarDadosDoCandidato({ linha, vaga: vagaClt, manual: { nome: "Maria S. Souza", turno: "" } });
  assert.equal(dados.nome, "Maria S. Souza");
  assert.equal(dados.telefone, undefined);
  assert.equal(dados.cep, undefined);
  assert.equal(dados.resumo_entrevista, undefined);
  assert.equal(dados.cargo_vaga, "Atendente");
  assert.equal(dados.id_vaga_escolhida, "101");
  assert.equal(dados.id_empresa, "7");
  assert.match(String(dados.descricao_vaga), /Atividades: Atendimento no balcão/);
  assert.doesNotMatch(String(dados.descricao_vaga), /Vaga antiga/);
  assert.equal(dados["teste comportamental"], "Perfil analítico");
  assert.equal(dados.resumo_cv, "Atendente por 2 anos na Loja Y.");
});

test("currículo enviado substitui o resumo_cv do banco", () => {
  assert.equal(montarDadosDoCandidato({ linha, vaga: vagaClt, resumoCv: "Novo currículo colado" }).resumo_cv, "Novo currículo colado");
  assert.equal(montarDadosDoCandidato({ linha, vaga: vagaClt, resumoCv: null }).resumo_cv, undefined);
});

test("ERRO_DADOS_INCONSISTENTES vira erro com o motivo, como no n8n", () => {
  assert.deepEqual(interpretarDossie("ERRO_DADOS_INCONSISTENTES: currículo de outra pessoa"), { ok: false, motivo: "currículo de outra pessoa" });
  assert.deepEqual(interpretarDossie("  "), { ok: false, motivo: "A IA não retornou nenhum texto." });
  assert.deepEqual(interpretarDossie("Perfil: Maria - Atendente\n\nTexto"), { ok: true, dossie: "Perfil: Maria - Atendente\n\nTexto" });
});

test("gerar usa o prompt CLT para vaga CLT e o de estágio para vaga de estágio", async () => {
  for (const [vagaId, prompt] of [["101", PROMPT_DOSSIE_CLT], ["202", PROMPT_DOSSIE_ESTAGIO]] as const) {
    const { db } = banco({ candidato: linha });
    const ia = openai("Perfil: Maria Souza - Vaga\n\nMaria tem 22 anos.");
    const servico = new DossieService(db, config, semCrm, ia.fetcher, () => new Date("2026-11-12T12:00:00Z"));
    const resultado = await servico.gerar({ vagaId, dealId: "deal-1" });
    assert.equal(resultado.dossie, "Perfil: Maria Souza - Vaga\n\nMaria tem 22 anos.");
    assert.equal(resultado.curriculo, "banco");
    const texto = ia.pedidos[0].body.input[0].content.at(-1).text as string;
    assert.ok(texto.startsWith(prompt));
    assert.match(texto, /DATA DE REFERÊNCIA:\n2026-11-12/);
    assert.doesNotMatch(texto, /5511999990000/);
    assert.equal(ia.pedidos[0].body.model, "luna-teste");
  }
});

test("PDF enviado vai anexado e o resumo_cv do banco sai do JSON", async () => {
  const { db } = banco({ candidato: linha });
  const ia = openai("Perfil: Maria Souza - Atendente");
  const servico = new DossieService(db, config, semCrm, ia.fetcher);
  const resultado = await servico.gerar({ vagaId: "101", dealId: "deal-1", curriculo: { tipo: "pdf", nome: "cv.pdf", base64: "JVBERi0=" } });
  assert.equal(resultado.curriculo, "enviado");
  const [arquivo, texto] = ia.pedidos[0].body.input[0].content;
  assert.equal(arquivo.type, "input_file");
  assert.match(texto.text, /CURRÍCULO ANEXADO/);
  assert.doesNotMatch(texto.text, /Atendente por 2 anos na Loja Y/);
});

test("sem negócio no CRM, gera com nome manual e currículo; sem currículo nem nome, recusa", async () => {
  const { db } = banco();
  const ia = openai("Perfil: João - Atendente");
  const servico = new DossieService(db, config, semCrm, ia.fetcher);
  const resultado = await servico.gerar({ vagaId: "101", manual: { nome: "João" }, curriculo: { tipo: "texto", texto: "Experiência como atendente por 1 ano." } });
  assert.equal(resultado.dossie, "Perfil: João - Atendente");
  await assert.rejects(servico.gerar({ vagaId: "101", curriculo: { tipo: "texto", texto: "Experiência como atendente." } }), (erro: AppError) => erro.code === "SEM_NOME");
  await assert.rejects(servico.gerar({ vagaId: "101", manual: { nome: "João" } }), (erro: AppError) => erro.code === "SEM_CURRICULO");
  await assert.rejects(servico.gerar({ vagaId: "999", manual: { nome: "João" } }), (erro: AppError) => erro.code === "VAGA_NAO_ENCONTRADA");
});

test("resposta ERRO_DADOS_INCONSISTENTES da IA responde 422 com o motivo", async () => {
  const { db } = banco({ candidato: linha });
  const servico = new DossieService(db, config, semCrm, openai("ERRO_DADOS_INCONSISTENTES: nomes diferentes").fetcher);
  await assert.rejects(servico.gerar({ vagaId: "101", dealId: "deal-1" }), (erro: AppError) => erro.statusCode === 422 && erro.details?.motivo === "nomes diferentes");
});

test("busca pelo telefone: só dígitos no CRM, negócio aberto e mais recente primeiro, depois candidatos_dados", async () => {
  const { db } = banco({ candidato: linha });
  const chamadas: string[] = [];
  const crm = (async (path: string) => {
    chamadas.push(path);
    return {
      items: [
        { id: "antigo", title: "Negócio Maria", status: "LOST", updatedAt: "2026-11-11T00:00:00Z", contact: { name: "Maria", phone: "+5511999990000" } },
        { id: "deal-1", title: "Negócio Maria", status: "OPEN", updatedAt: "2026-11-01T00:00:00Z", stage: { name: "Entrevista", pipeline: { name: "Candidaturas" } }, contact: { name: "Maria", phone: "+5511999990000" } },
      ],
    };
  }) as CrmFn;
  const servico = new DossieService(db, config, crm, openai("").fetcher);
  const resultado = await servico.buscarCandidato({ telefone: "(11) 99999-0000" });
  assert.equal(chamadas[0], "/api/deals?search=11999990000&perPage=10");
  assert.deepEqual(resultado.negocios.map((negocio) => negocio.id), ["deal-1", "antigo"]);
  assert.deepEqual(resultado.pessoa, { cep: "01310000", bairroCidade: "Bela Vista, São Paulo/SP" });
  assert.equal(resultado.negocio?.etapa, "Entrevista");
  assert.equal(resultado.candidato?.nome, "Maria Souza");

  const outro = await servico.buscarCandidato({ telefone: "11999990000", dealId: "antigo" });
  assert.equal(outro.negocio?.id, "antigo");
  // Mesmo telefone: as linhas do outro negócio também entram.
  assert.equal(outro.candidato?.nome, "Maria Souza");
});

test("banco sem candidatos_dados não derruba a busca", async () => {
  const { db } = banco({ semTabela: true });
  const crm = (async () => ({ items: [{ id: "deal-1", title: "N", status: "OPEN" }] })) as CrmFn;
  const resultado = await new DossieService(db, config, crm, openai("").fetcher).buscarCandidato({ telefone: "11999990000" });
  assert.equal(resultado.negocio?.id, "deal-1");
  assert.equal(resultado.candidato, null);
});

test("salvar nota posta o conteúdo no negócio", async () => {
  const { db } = banco();
  const chamadas: Array<{ path: string; init?: RequestInit }> = [];
  const crm = (async (path: string, init?: RequestInit) => { chamadas.push({ path, init }); return {}; }) as CrmFn;
  await new DossieService(db, config, crm, openai("").fetcher).salvarNota("deal-1", "Perfil: Maria");
  assert.equal(chamadas[0].path, "/api/deals/deal-1/notes");
  assert.equal(chamadas[0].init?.method, "POST");
  assert.deepEqual(JSON.parse(String(chamadas[0].init?.body)), { content: "Perfil: Maria" });
});

test("sem OPENAI_API_KEY a geração responde 503", async () => {
  const { db } = banco();
  await assert.rejects(new DossieService(db, { ...config, OPENAI_API_KEY: "" }, semCrm).gerar({ vagaId: "101" }), (erro: AppError) => erro.statusCode === 503);
});

test("junta as linhas do candidato: a primeira manda, as outras preenchem o vazio", () => {
  const junta = juntarLinhas([linha, { ...linha, id: 2, dealId: "velho", resumo_cv: "antigo", info_conducoes: null, resumo_entrevista: "Boa comunicação" }]);
  assert.equal(junta?.resumo_cv, "Atendente por 2 anos na Loja Y.");
  assert.equal(junta?.info_conducoes, "40 min, 1 condução");
  assert.equal(junta?.resumo_entrevista, "Boa comunicação");
  assert.equal(juntarLinhas([]), null);
  assert.deepEqual(variacoesDoTelefone("+55 (11) 97035-0419"), ["5511970350419", "11970350419"]);
  assert.deepEqual(variacoesDoTelefone("11970350419"), ["11970350419", "5511970350419"]);
});

test("painel do CRM completa o que falta no banco, sem sobrescrever", () => {
  const campos = camposDoPainel({ dealPanelFields: [
    { name: "nome_completo", value: "Outro Nome" },
    { name: "teste_comportamental", value: "Perfil de dominância" },
    { name: "id_vaga_escolhida", value: "uuid-1" },
    { name: "turno", value: null },
  ] });
  assert.deepEqual(campos, { nome_completo: "Outro Nome", teste_comportamental: "Perfil de dominância", id_vaga_escolhida: "uuid-1" });
  const completa = completarComCrm({ ...linha, "teste comportamental": null, id_vaga_escolhida: null }, campos, "deal-1");
  assert.equal(completa?.nome, "Maria Souza");
  assert.equal(completa?.["teste comportamental"], "Perfil de dominância");
  assert.equal(completa?.id_vaga_escolhida, "uuid-1");
  assert.equal(completarComCrm(null, campos, "deal-9")?.nome, "Outro Nome");
});

test("busca acha linhas de outro negócio pelo telefone e já marca a vaga do id_vaga_escolhida", async () => {
  const atual: CandidatoDados = { ...linha, dealId: "deal-novo", "teste comportamental": null, info_conducoes: null, id_vaga_escolhida: null };
  const antiga: CandidatoDados = { ...linha, id: 9, dealId: "deal-velho", resumo_cv: null };
  const { db } = banco({ candidato: atual, outras: [antiga], vagas: [{ ...vagaClt, vaga_id: "uuid-vaga" }, vagaEstagio] });
  const crm = (async (path: string) => path.startsWith("/api/deals?")
    ? { items: [{ id: "deal-novo", title: "Negócio Maria", status: "OPEN", contact: { name: "Maria", phone: "+5511999990000" } }] }
    : { id: "deal-novo", dealPanelFields: [{ name: "id_vaga_escolhida", value: "uuid-vaga" }] }) as CrmFn;
  const resultado = await new DossieService(db, config, crm, openai("").fetcher).buscarCandidato({ telefone: "5511999990000" });
  assert.equal(resultado.candidato?.["teste comportamental"], "Perfil analítico");
  assert.equal(resultado.candidato?.info_conducoes, "40 min, 1 condução");
  assert.equal(resultado.idVagaCrm, "uuid-vaga");
  assert.equal(resultado.vagaEscolhidaId, "101");
});

test("CEP da pessoa: repõe o zero da frente que o número perde; inválido vira null", () => {
  assert.equal(cepDaPessoa(1310100), "01310100");
  assert.equal(cepDaPessoa("1310100.0"), "01310100");
  assert.equal(cepDaPessoa("06322-000"), "06322000");
  assert.equal(cepDaPessoa("12345678"), "12345678");
  assert.equal(cepDaPessoa(null), null);
  assert.equal(cepDaPessoa("123"), null);
  assert.equal(cepDaPessoa(0), null);
});

test("bairro e cidade pelo CEP (ViaCEP); CEP inexistente ou falha de rede viram null", async () => {
  const { fetcher } = openai("");
  assert.equal(await bairroCidadeDoCep("01310000", fetcher), "Bela Vista, São Paulo/SP");
  assert.equal(await bairroCidadeDoCep("99999999", fetcher), null);
  assert.equal(await bairroCidadeDoCep("01310000", async () => { throw new Error("sem rede"); }), null);
});

test("dossiê usa o bairro/cidade do CEP da pessoa (sem mandar o CEP) e o digitado vale mais", async () => {
  const { db } = banco({ candidato: linha });
  const ia = openai("Perfil: Maria Souza - Atendente");
  const servico = new DossieService(db, config, semCrm, ia.fetcher);
  await servico.gerar({ vagaId: "101", dealId: "deal-1" });
  const texto = ia.pedidos[0].body.input[0].content.at(-1).text as string;
  assert.match(texto, /"bairro_cidade":"Bela Vista, São Paulo\/SP"/);
  assert.doesNotMatch(texto, /01310000/);
  await servico.gerar({ vagaId: "101", dealId: "deal-1", manual: { bairroCidade: "Mooca, São Paulo" } });
  assert.match(ia.pedidos[1].body.input[0].content.at(-1).text as string, /"bairro_cidade":"Mooca, São Paulo"/);
});

test("local da empresa em partes: bairro, cidade e UF; o que faltar vira null", () => {
  assert.deepEqual(partesDoLocal("Jundiapeba - Mogi das Cruzes / SP"), { bairro: "Jundiapeba", cidade: "Mogi das Cruzes", uf: "SP" });
  assert.deepEqual(partesDoLocal("São Paulo / sp"), { bairro: null, cidade: "São Paulo", uf: "SP" });
  assert.deepEqual(partesDoLocal(null), { bairro: null, cidade: null, uf: null });
});

test("lista de vagas traz os detalhes reais para o seletor e não inventa o que falta", async () => {
  const extras = [{ id: "101", turno: "Manhã", salario: "1200.00", beneficios: "Vale-transporte", razao_social: "Loja X Ltda", codigo: "45821", posicoes: 3, ocupadas: 1, escolaridade_nome: "Ensino médio" }];
  const db = {
    async query(sql: string) {
      if (sql.includes("dna_work.flex")) return { rows: extras };
      if (sql.includes("FROM public.vaga v")) return { rows: [{ ...vagaClt, horario: "texto=Segunda a sexta, 09h às 15h" }, { ...vagaEstagio, local: null }] };
      throw new Error(`consulta inesperada: ${sql}`);
    },
  } as unknown as Pool;
  const [clt, estagio] = await new DossieService(db, config, semCrm).listarVagas();
  assert.deepEqual(clt.detalhes, {
    codigo: "45821", razaoSocial: "Loja X Ltda", bairro: "Centro", cidade: "São Paulo", uf: "SP", turno: "Manhã",
    horario: "Segunda a sexta, 09h às 15h", salario: 1200, beneficios: "Vale-transporte", escolaridade: "Ensino médio", posicoes: 3, disponiveis: 2,
  });
  assert.deepEqual(estagio.detalhes, {
    codigo: null, razaoSocial: null, bairro: null, cidade: null, uf: null, turno: null,
    horario: null, salario: null, beneficios: null, escolaridade: null, posicoes: null, disponiveis: null,
  });
});

test("lista de vagas: banco sem as colunas do cadastro usa menos detalhes, sem derrubar", async () => {
  const db = {
    async query(sql: string) {
      if (sql.includes("dna_work.flex")) throw Object.assign(new Error("sem coluna"), { code: "42703" });
      if (sql.includes("e.razao_social") && !sql.includes("atividades")) return { rows: [{ id: "101", turno: null, salario: null, beneficios: null, razao_social: "Loja X Ltda" }] };
      if (sql.includes("FROM public.vaga v")) return { rows: [vagaClt] };
      throw new Error(`consulta inesperada: ${sql}`);
    },
  } as unknown as Pool;
  const [vaga] = await new DossieService(db, config, semCrm).listarVagas();
  assert.equal(vaga.detalhes?.razaoSocial, "Loja X Ltda");
  assert.equal(vaga.detalhes?.codigo, null);
});
