import { z } from "zod";

const url = z.string().url().max(2000).refine((v) => /^https?:\/\//i.test(v), "A URL precisa usar http(s).");

const autenticacao = z.discriminatedUnion("tipo", [
  // Token MCP do próprio usuário (vida curta). Só caracteres visíveis: nada de quebra de linha em cabeçalho.
  z.object({ tipo: z.literal("bearer"), token: z.string().regex(/^[\x21-\x7E]{1,4096}$/) }),
  // O nome é validado na hora de usar (fora do padrão DNA_AI_MCP_* = integração indisponível, não 400).
  z.object({ tipo: z.literal("ambiente"), variavel: z.string().min(1).max(200) }),
  z.object({ tipo: z.literal("nenhuma") }),
]);

export const integracaoSchema = z.object({
  id: z.string().min(1).max(100),
  nome: z.string().min(1).max(200),
  prefixo: z.string().min(1).max(40),
  url,
  autenticacao,
});

export const corpoSchema = z.object({
  requisicao_id: z.string().uuid(),
  usuario: z.object({
    id: z.string().min(1).max(100),
    primeiro_nome: z.string().max(100).nullish(),
  }),
  modelo: z.string().regex(/^[A-Za-z0-9._:-]{1,100}$/),
  instrucoes: z.string().max(50_000).default(""),
  historico: z.array(z.object({
    papel: z.enum(["user", "assistant"]),
    conteudo: z.string().max(200_000),
    // Imagens da pergunta (só a mais recente costuma trazer). Base64 puro, sem o prefixo data:.
    imagens: z.array(z.object({
      mime: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]),
      base64: z.string().min(8).max(6_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
    })).max(4).optional(),
  })).min(1).max(500),
  limites: z.object({
    max_tokens_saida: z.number().int().min(16).max(128_000).default(2000),
    max_chamadas_ferramentas: z.number().int().min(0).max(100).default(8),
    max_rodadas: z.number().int().min(1).max(30).default(6),
    timeout_geracao_ms: z.number().int().min(1000).max(900_000).default(120_000),
    timeout_ferramenta_ms: z.number().int().min(500).max(300_000).default(25_000),
  }).default({}),
  integracoes: z.array(integracaoSchema).max(20).default([]),
});

export type Corpo = z.infer<typeof corpoSchema>;
export type Integracao = z.infer<typeof integracaoSchema>;
