import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, PanelLeft, Sparkles, Square, SquarePen } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { CHAVE_CONVERSAS, Historico, adicionarConversa, atualizarConversa, tituloDe } from "@/components/assistente/historico";
import { BolhaUsuario, RespostaAssistente, idProvisorio, type MensagemTela } from "@/components/assistente/mensagem";
import { Alerta } from "@/components/pagina";
import { Skeleton, Textarea, cn } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import {
  BASE_ASSISTENTE, SUGESTOES_PADRAO, mensagemDeErro, postarSse,
  type Conversa, type EstadoAssistente, type EventoChat, type FerramentaUsada, type PaginaConversas, type PaginaMensagens,
} from "@/lib/assistente";

const CHAVE_ESTADO = ["assistente", "estado"] as const;

/** DNA AI: assistente de IA do painel (rota /assistente, página `assistente`). Contrato: docs/dna-ai/contrato.md. */
export function AssistentePage() {
  const estado = useQuery({ queryKey: CHAVE_ESTADO, queryFn: () => api<EstadoAssistente>(`${BASE_ASSISTENTE}/estado`), retry: false });
  const dados = estado.data?.data;
  if (estado.isLoading) {
    return <div className="grid h-full place-items-center p-6"><Skeleton className="h-40 w-full max-w-xl" /></div>;
  }
  if (!dados) {
    const desligado = estado.error instanceof ApiError && (estado.error.code === "DNA_AI_DESLIGADO" || estado.error.status === 404);
    return <Indisponivel texto={desligado ? "O DNA AI não está ativo neste ambiente." : "Não foi possível carregar o DNA AI. Atualize a página; se continuar, avise o suporte."} />;
  }
  if (!dados.habilitado) return <Indisponivel texto={dados.motivo || "O DNA AI está desativado no momento."} />;
  return <Chat estado={dados} />;
}

function Indisponivel({ texto }: { texto: string }) {
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="grid max-w-md justify-items-center gap-3 text-center">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-cyan-50 text-cyan-700"><Sparkles size={22} /></span>
        <h1 className="text-xl font-extrabold text-navy-900">DNA AI indisponível</h1>
        <p className="text-sm text-slate-500">{texto}</p>
      </div>
    </div>
  );
}

function novaResposta(id: string): MensagemTela {
  return { id, papel: "assistant", conteudo: "", estado: "completa", ferramentas: [], feedback: 0, criado_em: new Date().toISOString(), gerando: true, atividade: null, avisos: [] };
}

/** Atualiza a lista de ferramentas da resposta com um evento `ferramenta` e o rótulo da atividade em curso. */
function comFerramenta(m: MensagemTela, ev: Extract<EventoChat, { tipo: "ferramenta" }>): MensagemTela {
  const lista: FerramentaUsada[] = [...m.ferramentas];
  if (ev.estado === "executando") {
    lista.push({ nome: ev.nome, integracao: ev.integracao, estado: ev.estado, rotulo: ev.rotulo });
  } else {
    let i = -1;
    for (let k = lista.length - 1; k >= 0; k--) if (lista[k].nome === ev.nome && lista[k].estado === "executando") { i = k; break; }
    if (i === -1) lista.push({ nome: ev.nome, integracao: ev.integracao, estado: ev.estado, rotulo: ev.rotulo });
    else lista[i] = { ...lista[i], estado: ev.estado, rotulo: lista[i].rotulo ?? ev.rotulo };
  }
  const emCurso = [...lista].reverse().find((f) => f.estado === "executando");
  return { ...m, ferramentas: lista, atividade: emCurso ? (emCurso.rotulo || `Usando ${emCurso.nome}…`) : null };
}

function Chat({ estado }: { estado: EstadoAssistente }) {
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const conversaId = params.get("conversa");

  const conversas = useInfiniteQuery({
    queryKey: CHAVE_CONVERSAS,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api<PaginaConversas>(`${BASE_ASSISTENTE}/conversas?limite=30${pageParam ? `&antes=${encodeURIComponent(pageParam)}` : ""}`),
    getNextPageParam: (ultima) => ultima.data.proximo ?? undefined,
  });
  const listaConversas = conversas.data?.pages.flatMap((p) => p.data.itens) ?? [];
  const conversaAtual = listaConversas.find((c) => c.id === conversaId) ?? null;

  const [mensagens, setMensagens] = useState<MensagemTela[]>([]);
  const [carregando, setCarregando] = useState(false);
  const [erroCarga, setErroCarga] = useState("");
  const [anteriores, setAnteriores] = useState<string | null>(null);
  const [carregandoAnteriores, setCarregandoAnteriores] = useState(false);
  const [gerando, setGerando] = useState(false);
  const [erroEnvio, setErroEnvio] = useState("");
  const [rascunho, setRascunho] = useState("");
  const [gavetaAberta, setGavetaAberta] = useState(false);
  const [longeDoFim, setLongeDoFim] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const geracaoRef = useRef<string | null>(null); // conversa da geração em andamento
  const conversaRef = useRef<string | null>(conversaId); // conversa aberta agora (para ignorar eventos de outra)
  const pularCarga = useRef<string | null>(null); // conversa recém-criada: as mensagens já estão na tela
  const rolagem = useRef<HTMLDivElement>(null);
  const grudado = useRef(true);
  const alturaAntes = useRef<number | null>(null);
  const campo = useRef<HTMLTextAreaElement>(null);

  // Troca de conversa: interrompe a geração de outra conversa e carrega as mensagens do servidor.
  useEffect(() => {
    conversaRef.current = conversaId;
    if (abortRef.current && geracaoRef.current !== conversaId) abortRef.current.abort();
    setErroEnvio("");
    setErroCarga("");
    if (!conversaId) { setMensagens([]); setAnteriores(null); return; }
    if (pularCarga.current === conversaId) { pularCarga.current = null; return; }
    const ctrl = new AbortController();
    setCarregando(true);
    setMensagens([]);
    grudado.current = true;
    api<PaginaMensagens>(`${BASE_ASSISTENTE}/conversas/${conversaId}/mensagens?limite=50`, { signal: ctrl.signal })
      .then((r) => { setMensagens(r.data.itens); setAnteriores(r.data.proximo); })
      .catch((e) => { if (!ctrl.signal.aborted) setErroCarga(e instanceof ApiError && e.status === 404 ? "Esta conversa não existe mais." : "Não foi possível carregar a conversa."); })
      .finally(() => { if (!ctrl.signal.aborted) setCarregando(false); });
    return () => ctrl.abort();
  }, [conversaId]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Rolagem: acompanha o fim enquanto a resposta chega, a não ser que a pessoa tenha subido para ler.
  useLayoutEffect(() => {
    const el = rolagem.current;
    if (!el) return;
    if (alturaAntes.current != null) {
      el.scrollTop += el.scrollHeight - alturaAntes.current;
      alturaAntes.current = null;
    } else if (grudado.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [mensagens]);

  function aoRolar() {
    const el = rolagem.current;
    if (!el) return;
    grudado.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setLongeDoFim(!grudado.current);
  }
  function irParaFim() {
    const el = rolagem.current;
    if (!el) return;
    grudado.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }

  // Campo que cresce com o texto (até ~8 linhas).
  useLayoutEffect(() => {
    const el = campo.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 208)}px`;
  }, [rascunho]);

  // Devolve o foco ao campo depois de cada resposta (só com mouse, para não abrir o teclado do celular sozinho).
  useEffect(() => { if (!gerando && window.matchMedia?.("(pointer: fine)").matches) campo.current?.focus(); }, [gerando, conversaId]);

  async function carregarAnteriores() {
    if (!conversaId || !anteriores || carregandoAnteriores) return;
    setCarregandoAnteriores(true);
    try {
      const r = await api<PaginaMensagens>(`${BASE_ASSISTENTE}/conversas/${conversaId}/mensagens?limite=50&antes=${encodeURIComponent(anteriores)}`);
      if (conversaRef.current !== conversaId) return;
      alturaAntes.current = rolagem.current?.scrollHeight ?? null;
      setMensagens((lista) => [...r.data.itens.filter((m) => !lista.some((x) => x.id === m.id)), ...lista]);
      setAnteriores(r.data.proximo);
    } catch (e) {
      setErroCarga(mensagemDeErro(e));
    } finally {
      setCarregandoAnteriores(false);
    }
  }

  const terminarGeracao = useCallback(() => {
    void client.invalidateQueries({ queryKey: CHAVE_ESTADO });
    void client.invalidateQueries({ queryKey: CHAVE_CONVERSAS });
  }, [client]);

  /**
   * Lê o SSE de uma geração e aplica cada evento na resposta `idResposta`.
   * Erro antes do stream (429, 402, 409, 503, rede): desfaz o que foi posto na tela e mostra a mensagem.
   */
  async function gerar(conversa: string, caminho: string, corpo: unknown, idResposta: string, desfazer: { idUsuario?: string; texto?: string; anterior?: MensagemTela }) {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    geracaoRef.current = conversa;
    let alvo = idResposta;
    let terminou = false;
    let recebeu = false;
    let pendente = "";
    let timer: ReturnType<typeof setTimeout> | null = null;
    const aqui = () => conversaRef.current === conversa;
    const mexer = (f: (m: MensagemTela) => MensagemTela) => {
      if (!aqui()) return;
      const id = alvo;
      setMensagens((lista) => lista.map((m) => (m.id === id ? f(m) : m)));
    };
    // Os deltas de texto são juntados e aplicados a cada ~40 ms, para não redesenhar a cada token.
    const descarregar = () => {
      if (timer) { clearTimeout(timer); timer = null; }
      if (!pendente) return;
      const d = pendente;
      pendente = "";
      mexer((m) => ({ ...m, conteudo: m.conteudo + d }));
    };
    try {
      await postarSse(caminho, corpo, ctrl.signal, (ev) => {
        recebeu = true;
        if (ev.tipo === "texto") {
          pendente += ev.delta;
          if (!timer) timer = setTimeout(descarregar, 40);
          return;
        }
        descarregar();
        if (ev.tipo === "mensagem_usuario") {
          const idLocal = desfazer.idUsuario;
          if (idLocal && ev.id && aqui()) setMensagens((lista) => lista.map((m) => (m.id === idLocal ? { ...m, id: ev.id, criado_em: ev.criado_em || m.criado_em } : m)));
        } else if (ev.tipo === "inicio") {
          if (ev.id_mensagem) { const novo = ev.id_mensagem; mexer((m) => ({ ...m, id: novo })); alvo = novo; }
        } else if (ev.tipo === "ferramenta") {
          mexer((m) => comFerramenta(m, ev));
        } else if (ev.tipo === "aviso") {
          mexer((m) => ({ ...m, avisos: m.avisos?.includes(ev.mensagem) ? m.avisos : [...(m.avisos ?? []), ev.mensagem] }));
        } else if (ev.tipo === "fim") {
          terminou = true;
          const novo = ev.id_mensagem;
          mexer((m) => ({ ...m, id: novo || m.id, estado: ev.estado, gerando: false, atividade: null }));
          if (novo) alvo = novo;
          if (ev.titulo) atualizarConversa(client, conversa, { titulo: ev.titulo });
        } else if (ev.tipo === "erro") {
          terminou = true;
          mexer((m) => ({ ...m, estado: "erro", gerando: false, atividade: null, erroTexto: ev.mensagem }));
        }
      });
      descarregar();
      if (!terminou) mexer((m) => ({ ...m, estado: "erro", gerando: false, atividade: null, erroTexto: "A conexão foi encerrada antes do fim da resposta." }));
    } catch (e) {
      descarregar();
      if (ctrl.signal.aborted) {
        mexer((m) => ({ ...m, estado: "interrompida", gerando: false, atividade: null }));
      } else if (!recebeu) {
        // Nada foi gravado: tira da tela o que foi posto e devolve o texto ao campo.
        if (aqui()) {
          const { idUsuario, anterior, texto } = desfazer;
          setMensagens((lista) => lista.flatMap((m) => (m.id === idResposta ? (anterior ? [anterior] : []) : m.id === idUsuario ? [] : [m])));
          setErroEnvio(mensagemDeErro(e));
          if (texto) setRascunho((atual) => atual || texto);
        }
      } else {
        mexer((m) => ({ ...m, estado: "erro", gerando: false, atividade: null, erroTexto: mensagemDeErro(e) }));
      }
    } finally {
      if (timer) clearTimeout(timer);
      if (abortRef.current === ctrl) {
        abortRef.current = null;
        geracaoRef.current = null;
        setGerando(false);
      }
      terminarGeracao();
    }
  }

  async function enviar(textoBruto: string) {
    const conteudo = textoBruto.trim();
    if (!conteudo || gerando) return;
    setErroEnvio("");
    setRascunho("");
    setGerando(true);
    let id = conversaId;
    if (!id) {
      // Conversa criada só na primeira mensagem.
      try {
        const r = await api<Conversa>(`${BASE_ASSISTENTE}/conversas`, { method: "POST", body: JSON.stringify({}) });
        id = r.data.id;
        adicionarConversa(client, r.data);
        pularCarga.current = id;
        geracaoRef.current = id;
        conversaRef.current = id;
        setParams({ conversa: id });
      } catch (e) {
        setErroEnvio(mensagemDeErro(e));
        setRascunho(conteudo);
        setGerando(false);
        return;
      }
    }
    const clienteId = crypto.randomUUID();
    const idUsuario = `local-${clienteId}`;
    const idResposta = `pendente-${clienteId}`;
    grudado.current = true;
    setMensagens((lista) => [
      ...lista,
      { id: idUsuario, papel: "user", conteudo, estado: "completa", ferramentas: [], feedback: 0, criado_em: new Date().toISOString() },
      novaResposta(idResposta),
    ]);
    await gerar(id, `${BASE_ASSISTENTE}/conversas/${id}/mensagens`, { conteudo, cliente_id: clienteId }, idResposta, { idUsuario, texto: conteudo });
  }

  async function regenerar() {
    const ultima = mensagens[mensagens.length - 1];
    if (!conversaId || gerando || ultima?.papel !== "assistant") return;
    const clienteId = crypto.randomUUID();
    const idResposta = `pendente-${clienteId}`;
    setErroEnvio("");
    setGerando(true);
    grudado.current = true;
    setMensagens((lista) => lista.map((m) => (m.id === ultima.id ? novaResposta(idResposta) : m)));
    await gerar(conversaId, `${BASE_ASSISTENTE}/conversas/${conversaId}/regenerar`, { cliente_id: clienteId }, idResposta, { anterior: ultima });
  }

  async function avaliar(m: MensagemTela, valor: 1 | -1) {
    if (idProvisorio(m.id)) return;
    const antes = m.feedback;
    const novo = antes === valor ? 0 : valor;
    const trocar = (v: 1 | -1 | 0) => setMensagens((lista) => lista.map((x) => (x.id === m.id ? { ...x, feedback: v } : x)));
    trocar(novo);
    try {
      await api<{ ok: true }>(`${BASE_ASSISTENTE}/mensagens/${m.id}/feedback`, { method: "POST", body: JSON.stringify({ valor: novo }) });
    } catch (e) {
      trocar(antes);
      setErroEnvio(mensagemDeErro(e));
    }
  }

  function parar() {
    abortRef.current?.abort();
  }

  function novaConversa() {
    setGavetaAberta(false);
    setRascunho("");
    setParams({});
  }

  function teclas(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void enviar(rascunho);
    }
  }

  const sugestoes = estado.sugestoes?.length ? estado.sugestoes : SUGESTOES_PADRAO;
  const uso = estado.uso;
  const vazio = !carregando && !erroCarga && mensagens.length === 0;
  const ultimaAssistente = mensagens.length && mensagens[mensagens.length - 1].papel === "assistant" ? mensagens[mensagens.length - 1].id : null;

  return (
    <div className="relative flex h-full min-h-0">
      {gavetaAberta ? <div className="fixed inset-0 z-40 bg-navy-950/50 lg:hidden" onClick={() => setGavetaAberta(false)} aria-hidden /> : null}
      <aside
        aria-label="Conversas"
        className={cn(
          "fixed inset-y-0 left-0 z-40 w-80 max-w-[85vw] border-r border-slate-200 bg-white transition-transform duration-200 lg:static lg:z-auto lg:w-72 lg:max-w-none lg:translate-x-0 lg:bg-slate-50",
          gavetaAberta ? "translate-x-0" : "-translate-x-full max-lg:invisible",
        )}
      >
        <Historico
          conversas={listaConversas}
          carregando={conversas.isLoading}
          erro={conversas.isError}
          temMais={conversas.hasNextPage}
          carregandoMais={conversas.isFetchingNextPage}
          onMais={() => void conversas.fetchNextPage()}
          atual={conversaId}
          onEscolher={(id) => { setGavetaAberta(false); if (id !== conversaId) setParams({ conversa: id }); }}
          onNova={novaConversa}
          onApagada={(id) => { if (id === conversaId) setParams({}); }}
        />
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-slate-200 px-3">
          <button type="button" className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 lg:hidden" aria-label="Abrir conversas" onClick={() => setGavetaAberta(true)}><PanelLeft size={18} /></button>
          <p className="min-w-0 flex-1 truncate text-sm font-semibold text-navy-900">{conversaId ? tituloDe(conversaAtual) : "DNA AI"}</p>
          {estado.modelo ? <span className="hidden text-xs text-slate-400 sm:inline">{estado.modelo}</span> : null}
          <button type="button" className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 lg:hidden" aria-label="Nova conversa" onClick={novaConversa}><SquarePen size={18} /></button>
        </div>

        <div ref={rolagem} onScroll={aoRolar} className="relative min-h-0 flex-1 overflow-y-auto">
          {vazio ? (
            <div className="mx-auto flex min-h-full max-w-3xl flex-col items-center justify-center gap-6 px-4 py-10 text-center">
              <span className="grid h-12 w-12 place-items-center rounded-full bg-cyan-700 text-white"><Sparkles size={22} /></span>
              <h1 className="text-2xl font-extrabold tracking-tight text-navy-900 sm:text-3xl">Como posso ajudar você hoje?</h1>
              <div className="grid w-full gap-2 sm:grid-cols-2">
                {sugestoes.slice(0, 6).map((s) => (
                  <button key={s} type="button" disabled={gerando} onClick={() => void enviar(s)}
                    className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-left text-sm text-slate-700 transition hover:border-cyan-300 hover:bg-cyan-50 disabled:opacity-50">
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto grid max-w-3xl gap-6 px-4 py-6">
              {anteriores ? (
                <button type="button" onClick={() => void carregarAnteriores()} disabled={carregandoAnteriores} className="justify-self-center rounded-lg px-3 py-1.5 text-sm font-semibold text-cyan-700 hover:bg-cyan-50 disabled:opacity-50">
                  {carregandoAnteriores ? "Carregando…" : "Carregar mensagens anteriores"}
                </button>
              ) : null}
              {carregando ? <div className="grid gap-4"><Skeleton className="ml-auto h-10 w-2/3" /><Skeleton className="h-24" /><Skeleton className="ml-auto h-10 w-1/2" /></div> : null}
              {erroCarga ? <Alerta>{erroCarga}</Alerta> : null}
              {mensagens.map((m) => m.papel === "user" ? <BolhaUsuario key={m.id} m={m} /> : (
                <RespostaAssistente key={m.id} m={m} ultima={m.id === ultimaAssistente} bloqueado={gerando} onRegenerar={() => void regenerar()} onFeedback={(v) => void avaliar(m, v)} />
              ))}
            </div>
          )}
        </div>

        <div className="relative shrink-0 px-3 pb-3 pt-2 sm:px-4">
          {longeDoFim && !vazio ? (
            <button type="button" onClick={irParaFim} aria-label="Ir para o fim da conversa" className="absolute -top-11 left-1/2 grid h-9 w-9 -translate-x-1/2 place-items-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-md hover:bg-slate-50"><ArrowDown size={16} /></button>
          ) : null}
          <div className="mx-auto grid max-w-3xl gap-2">
            {erroEnvio ? <Alerta>{erroEnvio}</Alerta> : null}
            <form
              className="flex items-end gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-[0_1px_3px_rgb(15_23_42/0.08)] focus-within:ring-4 focus-within:ring-cyan-700/15"
              onSubmit={(e) => { e.preventDefault(); void enviar(rascunho); }}
            >
              <Textarea
                ref={campo}
                rows={1}
                value={rascunho}
                disabled={gerando}
                onChange={(e) => setRascunho(e.target.value)}
                onKeyDown={teclas}
                placeholder={gerando ? "Aguarde a resposta…" : "Pergunte ao DNA AI"}
                aria-label="Mensagem para o DNA AI"
                maxLength={8000}
                className="max-h-52 min-h-0 flex-1 resize-none border-0 bg-transparent px-2 py-1.5 focus:ring-0 disabled:opacity-60"
              />
              {gerando ? (
                <button type="button" onClick={parar} aria-label="Parar a resposta" title="Parar"
                  className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-navy-900 px-3 text-sm font-semibold text-white hover:opacity-90">
                  <Square size={12} className="fill-current" /> Parar
                </button>
              ) : (
                <button type="submit" disabled={!rascunho.trim()} aria-label="Enviar mensagem" title="Enviar"
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-cyan-700 text-white transition hover:bg-cyan-800 disabled:cursor-not-allowed disabled:opacity-40">
                  <ArrowUp size={18} />
                </button>
              )}
            </form>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1 text-[11px] text-slate-400">
              <span>O DNA AI pode errar. Confira informações importantes. <span className="hidden sm:inline">Enter envia · Shift+Enter quebra a linha.</span></span>
              {uso ? (
                <span className="tabular-nums" title="Mensagens enviadas hoje">
                  {uso.limite_diario ? `${uso.mensagens_hoje} de ${uso.limite_diario} mensagens hoje` : `${uso.mensagens_hoje} ${uso.mensagens_hoje === 1 ? "mensagem" : "mensagens"} hoje`}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
