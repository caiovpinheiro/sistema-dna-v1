import { useQuery } from "@tanstack/react-query";
import { Bell, MessageSquareWarning } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "@/lib/api";
import { textoPlano } from "@/lib/format";
import { cn } from "./ui";

export type PendentesContestacao = {
  total: number;
  novas: number;
  itens: Array<{ id: string; empresa: string | null; fatura: string | null; situacao: string; criado_em: string }>;
};

/** Contestações de fatura esperando resposta. Atualiza a cada minuto e quando a aba volta a ficar visível. */
export function usePendentesContestacao(ativo: boolean) {
  return useQuery({
    queryKey: ["contestacoes", "sino"],
    queryFn: () => api<PendentesContestacao>("/api/v1/contestacoes/pendentes"),
    enabled: ativo,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

const quando = (valor: string) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date(valor));

/**
 * Sino do topo: mostra quantas contestações esperam resposta e avisa (notify) quando chega uma nova enquanto o
 * sistema está aberto.
 */
export function SinoNotificacoes({ ativo, notify }: { ativo: boolean; notify: (message: string, error?: boolean) => void }) {
  const pendentes = usePendentesContestacao(ativo);
  const [aberto, setAberto] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);
  const anterior = useRef<number | null>(null);
  const dados = pendentes.data?.data;
  const total = dados?.total ?? 0;
  const novas = dados?.novas ?? 0;

  useEffect(() => {
    if (!dados) return;
    if (anterior.current !== null && dados.novas > anterior.current) {
      const empresa = textoPlano(dados.itens.find((item) => item.situacao === "aberta")?.empresa) || "Uma empresa";
      notify(`Nova contestação de fatura: ${empresa}.`);
    }
    anterior.current = dados.novas;
  }, [dados, notify]);

  useEffect(() => {
    if (!aberto) return;
    const fechar = (event: MouseEvent) => { if (!caixa.current?.contains(event.target as Node)) setAberto(false); };
    const esc = (event: KeyboardEvent) => { if (event.key === "Escape") setAberto(false); };
    document.addEventListener("mousedown", fechar);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", fechar); document.removeEventListener("keydown", esc); };
  }, [aberto]);

  if (!ativo) return null;
  return (
    <div ref={caixa} className="relative">
      <button type="button" onClick={() => setAberto((valor) => !valor)} aria-expanded={aberto}
        aria-label={total ? `Notificações: ${total} contestação(ões) esperando resposta` : "Notificações"} title="Notificações"
        className="relative grid h-9 w-9 place-items-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white">
        <Bell size={18} />
        {total ? (
          <span className={cn("absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-[11px] font-bold leading-none text-white", novas ? "bg-rose-600" : "bg-slate-500")}>
            {total > 99 ? "99+" : total}
          </span>
        ) : null}
      </button>
      {aberto ? (
        <div className="absolute right-0 top-11 z-50 w-80 overflow-hidden rounded-xl border border-white/10 bg-[#15181e] text-sm text-slate-200 shadow-2xl">
          <div className="border-b border-white/10 px-4 py-3">
            <p className="font-semibold text-white">Notificações</p>
            <p className="text-xs text-slate-400">{total ? `${total} contestação(ões) de fatura esperando resposta${novas ? ` · ${novas} nova(s)` : ""}` : "Nada esperando resposta."}</p>
          </div>
          {dados?.itens.length ? (
            <ul className="max-h-80 overflow-y-auto">
              {dados.itens.map((item) => (
                <li key={item.id}>
                  <Link to="/financeiro/contestacoes" onClick={() => setAberto(false)} className="flex gap-3 px-4 py-3 hover:bg-white/10">
                    <MessageSquareWarning size={16} className={cn("mt-0.5 shrink-0", item.situacao === "aberta" ? "text-rose-500" : "text-slate-500")} />
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-white">{textoPlano(item.empresa) || "Empresa"}</span>
                      <span className="block truncate text-xs text-slate-400">
                        {item.situacao === "aberta" ? "Nova contestação" : "Em análise"}{item.fatura ? ` · ${item.fatura}` : ""} · {quando(item.criado_em)}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
          <Link to="/financeiro/contestacoes" onClick={() => setAberto(false)} className="block border-t border-white/10 px-4 py-2.5 text-center text-xs font-semibold text-cyan-300 hover:bg-white/10">
            Ver todas as contestações
          </Link>
        </div>
      ) : null}
    </div>
  );
}
