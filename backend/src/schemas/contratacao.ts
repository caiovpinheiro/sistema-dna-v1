import { z } from "zod";
import { isoDateSchema, pageSchema } from "./common.js";

export const contratacaoCreateSchema = z.object({
  id_candidato: z.string().trim().min(1),
  id_vaga: z.string().trim().min(1),
  id_empresa: z.string().trim().min(1).optional(),
  data_inicio: isoDateSchema,
  data_fim: isoDateSchema.optional(),
  id_processo: z.string().uuid().optional(),
});

export const contratacaoEncerrarSchema = z.object({
  data_encerramento: isoDateSchema,
  motivo: z.string().trim().min(1).max(200).optional(),
  motivo_interno: z.string().trim().max(8000).optional(),
  avaliacao: z.enum(["Excelente", "Muito bom", "Bom", "Regular", "Insuficiente"]).optional(),
  resumo: z.string().trim().max(8000).optional(),
});

/** Editar a rescisão já gerada: mesmos campos da tela, com motivo e data obrigatórios. */
export const rescisaoEditarSchema = z.object({
  data_encerramento: isoDateSchema,
  motivo: z.string().trim().min(1).max(200),
  motivo_interno: z.string().trim().max(8000).optional(),
  avaliacao: z.enum(["Excelente", "Muito bom", "Bom", "Regular", "Insuficiente"]).optional(),
  resumo: z.string().trim().max(8000).optional(),
  /** Quem assina esta rescisão (nome e e-mail por parte). Vale só para esta rescisão; não muda os cadastros. */
  assinantes: z.array(z.object({
    papel: z.enum(["Candidato", "Responsável legal", "Empresa", "Instituição de Ensino Diretor", "Agente"]),
    nome: z.string().trim().min(1, "Informe o nome de quem assina.").max(200),
    email: z.union([z.literal(""), z.string().trim().toLowerCase().email("E-mail de quem assina inválido.").max(200)]),
  })).max(4).optional(),
});

export const contratacaoTrocarVagaSchema = z.object({
  id_vaga: z.string().trim().min(1),
});

/**
 * Corrige as datas da contratação (ativa ou encerrada). data_fim: omitida mantém, null apaga a previsão.
 * data_encerramento só vale para contratação encerrada (encerrar continua sendo pela rescisão).
 */
export const contratacaoDatasSchema = z.object({
  data_inicio: isoDateSchema,
  data_fim: isoDateSchema.nullable().optional(),
  data_encerramento: isoDateSchema.optional(),
});

export const contratacaoListSchema = z.object({
  ...pageSchema,
  q: z.string().trim().optional(),
  id_empresa: z.string().trim().optional(),
  id_vaga: z.string().trim().optional(),
  id_candidato: z.string().trim().optional(),
  regime: z.enum(["clt", "estagio"]).optional(),
  status: z.coerce.number().int().optional(),
  /** "1": além do status pedido, traz também quem já tem rescisão gerada (aba Rescisão), com a situação da assinatura. */
  rescisao: z.enum(["1"]).optional(),
  inicio_de: isoDateSchema.optional(),
  inicio_ate: isoDateSchema.optional(),
  /** Data da rescisão (demissão) entre: a da rescisão gerada, senão a de encerramento do vínculo. Ativos ficam de fora. */
  rescisao_de: isoDateSchema.optional(),
  rescisao_ate: isoDateSchema.optional(),
});

export type ContratacaoCreate = z.infer<typeof contratacaoCreateSchema>;
export type ContratacaoEncerrar = z.infer<typeof contratacaoEncerrarSchema>;
export type RescisaoEditar = z.infer<typeof rescisaoEditarSchema>;
export type ContratacaoTrocarVaga = z.infer<typeof contratacaoTrocarVagaSchema>;
export type ContratacaoDatas = z.infer<typeof contratacaoDatasSchema>;
export type ContratacaoListQuery = z.infer<typeof contratacaoListSchema>;
