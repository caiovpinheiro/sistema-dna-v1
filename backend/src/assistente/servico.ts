import { randomUUID } from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import type { ServerResponse } from "node:http";
import type { Pool } from "pg";
import type { AppConfig } from "../config.js";
import { AppError } from "../lib/errors.js";
import type { McpRuntime } from "../mcp/index.js";
import { lerConfig, listarIntegracoes, registrarErroIntegracao, SUGESTOES, uuidOuNull, type ConfigAssistente } from "./config.js";
import { emitirTokenMcp, integracoesDoUsuario, usuarioVinculado } from "./token-mcp.js";
import { lerEventos, pedirResposta, WorkerIndisponivel, type PedidoWorker } from "./worker.js";

const FUSO = "America/Sao_Paulo";
const MAX_CONTEUDO = 12_000;
const MAX_HISTORICO_CARACTERES = 8_000;

export type UsuarioAssistente = { id: string; nome: string };
type Ferramenta = { nome: string; integracao: string; estado: string };

export type Deps = { db: Pool; config: AppConfig; log: FastifyBaseLogger; mcp: () => McpRuntime | undefined };

const iso = (v: unknown) => (v ? new Date(String(v)).toISOString() : null);
const tituloDe = (texto: string) => {
  const limpo = texto.replace(/\s+/g, " ").trim();
  return limpo.length > 60 ? `${limpo.slice(0, 57).trimEnd()}…` : limpo || "Nova conversa";
};
const rotuloDe = (nome: string) => `Consultando ${nome.replace(/^[a-z0-9]+__/, "").replace(/_/g, " ")}`;

/** Motivo legível de uma resposta que terminou com erro, a partir do código gravado em ai_mensagem.erro_codigo. */
export function mensagemDoErro(codigo: unknown): string {
  const c = typeof codigo === "string" ? codigo : "";
  const textos: Record<string, string> = {
    TIMEOUT: "A resposta demorou demais e foi encerrada. Tente uma pergunta mais curta ou mais específica.",
    OPENAI_INDISPONIVEL: "O serviço de IA estava indisponível. Tente de novo em instantes.",
    LIMITE_OPENAI: "O serviço de IA atingiu o limite de uso. Tente de novo em instantes.",
    DNA_AI_INDISPONIVEL: "A conexão com o DNA AI caiu. Tente de novo.",
    INTERNO: "Erro interno ao gerar a resposta.",
  };
  return textos[c] ?? (c ? `Não foi possível concluir esta resposta (código ${c}).` : "Não foi possível concluir esta resposta.");
}

export class AssistenteService {
  constructor(private readonly deps: Deps) {}

  // ---------------------------------------------------------------- identidade e disponibilidade

  /** O usuário da sessão precisa existir em app_usuario (o administrador do ambiente ganha a linha ao entrar). */
  async usuarioDaSessao(sub: string): Promise<UsuarioAssistente> {
    const id = uuidOuNull(sub);
    if (!id) throw new AppError(403, "ENTRE_DE_NOVO", "Saia e entre de novo no painel para usar o DNA AI.");
    const { rows } = await this.deps.db.query("SELECT id::text AS id, nome FROM dna_work.app_usuario WHERE id = $1 AND ativo = true", [id]);
    if (!rows[0]) throw new AppError(403, "SEM_ACESSO", "Seu acesso está desativado.");
    return { id: rows[0].id, nome: rows[0].nome };
  }

  exigirLigado() {
    if (!this.deps.config.DNA_AI_ENABLED) throw new AppError(404, "DNA_AI_DESLIGADO", "O DNA AI está desligado.");
  }

  async estado(usuario: UsuarioAssistente) {
    const cfg = await lerConfig(this.deps.db);
    const hoje = await this.mensagensHoje(usuario.id);
    let motivo: string | null = null;
    if (!this.deps.config.DNA_AI_ENABLED) motivo = "O DNA AI está desligado.";
    else if (!cfg.ativo) motivo = "O DNA AI foi pausado pela administração.";
    else if (!this.deps.config.DNA_AI_WORKER_URL || this.deps.config.DNA_AI_WORKER_SECRET.length < 32) motivo = "O DNA AI ainda não foi configurado no servidor.";
    return {
      habilitado: motivo === null,
      motivo,
      modelo: this.modelo(cfg),
      sugestoes: SUGESTOES,
      uso: { mensagens_hoje: hoje, limite_diario: cfg.mensagens_por_dia },
      anexos: LIMITE_IMAGENS,
    };
  }

  private modelo(cfg: ConfigAssistente) {
    return cfg.modelo || this.deps.config.DNA_AI_MODELO_PADRAO || this.deps.config.LUNA_MODEL;
  }

  // ---------------------------------------------------------------- conversas (sempre filtradas pelo usuário)

  async listarConversas(usuarioId: string, antes: string | undefined, limite: number) {
    const { rows } = await this.deps.db.query(
      `SELECT id::text AS id, titulo, atualizado_em, compartilhada FROM dna_work.ai_conversa
       WHERE id_usuario = $1 AND ($2::timestamptz IS NULL OR atualizado_em < $2::timestamptz)
       ORDER BY atualizado_em DESC LIMIT $3`,
      [usuarioId, antes ?? null, limite + 1],
    );
    const itens = rows.slice(0, limite).map((r) => ({ id: r.id, titulo: r.titulo, atualizado_em: iso(r.atualizado_em), compartilhada: r.compartilhada === true }));
    return { itens, proximo: rows.length > limite ? itens[itens.length - 1].atualizado_em : null };
  }

  /** Conversas compartilhadas por OUTROS colegas (as próprias aparecem em "minhas"). */
  async listarCompartilhadas(usuarioId: string, antes: string | undefined, limite: number) {
    const { rows } = await this.deps.db.query(
      `SELECT c.id::text AS id, c.titulo, c.atualizado_em, u.nome AS dono FROM dna_work.ai_conversa c
       JOIN dna_work.app_usuario u ON u.id = c.id_usuario
       WHERE c.compartilhada AND c.id_usuario <> $1 AND ($2::timestamptz IS NULL OR c.atualizado_em < $2::timestamptz)
       ORDER BY c.atualizado_em DESC LIMIT $3`,
      [usuarioId, antes ?? null, limite + 1],
    );
    const itens = rows.slice(0, limite).map((r) => ({ id: r.id, titulo: r.titulo, atualizado_em: iso(r.atualizado_em), dono: { nome: r.dono } }));
    return { itens, proximo: rows.length > limite ? itens[itens.length - 1].atualizado_em : null };
  }

  async criarConversa(usuarioId: string, titulo?: string) {
    const { rows } = await this.deps.db.query(
      "INSERT INTO dna_work.ai_conversa (id, id_usuario, titulo) VALUES ($1, $2, $3) RETURNING id::text AS id, titulo, atualizado_em",
      [randomUUID(), usuarioId, titulo?.trim() ? tituloDe(titulo) : "Nova conversa"],
    );
    return { id: rows[0].id, titulo: rows[0].titulo, atualizado_em: iso(rows[0].atualizado_em), compartilhada: false };
  }

  private async conversaDoUsuario(usuarioId: string, id: string) {
    const conversa = uuidOuNull(id);
    const { rows } = conversa
      ? await this.deps.db.query("SELECT id::text AS id, titulo FROM dna_work.ai_conversa WHERE id = $1 AND id_usuario = $2", [conversa, usuarioId])
      : { rows: [] as Array<{ id: string; titulo: string }> };
    // Conversa de outro usuário responde igual a inexistente (não revela que existe).
    if (!rows[0]) throw new AppError(404, "CONVERSA_NAO_ENCONTRADA", "Conversa não encontrada.");
    return rows[0] as { id: string; titulo: string };
  }

  /** Conversa que o usuário pode LER: a própria ou uma compartilhada com a equipe. */
  private async conversaVisivel(usuarioId: string, id: string) {
    const conversa = uuidOuNull(id);
    const { rows } = conversa
      ? await this.deps.db.query(
        `SELECT c.id::text AS id, c.titulo, c.compartilhada, c.id_usuario::text AS dono_id, u.nome AS dono FROM dna_work.ai_conversa c
         JOIN dna_work.app_usuario u ON u.id = c.id_usuario WHERE c.id = $1 AND (c.id_usuario = $2 OR c.compartilhada)`,
        [conversa, usuarioId],
      )
      : { rows: [] as Array<Record<string, unknown>> };
    if (!rows[0]) throw new AppError(404, "CONVERSA_NAO_ENCONTRADA", "Conversa não encontrada.");
    const r = rows[0];
    return { id: String(r.id), titulo: String(r.titulo), compartilhada: r.compartilhada === true, sou_dono: r.dono_id === usuarioId, dono: { nome: String(r.dono) } };
  }

  /** Renomear e compartilhar: só o dono. */
  async atualizar(usuarioId: string, id: string, dados: { titulo?: string; compartilhada?: boolean }) {
    await this.conversaDoUsuario(usuarioId, id);
    const { rows } = await this.deps.db.query(
      `UPDATE dna_work.ai_conversa SET titulo = coalesce($3, titulo),
         compartilhada = coalesce($4, compartilhada),
         compartilhada_em = CASE WHEN $4::boolean IS TRUE AND NOT compartilhada THEN now() WHEN $4::boolean IS FALSE THEN NULL ELSE compartilhada_em END
       WHERE id = $1 AND id_usuario = $2 RETURNING id::text AS id, titulo, atualizado_em, compartilhada`,
      [id, usuarioId, dados.titulo !== undefined ? tituloDe(dados.titulo) : null, dados.compartilhada ?? null],
    );
    return { id: rows[0].id, titulo: rows[0].titulo, atualizado_em: iso(rows[0].atualizado_em), compartilhada: rows[0].compartilhada === true };
  }

  /** "Continuar numa cópia minha": copia mensagens e anexos de uma conversa visível para uma conversa nova do usuário. */
  async copiar(usuarioId: string, id: string) {
    const origem = await this.conversaVisivel(usuarioId, id);
    const cliente = await this.deps.db.connect();
    try {
      await cliente.query("BEGIN");
      const novaId = randomUUID();
      const titulo = tituloDe(`Cópia de ${origem.titulo}`);
      const { rows: criada } = await cliente.query(
        "INSERT INTO dna_work.ai_conversa (id, id_usuario, titulo) VALUES ($1, $2, $3) RETURNING id::text AS id, titulo, atualizado_em",
        [novaId, usuarioId, titulo],
      );
      const { rows: msgs } = await cliente.query(
        `SELECT id::text AS id, papel, conteudo, estado, modelo, ferramentas, criado_em FROM dna_work.ai_mensagem
         WHERE id_conversa = $1 AND estado IN ('completa', 'interrompida') ORDER BY criado_em, papel DESC`,
        [origem.id],
      );
      for (const m of msgs) {
        const nova = randomUUID();
        // Tokens e custo ficam zerados na cópia: o consumo já foi contado na conversa original.
        await cliente.query(
          `INSERT INTO dna_work.ai_mensagem (id, id_conversa, id_usuario, papel, conteudo, estado, modelo, ferramentas, criado_em)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)`,
          [nova, novaId, usuarioId, m.papel, m.conteudo, m.estado, m.modelo, JSON.stringify(m.ferramentas ?? []), m.criado_em],
        );
        await cliente.query(
          `INSERT INTO dna_work.ai_anexo (id, id_mensagem, id_usuario, mime, tamanho, dados, posicao)
           SELECT gen_random_uuid(), $2, $3, mime, tamanho, dados, posicao FROM dna_work.ai_anexo WHERE id_mensagem = $1`,
          [m.id, nova, usuarioId],
        );
      }
      await cliente.query("COMMIT");
      return { id: criada[0].id, titulo: criada[0].titulo, atualizado_em: iso(criada[0].atualizado_em), compartilhada: false };
    } catch (erro) {
      await cliente.query("ROLLBACK");
      throw erro;
    } finally {
      cliente.release();
    }
  }

  /** Imagem anexada: só o dono da conversa ou, se ela estiver compartilhada, quem usa o DNA AI. */
  async anexo(usuarioId: string, anexoId: string) {
    const id = uuidOuNull(anexoId);
    const { rows } = id
      ? await this.deps.db.query(
        `SELECT a.mime, a.dados FROM dna_work.ai_anexo a JOIN dna_work.ai_mensagem m ON m.id = a.id_mensagem
         JOIN dna_work.ai_conversa c ON c.id = m.id_conversa WHERE a.id = $1 AND (c.id_usuario = $2 OR c.compartilhada)`,
        [id, usuarioId],
      )
      : { rows: [] as Array<{ mime: string; dados: Buffer }> };
    if (!rows[0]) throw new AppError(404, "ANEXO_NAO_ENCONTRADO", "Imagem não encontrada.");
    return { mime: String(rows[0].mime), dados: rows[0].dados as Buffer };
  }

  async apagar(usuarioId: string, id: string) {
    await this.conversaDoUsuario(usuarioId, id);
    await this.deps.db.query("DELETE FROM dna_work.ai_conversa WHERE id = $1 AND id_usuario = $2", [id, usuarioId]);
    return { ok: true };
  }

  async mensagens(usuarioId: string, id: string, antes: string | undefined, limite: number) {
    const conversa = await this.conversaVisivel(usuarioId, id);
    const { rows } = await this.deps.db.query(
      `SELECT id::text AS id, papel, conteudo, estado, ferramentas, feedback, erro_codigo, criado_em FROM dna_work.ai_mensagem
       WHERE id_conversa = $1 AND ($2::timestamptz IS NULL OR criado_em < $2::timestamptz)
       ORDER BY criado_em DESC, papel DESC LIMIT $3`,
      [conversa.id, antes ?? null, limite + 1],
    );
    const pagina = rows.slice(0, limite);
    const ids = pagina.map((r) => r.id);
    const { rows: anexos } = ids.length
      ? await this.deps.db.query(
        "SELECT id::text AS id, id_mensagem::text AS id_mensagem, mime, tamanho FROM dna_work.ai_anexo WHERE id_mensagem = ANY($1::uuid[]) ORDER BY posicao",
        [ids],
      )
      : { rows: [] as Array<Record<string, unknown>> };
    const anexosDe = (idMensagem: string) => anexos.filter((a) => a.id_mensagem === idMensagem).map((a) => ({ id: String(a.id), mime: String(a.mime), tamanho: Number(a.tamanho) }));
    const itens = pagina.reverse().map((r) => ({
      id: r.id, papel: r.papel, conteudo: r.conteudo, estado: r.estado === "gerando" ? "interrompida" : r.estado,
      ferramentas: Array.isArray(r.ferramentas) ? r.ferramentas : [],
      // Feedback é do dono; quem só lê vê 0.
      feedback: conversa.sou_dono ? Number(r.feedback) : 0,
      anexos: anexosDe(r.id), criado_em: iso(r.criado_em),
      // Ao reabrir a conversa, a resposta com erro mostra o motivo (o texto do stream não fica gravado).
      ...(r.estado === "erro" ? { erro_mensagem: mensagemDoErro(r.erro_codigo) } : {}),
    }));
    return { conversa, itens, proximo: rows.length > limite ? itens[0].criado_em : null };
  }

  async feedback(usuarioId: string, mensagemId: string, valor: number, comentario?: string) {
    const id = uuidOuNull(mensagemId);
    const { rowCount } = id
      ? await this.deps.db.query(
        `UPDATE dna_work.ai_mensagem SET feedback = $3, feedback_comentario = $4, feedback_em = now()
         WHERE id = $1 AND id_usuario = $2 AND papel = 'assistant'`,
        [id, usuarioId, valor, comentario?.trim() ? comentario.trim().slice(0, 500) : null],
      )
      : { rowCount: 0 };
    if (!rowCount) throw new AppError(404, "MENSAGEM_NAO_ENCONTRADA", "Mensagem não encontrada.");
    return { ok: true };
  }

  // ---------------------------------------------------------------- limites e orçamento (aplicados aqui, no servidor)

  private async mensagensHoje(usuarioId: string): Promise<number> {
    const { rows } = await this.deps.db.query(
      `SELECT count(*)::int AS n FROM dna_work.ai_mensagem
       WHERE id_usuario = $1 AND papel = 'user' AND criado_em >= (date_trunc('day', now() AT TIME ZONE '${FUSO}') AT TIME ZONE '${FUSO}')`,
      [usuarioId],
    ).catch(() => ({ rows: [{ n: 0 }] }));
    return Number(rows[0]?.n ?? 0);
  }

  private async gastoDoMes(): Promise<number> {
    const { rows } = await this.deps.db.query(
      `SELECT coalesce(sum(custo_usd), 0)::float AS total FROM dna_work.ai_mensagem
       WHERE criado_em >= (date_trunc('month', now() AT TIME ZONE '${FUSO}') AT TIME ZONE '${FUSO}')`,
    );
    return Number(rows[0]?.total ?? 0);
  }

  private async conferirLimites(usuarioId: string, cfg: ConfigAssistente) {
    const { rows } = await this.deps.db.query(
      `SELECT
         (SELECT count(*)::int FROM dna_work.ai_mensagem WHERE id_usuario = $1 AND papel = 'user' AND criado_em > now() - interval '1 minute') AS minuto,
         (SELECT count(*)::int FROM dna_work.ai_mensagem WHERE id_usuario = $1 AND estado = 'gerando' AND criado_em > now() - interval '5 minutes') AS gerando`,
      [usuarioId],
    );
    if (Number(rows[0].gerando) > 0) throw new AppError(409, "GERACAO_EM_ANDAMENTO", "Aguarde a resposta atual terminar ou interrompa-a.");
    if (Number(rows[0].minuto) >= cfg.mensagens_por_minuto) throw new AppError(429, "LIMITE_EXCEDIDO", "Muitas mensagens em pouco tempo. Aguarde um minuto.");
    if ((await this.mensagensHoje(usuarioId)) >= cfg.mensagens_por_dia) throw new AppError(429, "LIMITE_DIARIO", "Você atingiu o limite de mensagens de hoje.");
    if (cfg.orcamento_mensal_usd > 0 && (await this.gastoDoMes()) >= cfg.orcamento_mensal_usd) {
      throw new AppError(402, "ORCAMENTO_ESGOTADO", "O orçamento mensal do DNA AI foi atingido. Fale com a administração.");
    }
  }

  // ---------------------------------------------------------------- geração (proxy do stream do worker)

  /**
   * Gera uma resposta e a transmite ao navegador em SSE. `modo = "nova"` grava a pergunta; `"regenerar"` refaz a última resposta.
   * Erros antes do stream saem como AppError (JSON). Depois que o stream abre, tudo vira evento `erro` e a resposta é gravada.
   */
  async gerar(usuario: UsuarioAssistente, conversaId: string, entrada: { modo: "nova"; conteudo: string; clienteId: string; imagens?: ImagemEntrada[] } | { modo: "regenerar"; clienteId: string }, saida: ServerResponse, aoAbrir: () => void) {
    this.exigirLigado();
    const { db, config, log } = this.deps;
    const cfg = await lerConfig(db);
    if (!cfg.ativo) throw new AppError(503, "DNA_AI_PAUSADO", "O DNA AI foi pausado pela administração.");
    if (!config.DNA_AI_WORKER_URL || config.DNA_AI_WORKER_SECRET.length < 32) throw new AppError(503, "DNA_AI_INDISPONIVEL", "O DNA AI ainda não foi configurado no servidor.");
    const conversa = await this.conversaDoUsuario(usuario.id, conversaId);
    const clienteId = uuidOuNull(entrada.clienteId);
    if (!clienteId) throw new AppError(400, "CLIENTE_ID_INVALIDO", "Identificador do envio inválido.");
    const { rows: repetida } = await db.query("SELECT 1 FROM dna_work.ai_mensagem WHERE id_usuario = $1 AND cliente_id = $2", [usuario.id, clienteId]);
    if (repetida.length) throw new AppError(409, "DUPLICADA", "Essa mensagem já foi enviada.");
    await this.conferirLimites(usuario.id, cfg);

    // Histórico (só desta conversa e deste usuário), compactado: últimas N mensagens, cada uma limitada.
    const { rows: anteriores } = await db.query(
      `SELECT m.id::text AS id, m.papel, m.conteudo, m.estado, (SELECT count(*)::int FROM dna_work.ai_anexo a WHERE a.id_mensagem = m.id) AS anexos
       FROM dna_work.ai_mensagem m
       WHERE m.id_conversa = $1 AND m.id_usuario = $2 AND m.estado IN ('completa', 'interrompida') ORDER BY m.criado_em, m.papel DESC`,
      [conversa.id, usuario.id],
    );
    let historico = anteriores.map((m) => ({ id: m.id as string, papel: m.papel as "user" | "assistant", conteudo: String(m.conteudo), anexos: Number(m.anexos ?? 0) }));
    // Imagens só da pergunta mais recente vão ao modelo (as antigas viram uma nota, para não pagar de novo).
    let imagensUltima: ImagemValida[] = [];
    let substituir: string | null = null;
    if (entrada.modo === "regenerar") {
      // Resposta que deu erro não entra no histórico, mas é ela que o botão "Gerar de novo" refaz.
      const { rows: [comErro] } = await db.query(
        `SELECT m.id::text AS id, m.estado FROM dna_work.ai_mensagem m
         WHERE m.id_conversa = $1 AND m.id_usuario = $2 AND m.estado <> 'gerando' ORDER BY m.criado_em DESC, m.papel ASC LIMIT 1`,
        [conversa.id, usuario.id],
      );
      const ultima = historico[historico.length - 1];
      if (comErro?.estado === "erro") {
        substituir = String(comErro.id);
      } else {
        if (!ultima || ultima.papel !== "assistant") throw new AppError(409, "NADA_A_REGENERAR", "Não há resposta para regenerar.");
        substituir = ultima.id;
        historico = historico.slice(0, -1);
      }
      if (!historico.length || historico[historico.length - 1].papel !== "user") throw new AppError(409, "NADA_A_REGENERAR", "Não há pergunta para responder.");
      const pergunta = historico[historico.length - 1];
      if (pergunta.anexos > 0) {
        const { rows: salvas } = await db.query("SELECT mime, dados FROM dna_work.ai_anexo WHERE id_mensagem = $1 ORDER BY posicao", [pergunta.id]);
        imagensUltima = salvas.map((a) => ({ mime: String(a.mime), buffer: a.dados as Buffer }));
      }
    } else {
      imagensUltima = validarImagens(entrada.imagens);
      const conteudo = entrada.conteudo.trim();
      if (!conteudo && !imagensUltima.length) throw new AppError(400, "MENSAGEM_VAZIA", "Escreva uma mensagem ou anexe uma imagem.");
      historico.push({ id: "nova", papel: "user", conteudo: conteudo.slice(0, MAX_CONTEUDO), anexos: imagensUltima.length });
    }
    const omitidas = Math.max(0, historico.length - cfg.contexto_max_mensagens);
    const ultimaIndice = historico.length - 1;
    const contexto: PedidoWorker["historico"] = historico.slice(omitidas).map((m, i) => {
      const ehUltima = omitidas + i === ultimaIndice;
      let conteudo = m.conteudo.length > MAX_HISTORICO_CARACTERES ? `${m.conteudo.slice(0, MAX_HISTORICO_CARACTERES)}\n[…mensagem resumida]` : m.conteudo;
      if (!ehUltima && m.anexos > 0) conteudo = `${conteudo}\n[imagem anexada anteriormente]`.trim();
      if (ehUltima && imagensUltima.length) {
        return { papel: m.papel, conteudo: conteudo || "Analise a imagem anexada.", imagens: imagensUltima.map((img) => ({ mime: img.mime, base64: img.buffer.toString("base64") })) };
      }
      return { papel: m.papel, conteudo };
    });
    if (omitidas > 0 && contexto[0]) contexto[0] = { ...contexto[0], conteudo: `[${omitidas} mensagens mais antigas desta conversa foram omitidas.]\n\n${contexto[0].conteudo}` };

    // Integrações: cada uma com a identidade do usuário (interna) ou com o token do ambiente do worker (remota).
    const avisos: string[] = [];
    const revogacoes: Array<() => Promise<void>> = [];
    const integracoesPedido: PedidoWorker["integracoes"] = [];
    const nomes = new Map<string, string>();
    const ttlToken = Math.ceil(config.DNA_AI_TIMEOUT_MS / 1000) + 60;
    for (const integ of await listarIntegracoes(db, true)) {
      nomes.set(integ.id, integ.nome);
      if (integ.tipo === "interno") {
        const mcp = this.deps.mcp();
        if (!mcp || !integ.slug_interno) { avisos.push(`${integ.nome}: MCP interno desligado no servidor.`); continue; }
        if (!(await usuarioVinculado(db, usuario.id, integ.slug_interno))) {
          avisos.push(`${integ.nome}: você não está liberado nesta integração. Peça ao administrador (Configurações › Integrações MCP).`);
          continue;
        }
        const emitido = await emitirTokenMcp(mcp.provider, mcp.config, usuario.id, integ.slug_interno, ttlToken);
        revogacoes.push(emitido.revogar);
        integracoesPedido.push({ id: integ.id, nome: integ.nome, prefixo: integ.prefixo, url: emitido.recurso, autenticacao: { tipo: "bearer", token: emitido.token } });
      } else if (integ.url) {
        integracoesPedido.push({
          id: integ.id, nome: integ.nome, prefixo: integ.prefixo, url: integ.url,
          autenticacao: integ.autenticacao === "ambiente" && integ.variavel_ambiente ? { tipo: "ambiente", variavel: integ.variavel_ambiente } : { tipo: "nenhuma" },
        });
      }
    }
    if (!integracoesPedido.some((i) => i.autenticacao.tipo === "bearer") && !(await listarIntegracoes(db)).some((i) => i.tipo === "interno")) {
      // Nada configurado na aba: usa automaticamente o MCP interno nas integrações em que o colaborador está vinculado.
      const mcp = this.deps.mcp();
      if (mcp) {
        for (const vinculada of await integracoesDoUsuario(db, usuario.id)) {
          const emitido = await emitirTokenMcp(mcp.provider, mcp.config, usuario.id, vinculada.slug, ttlToken);
          revogacoes.push(emitido.revogar);
          const prefixo = integracoesPedido.length ? `dna${integracoesPedido.length + 1}` : "dna";
          nomes.set(vinculada.id, vinculada.nome);
          integracoesPedido.push({ id: vinculada.id, nome: vinculada.nome, prefixo, url: emitido.recurso, autenticacao: { tipo: "bearer", token: emitido.token } });
        }
      }
    }
    if (!integracoesPedido.length) {
      avisos.push("Nenhuma fonte de dados está liberada para você (vagas, candidatos, base de conhecimento, CRM). Peça ao administrador para vincular você em Configurações › Integrações MCP.");
    }
    const revogarTudo = async () => { await Promise.all(revogacoes.map((r) => r())); };

    const controle = new AbortController();
    let expirou = false;
    const temporizador = setTimeout(() => { expirou = true; controle.abort(); }, config.DNA_AI_TIMEOUT_MS);
    const pedido: PedidoWorker = {
      requisicao_id: randomUUID(),
      usuario: { id: usuario.id, primeiro_nome: usuario.nome.split(/\s+/)[0] ?? "" },
      modelo: this.modelo(cfg),
      instrucoes: cfg.instrucoes,
      historico: contexto,
      limites: {
        max_tokens_saida: cfg.max_tokens_saida,
        max_chamadas_ferramentas: cfg.max_chamadas_ferramentas,
        max_rodadas: Math.min(8, Math.max(1, cfg.max_chamadas_ferramentas + 1)),
        timeout_geracao_ms: config.DNA_AI_TIMEOUT_MS - 5_000,
        timeout_ferramenta_ms: 25_000,
      },
      integracoes: integracoesPedido,
    };
    let corpo: ReadableStream<Uint8Array>;
    try {
      corpo = await pedirResposta(config.DNA_AI_WORKER_URL, config.DNA_AI_WORKER_SECRET, pedido, controle.signal);
    } catch (erro) {
      clearTimeout(temporizador);
      await revogarTudo();
      if (erro instanceof WorkerIndisponivel) {
        log.warn({ codigo: erro.codigo, usuario: usuario.id }, "dna-ai: worker recusou ou indisponível");
        throw new AppError(503, erro.codigo === "OCUPADO" ? "OCUPADO" : "DNA_AI_INDISPONIVEL", erro.message, erro.retryAfter ? { retryAfter: erro.retryAfter } : undefined);
      }
      throw erro;
    }

    // A partir daqui grava e transmite.
    let idPergunta: string | null = null;
    const idResposta = randomUUID();
    let titulo: string | undefined;
    const anexosEnviados: Array<{ id: string; mime: string; tamanho: number }> = [];
    try {
      if (entrada.modo === "nova") {
        idPergunta = randomUUID();
        await db.query(
          "INSERT INTO dna_work.ai_mensagem (id, id_conversa, id_usuario, papel, conteudo, estado, cliente_id) VALUES ($1, $2, $3, 'user', $4, 'completa', $5)",
          [idPergunta, conversa.id, usuario.id, historico[historico.length - 1].conteudo, clienteId],
        );
        for (const [posicao, img] of imagensUltima.entries()) {
          const idAnexo = randomUUID();
          await db.query(
            "INSERT INTO dna_work.ai_anexo (id, id_mensagem, id_usuario, mime, tamanho, dados, posicao) VALUES ($1, $2, $3, $4, $5, $6, $7)",
            [idAnexo, idPergunta, usuario.id, img.mime, img.buffer.length, img.buffer, posicao],
          );
          anexosEnviados.push({ id: idAnexo, mime: img.mime, tamanho: img.buffer.length });
        }
        if (conversa.titulo === "Nova conversa") titulo = tituloDe(historico[historico.length - 1].conteudo || "Imagem");
      } else if (substituir) {
        await db.query("DELETE FROM dna_work.ai_mensagem WHERE id = $1 AND id_usuario = $2", [substituir, usuario.id]);
      }
      await db.query(
        "INSERT INTO dna_work.ai_mensagem (id, id_conversa, id_usuario, papel, estado, modelo, cliente_id) VALUES ($1, $2, $3, 'assistant', 'gerando', $4, $5)",
        [idResposta, conversa.id, usuario.id, pedido.modelo, entrada.modo === "regenerar" ? clienteId : null],
      );
      await db.query("UPDATE dna_work.ai_conversa SET atualizado_em = now(), titulo = coalesce($2, titulo) WHERE id = $1", [conversa.id, titulo ?? null]);
    } catch (erro) {
      clearTimeout(temporizador);
      controle.abort();
      await revogarTudo();
      if ((erro as { code?: string }).code === "23505") throw new AppError(409, "DUPLICADA", "Essa mensagem já foi enviada.");
      throw erro;
    }

    aoAbrir();
    saida.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    const enviar = (evento: string, dados: unknown) => { if (!saida.writableEnded && !saida.destroyed) saida.write(`event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`); };
    let navegadorSaiu = false;
    saida.on("close", () => { if (!saida.writableFinished) { navegadorSaiu = true; controle.abort(); } });

    if (idPergunta) enviar("mensagem_usuario", { id: idPergunta, conteudo: historico[historico.length - 1].conteudo, anexos: anexosEnviados, criado_em: new Date().toISOString() });
    enviar("inicio", { id_mensagem: idResposta, modelo: pedido.modelo });
    for (const aviso of avisos) enviar("aviso", { mensagem: aviso });

    let texto = "";
    let tokensEntrada = 0;
    let tokensSaida = 0;
    let erroCodigo: string | null = null;
    const ferramentas: Ferramenta[] = [];
    try {
      for await (const { evento, dados } of lerEventos(corpo)) {
        if (evento === "texto" && typeof dados.delta === "string") {
          texto += dados.delta;
          enviar("texto", { delta: dados.delta });
        } else if (evento === "ferramenta") {
          const nome = String(dados.nome ?? "");
          const integracao = nomes.get(String(dados.integracao)) ?? "";
          const estado = String(dados.estado ?? "");
          enviar("ferramenta", { nome, integracao, estado, rotulo: rotuloDe(nome) });
          if (estado === "ok" || estado === "erro") {
            ferramentas.push({ nome, integracao, estado });
            await db.query(
              `INSERT INTO dna_work.ai_execucao_ferramenta (id_mensagem, id_usuario, id_integracao, ferramenta, resultado, erro_codigo, duracao_ms)
               VALUES ($1, $2, $3, $4, $5, $6, $7)`,
              [idResposta, usuario.id, uuidOuNull(String(dados.integracao)), nome.slice(0, 120), estado, dados.erro ? String(dados.erro).slice(0, 40) : null,
                Number.isFinite(Number(dados.duracao_ms)) ? Math.round(Number(dados.duracao_ms)) : null],
            ).catch(() => undefined);
          }
        } else if (evento === "integracao") {
          const nome = nomes.get(String(dados.id)) ?? String(dados.nome ?? "Integração");
          enviar("aviso", { mensagem: `${nome} está indisponível no momento; respondo com as outras fontes.` });
          await registrarErroIntegracao(db, String(dados.id), String(dados.mensagem ?? "indisponível"));
        } else if (evento === "uso") {
          tokensEntrada = Number(dados.tokens_entrada ?? tokensEntrada);
          tokensSaida = Number(dados.tokens_saida ?? tokensSaida);
        } else if (evento === "erro") {
          erroCodigo = String(dados.codigo ?? "INTERNO").slice(0, 40);
          enviar("erro", { codigo: erroCodigo, mensagem: String(dados.mensagem ?? "Não foi possível concluir a resposta.") });
        }
      }
    } catch (erro) {
      if (!controle.signal.aborted) {
        erroCodigo = "DNA_AI_INDISPONIVEL";
        log.warn({ usuario: usuario.id, mensagem: (erro as Error).message }, "dna-ai: stream do worker interrompido");
        enviar("erro", { codigo: erroCodigo, mensagem: "A conexão com o DNA AI caiu. Tente de novo." });
      }
    } finally {
      clearTimeout(temporizador);
      await revogarTudo();
    }

    if (expirou && !navegadorSaiu) {
      erroCodigo = erroCodigo ?? "TIMEOUT";
      enviar("erro", { codigo: "TIMEOUT", mensagem: "A resposta demorou demais e foi encerrada." });
    }
    const estadoFinal = navegadorSaiu ? "interrompida" : erroCodigo && !texto ? "erro" : erroCodigo ? "interrompida" : "completa";
    const custo = (tokensEntrada / 1_000_000) * cfg.preco_entrada_1m_usd + (tokensSaida / 1_000_000) * cfg.preco_saida_1m_usd;
    await db.query(
      `UPDATE dna_work.ai_mensagem SET conteudo = $2, estado = $3, tokens_entrada = $4, tokens_saida = $5, custo_usd = $6, ferramentas = $7::jsonb, erro_codigo = $8
       WHERE id = $1`,
      [idResposta, texto, estadoFinal, tokensEntrada, tokensSaida, custo, JSON.stringify(ferramentas), erroCodigo],
    ).catch((erro) => log.error({ mensagem: (erro as Error).message }, "dna-ai: falha ao gravar a resposta"));
    await db.query("UPDATE dna_work.ai_conversa SET atualizado_em = now() WHERE id = $1", [conversa.id]).catch(() => undefined);
    log.info({ usuario: usuario.id, estado: estadoFinal, tokensEntrada, tokensSaida, ferramentas: ferramentas.length, erro: erroCodigo }, "dna-ai: resposta");
    enviar("fim", { id_mensagem: idResposta, estado: estadoFinal, ...(titulo ? { titulo } : {}) });
    if (!saida.writableEnded) saida.end();
  }

  // ---------------------------------------------------------------- administração

  async consumo(mes: string) {
    const inicio = `${mes}-01`;
    const { rows: tot } = await this.deps.db.query(
      `WITH m AS (SELECT * FROM dna_work.ai_mensagem WHERE criado_em >= ($1::date AT TIME ZONE '${FUSO}') AND criado_em < (($1::date + interval '1 month') AT TIME ZONE '${FUSO}'))
       SELECT count(DISTINCT id_conversa)::int AS conversas,
              count(*) FILTER (WHERE papel = 'user')::int AS mensagens,
              coalesce(sum(tokens_entrada), 0)::bigint AS tokens_entrada,
              coalesce(sum(tokens_saida), 0)::bigint AS tokens_saida,
              coalesce(sum(custo_usd), 0)::float AS custo_usd,
              count(*) FILTER (WHERE estado = 'erro')::int AS erros
       FROM m`,
      [inicio],
    );
    const { rows: chamadas } = await this.deps.db.query(
      `SELECT count(*)::int AS n, count(*) FILTER (WHERE resultado = 'erro')::int AS erros FROM dna_work.ai_execucao_ferramenta
       WHERE criado_em >= ($1::date AT TIME ZONE '${FUSO}') AND criado_em < (($1::date + interval '1 month') AT TIME ZONE '${FUSO}')`,
      [inicio],
    );
    const { rows: porUsuario } = await this.deps.db.query(
      `SELECT u.id::text AS id, u.nome, u.email,
              count(*) FILTER (WHERE m.papel = 'user')::int AS mensagens,
              count(DISTINCT m.id_conversa)::int AS conversas,
              coalesce(sum(m.tokens_entrada), 0)::bigint AS tokens_entrada,
              coalesce(sum(m.tokens_saida), 0)::bigint AS tokens_saida,
              coalesce(sum(m.custo_usd), 0)::float AS custo_usd,
              (SELECT count(*)::int FROM dna_work.ai_execucao_ferramenta e WHERE e.id_usuario = u.id
                 AND e.criado_em >= ($1::date AT TIME ZONE '${FUSO}') AND e.criado_em < (($1::date + interval '1 month') AT TIME ZONE '${FUSO}')) AS chamadas_ferramentas
       FROM dna_work.ai_mensagem m JOIN dna_work.app_usuario u ON u.id = m.id_usuario
       WHERE m.criado_em >= ($1::date AT TIME ZONE '${FUSO}') AND m.criado_em < (($1::date + interval '1 month') AT TIME ZONE '${FUSO}')
       GROUP BY u.id, u.nome, u.email ORDER BY custo_usd DESC, mensagens DESC`,
      [inicio],
    );
    const cfg = await lerConfig(this.deps.db);
    const t = tot[0] ?? {};
    return {
      mes,
      totais: {
        conversas: Number(t.conversas ?? 0), mensagens: Number(t.mensagens ?? 0),
        tokens_entrada: Number(t.tokens_entrada ?? 0), tokens_saida: Number(t.tokens_saida ?? 0),
        custo_usd: Number(t.custo_usd ?? 0), erros: Number(t.erros ?? 0),
        chamadas_ferramentas: Number(chamadas[0]?.n ?? 0), chamadas_com_erro: Number(chamadas[0]?.erros ?? 0),
      },
      por_usuario: porUsuario.map((r) => ({
        id: r.id, nome: r.nome, email: r.email, mensagens: Number(r.mensagens), conversas: Number(r.conversas),
        tokens_entrada: Number(r.tokens_entrada), tokens_saida: Number(r.tokens_saida), custo_usd: Number(r.custo_usd), chamadas_ferramentas: Number(r.chamadas_ferramentas),
      })),
      orcamento: { limite_usd: cfg.orcamento_mensal_usd, usado_usd: await this.gastoDoMes() },
      custo_estimado: cfg.preco_entrada_1m_usd === 0 && cfg.preco_saida_1m_usd === 0 ? "Defina os preços por 1M de tokens para estimar o custo." : null,
    };
  }

  async errosRecentes() {
    const { rows: respostas } = await this.deps.db.query(
      `SELECT m.criado_em, m.erro_codigo, u.nome FROM dna_work.ai_mensagem m LEFT JOIN dna_work.app_usuario u ON u.id = m.id_usuario
       WHERE m.papel = 'assistant' AND m.erro_codigo IS NOT NULL ORDER BY m.criado_em DESC LIMIT 20`,
    );
    const { rows: ferramentas } = await this.deps.db.query(
      `SELECT e.criado_em, e.ferramenta, e.erro_codigo, u.nome FROM dna_work.ai_execucao_ferramenta e LEFT JOIN dna_work.app_usuario u ON u.id = e.id_usuario
       WHERE e.resultado = 'erro' ORDER BY e.criado_em DESC LIMIT 20`,
    );
    return {
      respostas: respostas.map((r) => ({ quando: iso(r.criado_em), codigo: r.erro_codigo, colaborador: r.nome })),
      ferramentas: ferramentas.map((r) => ({ quando: iso(r.criado_em), ferramenta: r.ferramenta, codigo: r.erro_codigo, colaborador: r.nome })),
    };
  }

  /** Retenção: apaga conversas sem atividade há mais de `retencao_dias` (mensagens vão junto; a auditoria fica). */
  async aplicarRetencao(): Promise<number> {
    const cfg = await lerConfig(this.deps.db);
    const { rowCount } = await this.deps.db.query(
      "DELETE FROM dna_work.ai_conversa WHERE atualizado_em < now() - make_interval(days => $1)",
      [cfg.retencao_dias],
    );
    return rowCount ?? 0;
  }
}

// ---------------------------------------------------------------- imagens anexadas

export const LIMITE_IMAGENS = { max_imagens: 4, max_mb: 4, tipos: ["image/png", "image/jpeg", "image/webp", "image/gif"] };
export type ImagemEntrada = { mime: string; dados: string };
type ImagemValida = { mime: string; buffer: Buffer };

/** Confere tipo declarado, tamanho e a assinatura real do arquivo (não confia no mime enviado pelo navegador). */
export function validarImagens(imagens: ImagemEntrada[] | undefined): ImagemValida[] {
  if (!imagens?.length) return [];
  if (imagens.length > LIMITE_IMAGENS.max_imagens) throw new AppError(422, "IMAGENS_DEMAIS", `Envie no máximo ${LIMITE_IMAGENS.max_imagens} imagens por mensagem.`);
  return imagens.map((imagem) => {
    if (!LIMITE_IMAGENS.tipos.includes(imagem.mime)) throw new AppError(422, "IMAGEM_TIPO", "Use imagens PNG, JPEG, WebP ou GIF.");
    const buffer = Buffer.from(imagem.dados, "base64");
    if (!buffer.length) throw new AppError(422, "IMAGEM_INVALIDA", "Imagem vazia ou inválida.");
    if (buffer.length > LIMITE_IMAGENS.max_mb * 1024 * 1024) throw new AppError(422, "IMAGEM_GRANDE", `Cada imagem pode ter até ${LIMITE_IMAGENS.max_mb} MB.`);
    const cabeca = buffer.subarray(0, 12);
    const confere =
      (imagem.mime === "image/png" && cabeca.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])))
      || (imagem.mime === "image/jpeg" && cabeca[0] === 0xff && cabeca[1] === 0xd8 && cabeca[2] === 0xff)
      || (imagem.mime === "image/gif" && cabeca.subarray(0, 4).toString("ascii") === "GIF8")
      || (imagem.mime === "image/webp" && cabeca.subarray(0, 4).toString("ascii") === "RIFF" && cabeca.subarray(8, 12).toString("ascii") === "WEBP");
    if (!confere) throw new AppError(422, "IMAGEM_INVALIDA", "O arquivo não é uma imagem válida do tipo informado.");
    return { mime: imagem.mime, buffer };
  });
}
