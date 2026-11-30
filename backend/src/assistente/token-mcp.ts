import type Provider from "oidc-provider";
import type { Pool } from "pg";
import { recursoDaIntegracao, type McpConfig } from "../mcp/config.js";
import { ESCOPO_LEITURA } from "../mcp/oauth.js";

/** Identifica nas auditorias do MCP as chamadas feitas pelo DNA AI (o ChatGPT aparece com o client_id dele). */
export const CLIENTE_DNA_AI = "dna-ai-painel";

/**
 * Token MCP do PRÓPRIO usuário logado no painel, para uma integração interna, só leitura e de vida curta.
 * O monólito é o servidor de autorização do MCP: depois de conferir a sessão do painel, ele emite o token como faria
 * ao fim de um consentimento OAuth. Não existe conta administrativa global: o token carrega o usuário real, e o MCP
 * aplica as mesmas regras do ChatGPT a cada chamada (usuário ativo, vínculo com a integração, ferramentas, abrangência,
 * escopo, limite e auditoria). O token nunca vai ao navegador nem ao modelo; vai só ao worker, pela rede privada.
 */
export async function emitirTokenMcp(provider: Provider, mcp: McpConfig, usuarioId: string, slug: string, ttlSegundos: number) {
  const recurso = recursoDaIntegracao(mcp, slug);
  const grant = new provider.Grant({ accountId: usuarioId, clientId: CLIENTE_DNA_AI });
  grant.addResourceScope(recurso, ESCOPO_LEITURA);
  // Grant.save(ttl) aceita o prazo em segundos (os tipos do pacote não declaram o parâmetro).
  const grantId = await (grant as unknown as { save(ttl: number): Promise<string> }).save(ttlSegundos);
  const token = new provider.AccessToken({
    accountId: usuarioId,
    clientId: CLIENTE_DNA_AI,
    grantId,
    scope: ESCOPO_LEITURA,
    aud: recurso,
    expiresIn: ttlSegundos,
    gty: "dna_ai",
  } as never);
  const valor = await token.save();
  return {
    token: valor,
    recurso,
    /** Revoga assim que a resposta termina (o prazo curto é só a rede de segurança). */
    async revogar() {
      await token.destroy().catch(() => undefined);
      await grant.destroy().catch(() => undefined);
    },
  };
}

/** O usuário está vinculado a essa integração MCP ativa? (mesma regra que o MCP confere; aqui só para avisar antes). */
export async function usuarioVinculado(db: Pool, usuarioId: string, slug: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM dna_work.mcp_integracao i JOIN dna_work.mcp_integracao_usuario v ON v.id_integracao = i.id
     WHERE i.slug = $1 AND i.ativa = true AND v.id_usuario::text = $2 LIMIT 1`,
    [slug, usuarioId],
  ).catch(() => ({ rows: [] as unknown[] }));
  return rows.length > 0;
}

/** Integrações MCP ativas em que o usuário está vinculado (usadas quando a aba Assistente IA não define a interna). */
export async function integracoesDoUsuario(db: Pool, usuarioId: string): Promise<Array<{ id: string; slug: string; nome: string }>> {
  const { rows } = await db.query(
    `SELECT i.id::text AS id, i.slug, i.nome FROM dna_work.mcp_integracao i JOIN dna_work.mcp_integracao_usuario v ON v.id_integracao = i.id
     WHERE i.ativa = true AND v.id_usuario::text = $1 ORDER BY i.criado_em LIMIT 3`,
    [usuarioId],
  ).catch(() => ({ rows: [] as Array<{ id: string; slug: string; nome: string }> }));
  return rows;
}
