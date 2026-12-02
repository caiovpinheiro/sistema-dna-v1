import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Download, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Alerta, FiltroChips } from "@/components/pagina";
import { Badge, Button, Card, Empty, Skeleton } from "@/components/ui";
import { ApiError, api } from "@/lib/api";

export type LoteResumo = {
  id: string; criadoEm: string; criadoPor: string; etiqueta: string | null; arquivo: string | null; funil: string; fase: string; andamentoEm: string | null;
  total: number; criados: number; jaEstavam: number; erros: number; responderam: number; conferidos: number;
};
type Pessoa = {
  id: string; telefone: string; nome: string | null; status: "criado" | "ja_estava" | "erro"; motivo: string | null; dealId: string | null; criadoEm: string;
  funilAtual: string | null; etapaAtual: string | null; statusDeal: string | null; respondeu: boolean | null; resposta: string | null; respondeuEm: string | null;
  ultimaMensagemEm: string | null; atendente: string | null; andamentoEm: string | null; andamentoErro: string | null; link: string | null;
};
type Lote = LoteResumo & { pessoas: Pessoa[] };

/** Quantas pessoas por chamada de andamento (o servidor aceita até 50). */
const LOTE_ANDAMENTO = 40;

const dataHora = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");

function telefoneBonito(telefone: string) {
  const d = telefone.replace(/^55(?=\d{10,11}$)/, "");
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : telefone;
}

const ROTULO_STATUS: Record<Pessoa["status"], string> = { criado: "Criado", ja_estava: "Já tinha deal", erro: "Erro" };
const TOM_STATUS: Record<Pessoa["status"], string> = { criado: "ativa", ja_estava: "pausada", erro: "recusado" };

function baixarCsv(lote: Lote) {
  const colunas = ["Nome", "Telefone", "Resultado", "Motivo", "Funil atual", "Etapa atual", "Status do deal", "Respondeu", "Resposta", "Respondeu em", "Última mensagem", "Atendente", "Consultado em", "Link"];
  const linhas = lote.pessoas.map((p) => [
    p.nome ?? "", p.telefone, ROTULO_STATUS[p.status], p.motivo ?? "", p.funilAtual ?? "", p.etapaAtual ?? "", p.statusDeal ?? "",
    p.respondeu == null ? "" : p.respondeu ? "Sim" : "Não", p.resposta ?? "", dataHora(p.respondeuEm), dataHora(p.ultimaMensagemEm), p.atendente ?? "", dataHora(p.andamentoEm), p.link ?? "",
  ]);
  const csv = [colunas, ...linhas].map((linha) => linha.map((celula) => `"${String(celula).replace(/"/g, '""')}"`).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `disparador-${lote.criadoEm.slice(0, 10)}${lote.etiqueta ? `-${lote.etiqueta}` : ""}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

/** Aba Histórico do Disparador pelo CRM: envios (lotes), pessoas de cada envio e o andamento lido do CRM. */
export function DisparadorHistorico({ loteId, abrir }: { loteId: string | null; abrir: (id: string | null) => void }) {
  return loteId ? <DetalheLote id={loteId} voltar={() => abrir(null)} /> : <ListaLotes abrir={abrir} />;
}

function ListaLotes({ abrir }: { abrir: (id: string) => void }) {
  const lotes = useQuery({ queryKey: ["disparo-crm-lotes"], queryFn: () => api<LoteResumo[]>("/api/v1/disparo-crm/lotes") });
  if (lotes.isLoading) return <Skeleton className="h-48" />;
  if (lotes.isError) return <Alerta>{lotes.error instanceof ApiError ? lotes.error.message : "Não foi possível carregar o histórico."}</Alerta>;
  const lista = lotes.data?.data ?? [];
  if (!lista.length) return <Empty title="Nenhum envio ainda" text="Cada clique em Criar na aba Novo envio fica registrado aqui, com as pessoas e o andamento." />;
  return (
    <Card className="overflow-x-auto p-0">
      <table className="data-table min-w-[860px]">
        <thead>
          <tr><th>Enviado em</th><th>Por</th><th>Etiqueta / planilha</th><th className="text-right">Criados</th><th className="text-right">Já tinham</th><th className="text-right">Erros</th><th className="text-right">Responderam</th><th>Andamento</th><th /></tr>
        </thead>
        <tbody>
          {lista.map((lote) => (
            <tr key={lote.id} className="cursor-pointer hover:bg-slate-50" onClick={() => abrir(lote.id)}>
              <td className="whitespace-nowrap font-semibold text-navy-900">{dataHora(lote.criadoEm)}</td>
              <td className="text-xs text-slate-600">{lote.criadoPor}</td>
              <td className="text-xs">
                {lote.etiqueta ? <Badge value="aberta">{lote.etiqueta}</Badge> : <span className="text-slate-400">sem etiqueta</span>}
                {lote.arquivo ? <p className="mt-0.5 text-slate-500">{lote.arquivo}</p> : null}
              </td>
              <td className="text-right tabular-nums">{lote.criados}</td>
              <td className="text-right tabular-nums text-slate-500">{lote.jaEstavam}</td>
              <td className="text-right tabular-nums text-slate-500">{lote.erros}</td>
              <td className="text-right tabular-nums">{lote.conferidos ? <span className="font-semibold text-emerald-800">{lote.responderam}<span className="font-normal text-slate-400"> / {lote.conferidos}</span></span> : <span className="text-slate-400">—</span>}</td>
              <td className="whitespace-nowrap text-xs text-slate-500">{lote.andamentoEm ? `Consultado ${dataHora(lote.andamentoEm)}` : "Não consultado"}</td>
              <td><Button type="button" variant="secondary" className="h-8" onClick={(event) => { event.stopPropagation(); abrir(lote.id); }}>Ver</Button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

type FiltroPessoa = "" | "respondeu" | "sem_resposta" | "nao_consultado" | "ja_estava" | "erro";

function DetalheLote({ id, voltar }: { id: string; voltar: () => void }) {
  const queryClient = useQueryClient();
  const chave = ["disparo-crm-lote", id];
  const lote = useQuery({ queryKey: chave, queryFn: () => api<Lote>(`/api/v1/disparo-crm/lotes/${id}`) });
  const [filtro, setFiltro] = useState<FiltroPessoa>("");
  const [progresso, setProgresso] = useState<{ feitos: number; total: number } | null>(null);
  const [aviso, setAviso] = useState<{ tom: "info" | "erro"; texto: string } | null>(null);

  const andamento = useMutation({
    mutationFn: async (ids: string[]) => {
      setProgresso({ feitos: 0, total: ids.length });
      try {
        for (let i = 0; i < ids.length; i += LOTE_ANDAMENTO) {
          const resposta = await api<Pessoa[]>(`/api/v1/disparo-crm/lotes/${id}/andamento`, { method: "POST", body: JSON.stringify({ ids: ids.slice(i, i + LOTE_ANDAMENTO) }) });
          // Atualiza a tabela a cada parte, sem esperar o fim.
          const novas = new Map(resposta.data.map((p) => [p.id, p]));
          queryClient.setQueryData<{ data: Lote }>(chave, (atual) => (atual ? { ...atual, data: { ...atual.data, pessoas: atual.data.pessoas.map((p) => novas.get(p.id) ?? p) } } : atual));
          setProgresso({ feitos: Math.min(i + LOTE_ANDAMENTO, ids.length), total: ids.length });
        }
      } finally {
        setProgresso(null);
      }
    },
    onSuccess: () => {
      setAviso({ tom: "info", texto: "Andamento atualizado com o CRM." });
      queryClient.invalidateQueries({ queryKey: chave });
      queryClient.invalidateQueries({ queryKey: ["disparo-crm-lotes"] });
    },
    onError: (error) => {
      setAviso({ tom: "erro", texto: error instanceof ApiError ? error.message : "Não foi possível consultar o andamento." });
      queryClient.invalidateQueries({ queryKey: chave });
    },
  });

  if (lote.isLoading) return <Skeleton className="h-64" />;
  if (lote.isError || !lote.data) return <Alerta>{lote.error instanceof ApiError ? lote.error.message : "Não foi possível carregar o envio."}</Alerta>;
  const dados = lote.data.data;
  const pessoas = dados.pessoas;
  const criados = pessoas.filter((p) => p.status === "criado");
  const contagem = {
    respondeu: criados.filter((p) => p.respondeu).length,
    sem: criados.filter((p) => p.andamentoEm && p.respondeu === false).length,
    nao: criados.filter((p) => !p.andamentoEm).length,
    ja: pessoas.filter((p) => p.status === "ja_estava").length,
    erro: pessoas.filter((p) => p.status === "erro").length,
  };
  const visiveis = pessoas.filter((p) => {
    if (filtro === "respondeu") return p.status === "criado" && p.respondeu;
    if (filtro === "sem_resposta") return p.status === "criado" && Boolean(p.andamentoEm) && p.respondeu === false;
    if (filtro === "nao_consultado") return p.status === "criado" && !p.andamentoEm;
    if (filtro === "ja_estava") return p.status === "ja_estava";
    if (filtro === "erro") return p.status === "erro";
    return true;
  });

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={voltar} className="inline-flex items-center gap-1.5 text-sm font-semibold text-cyan-800 hover:underline"><ArrowLeft size={15} /> Todos os envios</button>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => baixarCsv(dados)}><Download size={16} /> Baixar CSV</Button>
          <Button type="button" disabled={andamento.isPending || !criados.length} onClick={() => { setAviso(null); andamento.mutate(criados.map((p) => p.id)); }}>
            {andamento.isPending ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
            {andamento.isPending ? ` Consultando… ${progresso ? `${progresso.feitos}/${progresso.total}` : ""}` : " Consultar andamento"}
          </Button>
        </div>
      </div>

      <Card className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Resumo rotulo="Enviado em" valor={dataHora(dados.criadoEm)} detalhe={dados.criadoPor} />
        <Resumo rotulo="Etiqueta / planilha" valor={dados.etiqueta || "sem etiqueta"} detalhe={dados.arquivo || `${dados.funil} › ${dados.fase}`} />
        <Resumo rotulo="Deals criados" valor={String(dados.criados)} detalhe={`${dados.jaEstavam} já tinham deal · ${dados.erros} erro(s)`} />
        <Resumo rotulo="Responderam" valor={dados.conferidos ? `${contagem.respondeu} de ${criados.length}` : "—"} detalhe={dados.conferidos && criados.length ? `${Math.round((contagem.respondeu / criados.length) * 100)}% dos criados` : "Consulte o andamento"} />
        <Resumo rotulo="Último andamento" valor={dados.andamentoEm ? dataHora(dados.andamentoEm) : "Nunca"} detalhe={contagem.nao ? `${contagem.nao} sem consulta` : "Todos consultados"} />
      </Card>

      {aviso ? <Alerta tom={aviso.tom}>{aviso.texto}</Alerta> : null}

      <FiltroChips rotulo="Filtrar pessoas" valor={filtro} onChange={setFiltro} opcoes={[
        { id: "", rotulo: "Todos", contagem: pessoas.length },
        { id: "respondeu", rotulo: "Responderam", contagem: contagem.respondeu },
        { id: "sem_resposta", rotulo: "Sem resposta", contagem: contagem.sem },
        { id: "nao_consultado", rotulo: "Não consultados", contagem: contagem.nao },
        { id: "ja_estava", rotulo: "Já tinham deal", contagem: contagem.ja },
        { id: "erro", rotulo: "Erros", contagem: contagem.erro },
      ]} />

      <Card className="overflow-x-auto p-0">
        <table className="data-table min-w-[980px]">
          <thead><tr><th>Pessoa</th><th>Resultado</th><th>Etapa atual</th><th>Respondeu</th><th>Atendente</th><th>Última mensagem</th></tr></thead>
          <tbody>
            {visiveis.map((p) => (
              <tr key={p.id}>
                <td>
                  <p className="font-semibold text-navy-900">{p.nome || "—"}</p>
                  <p className="text-xs tabular-nums text-slate-500">{telefoneBonito(p.telefone)}</p>
                </td>
                <td className="text-xs">
                  <Badge value={TOM_STATUS[p.status]}>{ROTULO_STATUS[p.status]}</Badge>
                  {p.motivo ? <p className="mt-0.5 max-w-64 text-slate-500">{p.motivo}</p> : null}
                </td>
                <td className="text-xs">
                  {p.status !== "criado" ? <span className="text-slate-400">—</span> : p.statusDeal === "APAGADO" ? <Badge value="cancelado">Deal apagado</Badge> : p.etapaAtual ? (
                    <span className="grid gap-0.5">
                      <span className="font-semibold text-slate-700">{p.etapaAtual}</span>
                      <span className="text-slate-500">{p.funilAtual}{p.statusDeal && p.statusDeal !== "OPEN" ? ` · ${p.statusDeal === "WON" ? "Ganho" : p.statusDeal === "LOST" ? "Perdido" : p.statusDeal}` : ""}</span>
                      {p.link ? <a href={p.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-cyan-800 hover:underline">Abrir no Bwipo <ExternalLink size={12} /></a> : null}
                    </span>
                  ) : <span className="text-slate-400">{p.andamentoEm ? "—" : "Não consultado"}</span>}
                </td>
                <td className="text-xs">
                  {p.status !== "criado" || !p.andamentoEm ? <span className="text-slate-400">—</span> : p.respondeu ? (
                    <span className="grid gap-0.5">
                      <Badge value="ativa">Respondeu</Badge>
                      {p.resposta ? <span className="max-w-72 text-slate-700">“{p.resposta}”</span> : null}
                      <span className="text-slate-500">{dataHora(p.respondeuEm)}</span>
                    </span>
                  ) : <Badge value="pausada">Sem resposta</Badge>}
                  {p.andamentoErro ? <p className="mt-0.5 text-rose-700">Falha na última consulta: {p.andamentoErro}</p> : null}
                </td>
                <td className="text-xs text-slate-600">{p.atendente || "—"}</td>
                <td className="whitespace-nowrap text-xs text-slate-500">{dataHora(p.ultimaMensagemEm)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!visiveis.length ? <p className="p-4 text-sm text-slate-500">Ninguém neste filtro.</p> : null}
      </Card>
    </div>
  );
}

function Resumo({ rotulo, valor, detalhe }: { rotulo: string; valor: string; detalhe?: string }) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{rotulo}</p>
      <p className="font-bold text-navy-900">{valor}</p>
      {detalhe ? <p className="text-xs text-slate-500">{detalhe}</p> : null}
    </div>
  );
}
