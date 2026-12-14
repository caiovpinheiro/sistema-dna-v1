import { AlertTriangle, Check, Copy, Info, Loader2, RefreshCw, Sparkles, ThumbsDown, ThumbsUp, Wrench } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Markdown } from "@/components/markdown";
import { ImagensMensagem } from "@/components/assistente/imagens";
import { cn } from "@/components/ui";
import { urlAnexo, type Mensagem } from "@/lib/assistente";

/** Mensagem na tela: a do contrato mais o que só existe enquanto a resposta chega. */
export type MensagemTela = Mensagem & {
  /** Object URLs das imagens da pergunta ainda não confirmada pelo servidor (revogados pela página). */
  previas?: string[];
  gerando?: boolean;
  /** Rótulo da ferramenta em execução ("Consultando vagas…"). */
  atividade?: string | null;
  /** Avisos do stream (ex.: "Bwipo indisponível no momento"); não vêm no histórico. */
  avisos?: string[];
  erroTexto?: string;
};

/** Nome legível da ferramenta: sem o prefixo da integração (`dna__buscar_vagas` → "buscar vagas"). */
const nomeFerramenta = (nome: string) => nome.replace(/^[a-z0-9]+__/, "").replace(/_/g, " ");
const reticencias = (t: string) => (/[….]$/.test(t) ? t : `${t}…`);

/** Id ainda provisório (antes do `mensagem_usuario`/`inicio` do stream): não aceita feedback. */
export const idProvisorio = (id: string) => id.startsWith("local-") || id.startsWith("pendente-");

function BotaoAcao({ rotulo, ativo, onClick, children, disabled }: { rotulo: string; ativo?: boolean; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" aria-label={rotulo} title={rotulo} aria-pressed={ativo} disabled={disabled} onClick={onClick}
      className={cn("grid h-8 w-8 place-items-center rounded-lg transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40", ativo ? "text-cyan-700" : "text-slate-400 hover:text-slate-700")}>
      {children}
    </button>
  );
}

export function BolhaUsuario({ m, onAbrirImagem }: { m: MensagemTela; onAbrirImagem: (src: string) => void }) {
  // Enquanto o servidor não devolve os anexos (`mensagem_usuario`), mostra as prévias locais.
  const fontes = m.anexos?.length ? m.anexos.map((a) => urlAnexo(a.id)) : (m.previas ?? []);
  return (
    <div className="grid justify-items-end gap-2">
      <ImagensMensagem fontes={fontes} onAbrir={onAbrirImagem} />
      {m.conteudo ? <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-cyan-50 px-4 py-2.5 text-sm leading-6 text-navy-900">{m.conteudo}</div> : null}
    </div>
  );
}

export function RespostaAssistente({ m, ultima, bloqueado, somenteLeitura, onRegenerar, onFeedback }: {
  m: MensagemTela;
  ultima: boolean;
  bloqueado: boolean;
  /** Conversa de outro colega: sem regenerar nem avaliar (copiar continua). */
  somenteLeitura?: boolean;
  onRegenerar: () => void;
  onFeedback: (valor: 1 | -1) => void;
}) {
  const [copiado, setCopiado] = useState(false);
  useEffect(() => {
    if (!copiado) return;
    const t = setTimeout(() => setCopiado(false), 2000);
    return () => clearTimeout(t);
  }, [copiado]);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(m.conteudo);
      setCopiado(true);
    } catch {
      // Navegador sem permissão de área de transferência: não há o que fazer além de não marcar como copiado.
    }
  }

  const usadas = m.ferramentas.filter((f) => f.estado !== "executando" || !m.gerando);
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-cyan-700 text-white" aria-hidden><Sparkles size={14} /></span>
      <div className="grid min-w-0 flex-1 gap-2">
        {m.conteudo ? <Markdown texto={m.conteudo} linksInternos className="grid min-w-0 gap-3 break-words text-sm leading-6 text-slate-700" /> : null}
        {m.gerando ? (
          <p className="flex items-center gap-2 text-xs text-slate-500" aria-live="polite">
            <Loader2 size={13} className="animate-spin" />
            {m.atividade ? reticencias(m.atividade) : m.conteudo ? "Escrevendo…" : "Pensando…"}
          </p>
        ) : null}
        {m.avisos?.map((aviso) => (
          <p key={aviso} className="flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800"><Info size={13} className="mt-0.5 shrink-0" /> {aviso}</p>
        ))}
        {!m.gerando && m.estado === "interrompida" ? <p className="text-xs italic text-slate-400">Resposta interrompida.</p> : null}
        {!m.gerando && m.estado === "erro" ? (
          <p role="alert" className="flex items-start gap-1.5 rounded-lg bg-rose-50 px-2.5 py-1.5 text-xs text-rose-700"><AlertTriangle size={13} className="mt-0.5 shrink-0" /> {m.erroTexto || m.erro_mensagem || "Não foi possível concluir esta resposta."}</p>
        ) : null}
        {!m.gerando && usadas.length ? (
          <details className="group text-xs text-slate-500">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md py-0.5 hover:text-slate-700">
              <Wrench size={12} /> {usadas.length === 1 ? "1 consulta feita" : `${usadas.length} consultas feitas`}
            </summary>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {usadas.map((f, i) => (
                <li key={`${f.nome}-${i}`} className={cn("rounded-md px-2 py-0.5", f.estado === "erro" ? "bg-rose-50 text-rose-700" : "bg-slate-100 text-slate-600")} title={f.nome}>
                  {nomeFerramenta(f.nome)}{f.estado === "erro" ? " (falhou)" : ""}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {!m.gerando && (m.conteudo || m.estado !== "completa") ? (
          <div className="-ml-1.5 flex items-center gap-0.5">
            {m.conteudo ? <BotaoAcao rotulo={copiado ? "Copiado" : "Copiar resposta"} onClick={() => void copiar()}>{copiado ? <Check size={15} /> : <Copy size={15} />}</BotaoAcao> : null}
            {ultima && !somenteLeitura ? <BotaoAcao rotulo="Gerar a resposta de novo" disabled={bloqueado} onClick={onRegenerar}><RefreshCw size={15} /></BotaoAcao> : null}
            {!somenteLeitura && !idProvisorio(m.id) && m.conteudo ? (
              <>
                <BotaoAcao rotulo="Boa resposta" ativo={m.feedback === 1} onClick={() => onFeedback(1)}><ThumbsUp size={15} /></BotaoAcao>
                <BotaoAcao rotulo="Resposta ruim" ativo={m.feedback === -1} onClick={() => onFeedback(-1)}><ThumbsDown size={15} /></BotaoAcao>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
