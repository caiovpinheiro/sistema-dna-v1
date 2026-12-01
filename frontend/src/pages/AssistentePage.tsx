import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Copy, ImagePlus, Lock, PanelLeft, Sparkles, Square, SquarePen, Users } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { useSearchParams } from "react-router-dom";
import {
  CHAVE_COMPARTILHADAS, CHAVE_CONVERSAS, Historico, SeloCompartilhada, adicionarConversa, atualizarConversa, tituloDe,
} from "@/components/assistente/historico";
import { FLUXOS, FluxoCandidato, FluxoOpcoes, FluxoSemResposta, SugestaoGuiada, eFormulario, type Fluxo } from "@/components/assistente/fluxos";
import { ChipsImagens, VisualizadorImagem, type ImagemPendente } from "@/components/assistente/imagens";
import { BolhaUsuario, RespostaAssistente, idProvisorio, type MensagemTela } from "@/components/assistente/mensagem";
import { Alerta } from "@/components/pagina";
import { Button, Skeleton, Textarea, cn } from "@/components/ui";
import { arrastandoArquivos, imagensDaColagem, lerImagens, limitesAnexos, nomesDosTipos, validarImagens, type ImagemEnvio } from "@/lib/anexos";
import { ApiError, api } from "@/lib/api";
import {
  BASE_ASSISTENTE, SUGESTOES_PADRAO, mensagemDeErro, postarSse,
  type Conversa, type EstadoAssistente, type EventoChat, type FerramentaUsada, type InfoConversa,
  type PaginaCompartilhadas, type PaginaConversas, type PaginaMensagens,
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

const AVISO_COMPARTILHAR = "Todos que usam o DNA AI poderão ler esta conversa, inclusive dados que você consultou com as suas permissões (vagas, candidatos, conversas do CRM).";

/** Confirmação antes de abrir a conversa para a equipe. Esc ou clique fora cancelam. */
function ConfirmarCompartilhar({ enviando, onConfirmar, onCancelar }: { enviando: boolean; onConfirmar: () => void; onCancelar: () => void }) {
  const caixa = useRef<HTMLDivElement>(null);
  useEffect(() => {
    caixa.current?.querySelector<HTMLButtonElement>("button")?.focus(); // foco em "Cancelar"
    const tecla = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") onCancelar(); };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [onCancelar]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-navy-950/40 p-4" role="alertdialog" aria-modal="true" aria-labelledby="compartilhar-titulo" aria-describedby="compartilhar-aviso"
      onClick={(e) => { if (e.target === e.currentTarget) onCancelar(); }}>
      <div ref={caixa} className="grid w-full max-w-md gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-amber-50 text-amber-800"><Users size={18} /></span>
          <div className="grid gap-1">
            <h2 id="compartilhar-titulo" className="text-base font-bold text-navy-900">Compartilhar com a equipe?</h2>
            <p id="compartilhar-aviso" className="text-sm text-slate-600">{AVISO_COMPARTILHAR}</p>
            <p className="text-xs text-slate-500">Os colegas só leem; para continuar, cada um faz uma cópia própria. Você pode parar de compartilhar quando quiser.</p>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onCancelar}>Cancelar</Button>
          <Button type="button" disabled={enviando} onClick={onConfirmar}>{enviando ? "Compartilhando…" : "Compartilhar"}</Button>
        </div>
      </div>
    </div>
  );
}

function Chat({ estado }: { estado: EstadoAssistente }) {
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const conversaId = params.get("conversa");
  const limites = useMemo(() => limitesAnexos(estado.anexos), [estado.anexos]);

  const conversas = useInfiniteQuery({
    queryKey: CHAVE_CONVERSAS,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api<PaginaConversas>(`${BASE_ASSISTENTE}/conversas?limite=30${pageParam ? `&antes=${encodeURIComponent(pageParam)}` : ""}`),
    getNextPageParam: (ultima) => ultima.data.proximo ?? undefined,
  });
  const listaConversas = conversas.data?.pages.flatMap((p) => p.data.itens) ?? [];
  const conversaAtual = listaConversas.find((c) => c.id === conversaId) ?? null;

  const compartilhadas = useInfiniteQuery({
    queryKey: CHAVE_COMPARTILHADAS,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api<PaginaCompartilhadas>(`${BASE_ASSISTENTE}/compartilhadas?limite=30${pageParam ? `&antes=${encodeURIComponent(pageParam)}` : ""}`),
    getNextPageParam: (ultima) => ultima.data.proximo ?? undefined,
  });
  const listaCompartilhadas = compartilhadas.data?.pages.flatMap((p) => p.data.itens) ?? [];
  const compartilhadaAtual = listaCompartilhadas.find((c) => c.id === conversaId) ?? null;

  const [mensagens, setMensagens] = useState<MensagemTela[]>([]);
  const [info, setInfo] = useState<InfoConversa | null>(null); // `conversa` da resposta das mensagens
  const [carregando, setCarregando] = useState(false);
  const [erroCarga, setErroCarga] = useState("");
  const [anteriores, setAnteriores] = useState<string | null>(null);
  const [carregandoAnteriores, setCarregandoAnteriores] = useState(false);
  const [gerando, setGerando] = useState(false);
  const [erroEnvio, setErroEnvio] = useState("");
  const [rascunho, setRascunho] = useState("");
  /** Bloco guiado aberto na tela inicial (sem resposta / ajudar candidato). */
  const [fluxo, setFluxo] = useState<Fluxo | null>(null);
  useEffect(() => { setFluxo(null); }, [conversaId]);
  const [pendentes, setPendentes] = useState<ImagemPendente[]>([]);
  const [avisoAnexo, setAvisoAnexo] = useState("");
  const [arrastando, setArrastando] = useState(false);
  const [imagemAberta, setImagemAberta] = useState<string | null>(null);
  const [confirmarCompartilhar, setConfirmarCompartilhar] = useState(false);
  const [mudandoCompartilhamento, setMudandoCompartilhamento] = useState(false);
  const [copiando, setCopiando] = useState(false);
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
  const seletorArquivo = useRef<HTMLInputElement>(null);
  // Object URLs vivos: os das miniaturas do campo e os das bolhas ainda sem resposta do servidor.
  const pendentesRef = useRef<ImagemPendente[]>([]);
  const previasRef = useRef(new Set<string>());

  useEffect(() => { pendentesRef.current = pendentes; }, [pendentes]);

  const liberarPrevia = useCallback((url: string) => {
    URL.revokeObjectURL(url);
    previasRef.current.delete(url);
  }, []);

  // Só leitura: conversa de outro colega. Antes das mensagens chegarem, deduz pelas listas da lateral.
  const somenteLeitura = info ? !info.sou_dono : !!compartilhadaAtual && !conversaAtual;
  const souDono = !!conversaId && !somenteLeitura && (info?.sou_dono === true || !!conversaAtual);
  const compartilhada = conversaAtual?.compartilhada ?? info?.compartilhada ?? false;
  const nomeDono = info?.dono?.nome || compartilhadaAtual?.dono.nome || "um colega";

  // Troca de conversa: interrompe a geração de outra conversa e carrega as mensagens do servidor.
  useEffect(() => {
    conversaRef.current = conversaId;
    if (abortRef.current && geracaoRef.current !== conversaId) abortRef.current.abort();
    setErroEnvio("");
    setErroCarga("");
    setConfirmarCompartilhar(false);
    setImagemAberta(null);
    // Só pula a carga da conversa que ESTA tela acabou de criar (null === null limparia nada ao apagar ou em "Nova conversa").
    if (conversaId && pularCarga.current === conversaId) { pularCarga.current = null; return; }
    // As bolhas saem da tela: as prévias locais delas não servem mais.
    for (const url of [...previasRef.current]) liberarPrevia(url);
    setInfo(null);
    if (!conversaId) { setMensagens([]); setAnteriores(null); return; }
    const ctrl = new AbortController();
    setCarregando(true);
    setMensagens([]);
    grudado.current = true;
    api<PaginaMensagens>(`${BASE_ASSISTENTE}/conversas/${conversaId}/mensagens?limite=50`, { signal: ctrl.signal })
      .then((r) => { setMensagens(r.data.itens); setAnteriores(r.data.proximo); setInfo(r.data.conversa ?? null); })
      .catch((e) => { if (!ctrl.signal.aborted) setErroCarga(e instanceof ApiError && e.status === 404 ? "Esta conversa não existe mais (ou deixou de ser compartilhada)." : "Não foi possível carregar a conversa."); })
      .finally(() => { if (!ctrl.signal.aborted) setCarregando(false); });
    return () => ctrl.abort();
  }, [conversaId, liberarPrevia]);

  useEffect(() => () => {
    abortRef.current?.abort();
    for (const p of pendentesRef.current) URL.revokeObjectURL(p.url);
    for (const url of previasRef.current) URL.revokeObjectURL(url);
  }, []);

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

  /** Devolve ao campo as imagens de um envio que não chegou ao servidor (se o campo já tiver outras, descarta estas). */
  function devolverImagens(imagens: ImagemPendente[]) {
    if (!imagens.length) return;
    for (const img of imagens) previasRef.current.delete(img.url);
    if (pendentesRef.current.length) { for (const img of imagens) URL.revokeObjectURL(img.url); return; }
    pendentesRef.current = imagens;
    setPendentes(imagens);
  }

  /**
   * Lê o SSE de uma geração e aplica cada evento na resposta `idResposta`.
   * Erro antes do stream (429, 402, 409, 503, rede): desfaz o que foi posto na tela e mostra a mensagem.
   */
  async function gerar(conversa: string, caminho: string, corpo: unknown, idResposta: string, desfazer: { idUsuario?: string; texto?: string; anterior?: MensagemTela; imagens?: ImagemPendente[] }) {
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
          if (idLocal && ev.id && aqui()) {
            // Com os anexos do servidor, as prévias locais saem (e os object URLs são revogados).
            const comAnexos = ev.anexos.length > 0;
            setMensagens((lista) => lista.map((m) => (m.id === idLocal
              ? { ...m, id: ev.id, criado_em: ev.criado_em || m.criado_em, ...(comAnexos ? { anexos: ev.anexos, previas: undefined } : {}) }
              : m)));
            if (comAnexos) for (const img of desfazer.imagens ?? []) liberarPrevia(img.url);
          }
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
        // Nada foi gravado: tira da tela o que foi posto e devolve o texto (e as imagens) ao campo.
        if (aqui()) {
          const { idUsuario, anterior, texto, imagens } = desfazer;
          setMensagens((lista) => lista.flatMap((m) => (m.id === idResposta ? (anterior ? [anterior] : []) : m.id === idUsuario ? [] : [m])));
          setErroEnvio(mensagemDeErro(e));
          if (texto) setRascunho((atual) => atual || texto);
          if (imagens) devolverImagens(imagens);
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
    const imagens = pendentesRef.current;
    if ((!conteudo && !imagens.length) || gerando || somenteLeitura) return;
    setErroEnvio("");
    setAvisoAnexo("");
    setRascunho("");
    pendentesRef.current = [];
    setPendentes([]);
    setGerando(true);
    const devolver = () => { setRascunho(conteudo); devolverImagens(imagens); setGerando(false); };

    let dadosImagens: ImagemEnvio[] = [];
    try {
      dadosImagens = await lerImagens(imagens.map((i) => i.arquivo));
    } catch {
      setErroEnvio("Não foi possível ler uma das imagens. Remova e anexe de novo.");
      devolver();
      return;
    }

    let id = conversaId;
    if (!id) {
      // Conversa criada só na primeira mensagem.
      try {
        const r = await api<Conversa>(`${BASE_ASSISTENTE}/conversas`, { method: "POST", body: JSON.stringify({}) });
        id = r.data.id;
        adicionarConversa(client, { compartilhada: false, ...r.data });
        pularCarga.current = id;
        geracaoRef.current = id;
        conversaRef.current = id;
        setParams({ conversa: id });
      } catch (e) {
        setErroEnvio(mensagemDeErro(e));
        devolver();
        return;
      }
    }
    const clienteId = crypto.randomUUID();
    const idUsuario = `local-${clienteId}`;
    const idResposta = `pendente-${clienteId}`;
    for (const img of imagens) previasRef.current.add(img.url);
    grudado.current = true;
    setMensagens((lista) => [
      ...lista,
      {
        id: idUsuario, papel: "user", conteudo, estado: "completa", ferramentas: [], feedback: 0, criado_em: new Date().toISOString(),
        ...(imagens.length ? { previas: imagens.map((i) => i.url) } : {}),
      },
      novaResposta(idResposta),
    ]);
    const corpo = { conteudo, cliente_id: clienteId, ...(dadosImagens.length ? { imagens: dadosImagens } : {}) };
    await gerar(id, `${BASE_ASSISTENTE}/conversas/${id}/mensagens`, corpo, idResposta, { idUsuario, texto: conteudo, imagens });
  }

  async function regenerar() {
    const ultima = mensagens[mensagens.length - 1];
    if (!conversaId || gerando || somenteLeitura || ultima?.papel !== "assistant") return;
    const clienteId = crypto.randomUUID();
    const idResposta = `pendente-${clienteId}`;
    setErroEnvio("");
    setGerando(true);
    grudado.current = true;
    setMensagens((lista) => lista.map((m) => (m.id === ultima.id ? novaResposta(idResposta) : m)));
    await gerar(conversaId, `${BASE_ASSISTENTE}/conversas/${conversaId}/regenerar`, { cliente_id: clienteId }, idResposta, { anterior: ultima });
  }

  async function avaliar(m: MensagemTela, valor: 1 | -1) {
    if (idProvisorio(m.id) || somenteLeitura) return;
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
    setFluxo(null);
    setRascunho("");
    setParams({});
  }

  function teclas(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void enviar(rascunho);
    }
  }

  // ---- Imagens no campo (Ctrl+V, botão e arrastar) ----

  function anexar(arquivos: File[]) {
    if (!arquivos.length) return;
    const { aceitas, erros } = validarImagens(arquivos, pendentesRef.current.length, limites);
    setAvisoAnexo(erros.join(" "));
    if (!aceitas.length) return;
    const novas = aceitas.map((arquivo) => ({ chave: crypto.randomUUID(), arquivo, url: URL.createObjectURL(arquivo) }));
    pendentesRef.current = [...pendentesRef.current, ...novas];
    setPendentes(pendentesRef.current);
  }

  function removerImagem(chave: string) {
    const img = pendentesRef.current.find((p) => p.chave === chave);
    if (img) URL.revokeObjectURL(img.url);
    pendentesRef.current = pendentesRef.current.filter((p) => p.chave !== chave);
    setPendentes(pendentesRef.current);
    setAvisoAnexo("");
  }

  function aoArrastar(e: DragEvent<HTMLElement>) {
    if (gerando || !arrastandoArquivos(e.dataTransfer.types)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (!arrastando) setArrastando(true);
  }
  function aoSairArrasto(e: DragEvent<HTMLElement>) {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setArrastando(false);
  }
  function aoSoltar(e: DragEvent<HTMLElement>) {
    if (gerando || !arrastandoArquivos(e.dataTransfer.types)) return;
    e.preventDefault();
    setArrastando(false);
    anexar(Array.from(e.dataTransfer.files));
  }

  function ignorarSoltura(e: DragEvent<HTMLElement>) {
    if (e.defaultPrevented || !arrastandoArquivos(e.dataTransfer.types)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "none";
  }

  // ---- Compartilhar e copiar ----

  async function mudarCompartilhamento(valor: boolean) {
    const id = conversaId;
    if (!id || mudandoCompartilhamento) return;
    setMudandoCompartilhamento(true);
    setErroEnvio("");
    try {
      const r = await api<Conversa>(`${BASE_ASSISTENTE}/conversas/${id}`, { method: "PATCH", body: JSON.stringify({ compartilhada: valor }) });
      const final = typeof r.data.compartilhada === "boolean" ? r.data.compartilhada : valor;
      atualizarConversa(client, id, { compartilhada: final });
      setInfo((atual) => (atual && atual.id === id ? { ...atual, compartilhada: final } : atual));
    } catch (e) {
      if (conversaRef.current === id) setErroEnvio(mensagemDeErro(e));
    } finally {
      setMudandoCompartilhamento(false);
      setConfirmarCompartilhar(false);
    }
  }

  async function continuarEmCopia() {
    const id = conversaId;
    if (!id || copiando) return;
    setCopiando(true);
    setErroEnvio("");
    try {
      const r = await api<Conversa>(`${BASE_ASSISTENTE}/conversas/${id}/copiar`, { method: "POST", body: JSON.stringify({}) });
      adicionarConversa(client, { compartilhada: false, ...r.data });
      void client.invalidateQueries({ queryKey: CHAVE_CONVERSAS });
      setParams({ conversa: r.data.id });
    } catch (e) {
      if (conversaRef.current === id) setErroEnvio(mensagemDeErro(e));
    } finally {
      setCopiando(false);
    }
  }

  const fecharImagem = useCallback(() => setImagemAberta(null), []);
  const cancelarCompartilhar = useCallback(() => setConfirmarCompartilhar(false), []);

  const sugestoes = estado.sugestoes?.length ? estado.sugestoes : SUGESTOES_PADRAO;
  const enviarDoFluxo = (texto: string) => { setFluxo(null); void enviar(texto); };
  const uso = estado.uso;
  const vazio = !carregando && !erroCarga && mensagens.length === 0;
  const ultimaAssistente = mensagens.length && mensagens[mensagens.length - 1].papel === "assistant" ? mensagens[mensagens.length - 1].id : null;
  // Abrindo pela URL uma conversa que ainda não está em nenhuma lista: espera as mensagens dizerem quem é o dono.
  const modoIndefinido = !!conversaId && carregando && !info && !conversaAtual && !compartilhadaAtual;
  const podeEnviar = !!rascunho.trim() || pendentes.length > 0;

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
          compartilhadas={{
            itens: listaCompartilhadas,
            carregando: compartilhadas.isLoading,
            erro: compartilhadas.isError,
            temMais: compartilhadas.hasNextPage,
            carregandoMais: compartilhadas.isFetchingNextPage,
            onMais: () => void compartilhadas.fetchNextPage(),
          }}
        />
      </aside>

      {/* Arquivo solto fora do campo: não deixa o navegador abrir a imagem no lugar da página. */}
      <section className="flex min-w-0 flex-1 flex-col" onDragOver={ignorarSoltura} onDrop={ignorarSoltura}>
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-slate-200 px-3">
          <button type="button" className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 lg:hidden" aria-label="Abrir conversas" onClick={() => setGavetaAberta(true)}><PanelLeft size={18} /></button>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <p className="min-w-0 truncate text-sm font-semibold text-navy-900">{conversaId ? tituloDe(conversaAtual ?? info ?? compartilhadaAtual) : "DNA AI"}</p>
            {souDono && compartilhada ? <SeloCompartilhada /> : null}
            {somenteLeitura ? <span className="hidden shrink-0 truncate text-xs text-slate-500 sm:inline">de {nomeDono}</span> : null}
          </div>
          {estado.modelo ? <span className="hidden text-xs text-slate-400 md:inline">{estado.modelo}</span> : null}
          {souDono ? (
            <button type="button" disabled={mudandoCompartilhamento}
              onClick={() => (compartilhada ? void mudarCompartilhamento(false) : setConfirmarCompartilhar(true))}
              aria-label={compartilhada ? "Parar de compartilhar com a equipe" : "Compartilhar com a equipe"}
              title={compartilhada ? "Parar de compartilhar" : "Compartilhar com a equipe"}
              className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50 sm:px-2.5">
              {compartilhada ? <Lock size={15} /> : <Users size={15} />}
              <span className="hidden sm:inline">{compartilhada ? "Parar de compartilhar" : "Compartilhar com a equipe"}</span>
            </button>
          ) : null}
          <button type="button" className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 lg:hidden" aria-label="Nova conversa" onClick={novaConversa}><SquarePen size={18} /></button>
        </div>

        <div ref={rolagem} onScroll={aoRolar} className="relative min-h-0 flex-1 overflow-y-auto">
          {vazio && somenteLeitura ? (
            <p className="mx-auto max-w-3xl px-4 py-10 text-center text-sm text-slate-500">Esta conversa ainda não tem mensagens.</p>
          ) : vazio ? (
            <div className="mx-auto flex min-h-full max-w-3xl flex-col items-center justify-center gap-6 px-4 py-10 text-center">
              <span className="grid h-12 w-12 place-items-center rounded-full bg-cyan-700 text-white"><Sparkles size={22} /></span>
              <h1 className="text-2xl font-extrabold tracking-tight text-navy-900 sm:text-3xl">Como posso ajudar você hoje?</h1>
              {fluxo === "sem_resposta" ? <FluxoSemResposta onEnviar={enviarDoFluxo} onVoltar={() => setFluxo(null)} bloqueado={gerando} />
                : fluxo === "candidato" ? <FluxoCandidato onEnviar={enviarDoFluxo} onVoltar={() => setFluxo(null)} bloqueado={gerando} />
                : fluxo && eFormulario(fluxo) ? <FluxoOpcoes fluxo={fluxo} onEnviar={enviarDoFluxo} onVoltar={() => setFluxo(null)} bloqueado={gerando} /> : (
              <div className="grid w-full gap-2 sm:grid-cols-2">
                {sugestoes.slice(0, 6).map((s) => FLUXOS[s] ? (
                  <SugestaoGuiada key={s} texto={s} fluxo={FLUXOS[s]} bloqueado={gerando} onAbrir={() => setFluxo(FLUXOS[s])} />
                ) : (
                  <button key={s} type="button" disabled={gerando} onClick={() => void enviar(s)}
                    className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-left text-sm text-slate-700 transition hover:border-cyan-300 hover:bg-cyan-50 disabled:opacity-50">
                    {s}
                  </button>
                ))}
              </div>
              )}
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
              {mensagens.map((m) => m.papel === "user" ? <BolhaUsuario key={m.id} m={m} onAbrirImagem={setImagemAberta} /> : (
                <RespostaAssistente key={m.id} m={m} ultima={m.id === ultimaAssistente} bloqueado={gerando} somenteLeitura={somenteLeitura}
                  onRegenerar={() => void regenerar()} onFeedback={(v) => void avaliar(m, v)} />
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
            {modoIndefinido ? null : somenteLeitura ? (
              <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 sm:flex-row sm:items-center">
                <p className="flex min-w-0 flex-1 items-start gap-2 text-sm text-slate-600">
                  <Users size={16} className="mt-0.5 shrink-0 text-cyan-700" />
                  <span>Conversa de <strong className="font-semibold text-navy-900">{nomeDono}</strong>, compartilhada com a equipe (somente leitura)</span>
                </p>
                <Button type="button" className="shrink-0" disabled={copiando || !conversaId} onClick={() => void continuarEmCopia()}>
                  <Copy size={15} /> {copiando ? "Copiando…" : "Continuar numa cópia minha"}
                </Button>
              </div>
            ) : (
              <>
                {avisoAnexo ? <Alerta tom="aviso">{avisoAnexo}</Alerta> : null}
                <form
                  className={cn(
                    "grid gap-1 rounded-2xl border border-slate-200 bg-white p-2 shadow-[0_1px_3px_rgb(15_23_42/0.08)] focus-within:ring-4 focus-within:ring-cyan-700/15",
                    arrastando && "border-cyan-300 bg-cyan-50 ring-4 ring-cyan-700/15",
                  )}
                  onSubmit={(e) => { e.preventDefault(); void enviar(rascunho); }}
                  onDragEnter={aoArrastar}
                  onDragOver={aoArrastar}
                  onDragLeave={aoSairArrasto}
                  onDrop={aoSoltar}
                >
                  <ChipsImagens imagens={pendentes} onRemover={removerImagem} desabilitado={gerando} />
                  <div className="flex items-end gap-2">
                    <input
                      ref={seletorArquivo}
                      type="file"
                      accept={limites.tipos.join(",")}
                      multiple
                      hidden
                      onChange={(e) => { anexar(Array.from(e.target.files ?? [])); e.target.value = ""; }}
                    />
                    <button type="button" disabled={gerando} onClick={() => seletorArquivo.current?.click()}
                      aria-label="Anexar imagem" title={`Anexar imagem (${nomesDosTipos(limites.tipos)}, até ${limites.max_imagens} por mensagem)`}
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-navy-900 disabled:cursor-not-allowed disabled:opacity-40">
                      <ImagePlus size={18} />
                    </button>
                    <Textarea
                      ref={campo}
                      rows={1}
                      value={rascunho}
                      disabled={gerando}
                      onChange={(e) => setRascunho(e.target.value)}
                      onKeyDown={teclas}
                      onPaste={(e) => {
                        const imagens = imagensDaColagem(e.clipboardData?.items);
                        if (!imagens.length) return;
                        e.preventDefault();
                        anexar(imagens);
                      }}
                      placeholder={gerando ? "Aguarde a resposta…" : arrastando ? "Solte as imagens aqui" : "Pergunte ao DNA AI"}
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
                      <button type="submit" disabled={!podeEnviar} aria-label="Enviar mensagem" title="Enviar"
                        className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-cyan-700 text-white transition hover:bg-cyan-800 disabled:cursor-not-allowed disabled:opacity-40">
                        <ArrowUp size={18} />
                      </button>
                    )}
                  </div>
                </form>
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1 text-[11px] text-slate-400">
                  <span>O DNA AI pode errar. Confira informações importantes. <span className="hidden sm:inline">Enter envia · Shift+Enter quebra a linha · Ctrl+V cola imagens.</span></span>
                  {uso ? (
                    <span className="tabular-nums" title="Mensagens enviadas hoje">
                      {uso.limite_diario ? `${uso.mensagens_hoje} de ${uso.limite_diario} mensagens hoje` : `${uso.mensagens_hoje} ${uso.mensagens_hoje === 1 ? "mensagem" : "mensagens"} hoje`}
                    </span>
                  ) : null}
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      {imagemAberta ? <VisualizadorImagem src={imagemAberta} onFechar={fecharImagem} /> : null}
      {confirmarCompartilhar ? (
        <ConfirmarCompartilhar enviando={mudandoCompartilhamento} onConfirmar={() => void mudarCompartilhamento(true)} onCancelar={cancelarCompartilhar} />
      ) : null}
    </div>
  );
}
