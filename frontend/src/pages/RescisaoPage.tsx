import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Paginacao, numeroPagina } from "@/components/paginacao";
import { CabecalhoPagina, CampoFiltro, ResumoResultados } from "@/components/pagina";
import { Badge, Card, Empty, Input, Select, Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { dateBr, formatCpf, regimeLabel, textoPlano } from "@/lib/format";
import { BuscaInteligente } from "@/components/busca-inteligente";
import { sugerirContratacoes } from "@/lib/sugestoes";

type Row = {
  id_contratacao: number;
  candidato_nome: string | null;
  candidato_cpf?: string | null;
  empresa_fantasia: string | null;
  empresa_razao: string | null;
  cargo: string | null;
  regime: string;
  situacao: string;
  data_inicio: string | null;
  data_fim_prevista?: string | null;
  status: number;
  /** Rescisão já gerada (o vínculo fica encerrado) e a situação da assinatura. */
  rescisao: { assinatura: string; data: string | null } | null;
};

/** Situação da assinatura da rescisão, como a ZapSign devolve, em texto para a equipe. */
function assinaturaRescisao(valor: string) {
  if (valor === "Assinado") return "Assinada";
  if (valor === "Recusado") return "Recusada";
  if (valor === "Aguardando") return "Aguardando assinatura";
  return "Não enviada para assinatura";
}

function SituacaoRescisao({ item }: { item: Row }) {
  if (!item.rescisao) return <Badge value="ativa">Ativo</Badge>;
  const assinatura = assinaturaRescisao(item.rescisao.assinatura);
  return (
    <div className="grid justify-items-start gap-1">
      <Badge value="encerrada">Rescisão gerada{item.rescisao.data ? ` · ${dateBr(item.rescisao.data)}` : ""}</Badge>
      <span className="text-xs text-slate-500">{assinatura}</span>
    </div>
  );
}

/** AAAA-MM-DD no fuso do navegador (o input type="date" usa este formato). */
function isoLocal(data: Date) {
  return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, "0")}-${String(data.getDate()).padStart(2, "0")}`;
}

/** Atalhos de período: primeiro e último dia do mês, ou os últimos 30 dias até hoje. */
function periodoAtalho(atalho: "mes" | "mes-passado" | "30-dias"): { de: string; ate: string } {
  const hoje = new Date();
  if (atalho === "30-dias") {
    const inicio = new Date(hoje);
    inicio.setDate(inicio.getDate() - 29);
    return { de: isoLocal(inicio), ate: isoLocal(hoje) };
  }
  const desloca = atalho === "mes" ? 0 : -1;
  return {
    de: isoLocal(new Date(hoje.getFullYear(), hoje.getMonth() + desloca, 1)),
    ate: isoLocal(new Date(hoje.getFullYear(), hoje.getMonth() + desloca + 1, 0)),
  };
}

export function RescisaoPage() {
  const [params, setParams] = useSearchParams();
  const pagina = numeroPagina(params);
  const q = params.get("q") ?? "";
  const regime = params.get("regime") ?? "";
  // Período: pela data da rescisão (padrão) ou pela data de início do vínculo.
  const datas = params.get("datas") === "inicio" ? "inicio" : "rescisao";
  const de = params.get("de") ?? "";
  const ate = params.get("ate") ?? "";
  // Muda só ao limpar: os campos (com defaultValue) voltam ao vazio.
  const [limpeza, setLimpeza] = useState(0);
  const result = useQuery({
    queryKey: ["rescisao", q, regime, datas, de, ate, pagina],
    queryFn: () => api<Row[]>(`/api/v1/contratacoes?${new URLSearchParams({
      status: "1",
      rescisao: "1",
      page: String(pagina),
      pageSize: "20",
      ...(q ? { q } : {}),
      ...(regime ? { regime } : {}),
      ...(de ? { [`${datas}_de`]: de } : {}),
      ...(ate ? { [`${datas}_ate`]: ate } : {}),
    })}`),
  });

  function update(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    if (key !== "page") next.delete("page");
    setParams(next);
  }

  function irPara(paginaDestino: number) {
    const next = new URLSearchParams(params);
    if (paginaDestino <= 1) next.delete("page"); else next.set("page", String(paginaDestino));
    setParams(next);
  }

  const lista = result.data;
  const filtrando = Boolean(q || regime || de || ate);

  function aplicarPeriodo(novo: { de: string; ate: string }) {
    const next = new URLSearchParams(params);
    if (novo.de) next.set("de", novo.de); else next.delete("de");
    if (novo.ate) next.set("ate", novo.ate); else next.delete("ate");
    next.delete("page");
    setParams(next);
    setLimpeza((valor) => valor + 1);
  }
  const total = lista ? Number(lista.meta?.total ?? lista.data.length) : null;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <CabecalhoPagina
        titulo="Rescisão"
        descricao="Pessoas com vínculo ativo e quem já teve a rescisão gerada. Abra o registro para gerar a rescisão ou, se já foi gerada, para enviar e copiar o link de assinatura."
      />
      <Card key={limpeza} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <CampoFiltro rotulo="Buscar">
          <BuscaInteligente
            ariaLabel="Busca"
            placeholder="Candidato, CPF, empresa ou cargo"
            defaultValue={q}
            sugerir={(texto, sinal) => sugerirContratacoes(texto, sinal, { status: "1", rescisao: true, rota: (id) => `/contratacoes/rescisao/${id}` })}
            onBuscar={(texto) => update("q", texto.trim())}
            aoSair={(texto) => { if (texto.trim() !== q) update("q", texto.trim()); }}
          />
        </CampoFiltro>
        <CampoFiltro rotulo="Regime">
          <Select aria-label="Regime" defaultValue={regime} onChange={(event) => update("regime", event.target.value)}>
            <option value="">Todos</option>
            <option value="clt">CLT</option>
            <option value="estagio">Estágio</option>
          </Select>
        </CampoFiltro>
        <CampoFiltro rotulo="Período pela data">
          <Select aria-label="Período pela data" defaultValue={datas} onChange={(event) => update("datas", event.target.value === "inicio" ? "inicio" : "")}>
            <option value="rescisao">da rescisão</option>
            <option value="inicio">de início</option>
          </Select>
        </CampoFiltro>
        <CampoFiltro rotulo="De">
          <Input aria-label={datas === "inicio" ? "Início de" : "Rescisão de"} type="date" defaultValue={de} max={ate || undefined} onChange={(event) => update("de", event.target.value)} />
        </CampoFiltro>
        <CampoFiltro rotulo="Até">
          <Input aria-label={datas === "inicio" ? "Início até" : "Rescisão até"} type="date" defaultValue={ate} min={de || undefined} onChange={(event) => update("ate", event.target.value)} />
        </CampoFiltro>
        <div className="flex flex-wrap items-center gap-2 text-xs sm:col-span-2 lg:col-span-5">
          <span className="text-slate-500">Atalhos:</span>
          <button type="button" className="acao acao-cyan" onClick={() => aplicarPeriodo(periodoAtalho("mes"))}>Este mês</button>
          <button type="button" className="acao acao-cyan" onClick={() => aplicarPeriodo(periodoAtalho("mes-passado"))}>Mês passado</button>
          <button type="button" className="acao acao-cyan" onClick={() => aplicarPeriodo(periodoAtalho("30-dias"))}>Últimos 30 dias</button>
          {de || ate ? <button type="button" className="acao" onClick={() => aplicarPeriodo({ de: "", ate: "" })}>Sem período</button> : null}
          {datas === "rescisao" && (de || ate) ? <span className="text-slate-500">Com período pela data da rescisão, só aparece quem já teve a rescisão.</span> : null}
        </div>
      </Card>
      <ResumoResultados total={total} singular="vínculo" plural="vínculos" filtrando={filtrando} carregando={result.isLoading} onLimpar={() => { setParams(new URLSearchParams()); setLimpeza((valor) => valor + 1); }} />
      {result.isLoading ? <Skeleton className="h-64" /> : result.isError ? (
        <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">Não foi possível listar os vínculos. Atualize a página; se continuar, avise o suporte.</p>
      ) : lista && (lista.data.length || Number(lista.meta?.total ?? 0) > 0) ? (
        <Card className="p-0">
          <div className="relative hidden overflow-x-auto lg:block">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Candidato</th>
                  <th>Empresa</th>
                  <th>Vaga</th>
                  <th>Regime</th>
                  <th>Início</th>
                  <th>Fim previsto</th>
                  <th>Situação</th>
                  <th><span className="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {lista.data.map((item) => (
                  <tr key={item.id_contratacao}>
                    <td className="max-w-72">
                      <Link className="block truncate" to={`/contratacoes/rescisao/${item.id_contratacao}`}>{textoPlano(item.candidato_nome) || "Sem nome"}</Link>
                      {item.candidato_cpf ? <p className="truncate text-xs tabular-nums text-slate-500">CPF {formatCpf(item.candidato_cpf)}</p> : null}
                    </td>
                    <td className="max-w-64"><p className="truncate text-slate-700">{empresaDe(item)}</p></td>
                    <td className="max-w-56"><p className="truncate text-slate-700">{textoPlano(item.cargo) || "—"}</p></td>
                    <td className="whitespace-nowrap"><Badge value={item.regime}>{regimeLabel[item.regime] ?? item.regime}</Badge></td>
                    <td className="whitespace-nowrap tabular-nums text-slate-600">{dateBr(item.data_inicio)}</td>
                    <td className="whitespace-nowrap tabular-nums text-slate-600">{dateBr(item.data_fim_prevista)}</td>
                    <td className="whitespace-nowrap"><SituacaoRescisao item={item} /></td>
                    <td className="w-px whitespace-nowrap text-right">
                      <Link to={`/contratacoes/rescisao/${item.id_contratacao}`} aria-label={`Abrir rescisão de ${textoPlano(item.candidato_nome) || item.id_contratacao}`} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs">
                        {item.rescisao ? "Ver rescisão" : "Abrir"} <ChevronRight size={14} />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-slate-100 lg:hidden">
            {lista.data.map((item) => (
              <li key={item.id_contratacao} className="grid gap-3 px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link className="font-semibold text-cyan-800" to={`/contratacoes/rescisao/${item.id_contratacao}`}>{textoPlano(item.candidato_nome) || "Sem nome"}</Link>
                    <p className="text-sm text-slate-700">{empresaDe(item)}</p>
                    <p className="text-xs text-slate-500">{textoPlano(item.cargo) || "—"}</p>
                  </div>
                  <Badge value={item.regime}>{regimeLabel[item.regime] ?? item.regime}</Badge>
                </div>
                <SituacaoRescisao item={item} />
                <div className="flex items-end justify-between gap-3 text-sm">
                  <p className="text-slate-600">Início <span className="tabular-nums">{dateBr(item.data_inicio)}</span></p>
                  <Link to={`/contratacoes/rescisao/${item.id_contratacao}`} className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-700">{item.rescisao ? "Ver rescisão" : "Abrir"} <ChevronRight size={14} /></Link>
                </div>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100">
            <Paginacao pagina={pagina} tamanho={20} total={Number(lista.meta?.total ?? 0)} onPagina={irPara} />
          </div>
        </Card>
      ) : filtrando ? (
        <Empty title="Nenhum vínculo com esses filtros" text="Confira o nome digitado ou limpe os filtros para ver todos." />
      ) : (
        <Empty title="Nenhum vínculo ativo" text="Quando houver pessoas contratadas, elas aparecem aqui para consulta e demissão." />
      )}
    </div>
  );
}

function empresaDe(item: Pick<Row, "empresa_fantasia" | "empresa_razao">) {
  return textoPlano(item.empresa_fantasia) || textoPlano(item.empresa_razao) || "Sem empresa";
}
