import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Pool } from "pg";
import { z } from "zod";
import { AppError } from "../lib/errors.js";
import type { AppConfig } from "../config.js";
import {
  apagarIntegracao, atualizarIntegracao, configSchema, criarIntegracao, integracaoSchema, lerConfig, listarIntegracoes, salvarConfig,
} from "./config.js";
import type { CrmAtendimentoService } from "../crm-atendimento/servico.js";
import { AssistenteService } from "./servico.js";
import { estadoWorker } from "./worker.js";

const ok = <T>(data: T) => ({ success: true as const, data, meta: {} });
const id = z.object({ id: z.string().min(1).max(64) });
const pagina = z.object({ antes: z.string().datetime({ offset: true }).optional(), limite: z.coerce.number().int().min(1).max(100).optional() });

/**
 * DNA AI no monólito. As rotas /api/v1/assistente/* passam pelo hook global (sessão + página "assistente") e ainda
 * conferem aqui o usuário real e a flag DNA_AI_ENABLED. As de /api/v1/configuracoes/assistente/* são só do administrador
 * (hook global do prefixo /configuracoes) e funcionam com o assistente desligado, para configurar antes de ligar.
 */
export function registrarAssistente(app: FastifyInstance, deps: {
  db: Pool; config: AppConfig; crm?: CrmAtendimentoService;
  acesso?: { daSessao(sub: string, email?: string): Promise<{ admin: boolean }> };
}) {
  const svc = new AssistenteService({ db: deps.db, config: deps.config, log: app.log, mcp: () => app.mcp });
  const api = app.withTypeProvider<ZodTypeProvider>();
  const usuario = async (request: FastifyRequest) => {
    svc.exigirLigado();
    return svc.usuarioDaSessao(String(request.user?.sub ?? ""));
  };
  const base = "/api/v1/assistente";

  api.get(`${base}/estado`, async (request) => {
    svc.exigirLigado();
    return ok(await svc.estado(await svc.usuarioDaSessao(String(request.user?.sub ?? ""))));
  });

  // Bloco guiado "Quais pessoas estão sem resposta?": etapas do funil para o colaborador escolher (com a contagem dos cards dele).
  api.get(`${base}/crm/etapas`, async (request) => {
    const u = await usuario(request);
    if (!deps.crm) return ok({ disponivel: false, funil: null, etapas: [], recorte: "sem_vinculo", contagem: false });
    const sessao = deps.acesso ? await deps.acesso.daSessao(String(request.user?.sub ?? ""), (request.user as { email?: string } | undefined)?.email) : { admin: false };
    try {
      return ok({ disponivel: true, ...(await deps.crm.etapasParaUsuario(u, sessao.admin)) });
    } catch (e) {
      if (e instanceof AppError && e.statusCode < 500) throw e;
      return ok({ disponivel: false, funil: null, etapas: [], recorte: "sem_vinculo", contagem: false });
    }
  });

  api.get(`${base}/conversas`, { schema: { querystring: pagina } }, async (request) => {
    const u = await usuario(request);
    return ok(await svc.listarConversas(u.id, request.query.antes, request.query.limite ?? 30));
  });
  api.post(`${base}/conversas`, { schema: { body: z.object({ titulo: z.string().max(200).optional() }).optional() } }, async (request) => {
    const u = await usuario(request);
    return ok(await svc.criarConversa(u.id, request.body?.titulo));
  });
  // Renomear e compartilhar com a equipe: só o dono.
  api.patch(`${base}/conversas/:id`, {
    schema: { params: id, body: z.object({ titulo: z.string().trim().min(1).max(200).optional(), compartilhada: z.boolean().optional() }) },
  }, async (request) => {
    const u = await usuario(request);
    return ok(await svc.atualizar(u.id, request.params.id, request.body));
  });
  // Conversas compartilhadas por outros colegas (somente leitura) e cópia para continuar.
  api.get(`${base}/compartilhadas`, { schema: { querystring: pagina } }, async (request) => {
    const u = await usuario(request);
    return ok(await svc.listarCompartilhadas(u.id, request.query.antes, request.query.limite ?? 30));
  });
  api.post(`${base}/conversas/:id/copiar`, { schema: { params: id } }, async (request) => {
    const u = await usuario(request);
    return ok(await svc.copiar(u.id, request.params.id));
  });
  // Imagem anexada (dono da conversa ou conversa compartilhada).
  api.get(`${base}/anexos/:id`, { schema: { params: id } }, async (request, reply) => {
    const u = await usuario(request);
    const anexo = await svc.anexo(u.id, request.params.id);
    return reply
      .header("content-type", anexo.mime)
      .header("cache-control", "private, max-age=3600")
      .header("content-disposition", "inline")
      .header("x-content-type-options", "nosniff")
      .send(anexo.dados);
  });
  api.delete(`${base}/conversas/:id`, { schema: { params: id } }, async (request) => {
    const u = await usuario(request);
    return ok(await svc.apagar(u.id, request.params.id));
  });
  api.get(`${base}/conversas/:id/mensagens`, { schema: { params: id, querystring: pagina } }, async (request) => {
    const u = await usuario(request);
    return ok(await svc.mensagens(u.id, request.params.id, request.query.antes, request.query.limite ?? 50));
  });

  // Geração em SSE: erros antes de abrir o stream saem em JSON (limites, orçamento, worker fora); depois, como eventos.
  api.post(`${base}/conversas/:id/mensagens`, {
    // Até 4 imagens de 4 MB em base64 (~22 MB) cabem no limite desta rota.
    bodyLimit: 24 * 1024 * 1024,
    schema: {
      params: id,
      body: z.object({
        conteudo: z.string().trim().max(12_000).default(""),
        cliente_id: z.string().uuid(),
        imagens: z.array(z.object({ mime: z.string().max(30), dados: z.string().min(8).max(6_000_000) })).max(4).optional(),
      }),
    },
  }, async (request, reply) => {
    const u = await usuario(request);
    await svc.gerar(u, request.params.id, { modo: "nova", conteudo: request.body.conteudo, clienteId: request.body.cliente_id, imagens: request.body.imagens }, reply.raw, () => reply.hijack());
  });
  api.post(`${base}/conversas/:id/regenerar`, { schema: { params: id, body: z.object({ cliente_id: z.string().uuid() }) } }, async (request, reply) => {
    const u = await usuario(request);
    await svc.gerar(u, request.params.id, { modo: "regenerar", clienteId: request.body.cliente_id }, reply.raw, () => reply.hijack());
  });

  api.post(`${base}/mensagens/:id/feedback`, {
    schema: { params: id, body: z.object({ valor: z.union([z.literal(1), z.literal(-1), z.literal(0)]), comentario: z.string().max(500).optional() }) },
  }, async (request) => {
    const u = await usuario(request);
    return ok(await svc.feedback(u.id, request.params.id, request.body.valor, request.body.comentario));
  });

  // ---------------------------------------------------------------- administração (só administrador, pelo hook de /configuracoes)
  const adm = "/api/v1/configuracoes/assistente";
  api.get(adm, async () => ok({ ...(await lerConfig(deps.db)), modelo_padrao: deps.config.DNA_AI_MODELO_PADRAO || deps.config.LUNA_MODEL }));
  api.put(adm, { schema: { body: configSchema } }, async (request) => ok(await salvarConfig(deps.db, request.body, String(request.user?.sub ?? ""))));
  api.get(`${adm}/integracoes`, async () => ok(await listarIntegracoes(deps.db)));
  api.post(`${adm}/integracoes`, { schema: { body: integracaoSchema } }, async (request) => ok(await criarIntegracao(deps.db, request.body)));
  api.patch(`${adm}/integracoes/:id`, { schema: { params: id, body: integracaoSchema } }, async (request) => ok(await atualizarIntegracao(deps.db, request.params.id, request.body)));
  api.delete(`${adm}/integracoes/:id`, { schema: { params: id } }, async (request) => {
    await apagarIntegracao(deps.db, request.params.id);
    return ok({ ok: true });
  });
  api.get(`${adm}/consumo`, { schema: { querystring: z.object({ mes: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() }) } }, async (request) => {
    const mes = request.query.mes ?? new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }).slice(0, 7);
    return ok(await svc.consumo(mes));
  });
  api.get(`${adm}/status`, async () => {
    const [worker, integracoes, erros, cfg] = await Promise.all([
      estadoWorker(deps.config.DNA_AI_WORKER_URL), listarIntegracoes(deps.db), svc.errosRecentes(), lerConfig(deps.db),
    ]);
    return ok({
      flag: { DNA_AI_ENABLED: deps.config.DNA_AI_ENABLED, ativo_no_painel: cfg.ativo },
      worker: { configurado: Boolean(deps.config.DNA_AI_WORKER_URL) && deps.config.DNA_AI_WORKER_SECRET.length >= 32, ...worker },
      mcp_interno_ligado: Boolean(app.mcp),
      integracoes: integracoes.map((i) => ({ id: i.id, nome: i.nome, tipo: i.tipo, ativa: i.ativa, ultimo_erro: i.ultimo_erro, ultimo_erro_em: i.ultimo_erro_em })),
      erros,
    });
  });

  // Vínculo colaborador ↔ atendente do CRM (as ferramentas de atendimento só mostram as conversas do atendente vinculado).
  api.get(`${adm}/crm-vinculos`, async () => {
    if (!deps.crm) return ok({ crm_disponivel: false, atendentes: [], usuarios: [] });
    return ok(await deps.crm.painelVinculos());
  });
  api.put(`${adm}/crm-vinculos/:id`, {
    schema: { params: z.object({ id: z.string().uuid() }), body: z.object({ crm_usuario_id: z.string().trim().min(1).max(64).nullable() }) },
  }, async (request) => {
    if (!deps.crm) throw new AppError(503, "CRM_INDISPONIVEL", "Integração com o CRM não configurada.");
    return ok({ vinculo: await deps.crm.definirVinculo(request.params.id, request.body.crm_usuario_id) });
  });

  // Retenção: a cada 6 horas (sem efeito colateral se rodar em mais de uma réplica).
  const retencao = setInterval(() => {
    void svc.aplicarRetencao().then((n) => { if (n) app.log.info({ conversas: n }, "dna-ai: retenção aplicada"); }).catch(() => undefined);
  }, 6 * 3_600_000);
  retencao.unref();
  app.addHook("onClose", async () => clearInterval(retencao));
  return svc;
}
