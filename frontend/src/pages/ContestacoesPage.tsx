import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageSquareWarning, X } from "lucide-react";
import { useState } from "react";
import { Alerta, CabecalhoPagina } from "@/components/pagina";
import { Badge, Button, Card, Empty, Field, Skeleton } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { dateBr, formatCnpj, money, textoPlano } from "@/lib/format";

type Contestacao = {
  id: string;
  id_cobranca: string;
  id_empresa: string;
  empresa: string | null;
  cnpj: string | null;
  fatura: string | null;
  valor_fatura: number | null;
  vencimento: string | null;
  situacao_fatura: string | null;
  itens: Array<{ nome: string; cargo: string; modalidade: string; valor: number; comentario: string; valorSugerido?: number | null; valorAceito?: number | null }>;
  motivo: string;
  valor_esperado: number | null;
  valor_aceito: number | null;
  situacao: "aberta" | "em_analise" | "aceita" | "recusada";
  resposta: string | null;
  respondido_por: string | null;
  criado_em: string;
  respondido_em: string | null;
};

const SITUACAO: Record<Contestacao["situacao"], { texto: string; tom: string }> = {
  aberta: { texto: "Nova", tom: "enviado" },
  em_analise: { texto: "Em análise", tom: "pausada" },
  aceita: { texto: "Aceita", tom: "ativa" },
  recusada: { texto: "Recusada", tom: "recusado" },
};
const FILTROS = [
  { id: "pendentes", rotulo: "Em aberto" },
  { id: "aceita", rotulo: "Aceitas" },
  { id: "recusada", rotulo: "Recusadas" },
  { id: "", rotulo: "Todas" },
] as const;
const dataHora = (valor: string | null) => (valor ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" }).format(new Date(valor)) : "");

/**
 * Contestações de fatura que as empresas abrem no portal (botão "Contestar valor" no relatório da fatura). A DNA Work
 * marca em análise e responde aceitando ou recusando; a resposta aparece para a empresa no portal. Aceitar não muda o
 * boleto: o ajuste é feito em Contas a receber.
 */
export function ContestacoesPage() {
  const client = useQueryClient();
  const [filtro, setFiltro] = useState<string>("pendentes");
  const [respondendo, setRespondendo] = useState<{ item: Contestacao; situacao: "aceita" | "recusada" } | null>(null);
  const [resposta, setResposta] = useState("");
  const [erro, setErro] = useState("");
  // Valor aceito de cada linha contestada (texto digitado), pela posição na contestação.
  const [valores, setValores] = useState<Record<number, string>>({});
  const [avisos, setAvisos] = useState<string[]>([]);
  const lista = useQuery({
    queryKey: ["contestacoes", filtro],
    queryFn: () => api<Contestacao[]>(`/api/v1/contestacoes${filtro ? `?situacao=${filtro}` : ""}`),
  });
  const atualizar = useMutation({
    mutationFn: (input: { id: string; situacao: Contestacao["situacao"]; resposta?: string; linhas?: Array<{ posicao: number; valor: number }> }) => api<{ ajuste: { valor: number; valorAnterior: number; vencimento?: string; avisos: string[] } | null }>(`/api/v1/contestacoes/${input.id}`, {
      method: "PATCH",
      body: JSON.stringify({ situacao: input.situacao, resposta: input.resposta, linhas: input.linhas }),
    }),
    onSuccess: async (resultado) => {
      const ajuste = resultado.data?.ajuste;
      setAvisos(ajuste ? [ajuste.vencimento ? `Boleto ajustado de ${money(ajuste.valorAnterior)} para ${money(ajuste.valor)}.` : `Relatório ajustado de ${money(ajuste.valorAnterior)} para ${money(ajuste.valor)}.`, ...ajuste.avisos] : []);
      setRespondendo(null);
      setResposta("");
      setErro("");
      await client.invalidateQueries({ queryKey: ["contestacoes"] });
    },
    onError: (error) => setErro(error instanceof ApiError ? error.message : "Não foi possível salvar."),
  });
  const itens = lista.data?.data ?? [];
  function abrirResposta(item: Contestacao, situacao: "aceita" | "recusada") {
    setErro(""); setResposta(""); setAvisos([]);
    setValores(Object.fromEntries(item.itens.map((linha, i) => [i, String(linha.valorSugerido ?? linha.valor).replace(".", ",")])));
    setRespondendo({ item, situacao });
  }
  const numero = (texto: string | undefined) => {
    const limpo = (texto ?? "").trim();
    if (!limpo) return null;
    const valor = Number(limpo.includes(",") || /^\d{1,3}(\.\d{3})+$/.test(limpo) ? limpo.replace(/\./g, "").replace(",", ".") : limpo);
    return Number.isFinite(valor) && valor >= 0 ? Math.round(valor * 100) / 100 : null;
  };
  // "conferencia": relatório enviado sem boleto; aceitar muda o relatório do mês (o boleto sai depois, já com o valor novo).
  const emConferencia = respondendo?.item.situacao_fatura === "conferencia";
  const aceitandoComValores = respondendo?.situacao === "aceita" && respondendo.item.itens.length > 0 && (respondendo.item.situacao_fatura === "aberta" || emConferencia);
  const novoTotal = aceitandoComValores && respondendo.item.valor_fatura != null
    ? respondendo.item.valor_fatura - respondendo.item.itens.reduce((soma, linha, i) => soma + linha.valor - (numero(valores[i]) ?? linha.valor), 0)
    : null;
  const valoresInvalidos = aceitandoComValores && respondendo.item.itens.some((_, i) => numero(valores[i]) === null);
  return (
    <div className="grid gap-5">
      <CabecalhoPagina titulo="Contestações de fatura" descricao="Valores que as empresas contestaram pelo portal. Responda aceitando ou recusando: a empresa vê a resposta no portal. O ajuste do boleto é feito em Contas a receber." />
      <div className="flex flex-wrap gap-2" role="group" aria-label="Situação">
        {FILTROS.map((opcao) => (
          <button key={opcao.id || "todas"} type="button" aria-pressed={filtro === opcao.id} onClick={() => setFiltro(opcao.id)}
            className={filtro === opcao.id ? "rounded-lg bg-cyan-700 px-3 py-1.5 text-sm font-semibold text-white" : "rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-semibold text-slate-600 hover:bg-slate-50"}>
            {opcao.rotulo}
          </button>
        ))}
      </div>
      {erro && !respondendo ? <Alerta tom="erro">{erro}</Alerta> : null}
      {avisos.length ? <Alerta tom="aviso">{avisos.map((aviso) => <span key={aviso} className="block">{aviso}</span>)}</Alerta> : null}
      {lista.isLoading ? <Skeleton className="h-40" /> : null}
      {lista.isError ? <Alerta tom="erro">Não foi possível carregar as contestações.</Alerta> : null}
      {!lista.isLoading && !lista.isError && !itens.length ? <Empty title="Nenhuma contestação" text={filtro === "pendentes" ? "Nenhuma empresa contestou um valor que esteja esperando resposta." : "Nada nesta situação."} /> : null}
      <div className="grid gap-3">
        {itens.map((item) => {
          const aberta = item.situacao === "aberta" || item.situacao === "em_analise";
          return (
            <Card key={item.id} className="grid gap-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <MessageSquareWarning size={16} className="text-amber-600" />
                    <p className="font-bold text-navy-900">{textoPlano(item.empresa) || "Empresa"}</p>
                    <Badge value={SITUACAO[item.situacao].tom}>{SITUACAO[item.situacao].texto}</Badge>
                  </div>
                  <p className="text-sm text-slate-500">
                    {item.cnpj ? `${formatCnpj(item.cnpj)} · ` : ""}{item.fatura ?? "Fatura"}{item.valor_fatura != null ? ` · ${money(item.valor_fatura)}` : ""}{item.vencimento ? ` · vence ${dateBr(item.vencimento)}` : ""}{item.situacao_fatura ? ` · ${item.situacao_fatura === "conferencia" ? "sem boleto ainda" : item.situacao_fatura}` : ""}
                  </p>
                </div>
                <p className="text-xs text-slate-500">Aberta em {dataHora(item.criado_em)}</p>
              </div>
              {item.motivo ? <p className="whitespace-pre-wrap text-sm text-navy-900">{item.motivo}</p> : null}
              {item.valor_aceito != null ? <p className="text-sm text-slate-600">Valor aceito da fatura: <strong>{money(item.valor_aceito)}</strong></p>
                : item.valor_esperado != null ? <p className="text-sm text-slate-600">Total que a empresa sugere: <strong>{money(item.valor_esperado)}</strong>{item.valor_fatura != null ? ` (diferença de ${money(item.valor_fatura - item.valor_esperado)})` : ""}</p> : null}
              {item.itens.length ? (
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="data-table min-w-[560px]">
                    <thead><tr><th>Linha contestada</th><th>Modalidade</th><th className="text-right">Cobrado</th><th className="text-right">Empresa sugere</th>{item.situacao === "aceita" ? <th className="text-right">Aceito</th> : null}<th>O que a empresa disse</th></tr></thead>
                    <tbody>
                      {item.itens.map((linha, i) => (
                        <tr key={`${linha.nome}-${i}`}>
                          <td><span className="font-semibold">{linha.nome}</span><span className="block text-xs text-slate-500">{linha.cargo}</span></td>
                          <td>{linha.modalidade}</td>
                          <td className="text-right tabular-nums">{money(linha.valor)}</td>
                          <td className="text-right tabular-nums">{linha.valorSugerido != null ? money(linha.valorSugerido) : "—"}</td>
                          {item.situacao === "aceita" ? <td className="text-right font-semibold tabular-nums">{linha.valorAceito != null ? money(linha.valorAceito) : "—"}</td> : null}
                          <td className="text-slate-600">{linha.comentario || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
              {item.resposta ? (
                <div className="rounded-xl bg-slate-50 px-3 py-2 text-sm">
                  <p className="text-xs font-semibold text-slate-500">Resposta enviada{item.respondido_por ? ` por ${item.respondido_por}` : ""}{item.respondido_em ? ` em ${dataHora(item.respondido_em)}` : ""}</p>
                  <p className="mt-0.5 whitespace-pre-wrap text-navy-900">{item.resposta}</p>
                </div>
              ) : null}
              {aberta ? (
                <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
                  {item.situacao === "aberta" ? <Button type="button" variant="secondary" disabled={atualizar.isPending} onClick={() => atualizar.mutate({ id: item.id, situacao: "em_analise" })}>Marcar em análise</Button> : null}
                  <Button type="button" variant="secondary" onClick={() => abrirResposta(item, "recusada")}>Recusar</Button>
                  <Button type="button" onClick={() => abrirResposta(item, "aceita")}>Aceitar</Button>
                </div>
              ) : null}
            </Card>
          );
        })}
      </div>
      {respondendo ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-navy-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="resposta-titulo">
          <Card className={`motion-pop grid max-h-[90vh] w-full gap-4 overflow-y-auto ${aceitandoComValores ? "max-w-2xl" : "max-w-lg"}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="resposta-titulo" className="text-[15px] font-bold text-navy-900">{respondendo.situacao === "aceita" ? "Aceitar a contestação" : "Recusar a contestação"}</h2>
                <p className="text-sm text-slate-500">{textoPlano(respondendo.item.empresa)} · {respondendo.item.fatura}. A empresa vê esta resposta no portal.</p>
              </div>
              <button type="button" aria-label="Fechar" className="rounded-lg p-1 text-slate-500 hover:bg-slate-100" onClick={() => setRespondendo(null)}><X size={18} /></button>
            </div>
            {aceitandoComValores ? (
              <div className="grid gap-2">
                <p className="text-sm font-semibold text-navy-900">Valor aceito de cada linha</p>
                <p className="text-xs text-slate-500">Já vem com o valor que a empresa sugeriu (ou o cobrado, se ela não sugeriu). Pode trocar por outro valor.</p>
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="data-table min-w-[520px]">
                    <thead><tr><th>Linha</th><th className="text-right">Cobrado</th><th className="text-right">Empresa sugere</th><th className="w-36 text-right">Aceitar (R$)</th></tr></thead>
                    <tbody>
                      {respondendo.item.itens.map((linha, i) => (
                        <tr key={`${linha.nome}-${i}`}>
                          <td><span className="font-semibold">{linha.nome}</span><span className="block text-xs text-slate-500">{linha.modalidade}</span></td>
                          <td className="text-right tabular-nums">{money(linha.valor)}</td>
                          <td className="text-right tabular-nums">{linha.valorSugerido != null ? money(linha.valorSugerido) : "—"}</td>
                          <td className="text-right">
                            <input aria-label={`Valor aceito para ${linha.nome}`} inputMode="decimal" value={valores[i] ?? ""} maxLength={12}
                              onChange={(event) => setValores((atual) => ({ ...atual, [i]: event.target.value.replace(/[^0-9.,]/g, "") }))}
                              className={`w-28 rounded-lg border px-2 py-1 text-right text-sm tabular-nums focus:border-cyan-600 focus:outline-none ${numero(valores[i]) === null ? "border-rose-400" : "border-slate-200"}`} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {novoTotal != null && respondendo.item.valor_fatura != null ? (
                  <p className="text-sm text-slate-600">
                    {emConferencia
                      ? Math.abs(novoTotal - respondendo.item.valor_fatura) < 0.005 ? <>O relatório continua em <strong>{money(respondendo.item.valor_fatura)}</strong>.</>
                        : <>O relatório do mês passa de <strong>{money(respondendo.item.valor_fatura)}</strong> para <strong>{money(novoTotal)}</strong>. O boleto ainda não existe: ele sai com o valor novo em "Gerar boleto e nota".</>
                      : Math.abs(novoTotal - respondendo.item.valor_fatura) < 0.005 ? <>O boleto continua em <strong>{money(respondendo.item.valor_fatura)}</strong>.</>
                      : <>O boleto passa de <strong>{money(respondendo.item.valor_fatura)}</strong> para <strong>{money(novoTotal)}</strong> no Asaas (mesmo link) e a nota fiscal é refeita com o valor novo.</>}
                  </p>
                ) : null}
              </div>
            ) : respondendo.situacao === "aceita" && respondendo.item.situacao_fatura !== "aberta" && !emConferencia ? (
              <Alerta tom="aviso">Esta fatura está {respondendo.item.situacao_fatura ?? "fechada"}: o boleto não pode mais mudar de valor. Aceitar só registra a resposta; combine o acerto com a empresa.</Alerta>
            ) : null}
            <Field label="Resposta para a empresa">
              <textarea className="min-h-28 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-cyan-600 focus:outline-none" value={resposta} maxLength={4000} onChange={(event) => setResposta(event.target.value)}
                placeholder={respondendo.situacao === "aceita" ? "Ex.: Vocês têm razão, o colaborador foi desligado em outubro. O boleto foi atualizado com o valor novo." : "Ex.: O valor está correto porque…"} />
            </Field>
            {erro ? <Alerta tom="erro">{erro}</Alerta> : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setRespondendo(null)} disabled={atualizar.isPending}>Cancelar</Button>
              <Button type="button" disabled={atualizar.isPending || valoresInvalidos} onClick={() => atualizar.mutate({
                id: respondendo.item.id, situacao: respondendo.situacao, resposta,
                linhas: aceitandoComValores ? respondendo.item.itens.map((_, i) => ({ posicao: i, valor: numero(valores[i]) ?? 0 })) : undefined,
              })}>
                {atualizar.isPending ? "Salvando…" : respondendo.situacao === "aceita" ? "Aceitar e responder" : "Recusar e responder"}
              </Button>
            </div>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
