import assert from "node:assert/strict";
import test from "node:test";
import { empresaCadastroSchema, grupoCreateSchema, vagaCadastroSchema } from "../src/schemas/cadastro.js";
import { empresaParecida } from "../src/services/cadastro.service.js";

const mensagens = (r: { success: boolean; error?: { issues: Array<{ message: string }> } }) => r.error?.issues.map((issue) => issue.message) ?? [];

test("grupo: nome sempre obrigatório e basta e-mail ou telefone", () => {
  assert.equal(grupoCreateSchema.safeParse({ nome: "Grupo Teste", telefone: "11987654321" }).success, true);
  assert.equal(grupoCreateSchema.safeParse({ nome: "Grupo Teste", email: "a@b.com" }).success, true);
  assert.ok(mensagens(grupoCreateSchema.safeParse({ nome: "Grupo Teste" })).includes("Informe e-mail ou telefone."));
  assert.ok(mensagens(grupoCreateSchema.safeParse({ nome: "", telefone: "11987654321" })).includes("Informe o nome do grupo."));
});

const empresa = {
  grupo_id: "33333333-3333-3333-3333-333333333333", cnpj: "11.222.333/0001-81", razao_social: "Empresa Teste Ltda", nome_fantasia: "Empresa Teste",
  cep: "01310-100", logradouro: "Avenida Paulista", numero: "1000", bairro: "Bela Vista", cidade: "São Paulo", uf: "SP",
  email: "contato@teste.com", telefone: "11987654321",
};

test("empresa: número e complemento opcionais e basta e-mail ou telefone", () => {
  const { numero: _numero, email: _email, telefone: _telefone, ...semContato } = empresa;
  assert.equal(empresaCadastroSchema.safeParse(empresa).success, true);
  assert.equal(empresaCadastroSchema.safeParse({ ...semContato, numero: _numero, email: "contato@teste.com" }).success, true);
  assert.equal(empresaCadastroSchema.safeParse({ ...semContato, telefone: "11987654321" }).success, true);
  assert.ok(mensagens(empresaCadastroSchema.safeParse(semContato)).includes("Informe e-mail ou telefone."));
});

test("empresa: CNPJ opcional, mas válido quando informado", () => {
  const { cnpj: _cnpj, ...semCnpj } = empresa;
  // Sem CNPJ, a empresa precisa ser cobrada pelo CNPJ de outra.
  const pagadora = "44444444-4444-4444-4444-444444444444";
  assert.ok(mensagens(empresaCadastroSchema.safeParse(semCnpj)).includes("Empresa sem CNPJ: escolha por qual CNPJ ela vai ser cobrada."));
  const semCampo = empresaCadastroSchema.safeParse({ ...semCnpj, cobranca_por: pagadora });
  assert.equal(semCampo.success, true);
  assert.equal(semCampo.success && semCampo.data.cnpj, undefined);
  assert.equal(semCampo.success && semCampo.data.cobranca_por, pagadora);
  const emBranco = empresaCadastroSchema.safeParse({ ...empresa, cnpj: "  ", cobranca_por: pagadora });
  assert.equal(emBranco.success && emBranco.data.cnpj, undefined);
  assert.equal(empresaCadastroSchema.safeParse({ ...empresa, cnpj: "  ", cobranca_por: "" }).success, false);
  const comCnpj = empresaCadastroSchema.safeParse(empresa);
  assert.equal(comCnpj.success && comCnpj.data.cnpj, "11222333000181");
  assert.ok(mensagens(empresaCadastroSchema.safeParse({ ...empresa, cnpj: "11.222.333/0001-00" })).includes("CNPJ inválido."));
});

test("empresa sem CNPJ: trava nome + CEP contra duplicada", () => {
  const existentes = [
    { id: "a", razao_social: "Padaria São João Ltda.", nome_fantasia: "Padaria do João", cep: "01310-100" },
    { id: "b", razao_social: "Mercado Bom Preço", nome_fantasia: null, cep: "04000000" },
  ];
  // Mesmo nome (sem acento, caixa ou pontuação) e mesmo CEP → acha.
  assert.equal(empresaParecida({ razao_social: "PADARIA SAO JOAO LTDA", nome_fantasia: "Outra", cep: "01310100" }, existentes)?.id, "a");
  // Fantasia da nova igual à fantasia da existente.
  assert.equal(empresaParecida({ razao_social: "X Comércio", nome_fantasia: "padaria do joão", cep: "01310100" }, existentes)?.id, "a");
  // Fantasia da nova igual à razão social da existente.
  assert.equal(empresaParecida({ razao_social: "Y", nome_fantasia: "Mercado Bom Preco", cep: "04000-000" }, existentes)?.id, "b");
  // Mesmo nome em outro CEP → não é a mesma.
  assert.equal(empresaParecida({ razao_social: "Padaria São João Ltda.", nome_fantasia: "Padaria do João", cep: "01310200" }, existentes), undefined);
  // Mesmo CEP com outro nome → não é a mesma.
  assert.equal(empresaParecida({ razao_social: "Farmácia Central", nome_fantasia: "Farmácia", cep: "01310100" }, existentes), undefined);
});

test("vaga: idade até obrigatória", () => {
  const vaga = {
    empresa_id: "33333333-3333-3333-3333-333333333333", tipo: "clt", carga_horaria: "44", salario: "1800,00", cargo_id: "11111111-1111-1111-1111-111111111111",
    horario_entrada: "08:00", horario_saida: "17:00", sexo: "I", idade: 18, atividades: "Atender clientes", quantidade: 1,
  };
  assert.ok(mensagens(vagaCadastroSchema.safeParse(vaga)).includes("Informe a idade até."));
  assert.equal(vagaCadastroSchema.safeParse({ ...vaga, idade_ate: 40 }).success, true);
});

test("vaga de estágio: precisa dizer se aceita ensino médio", () => {
  const vaga = {
    empresa_id: "33333333-3333-3333-3333-333333333333", tipo: "estagio", carga_horaria: "30", novo_cargo: { nome: "Estagiário", descricao: "Apoio ao setor", requisitos: "Cursando" },
    salario: "1200,00", horario_entrada: "09:00", horario_saida: "15:00", sexo: "I", idade: 16, idade_ate: 24, atividades: "Atender clientes", quantidade: 1,
  };
  assert.ok(mensagens(vagaCadastroSchema.safeParse(vaga)).includes("Diga se a vaga de estágio aceita estudante do ensino médio."));
  const sim = vagaCadastroSchema.safeParse({ ...vaga, aceita_ensino_medio: "sim" });
  assert.equal(sim.success && sim.data.aceita_ensino_medio, true);
  const nao = vagaCadastroSchema.safeParse({ ...vaga, aceita_ensino_medio: false });
  assert.equal(nao.success && nao.data.aceita_ensino_medio, false);
  const clt = vagaCadastroSchema.safeParse({ ...vaga, tipo: "clt", carga_horaria: "44" });
  assert.equal(clt.success, true);
});

test("vaga e modelo: texto do horário escrito à mão é aceito até 255 letras", () => {
  const vaga = {
    empresa_id: "33333333-3333-3333-3333-333333333333", tipo: "clt", carga_horaria: "44", salario: "1800,00", cargo_id: "11111111-1111-1111-1111-111111111111",
    horario_entrada: "11:00", horario_saida: "16:30", sexo: "I", idade: 18, idade_ate: 40, atividades: "Atender clientes", quantidade: 1,
  };
  const texto = "Segunda a sexta, 11:00 às 16:30; um sábado sim, outro não";
  const ok = vagaCadastroSchema.safeParse({ ...vaga, texto_horario: `  ${texto}  ` });
  assert.equal(ok.success && ok.data.texto_horario, texto);
  assert.ok(mensagens(vagaCadastroSchema.safeParse({ ...vaga, texto_horario: "x".repeat(256) })).includes("O texto do horário pode ter até 255 letras."));
});
