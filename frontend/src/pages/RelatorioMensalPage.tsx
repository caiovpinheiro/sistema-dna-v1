import { useQuery } from "@tanstack/react-query";
import { CalendarDays, ChevronLeft, ChevronRight, Info } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Secao, dataBr, num, reais, rotuloMes } from "@/components/metricas";
import { Alerta, CabecalhoPagina } from "@/components/pagina";
import { Skeleton, cn } from "@/components/ui";
import { api } from "@/lib/api";

type Receita = { mes: string; faturado: number; pago: number; aberto: number; cobrancas: number; fonte: "legado" | "asaas" | null };
type Gasto = { mes: string; total: number | null; categorias: Array<{ categoria: string; valor: number }> };
type Contagem = { mes: string; total: number };
type Relatorio = {
  calculadoEm: string;
  mes: string;
  meses: string[];
  financeiro: {
    receita: Receita[];
    gasto: Gasto[];
    resultado: Array<{ mes: string; valor: number | null }>;
    burnRate: { valor: number; meses: number } | null;
    runway: number | null;
    gastoPeriodo: { de: string; ate: string; origem: "extrato" | "api" };
    gastoAte: string | null;
  };
  operacional: {
    preenchidas: Array<{ mes: string; total: number; clt: number; estagio: number; outras: number }>;
    demissoes: Contagem[];
    vagasAbertas: Contagem[];
    vagasFechadas: Contagem[];
    vagasEmAberto: number;
  };
};

const NOMES_MES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const nomeMes = (mes: string) => `${NOMES_MES[Number(mes.slice(5, 7)) - 1]} de ${mes.slice(0, 4)}`;
const COLUNAS = ["Mês referência", "Mês anterior (M-1)", "Dois meses antes (M-2)"];

function variacao(atual: number | null, anterior: number | null) {
  if (atual == null || anterior == null || anterior === 0) return null;
  return ((atual - anterior) / anterior) * 100;
}
const pct = (v: number) => `${v > 0 ? "+" : v < 0 ? "-" : ""} ${Math.abs(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;

/** `menorMelhor`: para gasto e demissões, cair é bom (verde). */
function Variacao({ atual, anterior, menorMelhor = false }: { atual: number | null; anterior: number | null; menorMelhor?: boolean }) {
  const v = variacao(atual, anterior);
  if (v == null) return <span className="text-xs text-slate-500">—</span>;
  const bom = menorMelhor ? v <= 0 : v >= 0;
  return <span className={cn("text-xs tabular-nums", bom ? "text-emerald-400" : "text-rose-400")}>{pct(v)}</span>;
}

/** Linha de três colunas (M, M-1, M-2) com a variação embaixo de M e de M-1. */
function LinhaTres({ titulo, valores, formato, menorMelhor, detalhe }: {
  titulo: string; valores: Array<number | null>; formato: (v: number | null) => string; menorMelhor?: boolean; detalhe?: Array<string | null>;
}) {
  return (
    <tr className="border-t border-white/10 align-top">
      <th scope="row" className="py-2.5 pr-4 text-left text-sm font-medium text-slate-200">{titulo}</th>
      {valores.map((valor, i) => (
        <td key={i} className="py-2.5 text-center">
          <div className="text-sm tabular-nums text-white">{formato(valor)}</div>
          {i < 2 ? <Variacao atual={valor} anterior={valores[i + 1]} menorMelhor={menorMelhor} /> : null}
          {detalhe?.[i] ? <div className="text-[11px] text-slate-500">{detalhe[i]}</div> : null}
        </td>
      ))}
    </tr>
  );
}

function Tabela({ meses, children }: { meses: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px]">
        <thead>
          <tr>
            <th className="w-1/4" />
            {meses.map((m, i) => (
              <th key={m} className="pb-2 text-center text-xs font-normal text-slate-400">
                {COLUNAS[i]}<br /><span className="text-slate-200">{rotuloMes(m)}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** Texto no formato do item "3. Métricas" do Informe mensal, para colar no Word. */
function textoInforme(r: Relatorio) {
  const [m] = r.meses;
  const rec = r.financeiro.receita;
  const dem = r.operacional.demissoes;
  const pre = r.operacional.preenchidas[0];
  const v = (a: number | null, b: number | null) => { const x = variacao(a, b); return x == null ? "—" : pct(x).replace(" ", ""); };
  const burn = r.financeiro.burnRate ? `~${reais(r.financeiro.burnRate.valor)}/mês` : "sem dado";
  return [
    "Financeiro",
    "Receita:",
    `Mês referência (${NOMES_MES[Number(m.slice(5, 7)) - 1]})\tMês anterior (M-1)\tDois meses anteriores (M-2)`,
    `${reais(rec[0].faturado)}\t${reais(rec[1].faturado)}\t${reais(rec[2].faturado)}`,
    `${v(rec[0].faturado, rec[1].faturado)}\t${v(rec[1].faturado, rec[2].faturado)}`,
    "",
    `Runway: aguardando saldo do C6 | Burn rate: ${burn}`,
    "",
    "Operacional – Vagas & Colocações",
    `Vagas preenchidas total: ${num(pre.total)}`,
    `Vagas preenchidas - CLT: ${num(pre.clt)}`,
    `Vagas preenchidas - Estágio (Médio e superior): ${num(pre.estagio)}`,
    "",
    "Demissões no mês:",
    `Mês referência (${NOMES_MES[Number(m.slice(5, 7)) - 1]})\tMês anterior (M-1)\tDois meses anteriores (M-2)`,
    `${num(dem[0].total)}\t${num(dem[1].total)}\t${num(dem[2].total)}`,
    `${v(dem[0].total, dem[1].total)}\t${v(dem[1].total, dem[2].total)}`,
    "",
    `Total de vagas em aberto: ${num(r.operacional.vagasEmAberto)}`,
    `Vagas abertas neste mês: ${num(r.operacional.vagasAbertas[0].total)}`,
    `Vagas fechadas neste mês: ${num(r.operacional.vagasFechadas[0].total)}`,
  ].join("\n");
}

const ABREV = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const somarMes = (mes: string, delta: number) => {
  const total = Number(mes.slice(0, 4)) * 12 + Number(mes.slice(5, 7)) - 1 + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
};
const mesAtual = () => {
  const hoje = new Date();
  return `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}`;
};

/** Escolha do mês: setas para o anterior/próximo e, no meio, uma grade com os meses do ano. Não passa do mês atual. */
function SeletorMes({ valor, onChange }: { valor: string; onChange: (mes: string) => void }) {
  const [aberto, setAberto] = useState(false);
  const [ano, setAno] = useState(() => Number((valor || mesAtual()).slice(0, 4)));
  const caixa = useRef<HTMLDivElement>(null);
  const limite = mesAtual();

  useEffect(() => {
    if (!aberto) return;
    setAno(Number((valor || limite).slice(0, 4)));
    const fora = (e: MouseEvent) => { if (!caixa.current?.contains(e.target as Node)) setAberto(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setAberto(false); };
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", fora); document.removeEventListener("keydown", esc); };
  }, [aberto, valor, limite]);

  const seta = "grid h-9 w-9 place-items-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white disabled:pointer-events-none disabled:opacity-30";
  return (
    <div className="grid gap-1">
      <span className="text-xs text-slate-400">Mês de referência</span>
      <div ref={caixa} className="relative flex items-center rounded-xl bg-white/5 p-0.5 ring-1 ring-white/10">
        <button type="button" className={seta} aria-label="Mês anterior" disabled={!valor} onClick={() => onChange(somarMes(valor, -1))}><ChevronLeft size={18} /></button>
        <button type="button" aria-haspopup="dialog" aria-expanded={aberto} onClick={() => setAberto((v) => !v)}
          className="flex h-9 min-w-44 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold text-white hover:bg-white/10">
          <CalendarDays size={16} className="text-cyan-300" />
          {valor ? nomeMes(valor) : "…"}
        </button>
        <button type="button" className={seta} aria-label="Próximo mês" disabled={!valor || valor >= limite} onClick={() => onChange(somarMes(valor, 1))}><ChevronRight size={18} /></button>
        {aberto ? (
          <div role="dialog" aria-label="Escolher mês" className="absolute right-0 top-full z-20 mt-2 w-72 rounded-xl bg-[#15181e] p-3 shadow-xl ring-1 ring-white/10">
            <div className="mb-2 flex items-center justify-between">
              <button type="button" className={seta} aria-label="Ano anterior" onClick={() => setAno((a) => a - 1)}><ChevronLeft size={18} /></button>
              <span className="text-sm font-semibold tabular-nums text-white">{ano}</span>
              <button type="button" className={seta} aria-label="Próximo ano" disabled={ano >= Number(limite.slice(0, 4))} onClick={() => setAno((a) => a + 1)}><ChevronRight size={18} /></button>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {ABREV.map((nome, i) => {
                const mes = `${ano}-${String(i + 1).padStart(2, "0")}`;
                const escolhido = mes === valor;
                return (
                  <button key={mes} type="button" disabled={mes > limite} aria-pressed={escolhido}
                    onClick={() => { onChange(mes); setAberto(false); }}
                    className={cn("h-9 rounded-lg text-sm capitalize disabled:pointer-events-none disabled:opacity-30",
                      escolhido ? "bg-cyan-700 font-semibold text-white" : mes === limite ? "text-cyan-200 ring-1 ring-cyan-700/60 hover:bg-white/10" : "text-slate-200 hover:bg-white/10")}>
                    {nome}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[11px] text-slate-500">O mês atual ainda está em andamento.</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Relatório mensal (item 3 do Informe): financeiro, vagas e colocações. Página só para o administrador. */
export function RelatorioMensalPage() {
  const [params, setParams] = useSearchParams();
  const mes = /^\d{4}-\d{2}$/.test(params.get("mes") ?? "") ? params.get("mes")! : "";
  const [copiado, setCopiado] = useState(false);
  const query = useQuery({
    queryKey: ["relatorio-mensal", mes],
    queryFn: () => api<Relatorio>(`/api/v1/metricas/relatorio-mensal${mes ? `?mes=${mes}` : ""}`),
    staleTime: 5 * 60_000,
    placeholderData: (anterior) => anterior,
  });
  const r = query.data?.data;

  async function copiar() {
    if (!r) return;
    await navigator.clipboard.writeText(textoInforme(r));
    setCopiado(true);
    setTimeout(() => setCopiado(false), 2500);
  }

  return (
    <div className="grid gap-5">
      <CabecalhoPagina
        titulo="Relatório mensal"
        descricao="Os números do item “3. Métricas” do Informe mensal: receita, gasto, vagas e colocações do mês, comparados com os dois meses anteriores."
        acoes={
          <>
            <SeletorMes valor={mes || r?.mes || ""} onChange={(novo) => setParams({ mes: novo }, { replace: true })} />
            <button type="button" onClick={() => void copiar()} disabled={!r}
              className="h-9 self-end rounded-lg bg-cyan-700 px-4 text-sm font-semibold text-white hover:bg-cyan-600 disabled:opacity-50">
              {copiado ? "Copiado!" : "Copiar texto para o Informe"}
            </button>
          </>
        }
      />

      {query.isLoading ? <Skeleton className="h-64" /> : null}
      {query.isError ? <Alerta>Não foi possível montar o relatório. Atualize a página; se continuar, avise o suporte.</Alerta> : null}
      {r ? <Conteudo r={r} /> : null}
    </div>
  );
}

function Conteudo({ r }: { r: Relatorio }) {
  const { receita, gasto, resultado, burnRate } = r.financeiro;
  const op = r.operacional;
  const [aberto, setAberto] = useState(false);
  const semGasto = gasto.some((g) => g.total == null);
  const categorias = [...new Set(gasto.flatMap((g) => g.categorias.map((c) => c.categoria)))]
    .sort((a, b) => (gasto[0].categorias.find((c) => c.categoria === b)?.valor ?? 0) - (gasto[0].categorias.find((c) => c.categoria === a)?.valor ?? 0));

  return (
    <>
      <p className="-mt-2 text-sm text-slate-400">Referência: <span className="font-semibold text-slate-100">{nomeMes(r.mes)}</span></p>

      <Secao titulo="Financeiro" texto="Receita é o que foi faturado referente ao mês (até set/2026 pelo faturamento antigo, sem as faturas de filial já somadas na matriz; depois, pelo Asaas, sem as canceladas). Gasto são as saídas da conta do C6.">
        <Tabela meses={r.meses}>
          <LinhaTres titulo="Receita faturada" valores={receita.map((x) => x.faturado)} formato={reais}
            detalhe={receita.map((x) => (x.fonte ? `pago ${reais(x.pago)} · em aberto ${reais(x.aberto)}` : "sem faturamento"))} />
          <LinhaTres titulo="Gasto (saídas do C6)" valores={gasto.map((x) => x.total)} formato={reais} menorMelhor />
          <LinhaTres titulo="Resultado (receita − gasto)" valores={resultado.map((x) => x.valor)} formato={reais} />
        </Tabela>
        <div className="mt-4 grid gap-px overflow-hidden rounded-lg bg-white/10 sm:grid-cols-2">
          <div className="bg-[#12141a] px-4 py-3">
            <p className="text-[13px] text-slate-400">Burn rate</p>
            <p className="mt-1 text-2xl font-medium tabular-nums text-white">{burnRate ? `~${reais(burnRate.valor)}/mês` : "—"}</p>
            <p className="mt-1 text-xs text-slate-400">{burnRate ? `média do gasto de ${burnRate.meses} ${burnRate.meses === 1 ? "mês" : "meses"}` : "sem gasto do C6 nesses meses"}</p>
          </div>
          <div className="bg-[#12141a] px-4 py-3">
            <p className="text-[13px] text-slate-400">Runway</p>
            <p className="mt-1 text-2xl font-medium text-slate-500">aguardando</p>
            <p className="mt-1 text-xs text-slate-400">precisa do saldo da conta, que virá com a API do C6</p>
          </div>
        </div>
        <p className="mt-3 flex flex-wrap items-center gap-x-1.5 text-xs text-slate-400">
          <Info size={14} className="shrink-0 text-slate-500" />
          Dados do C6 de <span className="tabular-nums text-slate-200">{dataBr(r.financeiro.gastoPeriodo.de)}</span> a <span className="tabular-nums text-slate-200">{dataBr(r.financeiro.gastoPeriodo.ate)}</span>
          {r.financeiro.gastoPeriodo.origem === "extrato" ? " · importados do extrato do banco" : " · lidos automaticamente do banco"}
          {semGasto ? " · meses fora desse período aparecem com “—”" : ""}
        </p>
        {categorias.length ? (
          <div className="mt-3">
            <button type="button" onClick={() => setAberto((v) => !v)} className="text-sm font-semibold text-cyan-300 hover:text-cyan-200">
              {aberto ? "Esconder" : "Ver"} o gasto por categoria
            </button>
            {aberto ? (
              <div className="mt-2">
                <Tabela meses={r.meses}>
                  {categorias.map((c) => (
                    <LinhaTres key={c} titulo={c} menorMelhor formato={reais}
                      valores={gasto.map((g) => (g.total == null ? null : g.categorias.find((x) => x.categoria === c)?.valor ?? 0))} />
                  ))}
                </Tabela>
                <p className="mt-2 text-xs text-slate-500">O cartão aparece pelo pagamento da fatura no mês em que foi pago, não pelas compras.</p>
              </div>
            ) : null}
          </div>
        ) : null}
      </Secao>

      <Secao titulo="Operacional – Vagas & Colocações" texto="Vagas preenchidas são as contratações registradas no mês, sem as desfeitas (quem já foi demitido continua contando).">
        <Tabela meses={r.meses}>
          <LinhaTres titulo="Vagas preenchidas" valores={op.preenchidas.map((x) => x.total)} formato={(v) => (v == null ? "—" : num(v))}
            detalhe={op.preenchidas.map((x) => `CLT ${num(x.clt)} · Estágio ${num(x.estagio)}${x.outras ? ` · outras ${num(x.outras)}` : ""}`)} />
          <LinhaTres titulo="Demissões no mês" valores={op.demissoes.map((x) => x.total)} formato={(v) => (v == null ? "—" : num(v))} menorMelhor />
          <LinhaTres titulo="Vagas abertas no mês" valores={op.vagasAbertas.map((x) => x.total)} formato={(v) => (v == null ? "—" : num(v))} />
          <LinhaTres titulo="Vagas fechadas no mês" valores={op.vagasFechadas.map((x) => x.total)} formato={(v) => (v == null ? "—" : num(v))}
            detalhe={["vagas com contratação no mês", null, null]} />
        </Tabela>
        <p className="mt-4 text-sm text-slate-300">
          Total de vagas em aberto <span className="text-slate-500">(hoje)</span>: <span className="font-semibold tabular-nums text-white">{num(op.vagasEmAberto)}</span>
        </p>
        <p className="mt-1 text-xs text-slate-500">
          As vagas em aberto são as que estão abertas agora; esse número não existe para meses passados. Demissões e contratações registradas com atraso mudam os meses anteriores.
        </p>
      </Secao>

      <p className="text-xs text-slate-500">Calculado em {new Date(r.calculadoEm).toLocaleString("pt-BR")}. Nada é gravado: os números saem da base a cada acesso.</p>
    </>
  );
}
