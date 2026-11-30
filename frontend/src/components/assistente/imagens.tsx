import { ImageOff, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatarTamanho } from "@/lib/anexos";

/** Imagem escolhida no campo, ainda não enviada. `url` é um object URL (revogar ao tirar da tela). */
export type ImagemPendente = { chave: string; arquivo: File; url: string };

/** Miniaturas acima do campo, cada uma com o × para tirar antes de enviar. */
export function ChipsImagens({ imagens, onRemover, desabilitado }: { imagens: ImagemPendente[]; onRemover: (chave: string) => void; desabilitado?: boolean }) {
  if (!imagens.length) return null;
  return (
    <ul className="flex flex-wrap gap-2 px-1 pt-1" aria-label="Imagens anexadas">
      {imagens.map((img, i) => (
        <li key={img.chave} className="relative" title={`${img.arquivo.name || "Imagem"} · ${formatarTamanho(img.arquivo.size)}`}>
          <img src={img.url} alt={`Imagem anexada ${i + 1}`} className="h-16 w-16 rounded-lg border border-slate-200 bg-slate-100 object-cover" />
          <button type="button" disabled={desabilitado} onClick={() => onRemover(img.chave)} aria-label={`Remover imagem ${i + 1}`}
            className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-navy-900 text-white shadow ring-2 ring-white hover:opacity-90 disabled:opacity-40">
            <X size={12} />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Uma imagem de mensagem: miniatura preguiçosa que abre em tela cheia; se não carregar, mostra o aviso no lugar. */
function Miniatura({ src, onAbrir }: { src: string; onAbrir: (src: string) => void }) {
  const [falhou, setFalhou] = useState(false);
  if (falhou) {
    return (
      <span className="grid h-32 w-32 place-items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-2 text-center text-[11px] text-slate-500" role="img" aria-label="Imagem anexada indisponível">
        <ImageOff size={18} /> Imagem indisponível
      </span>
    );
  }
  return (
    <button type="button" onClick={() => onAbrir(src)} className="overflow-hidden rounded-xl border border-slate-200 bg-slate-100 transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-cyan-700/25" aria-label="Abrir a imagem anexada">
      <img src={src} alt="Imagem anexada" loading="lazy" decoding="async" onError={() => setFalhou(true)} className="h-32 w-32 object-cover sm:h-40 sm:w-40" />
    </button>
  );
}

/** Miniaturas da pergunta, alinhadas à direita como a bolha do usuário. */
export function ImagensMensagem({ fontes, onAbrir }: { fontes: string[]; onAbrir: (src: string) => void }) {
  if (!fontes.length) return null;
  return (
    <div className="flex max-w-[85%] flex-wrap justify-end gap-2">
      {fontes.map((src) => <Miniatura key={src} src={src} onAbrir={onAbrir} />)}
    </div>
  );
}

/** Imagem em tela cheia. Esc, o × ou um clique fora fecham. */
export function VisualizadorImagem({ src, onFechar }: { src: string; onFechar: () => void }) {
  const fechar = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const anterior = document.activeElement as HTMLElement | null;
    fechar.current?.focus();
    const tecla = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); onFechar(); } };
    window.addEventListener("keydown", tecla);
    return () => { window.removeEventListener("keydown", tecla); anterior?.focus?.(); };
  }, [onFechar]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-navy-950/80 p-4" role="dialog" aria-modal="true" aria-label="Imagem anexada"
      onClick={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <button ref={fechar} type="button" onClick={onFechar} aria-label="Fechar a imagem"
        className="absolute right-3 top-3 grid h-10 w-10 place-items-center rounded-full bg-navy-900 text-white hover:opacity-90"><X size={20} /></button>
      <img src={src} alt="Imagem anexada" className="max-h-[90vh] max-w-full rounded-lg object-contain shadow-2xl" />
    </div>
  );
}
