import { useQuery } from "@tanstack/react-query";
import { ChevronRight, ExternalLink, Search, X } from "lucide-react";
import { Fragment, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { DocumentoAntigo } from "@/components/documento-antigo";
import { Alerta } from "@/components/pagina";
import { Paginacao } from "@/components/paginacao";
import { Badge, Button, Card, Empty, Input, Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { dateBr, formatCpf, textoPlano } from "@/lib/format";

type TermoAntigo = {
  id: string; nome: string; id_candidato: string | null; candidato_nome: string | null; candidato_cpf: string | null;
  id_empresa: string | null; empresa_nome: string | null; vaga: string | null; data: string | null;
  assinatura: string; status: string; id_contratacao: number | null;
};

/** Filtro "Sistema antigo" de Termos: TCEs feitos no sistema azul (contratos_gerados), só leitura. */
export function TermosAntigos() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const pagina = Math.max(1, Number(params.get("pagina")) || 1);
  const [aberto, setAberto] = useState<string | null>(null);
  const lista = useQuery({
    queryKey: ["termos-antigos", q, pagina],
    queryFn: () => api<TermoAntigo[]>(`/api/v1/termos/antigos?${new URLSearchParams({ ...(q ? { q } : {}), page: String(pagina), pageSize: "20" })}`),
  });
  const rows = lista.data?.data ?? [];
  const total = Number(lista.data?.meta?.total ?? 0);
  function mudar(novo: { q?: string; pagina?: number }) {
    const proximo = new URLSearchParams({ status: "antigo" });
    const busca = novo.q ?? q;
    if (busca) proximo.set("q", busca);
    if ((novo.pagina ?? 1) > 1) proximo.set("pagina", String(novo.pagina));
    setParams(proximo);
    setAberto(null);
  }
  function pesquisar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    mudar({ q: String(new FormData(event.currentTarget).get("q") ?? "").trim(), pagina: 1 });
  }
  return (
    <div className="grid gap-4">
      <form className="flex flex-wrap items-center gap-2" onSubmit={pesquisar} autoComplete="off" key={q}>
        <label className="relative min-w-64 flex-1 sm:max-w-md">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input name="q" defaultValue={q} aria-label="Buscar TCE do sistema antigo" className="pl-9" placeholder="Estagiário, CPF, empresa ou CNPJ" />
        </label>
        <Button type="submit" className="h-10">Pesquisar</Button>
        {q ? <Button type="button" variant="secondary" className="h-10" onClick={() => mudar({ q: "", pagina: 1 })}><X size={15} /> Limpar</Button> : null}
        <p className="ml-auto text-sm text-slate-500" aria-live="polite">
          {lista.isLoading ? "Carregando…" : lista.isError ? null : <><span className="font-bold tabular-nums text-navy-900">{total.toLocaleString("pt-BR")}</span> {total === 1 ? "TCE do sistema antigo" : "TCEs do sistema antigo"}</>}
        </p>
      </form>
      {lista.isLoading ? <Skeleton className="h-64" /> : lista.isError ? (
        <Alerta>Não foi possível carregar os TCEs do sistema antigo. Atualize a página; se continuar, avise o suporte.</Alerta>
      ) : rows.length === 0 ? (
        <Empty title={q ? "Nenhum TCE antigo encontrado" : "Nenhum TCE do sistema antigo"} text={q ? "Confira o nome ou pesquise pelo CPF do estagiário." : "Não há termos de estágio gravados pelo sistema antigo."} />
      ) : (
        <Card className="p-0">
          <div className="relative overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Estagiário</th>
                  <th>Empresa</th>
                  <th>Documento</th>
                  <th>Data</th>
                  <th>Assinatura</th>
                  <th>Status</th>
                  <th><span className="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const nome = textoPlano(row.candidato_nome) || "Sem nome";
                  const empresa = textoPlano(row.empresa_nome);
                  return (
                    <Fragment key={row.id}>
                      <tr>
                        <td className="max-w-64">
                          {row.id_candidato ? <Link className="block truncate" to={`/candidatos/${row.id_candidato}`}>{nome}</Link> : <span className="block truncate">{nome}</span>}
                          {row.candidato_cpf ? <span className="block text-xs tabular-nums text-slate-500">{formatCpf(row.candidato_cpf)}</span> : null}
                        </td>
                        <td className="max-w-64">
                          {empresa && row.id_empresa ? <Link className="block truncate" to={`/empresas/${row.id_empresa}`}>{empresa}</Link> : <span className="block truncate text-slate-700">{empresa || "—"}</span>}
                          {row.vaga ? <span className="block truncate text-xs text-slate-500">{textoPlano(row.vaga)}</span> : null}
                        </td>
                        <td className="max-w-64 text-slate-700">{textoPlano(row.nome)}</td>
                        <td className="whitespace-nowrap tabular-nums text-slate-600">{dateBr(row.data)}</td>
                        <td className="whitespace-nowrap"><Badge value={row.assinatura === "Digital" ? "ativa" : "pausada"}>{row.assinatura}</Badge></td>
                        <td className="whitespace-nowrap text-slate-700">{row.status}</td>
                        <td className="w-px whitespace-nowrap text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {row.id_contratacao ? (
                              <Link className="acao acao-cyan inline-flex items-center gap-1" to={`/contratacoes/${row.id_contratacao}`}>
                                <ExternalLink size={13} /> Contratação
                              </Link>
                            ) : null}
                            <button type="button" className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-cyan-700" aria-expanded={aberto === row.id}
                              onClick={() => setAberto(aberto === row.id ? null : row.id)}>
                              {aberto === row.id ? "Fechar" : "Ver TCE"} <ChevronRight size={14} className={aberto === row.id ? "rotate-90" : ""} />
                            </button>
                          </div>
                        </td>
                      </tr>
                      {aberto === row.id ? (
                        <tr>
                          <td colSpan={7} className="bg-slate-50"><TextoTermoAntigo id={row.id} titulo={`${textoPlano(row.nome)} - ${nome}`} /></td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Paginacao pagina={pagina} tamanho={20} total={total} onPagina={(nova) => mudar({ pagina: nova })} />
        </Card>
      )}
    </div>
  );
}

function TextoTermoAntigo({ id, titulo }: { id: string; titulo: string }) {
  const termo = useQuery({ queryKey: ["termo-antigo", id], queryFn: () => api<TermoAntigo & { texto: string | null }>(`/api/v1/termos/antigos/${id}`) });
  if (termo.isLoading) return <Skeleton className="h-64" />;
  if (termo.isError || !termo.data) return <Alerta>Não foi possível abrir o texto deste TCE.</Alerta>;
  return <DocumentoAntigo texto={termo.data.data.texto} titulo={titulo} />;
}
