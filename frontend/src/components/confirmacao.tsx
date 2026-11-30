import { AlertTriangle } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui";

/**
 * Confirmação dentro da página (no lugar da caixa de confirmação nativa do navegador), no visual do painel.
 * Uso: const [confirmar, modal] = useConfirmacao(); … if (await confirmar({ titulo, mensagem })) acao(); … {modal}
 * Esc ou clique fora cancelam; o foco começa em "Cancelar" (a opção segura).
 */
export type OpcoesConfirmacao = {
  titulo: string;
  mensagem?: ReactNode;
  confirmar?: string;
  cancelar?: string;
  /** Ação destrutiva (apagar, remover): botão vermelho. Padrão: true. */
  perigo?: boolean;
};

type Pendente = OpcoesConfirmacao & { responder: (ok: boolean) => void };

export function useConfirmacao(): [(opcoes: OpcoesConfirmacao) => Promise<boolean>, ReactNode] {
  const [pendente, setPendente] = useState<Pendente | null>(null);
  const confirmar = useCallback((opcoes: OpcoesConfirmacao) => new Promise<boolean>((resolver) => {
    setPendente({ ...opcoes, responder: resolver });
  }), []);
  const fechar = useCallback((ok: boolean) => {
    setPendente((atual) => { atual?.responder(ok); return null; });
  }, []);
  return [confirmar, pendente ? <ModalConfirmacao opcoes={pendente} onFechar={fechar} /> : null];
}

function ModalConfirmacao({ opcoes, onFechar }: { opcoes: OpcoesConfirmacao; onFechar: (ok: boolean) => void }) {
  const caixa = useRef<HTMLDivElement>(null);
  useEffect(() => {
    caixa.current?.querySelector<HTMLButtonElement>("button[data-cancelar]")?.focus();
    const tecla = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") onFechar(false); };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [onFechar]);
  const perigo = opcoes.perigo !== false;
  // Portal no body: o modal não fica preso (nem coberto) dentro de colunas com rolagem ou empilhamento próprio.
  return createPortal(
    <div className="fixed inset-0 z-[100] grid place-items-center bg-navy-950/40 p-4" role="alertdialog" aria-modal="true" aria-labelledby="confirmacao-titulo"
      onClick={(e) => { if (e.target === e.currentTarget) onFechar(false); }}>
      <div ref={caixa} className="grid w-full max-w-md gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
        <div className="flex items-start gap-3">
          <span className={perigo ? "grid h-9 w-9 shrink-0 place-items-center rounded-full bg-rose-50 text-rose-700" : "grid h-9 w-9 shrink-0 place-items-center rounded-full bg-amber-50 text-amber-800"}>
            <AlertTriangle size={18} />
          </span>
          <div className="grid gap-1">
            <h2 id="confirmacao-titulo" className="text-base font-bold text-navy-900">{opcoes.titulo}</h2>
            {opcoes.mensagem ? <p className="text-sm text-slate-600">{opcoes.mensagem}</p> : null}
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" data-cancelar onClick={() => onFechar(false)}>{opcoes.cancelar ?? "Cancelar"}</Button>
          <Button type="button" variant={perigo ? "danger" : "primary"} onClick={() => onFechar(true)}>{opcoes.confirmar ?? "Confirmar"}</Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
