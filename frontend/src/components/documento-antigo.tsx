import { Printer } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui";
import { documentoAntigoHtml } from "@/lib/documento-antigo";

/**
 * Mostra um documento do sistema antigo formatado, num iframe com sandbox vazio (HTML limpo e com CSP, ver
 * `lib/documento-antigo.ts`). O mesmo documento abre em outra aba para imprimir ou salvar em PDF.
 */
export function DocumentoAntigo({ texto, titulo, altura = "h-[600px]" }: { texto: string | null | undefined; titulo: string; altura?: string }) {
  const html = useMemo(() => (texto?.trim() ? documentoAntigoHtml(texto, titulo) : ""), [texto, titulo]);
  if (!html) return <p className="text-sm text-slate-500">Documento sem texto gravado no sistema.</p>;
  function abrirParaImprimir() {
    const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    window.open(url, "_blank", "noopener");
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500">Documento do sistema antigo. Para baixar, abra e use Imprimir → Salvar como PDF (Ctrl+P).</p>
        <Button type="button" variant="secondary" className="h-9" onClick={abrirParaImprimir}><Printer size={15} /> Abrir para imprimir ou salvar PDF</Button>
      </div>
      <iframe title={titulo} sandbox="" srcDoc={html} className={`${altura} w-full rounded-lg border border-slate-200 bg-white`} />
    </div>
  );
}
