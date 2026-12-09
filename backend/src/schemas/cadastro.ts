import { semEntidades } from "../lib/normalize.js";
import { z } from "zod";
import { DIAS_ESCALA } from "../lib/horario-escala.js";
import { moneySchema, optionalCnpj, optionalCep, optionalEmail, optionalPhone } from "./common.js";

const contato = { email: optionalEmail, telefone: optionalPhone };

function exigeContato(value: { email?: string; telefone?: string }, ctx: z.RefinementCtx) {
  if (!value.email && !value.telefone) {
    ctx.addIssue({ code: "custom", message: "Informe e-mail ou telefone.", path: ["email"] });
  }
}

export const grupoCreateSchema = z.object({
  nome: z.string({ required_error: "Informe o nome do grupo." }).trim().min(2, "Informe o nome do grupo.").max(180),
  ...contato,
}).superRefine(exigeContato);

export const empresaCadastroSchema = z.object({
  grupo_id: z.string().uuid(),
  cnpj: optionalCnpj,
  razao_social: z.string().trim().transform(semEntidades).pipe(z.string().min(3, "A razão social precisa ter pelo menos 3 letras.").max(180, "A razão social pode ter até 180 letras.")),
  nome_fantasia: z.string().trim().transform(semEntidades).pipe(z.string().min(2, "O nome fantasia precisa ter pelo menos 2 letras.").max(180, "O nome fantasia pode ter até 180 letras.")),
  cep: optionalCep.refine((value) => Boolean(value), "Informe o CEP."),
  logradouro: z.string().trim().min(3).max(180),
  numero: z.string().trim().max(10, "O número pode ter até 10 caracteres.").optional(),
  complemento: z.string().trim().max(80).optional(),
  bairro: z.string().trim().min(2).max(50, "O bairro pode ter até 50 letras."),
  cidade: z.string().trim().min(2).max(80),
  uf: z.string().trim().length(2),
  /** Empresa que paga por esta (o boleto sai no CNPJ dela). Obrigatório quando a empresa não tem CNPJ. */
  cobranca_por: z.preprocess((value) => (value === "" || value === null ? undefined : value), z.string().trim().min(1).max(40).optional()),
  ...contato,
}).superRefine((value, ctx) => {
  exigeContato(value, ctx);
  if (!value.cnpj && !value.cobranca_por) {
    ctx.addIssue({ code: "custom", message: "Empresa sem CNPJ: escolha por qual CNPJ ela vai ser cobrada.", path: ["cobranca_por"] });
  }
});

const hora = z.string().regex(/^\d{2}:\d{2}$/, "Use HH:MM.");

const vagaCampos = z.object({
  tipo: z.enum(["estagio", "clt"]),
  carga_horaria: z.enum(["20", "30", "40", "44"]),
  cargo_id: z.preprocess((value) => (value === "" ? undefined : value), z.string().uuid().optional()),
  novo_cargo: z.object({
    nome: z.string().trim().min(2, "Informe o nome do novo cargo.").max(180),
    descricao: z.string().trim().min(3, "Escreva a descrição do novo cargo.").max(4000),
    requisitos: z.string().trim().min(3, "Escreva os requisitos do novo cargo.").max(4000),
  }).optional(),
  salario: moneySchema,
  horario_entrada: hora,
  horario_saida: hora,
  segunda_entrada: hora.optional(),
  segunda_saida: hora.optional(),
  terca_entrada: hora.optional(),
  terca_saida: hora.optional(),
  quarta_entrada: hora.optional(),
  quarta_saida: hora.optional(),
  quinta_entrada: hora.optional(),
  quinta_saida: hora.optional(),
  sexta_entrada: hora.optional(),
  sexta_saida: hora.optional(),
  sab_entrada: hora.optional(),
  sab_saida: hora.optional(),
  domingo_entrada: hora.optional(),
  domingo_saida: hora.optional(),
  /** Dias por escala e dias de folga; os outros são fixos. */
  escala: z.array(z.enum(DIAS_ESCALA)).max(7).optional(),
  folga: z.array(z.enum(DIAS_ESCALA)).max(7).optional(),
  /** Texto do horário escrito à mão. Vazio: o sistema monta pelos dias. */
  texto_horario: z.string().trim().max(255, "O texto do horário pode ter até 255 letras.").optional(),
  sexo: z.enum(["M", "F", "I"]),
  idade: z.coerce.number().int().min(14).max(80),
  idade_ate: z.preprocess(
    (value) => (value === "" || value == null ? undefined : Number(value)),
    z.number({ required_error: "Informe a idade até.", invalid_type_error: "Informe a idade até." }).int().min(14).max(80),
  ),
  atividades: z.string().trim().min(3).max(4000),
  beneficios: z.string().trim().max(4000).optional(),
});

function regrasDaVaga(value: Omit<z.infer<typeof vagaCampos>, "horario_entrada" | "horario_saida">, ctx: z.RefinementCtx) {
  if (Boolean(value.cargo_id) === Boolean(value.novo_cargo)) {
    ctx.addIssue({ code: "custom", message: "Escolha um cargo da lista ou cadastre um novo.", path: ["cargo_id"] });
  }
  const estagio = value.tipo === "estagio";
  const cargaOk = estagio ? value.carga_horaria === "20" || value.carga_horaria === "30" : value.carga_horaria === "40" || value.carga_horaria === "44";
  if (!cargaOk) ctx.addIssue({ code: "custom", message: estagio ? "Estágio usa carga 20 ou 30." : "CLT usa carga 40 ou 44.", path: ["carga_horaria"] });
  if (value.idade_ate !== undefined && value.idade_ate < value.idade) {
    ctx.addIssue({ code: "custom", message: "A idade final é menor que a inicial.", path: ["idade_ate"] });
  }
}

export const vagaCadastroSchema = vagaCampos.extend({
  empresa_id: z.string().uuid(),
  /** Vaga sem horário fixo: as horas de trabalho e o intervalo de cada dia de trabalho (os dias de fora são folga). */
  a_combinar: z.object({
    dias: z.object(Object.fromEntries(DIAS_ESCALA.map((dia) => [dia, z.object({ horas_dia: hora, intervalo: hora }).optional()])) as Record<(typeof DIAS_ESCALA)[number], z.ZodOptional<z.ZodObject<{ horas_dia: typeof hora; intervalo: typeof hora }>>>),
  }).optional(),
  horario_entrada: hora.optional(),
  horario_saida: hora.optional(),
  quantidade: z.coerce.number().int().min(1).max(20),
  /** Só no estágio: a vaga aceita estudante do ensino médio (grava a escolaridade 31, "Ensino médio"). */
  aceita_ensino_medio: z.preprocess(
    (value) => (value === "sim" || value === true ? true : value === "nao" || value === false ? false : undefined),
    z.boolean().optional(),
  ),
}).superRefine((value, ctx) => {
  regrasDaVaga(value, ctx);
  if (!value.a_combinar) {
    if (!value.horario_entrada) ctx.addIssue({ code: "custom", message: "Informe o horário de entrada.", path: ["horario_entrada"] });
    if (!value.horario_saida) ctx.addIssue({ code: "custom", message: "Informe o horário de saída.", path: ["horario_saida"] });
  } else if (!DIAS_ESCALA.some((dia) => value.a_combinar?.dias[dia])) {
    ctx.addIssue({ code: "custom", message: "Marque pelo menos um dia de trabalho.", path: ["folga"] });
  }
  if (value.tipo === "estagio" && value.aceita_ensino_medio === undefined) {
    ctx.addIssue({ code: "custom", message: "Diga se a vaga de estágio aceita estudante do ensino médio.", path: ["aceita_ensino_medio"] });
  }
});

/** Modelo global: os mesmos campos da vaga, sem empresa e sem quantidade. Um por cargo e modalidade. */
export const modeloVagaSchema = vagaCampos.superRefine(regrasDaVaga);

export type GrupoCreate = z.infer<typeof grupoCreateSchema>;
export type EmpresaCadastro = z.infer<typeof empresaCadastroSchema>;
export type VagaCadastro = z.infer<typeof vagaCadastroSchema>;
export type ModeloVaga = z.infer<typeof modeloVagaSchema>;
