import { Check, Send } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Button, Input, cn } from "@/components/ui";

/**
 * Blocos guiados de opções (vagas, empresas, desempenho, procedimentos): o atendente escolhe as opções e o bloco monta uma
 * pergunta precisa, com os filtros que as ferramentas do DNA AI aceitam (regime, cargo, cidade, empresa, período, assunto).
 */
type Escolha = { tipo: "escolha"; id: string; rotulo: string; opcoes: string[]; multiplo?: boolean; padrao: string[] };
type Texto = { tipo: "texto"; id: string; rotulo: string; placeholder: string; obrigatorioSe?: (v: Valores) => boolean };
type Campo = Escolha | Texto;
type Valores = Record<string, string[] | string>;

export type Formulario = {
  titulo: string;
  subtitulo: string;
  botao: string;
  campos: Campo[];
  montar: (v: Valores) => string;
};

const lista = (v: Valores, id: string) => (Array.isArray(v[id]) ? (v[id] as string[]) : []);
const texto = (v: Valores, id: string) => (typeof v[id] === "string" ? (v[id] as string).trim() : "");
/** Primeira letra minúscula, sem mexer em siglas ("Processo seletivo no CRM" -> "processo seletivo no CRM"). */
const minuscula = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
const juntar = (itens: string[]) => (itens.length <= 1 ? itens.join("") : `${itens.slice(0, -1).join(", ")} e ${itens[itens.length - 1]}`);

const REGIME = (v: Valores) => ({ CLT: " CLT", "Estágio": " de estágio" } as Record<string, string>)[lista(v, "regime")[0]] ?? "";

export const FORMULARIOS = {
  vagas: {
    titulo: "Quais vagas temos disponíveis?",
    subtitulo: "Filtre para uma lista mais certeira. Deixe em branco o que não importar.",
    botao: "Ver vagas",
    campos: [
      { tipo: "escolha", id: "regime", rotulo: "Regime", opcoes: ["Todos", "CLT", "Estágio"], padrao: ["Todos"] },
      { tipo: "texto", id: "cargo", rotulo: "Cargo", placeholder: "Ex.: atendente, auxiliar administrativo" },
      { tipo: "texto", id: "cidade", rotulo: "Cidade ou bairro", placeholder: "Ex.: São Paulo, Mooca" },
      { tipo: "texto", id: "empresa", rotulo: "Empresa", placeholder: "Nome da empresa" },
      { tipo: "escolha", id: "ordem", rotulo: "Mostrar primeiro", opcoes: ["Prioridade alta", "Maior remuneração", "Mais recentes"], padrao: ["Prioridade alta"] },
    ],
    montar: (v) => {
      const filtros = [
        texto(v, "cargo") && `para o cargo "${texto(v, "cargo")}"`,
        texto(v, "cidade") && `em ${texto(v, "cidade")}`,
        texto(v, "empresa") && `da empresa "${texto(v, "empresa")}"`,
      ].filter(Boolean) as string[];
      const ordem = minuscula(lista(v, "ordem")[0] ?? "Prioridade alta");
      return `Quais vagas${REGIME(v)} abertas temos${filtros.length ? ` ${juntar(filtros)}` : ""}? Mostre primeiro as de ${ordem}, com empresa, cargo, cidade/bairro, remuneração e horário.`;
    },
  },
  empresas: {
    titulo: "Quais empresas possuem vagas abertas?",
    subtitulo: "Escolha o regime e, se quiser, a cidade.",
    botao: "Ver empresas",
    campos: [
      { tipo: "escolha", id: "regime", rotulo: "Regime", opcoes: ["Todos", "CLT", "Estágio"], padrao: ["Todos"] },
      { tipo: "texto", id: "cidade", rotulo: "Cidade", placeholder: "Ex.: São Paulo" },
    ],
    montar: (v) => {
      const cidade = texto(v, "cidade");
      return `Quais empresas têm vagas${REGIME(v)} abertas${cidade ? ` em ${cidade}` : ""}? Para cada uma, diga quantas vagas abertas tem e para quais cargos, da que tem mais vagas para a que tem menos.`;
    },
  },
  desempenho: {
    titulo: "Analise meu desempenho",
    subtitulo: "Pelos seus cards no CRM. Escolha o período e o que você quer ver.",
    botao: "Analisar",
    campos: [
      { tipo: "escolha", id: "periodo", rotulo: "Período", opcoes: ["Hoje", "Últimos 7 dias", "Últimos 14 dias"], padrao: ["Últimos 7 dias"] },
      {
        tipo: "escolha", id: "foco", rotulo: "O que ver", multiplo: true,
        opcoes: ["Visão geral", "Cards por etapa", "Quem espera há mais tempo", "Pontos de atenção"], padrao: ["Visão geral"],
      },
    ],
    montar: (v) => {
      const periodo = ({ Hoje: "de hoje", "Últimos 7 dias": "dos últimos 7 dias", "Últimos 14 dias": "dos últimos 14 dias" } as Record<string, string>)[lista(v, "periodo")[0]] ?? "dos últimos 7 dias";
      const foco = lista(v, "foco").map(minuscula);
      return `Analise meu desempenho no atendimento ${periodo}, pelos meus cards no CRM. Quero ver: ${juntar(foco.length ? foco : ["visão geral"])}.`;
    },
  },
  procedimentos: {
    titulo: "Consulte os procedimentos internos",
    subtitulo: "Escolha o assunto e, se quiser, escreva a dúvida.",
    botao: "Consultar",
    campos: [
      {
        tipo: "escolha", id: "assunto", rotulo: "Assunto",
        opcoes: ["Processo seletivo no CRM", "Formalização e contrato", "Onboarding", "Rescisão", "Estágio", "Outro assunto"], padrao: ["Processo seletivo no CRM"],
      },
      {
        tipo: "texto", id: "duvida", rotulo: "Sua dúvida", placeholder: "Ex.: quais documentos pedir na formalização?",
        obrigatorioSe: (v) => lista(v, "assunto")[0] === "Outro assunto",
      },
    ],
    montar: (v) => {
      const assunto = lista(v, "assunto")[0];
      const duvida = texto(v, "duvida");
      const sobre = assunto && assunto !== "Outro assunto" ? ` sobre ${minuscula(assunto)}` : "";
      const pergunta = duvida.replace(/[.?!s]+$/, "");
      return `Consulte a base de conhecimento${sobre}${pergunta ? ` para responder: ${pergunta}?` : "."} Responda de forma objetiva e cite o artigo usado.`;
    },
  },
} satisfies Record<string, Formulario>;

export type FluxoFormulario = keyof typeof FORMULARIOS;

function Opcao({ ativa, multiplo, onClick, children }: { ativa: boolean; multiplo?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" role={multiplo ? "checkbox" : "radio"} aria-checked={ativa} onClick={onClick}
      className={cn("flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition",
        ativa ? "border-cyan-600 bg-cyan-50 font-semibold text-navy-900" : "border-slate-200 bg-white text-slate-700 hover:border-cyan-300")}>
      {multiplo ? (
        <span className={cn("grid h-4 w-4 shrink-0 place-items-center rounded border", ativa ? "border-cyan-700 bg-cyan-700 text-white" : "border-slate-300")}>
          {ativa ? <Check size={11} strokeWidth={3} /> : null}
        </span>
      ) : null}
      {children}
    </button>
  );
}

/** Bloco de opções: escolhas (uma ou várias) e textos opcionais; o botão envia a pergunta montada. */
export function BlocoFormulario({ formulario, onEnviar, bloqueado }: { formulario: Formulario; onEnviar: (texto: string) => void; bloqueado: boolean }) {
  const base = useId();
  const [valores, setValores] = useState<Valores>(() => Object.fromEntries(formulario.campos.map((c) => [c.id, c.tipo === "escolha" ? c.padrao : ""])));
  const faltando = formulario.campos.some((c) => c.tipo === "texto" && c.obrigatorioSe?.(valores) && !texto(valores, c.id))
    || formulario.campos.some((c) => c.tipo === "escolha" && !lista(valores, c.id).length);

  const escolher = (c: Escolha, opcao: string) => setValores((v) => {
    const atual = lista(v, c.id);
    if (!c.multiplo) return { ...v, [c.id]: [opcao] };
    return { ...v, [c.id]: atual.includes(opcao) ? atual.filter((x) => x !== opcao) : [...atual, opcao] };
  });

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (faltando || bloqueado) return;
    onEnviar(formulario.montar(valores));
  };

  return (
    <form onSubmit={enviar} className="grid gap-4" noValidate>
      {formulario.campos.map((c) => (
        <div key={c.id} className="grid gap-1.5">
          {c.tipo === "escolha" ? (
            <>
              <span className="text-sm font-semibold text-slate-700" id={`${base}-${c.id}`}>{c.rotulo}{c.multiplo ? <span className="font-normal text-slate-500"> (uma ou mais)</span> : null}</span>
              <div className="flex flex-wrap gap-2" role={c.multiplo ? "group" : "radiogroup"} aria-labelledby={`${base}-${c.id}`}>
                {c.opcoes.map((o) => <Opcao key={o} ativa={lista(valores, c.id).includes(o)} multiplo={c.multiplo} onClick={() => escolher(c, o)}>{o}</Opcao>)}
              </div>
            </>
          ) : (
            <>
              <label htmlFor={`${base}-${c.id}`} className="text-sm font-semibold text-slate-700">
                {c.rotulo}{c.obrigatorioSe?.(valores) ? null : <span className="font-normal text-slate-500"> (opcional)</span>}
              </label>
              <Input id={`${base}-${c.id}`} value={typeof valores[c.id] === "string" ? (valores[c.id] as string) : ""} maxLength={120}
                placeholder={c.placeholder} onChange={(e) => setValores((v) => ({ ...v, [c.id]: e.target.value }))} />
            </>
          )}
        </div>
      ))}
      <div className="flex justify-end">
        <Button type="submit" disabled={faltando || bloqueado}><Send size={15} className="mr-1.5" />{formulario.botao}</Button>
      </div>
    </form>
  );
}
