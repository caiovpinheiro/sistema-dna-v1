import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, BarChart3, BookOpen, Briefcase, Building2, Check, ChevronRight, History, ListChecks, MessageSquareReply, Search } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Alerta } from "@/components/pagina";
import { Button, Input, Skeleton, cn } from "@/components/ui";
import { api } from "@/lib/api";
import { BASE_ASSISTENTE, mensagemDeErro } from "@/lib/assistente";
import { BlocoFormulario, FORMULARIOS, type FluxoFormulario } from "./formularios";

/**
 * Blocos guiados do DNA AI: em vez de o atendente escrever o pedido livre, ele escolhe as etapas ou informa o candidato
 * e o bloco monta a pergunta certa (menos margem para pedidos fora do processo, mais ajuda no atendimento).
 */
export type Fluxo = "sem_resposta" | "candidato" | FluxoFormulario;

/** Sugestões que abrem um bloco em vez de enviar direto. */
export const FLUXOS: Record<string, Fluxo> = {
  "Quais pessoas estão sem resposta?": "sem_resposta",
  "Quais candidatos estão aguardando atendimento?": "sem_resposta",
  "Ajude-me a responder um candidato.": "candidato",
  "Quais vagas temos disponíveis?": "vagas",
  "Quais empresas possuem vagas abertas?": "empresas",
  "Analise meu desempenho nesta semana.": "desempenho",
  "Consulte os procedimentos internos.": "procedimentos",
};

const APRESENTACAO: Record<Fluxo, { Icone: typeof Search; dica: string }> = {
  sem_resposta: { Icone: ListChecks, dica: "Escolha as etapas" },
  candidato: { Icone: MessageSquareReply, dica: "Informe o candidato" },
  vagas: { Icone: Briefcase, dica: "Regime, cargo, cidade e empresa" },
  empresas: { Icone: Building2, dica: "Regime e cidade" },
  desempenho: { Icone: BarChart3, dica: "Período e o que ver" },
  procedimentos: { Icone: BookOpen, dica: "Escolha o assunto" },
};

export const eFormulario = (f: Fluxo): f is FluxoFormulario => f in FORMULARIOS;

/** Bloco de opções (vagas, empresas, desempenho, procedimentos) dentro da mesma moldura dos outros blocos. */
export function FluxoOpcoes({ fluxo, onEnviar, onVoltar, bloqueado }: { fluxo: FluxoFormulario; onEnviar: (texto: string) => void; onVoltar: () => void; bloqueado: boolean }) {
  const f = FORMULARIOS[fluxo];
  return <Moldura titulo={f.titulo} subtitulo={f.subtitulo} onVoltar={onVoltar}><BlocoFormulario key={fluxo} formulario={f} onEnviar={onEnviar} bloqueado={bloqueado} /></Moldura>;
}

/** Botão de sugestão que abre um bloco guiado: visualmente diferente das que enviam direto (cor, ícone, dica e seta). */
export function SugestaoGuiada({ texto, fluxo, onAbrir, bloqueado }: { texto: string; fluxo: Fluxo; onAbrir: () => void; bloqueado: boolean }) {
  const { Icone, dica } = APRESENTACAO[fluxo];
  return (
    <button type="button" disabled={bloqueado} onClick={onAbrir} aria-haspopup="dialog"
      className="group flex items-center gap-3 rounded-xl border border-cyan-300 bg-cyan-50 px-4 py-3 text-left transition hover:border-cyan-500 hover:shadow-md disabled:opacity-50">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-cyan-700 text-white"><Icone size={18} /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-navy-900">{texto}</span>
        <span className="block text-xs font-medium text-cyan-700">{dica}</span>
      </span>
      <ChevronRight size={18} className="shrink-0 text-cyan-700 transition group-hover:translate-x-0.5" />
    </button>
  );
}

type EtapasCrm = {
  disponivel: boolean;
  funil: string | null;
  recorte: "proprios" | "todos" | "sem_vinculo";
  contagem: boolean;
  etapas: Array<{ nome: string; cards: number | null }>;
};

function Moldura({ titulo, subtitulo, onVoltar, children }: { titulo: string; subtitulo: string; onVoltar: () => void; children: React.ReactNode }) {
  return (
    <div className="grid w-full gap-4 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm sm:p-5">
      <div className="flex items-start gap-2">
        <button type="button" onClick={onVoltar} aria-label="Voltar às sugestões" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-500 hover:bg-slate-100"><ArrowLeft size={16} /></button>
        <div className="min-w-0">
          <h2 className="text-base font-bold text-navy-900">{titulo}</h2>
          <p className="text-sm text-slate-500">{subtitulo}</p>
        </div>
      </div>
      {children}
    </div>
  );
}

/** "Quais pessoas estão sem resposta?": o colaborador escolhe uma ou mais etapas e o DNA AI lista os cards dele que esperam resposta. */
export function FluxoSemResposta({ onEnviar, onVoltar, bloqueado }: { onEnviar: (texto: string) => void; onVoltar: () => void; bloqueado: boolean }) {
  const etapas = useQuery({ queryKey: ["assistente", "crm-etapas"], queryFn: () => api<EtapasCrm>(`${BASE_ASSISTENTE}/crm/etapas`), staleTime: 60_000, retry: false });
  const [marcadas, setMarcadas] = useState<string[]>([]);
  const dados = etapas.data?.data;
  const lista = dados?.etapas ?? [];

  const alternar = (nome: string) => setMarcadas((m) => (m.includes(nome) ? m.filter((x) => x !== nome) : [...m, nome]));
  const enviar = () => {
    if (!marcadas.length || !dados?.funil) return;
    const ordem = lista.map((e) => e.nome).filter((n) => marcadas.includes(n));
    const nomes = ordem.map((n) => `"${n}"`).join(", ");
    onEnviar(`Quais pessoas estão sem resposta ${ordem.length > 1 ? "nas etapas" : "na etapa"} ${nomes} do funil ${dados.funil}? Liste do que espera há mais tempo para o mais recente, com o link de cada card.`);
  };

  const subtitulo = dados?.recorte === "todos" ? "Escolha uma ou mais etapas. Como administrador, você vê os cards de toda a equipe."
    : "Escolha uma ou mais etapas. Você vê os seus cards e os que ainda não têm dono.";

  return (
    <Moldura titulo="Quais pessoas estão sem resposta?" subtitulo={subtitulo} onVoltar={onVoltar}>
      {etapas.isLoading ? <div className="grid gap-2"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div> : null}
      {etapas.isError ? <Alerta>{mensagemDeErro(etapas.error)}</Alerta> : null}
      {dados && !dados.disponivel ? <Alerta>O CRM não está disponível agora. Tente de novo em instantes.</Alerta> : null}
      {dados?.recorte === "sem_vinculo" ? <Alerta>Seu usuário não está vinculado a um atendente do CRM. Peça ao administrador (Configurações › Assistente IA › Vínculo com o CRM).</Alerta> : null}
      {dados?.disponivel && dados.recorte !== "sem_vinculo" && lista.length ? (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold text-slate-700">Funil {dados.funil}</span>
            <span className="text-slate-300">·</span>
            <button type="button" className="font-semibold text-cyan-700 hover:underline" onClick={() => setMarcadas(lista.map((e) => e.nome))}>Selecionar todas</button>
            {marcadas.length ? <button type="button" className="font-semibold text-slate-500 hover:underline" onClick={() => setMarcadas([])}>Limpar</button> : null}
          </div>
          <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="Etapas do funil">
            {lista.map((e) => {
              const ativa = marcadas.includes(e.nome);
              return (
                <button key={e.nome} type="button" role="checkbox" aria-checked={ativa} onClick={() => alternar(e.nome)}
                  className={cn("flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left text-sm transition",
                    ativa ? "border-cyan-600 bg-cyan-50 text-navy-900" : "border-slate-200 bg-white text-slate-700 hover:border-cyan-300")}>
                  <span className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-md border", ativa ? "border-cyan-700 bg-cyan-700 text-white" : "border-slate-300 bg-white")}>
                    {ativa ? <Check size={13} strokeWidth={3} /> : null}
                  </span>
                  <span className="min-w-0 flex-1">{e.nome}</span>
                  {e.cards !== null ? <span className="shrink-0 text-xs tabular-nums text-slate-500" title="Cards abertos nesta etapa">{e.cards} {e.cards === 1 ? "card" : "cards"}</span> : null}
                </button>
              );
            })}
          </div>
          {!dados.contagem ? <p className="text-xs text-slate-500">A contagem de cards ainda está carregando no servidor; a lista funciona normalmente.</p> : null}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="mr-auto text-sm text-slate-500">{marcadas.length ? `${marcadas.length} ${marcadas.length === 1 ? "etapa selecionada" : "etapas selecionadas"}` : "Nenhuma etapa selecionada"}</span>
            <Button type="button" disabled={!marcadas.length || bloqueado} onClick={enviar}><Search size={16} className="mr-1.5" />Ver quem está sem resposta</Button>
          </div>
        </>
      ) : null}
    </Moldura>
  );
}

/** Referência ao candidato: link do card no Bwipo, número do card ou telefone. */
export function referenciaCandidato(bruto: string): { tipo: "link" | "card" | "telefone"; texto: string } | null {
  const t = bruto.trim();
  if (!t) return null;
  const deal = /[?&]deal=(\d{1,12})\b/.exec(t);
  if (/^https?:\/\//i.test(t)) return deal ? { tipo: "link", texto: t } : null;
  const digitos = t.replace(/\D/g, "");
  if (!/^[\d\s()+.-]+$/.test(t) || !digitos) return null;
  if (digitos.length >= 10 && digitos.length <= 13) return { tipo: "telefone", texto: t };
  if (digitos.length <= 9 && /^\d+$/.test(t)) return { tipo: "card", texto: digitos };
  return null;
}

const descrever = (r: NonNullable<ReturnType<typeof referenciaCandidato>>) =>
  r.tipo === "link" ? `do card ${r.texto}` : r.tipo === "card" ? `do card nº ${r.texto}` : `de telefone ${r.texto}`;

/** "Ajude-me a responder um candidato": informa o candidato (link, card ou telefone) e escolhe ajudar na conversa ou ver o histórico. */
export function FluxoCandidato({ onEnviar, onVoltar, bloqueado }: { onEnviar: (texto: string) => void; onVoltar: () => void; bloqueado: boolean }) {
  const campo = useId();
  const [valor, setValor] = useState("");
  const [erro, setErro] = useState("");
  const [ref, setRef] = useState<ReturnType<typeof referenciaCandidato>>(null);

  const confirmar = (e: FormEvent) => {
    e.preventDefault();
    const r = referenciaCandidato(valor);
    if (!r) { setErro("Cole o link do card no Bwipo (com deal=…), o número do card ou o telefone do candidato com DDD."); return; }
    setErro("");
    setRef(r);
  };

  if (ref) {
    const quem = descrever(ref);
    return (
      <Moldura titulo="O que você quer fazer?" subtitulo={`Candidato ${quem}`} onVoltar={() => setRef(null)}>
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" disabled={bloqueado}
            onClick={() => onEnviar(`Ajude-me na conversa com o candidato ${quem}: leia a conversa mais recente, diga em que etapa ele está, escreva a resposta para a última mensagem e os próximos passos até a entrevista.`)}
            className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-cyan-300 hover:bg-cyan-50 disabled:opacity-50">
            <MessageSquareReply size={20} className="mt-0.5 shrink-0 text-cyan-700" />
            <span><span className="block text-sm font-semibold text-navy-900">Ajudar na conversa</span><span className="block text-sm text-slate-500">Resposta pronta para a última mensagem e os próximos passos.</span></span>
          </button>
          <button type="button" disabled={bloqueado}
            onClick={() => onEnviar(`Mostre o histórico do candidato ${quem}: resuma em ordem cronológica o que já aconteceu, em que etapa ele está e o que está pendente. Não sugira resposta.`)}
            className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-cyan-300 hover:bg-cyan-50 disabled:opacity-50">
            <History size={20} className="mt-0.5 shrink-0 text-cyan-700" />
            <span><span className="block text-sm font-semibold text-navy-900">Ver histórico</span><span className="block text-sm text-slate-500">Resumo do que já aconteceu e do que está pendente.</span></span>
          </button>
        </div>
      </Moldura>
    );
  }

  return (
    <Moldura titulo="Ajude-me a responder um candidato" subtitulo="Informe o candidato que está no CRM." onVoltar={onVoltar}>
      <form onSubmit={confirmar} className="grid gap-2" noValidate>
        <label htmlFor={campo} className="text-sm font-semibold text-slate-700">Link do card no Bwipo, número do card ou telefone</label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input id={campo} autoFocus value={valor} onChange={(e) => { setValor(e.target.value); if (erro) setErro(""); }}
            placeholder="https://dnawork.bwipo.com/pipeline?pipeline=2&deal=86915 ou (11) 98888-7777"
            aria-invalid={!!erro} aria-describedby={erro ? `${campo}-erro` : undefined} />
          <Button type="submit" disabled={!valor.trim()} className="shrink-0">Continuar</Button>
        </div>
        {erro ? <p id={`${campo}-erro`} className="text-sm text-red-600">{erro}</p> : null}
      </form>
    </Moldura>
  );
}
