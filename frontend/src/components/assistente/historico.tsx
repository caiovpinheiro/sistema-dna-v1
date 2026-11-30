import { useMutation, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { Check, MessageSquare, Pencil, SquarePen, Trash2, X } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import { Alerta } from "@/components/pagina";
import { Button, Skeleton, cn } from "@/components/ui";
import { api, type Envelope } from "@/lib/api";
import { BASE_ASSISTENTE, mensagemDeErro, type Conversa, type PaginaConversas } from "@/lib/assistente";

export const CHAVE_CONVERSAS = ["assistente", "conversas"] as const;
type Cache = InfiniteData<Envelope<PaginaConversas>, string | null>;

export const tituloDe = (c: Pick<Conversa, "titulo"> | null | undefined) => c?.titulo?.trim() || "Nova conversa";

/** Põe a conversa recém-criada no topo do histórico, sem esperar a lista recarregar. */
export function adicionarConversa(client: QueryClient, conversa: Conversa) {
  client.setQueryData<Cache>(CHAVE_CONVERSAS, (cache) => {
    if (!cache?.pages.length) return cache;
    const [primeira, ...resto] = cache.pages;
    const itens = [conversa, ...primeira.data.itens.filter((c) => c.id !== conversa.id)];
    return { ...cache, pages: [{ ...primeira, data: { ...primeira.data, itens } }, ...resto] };
  });
}

/** Troca a conversa (título, data) em todas as páginas carregadas do histórico. */
export function atualizarConversa(client: QueryClient, id: string, mudanca: Partial<Conversa>) {
  client.setQueryData<Cache>(CHAVE_CONVERSAS, (cache) => cache && {
    ...cache,
    pages: cache.pages.map((p) => ({ ...p, data: { ...p.data, itens: p.data.itens.map((c) => (c.id === id ? { ...c, ...mudanca } : c)) } })),
  });
}

function removerConversa(client: QueryClient, id: string) {
  client.setQueryData<Cache>(CHAVE_CONVERSAS, (cache) => cache && {
    ...cache,
    pages: cache.pages.map((p) => ({ ...p, data: { ...p.data, itens: p.data.itens.filter((c) => c.id !== id) } })),
  });
}

/** Agrupa como o ChatGPT: Hoje, Ontem, Últimos 7 dias, Últimos 30 dias e Mais antigas. */
function agrupar(conversas: Conversa[]) {
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const dia = 86_400_000;
  const grupos: Array<{ rotulo: string; itens: Conversa[] }> = [];
  for (const c of conversas) {
    const t = new Date(c.atualizado_em).getTime();
    const rotulo = t >= hoje.getTime() ? "Hoje" : t >= hoje.getTime() - dia ? "Ontem" : t >= hoje.getTime() - 7 * dia ? "Últimos 7 dias" : t >= hoje.getTime() - 30 * dia ? "Últimos 30 dias" : "Mais antigas";
    const grupo = grupos.find((g) => g.rotulo === rotulo);
    if (grupo) grupo.itens.push(c);
    else grupos.push({ rotulo, itens: [c] });
  }
  return grupos;
}

export function Historico({ conversas, carregando, erro, temMais, carregandoMais, onMais, atual, onEscolher, onNova, onApagada }: {
  conversas: Conversa[];
  carregando: boolean;
  erro: boolean;
  temMais: boolean;
  carregandoMais: boolean;
  onMais: () => void;
  atual: string | null;
  onEscolher: (id: string) => void;
  onNova: () => void;
  onApagada: (id: string) => void;
}) {
  const client = useQueryClient();
  const [editando, setEditando] = useState<{ id: string; valor: string } | null>(null);
  const [aviso, setAviso] = useState("");

  const renomear = useMutation({
    mutationFn: (input: { id: string; titulo: string }) => api<Conversa>(`${BASE_ASSISTENTE}/conversas/${input.id}`, { method: "PATCH", body: JSON.stringify({ titulo: input.titulo }) }),
    onSuccess: (r, input) => { atualizarConversa(client, input.id, { titulo: r.data.titulo ?? input.titulo }); setAviso(""); },
    onError: (e) => setAviso(mensagemDeErro(e)),
  });
  const apagar = useMutation({
    mutationFn: (id: string) => api<{ ok: true }>(`${BASE_ASSISTENTE}/conversas/${id}`, { method: "DELETE" }),
    onSuccess: (_r, id) => { removerConversa(client, id); onApagada(id); setAviso(""); },
    onError: (e) => setAviso(mensagemDeErro(e)),
  });

  function salvarTitulo() {
    if (!editando) return;
    const titulo = editando.valor.trim();
    const original = conversas.find((c) => c.id === editando.id);
    setEditando(null);
    if (titulo && titulo !== original?.titulo) renomear.mutate({ id: editando.id, titulo: titulo.slice(0, 120) });
  }
  function teclas(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") { e.preventDefault(); salvarTitulo(); }
    if (e.key === "Escape") { e.preventDefault(); setEditando(null); }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="p-3">
        <Button type="button" variant="secondary" className="w-full justify-start" onClick={onNova}><SquarePen size={16} /> Nova conversa</Button>
      </div>
      {aviso ? <div className="px-3 pb-2"><Alerta>{aviso}</Alerta></div> : null}
      <nav aria-label="Histórico de conversas" className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {carregando ? <div className="grid gap-2 px-1"><Skeleton className="h-8" /><Skeleton className="h-8" /><Skeleton className="h-8" /></div> : null}
        {erro ? <div className="px-1"><Alerta>Não foi possível carregar o histórico.</Alerta></div> : null}
        {!carregando && !erro && !conversas.length ? <p className="px-2 py-4 text-sm text-slate-500">Suas conversas aparecem aqui.</p> : null}
        {agrupar(conversas).map((grupo) => (
          <div key={grupo.rotulo} className="mt-2 first:mt-0">
            <p className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{grupo.rotulo}</p>
            <ul className="grid gap-0.5">
              {grupo.itens.map((c) => {
                const ativo = c.id === atual;
                if (editando?.id === c.id) {
                  return (
                    <li key={c.id} className="flex items-center gap-1 rounded-lg bg-slate-100 px-1.5 py-1">
                      <input
                        autoFocus
                        aria-label="Novo título da conversa"
                        maxLength={120}
                        value={editando.valor}
                        onChange={(e) => setEditando({ id: c.id, valor: e.target.value })}
                        onKeyDown={teclas}
                        onBlur={salvarTitulo}
                        className="h-8 min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 text-sm outline-none focus:ring-2 focus:ring-cyan-700/25"
                      />
                      <button type="button" aria-label="Salvar título" onMouseDown={(e) => e.preventDefault()} onClick={salvarTitulo} className="grid h-7 w-7 place-items-center rounded-md text-slate-500 hover:bg-slate-200 hover:text-navy-900"><Check size={14} /></button>
                      <button type="button" aria-label="Cancelar" onMouseDown={(e) => e.preventDefault()} onClick={() => setEditando(null)} className="grid h-7 w-7 place-items-center rounded-md text-slate-500 hover:bg-slate-200 hover:text-navy-900"><X size={14} /></button>
                    </li>
                  );
                }
                return (
                  <li key={c.id} className={cn("group flex items-center rounded-lg transition", ativo ? "bg-cyan-50" : "hover:bg-slate-100")}>
                    <button type="button" aria-current={ativo ? "page" : undefined} onClick={() => onEscolher(c.id)} title={tituloDe(c)}
                      className={cn("flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left text-sm", ativo ? "font-semibold text-cyan-800" : "text-slate-700")}>
                      <MessageSquare size={14} className="shrink-0 opacity-60" />
                      <span className="truncate">{tituloDe(c)}</span>
                    </button>
                    <span className={cn("flex shrink-0 items-center pr-1 transition", ativo ? "opacity-100" : "opacity-100 lg:opacity-0 lg:group-focus-within:opacity-100 lg:group-hover:opacity-100")}>
                      <button type="button" aria-label={`Renomear “${tituloDe(c)}”`} title="Renomear" onClick={() => setEditando({ id: c.id, valor: c.titulo ?? "" })}
                        className="grid h-7 w-7 place-items-center rounded-md text-slate-400 hover:bg-slate-200 hover:text-navy-900"><Pencil size={13} /></button>
                      <button type="button" aria-label={`Apagar “${tituloDe(c)}”`} title="Apagar" disabled={apagar.isPending}
                        onClick={() => { if (window.confirm(`Apagar a conversa “${tituloDe(c)}”? Isso não pode ser desfeito.`)) apagar.mutate(c.id); }}
                        className="grid h-7 w-7 place-items-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 size={13} /></button>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {temMais ? (
          <button type="button" onClick={onMais} disabled={carregandoMais} className="mt-2 w-full rounded-lg px-2 py-2 text-sm font-semibold text-cyan-700 hover:bg-cyan-50 disabled:opacity-50">
            {carregandoMais ? "Carregando…" : "Carregar conversas anteriores"}
          </button>
        ) : null}
      </nav>
    </div>
  );
}
