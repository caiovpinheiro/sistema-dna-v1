import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, FileSpreadsheet, Loader2, Search, Upload, UserPlus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { DisparadorHistorico } from "@/components/disparador-historico";
import { Alerta, CabecalhoPagina, FiltroChips } from "@/components/pagina";
import { Badge, Button, Card, Field, Input, Select, Skeleton, Textarea, cn } from "@/components/ui";
import { ApiError, api } from "@/lib/api";

export const DISPARADOR_INFOJOBS_URL = "https://dnaworkia-disparador-infojobs.vkfaze.easypanel.host/";

type Fase = { id: string; nome: string; ganho: boolean; perdido: boolean };
type Funil = { id: string; nome: string; padrao: boolean; fases: Fase[] };
type Campo = { id: string; nome: string; rotulo: string; tipo: string };
type Destino = { funilId: string; funil: string; faseId: string; fase: string };
type Tag = { id: string; nome: string };
type Config = { funis: Funil[]; destino: Destino | null; tags: Tag[]; campos: Campo[] };
type Deal = { id: string; titulo: string; status: string; etapa: string; etapaId: string; funil: string; funilId: string };
type Verificado = { telefone: string; normalizado: string | null; valido: boolean; existe: boolean; temDealAtivo: boolean; jaEnviado: { loteId: string; em: string } | null; contato: { id: string; nome: string } | null; deals: Deal[] };
type ResultadoCriar = { telefone: string; status: "criado" | "ja_estava" | "erro"; contatoId: string | null; dealId: string | null; motivo: string | null };
type Planilha = { colunas: string[]; linhas: string[][] };

/** Uma linha a conferir: telefone e, quando vem da planilha, nome e valores dos campos personalizados. */
type Linha = { telefone: string; nome: string; campos: Array<{ fieldId: string; value: string }> };

/** Até 1000 telefones por vez; a tela manda ao servidor em lotes (o CRM aceita ~400 chamadas por minuto). */
const LIMITE_TOTAL = 1000;
const LOTE_VERIFICAR = 200;
const LOTE_CRIAR = 100;

function emLotes<T>(lista: T[], tamanho: number): T[][] {
  const lotes: T[][] = [];
  for (let i = 0; i < lista.length; i += tamanho) lotes.push(lista.slice(i, i + tamanho));
  return lotes;
}

const USO_IGNORAR = "";
const USO_TELEFONE = "__telefone";
const USO_NOME = "__nome";

function lerBase64(arquivo: File): Promise<string> {
  return new Promise((resolver, rejeitar) => {
    const leitor = new FileReader();
    leitor.onload = () => resolver(String(leitor.result).replace(/^data:[^,]*,/, ""));
    leitor.onerror = () => rejeitar(new Error("Não foi possível ler o arquivo."));
    leitor.readAsDataURL(arquivo);
  });
}

function semAcento(texto: string) {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

/** Sugere o uso de cada coluna pelo título: telefone, nome ou o campo personalizado de mesmo nome. */
function sugerirUso(coluna: string, campos: Campo[]) {
  const chave = semAcento(coluna);
  if (/^(telefone|celular|whats|whatsapp|fone|phone|numero|contato)/.test(chave)) return USO_TELEFONE;
  if (/^(nome|nome_completo|name|candidato)$/.test(chave)) return USO_NOME;
  const campo = campos.find((item) => semAcento(item.nome) === chave || semAcento(item.rotulo) === chave);
  return campo?.id ?? USO_IGNORAR;
}

/** Mesma regra do servidor: só ganha deal quem não tem nenhum deal aberto ou ganho (sem deal ou só perdidos). */
function podeCriar(item: Verificado) {
  return item.valido && !item.temDealAtivo;
}

function telefoneBonito(normalizado: string | null, bruto: string) {
  if (!normalizado) return bruto;
  const d = normalizado.slice(2);
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : normalizado;
}

const ROTULO_RESULTADO: Record<ResultadoCriar["status"], string> = { criado: "Criado", ja_estava: "Já tem deal", erro: "Erro" };
const TOM_RESULTADO: Record<ResultadoCriar["status"], string> = { criado: "ativa", ja_estava: "pausada", erro: "recusado" };

function Passo({ numero, titulo, texto, children, acoes }: { numero: number; titulo: string; texto: string; children: ReactNode; acoes?: ReactNode }) {
  return (
    <section className="grid gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgb(15_23_42/0.06)] md:p-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-cyan-700 text-sm font-bold text-white">{numero}</span>
          <div>
            <h2 className="text-base font-bold text-navy-900">{titulo}</h2>
            <p className="text-sm text-slate-500">{texto}</p>
          </div>
        </div>
        {acoes}
      </header>
      {children}
    </section>
  );
}

export function DisparadorCrmPage() {
  const queryClient = useQueryClient();
  // Abas: Novo envio (padrão) e Histórico (?aba=historico&lote=<id>).
  const [params, setParams] = useSearchParams();
  const aba = params.get("aba") === "historico" ? "historico" : "novo";
  const loteAberto = params.get("lote");
  const irPara = (proxima: "novo" | "historico", lote?: string | null) => setParams(proxima === "novo" ? {} : lote ? { aba: "historico", lote } : { aba: "historico" });
  const [ultimoLote, setUltimoLote] = useState<string | null>(null);
  const config = useQuery({ queryKey: ["disparo-crm-config"], queryFn: () => api<Config>("/api/v1/disparo-crm/config"), staleTime: 5 * 60_000 });
  const cfg = config.data?.data;
  const [modo, setModo] = useState<"colar" | "planilha">("colar");
  const [colados, setColados] = useState("");
  const [planilha, setPlanilha] = useState<Planilha | null>(null);
  const [nomeArquivo, setNomeArquivo] = useState("");
  const [usos, setUsos] = useState<string[]>([]);
  const arquivoRef = useRef<HTMLInputElement>(null);
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [verificados, setVerificados] = useState<Verificado[] | null>(null);
  const [filtro, setFiltro] = useState<"" | "criar" | "tem_deal" | "invalido">("criar");
  const [marcados, setMarcados] = useState<string[]>([]);
  const [tag, setTag] = useState("");
  const [resultados, setResultados] = useState<Record<string, ResultadoCriar>>({});
  const [progresso, setProgresso] = useState<{ feitos: number; total: number } | null>(null);
  const [aviso, setAviso] = useState<{ tom: "info" | "erro"; texto: string } | null>(null);

  // Destino fixo: o backend sempre cria em Candidaturas > Ativações.
  const destino = cfg?.destino ?? null;
  const tagNova = Boolean(tag.trim()) && !(cfg?.tags ?? []).some((item) => item.nome.toLowerCase() === tag.trim().toLowerCase());

  // A planilha pode ser lida antes de a configuração do CRM chegar: quando os campos chegarem, sugere o uso das
  // colunas que ainda estão em "Ignorar".
  const campos = cfg?.campos;
  useEffect(() => {
    if (!campos?.length || !planilha) return;
    setUsos((atual) => planilha.colunas.map((coluna, i) => atual[i] || sugerirUso(coluna, campos)));
  }, [campos, planilha]);

  const lerArquivo = useMutation({
    mutationFn: async (arquivo: File) => api<Planilha>("/api/v1/disparo-crm/planilha", { method: "POST", body: JSON.stringify({ arquivo: { nome: arquivo.name, base64: await lerBase64(arquivo) } }) }),
    onSuccess: (resposta, arquivo) => {
      setPlanilha(resposta.data);
      setNomeArquivo(arquivo.name);
      setUsos(resposta.data.colunas.map((coluna) => sugerirUso(coluna, cfg?.campos ?? [])));
      setAviso(null);
    },
    onError: (error) => setAviso({ tom: "erro", texto: error.message }),
  });

  const verificar = useMutation({
    mutationFn: async (lista: Linha[]) => {
      const todos: Verificado[] = [];
      setProgresso({ feitos: 0, total: lista.length });
      try {
        for (const lote of emLotes(lista, LOTE_VERIFICAR)) {
          const resposta = await api<Verificado[]>("/api/v1/disparo-crm/verificar", { method: "POST", body: JSON.stringify({ telefones: lote.map((linha) => linha.telefone).join("\n") }) });
          todos.push(...resposta.data);
          setProgresso({ feitos: Math.min(todos.length, lista.length), total: lista.length });
        }
      } finally {
        setProgresso(null);
      }
      return { data: todos };
    },
    onSuccess: (resposta) => {
      setVerificados(resposta.data);
      setResultados({});
      setFiltro("criar");
      // Já vem marcado só quem vai ganhar deal (sem deal ou só com perdidos).
      setMarcados(resposta.data.filter(podeCriar).map((item) => item.telefone));
      setAviso(null);
    },
    onError: (error) => setAviso({ tom: "erro", texto: error.message }),
  });

  /** Monta as linhas a partir do texto colado ou da planilha mapeada e confere no CRM. */
  function conferir() {
    setAviso(null);
    let lista: Linha[] = [];
    if (modo === "colar") {
      lista = colados.split(/[\n\r,;\t]+/).map((tel) => tel.trim()).filter(Boolean).map((telefone) => ({ telefone, nome: "", campos: [] }));
    } else if (planilha) {
      const colTel = usos.indexOf(USO_TELEFONE);
      if (colTel < 0) return setAviso({ tom: "erro", texto: "Escolha qual coluna da planilha tem o telefone." });
      const colNome = usos.indexOf(USO_NOME);
      lista = planilha.linhas.filter((linha) => (linha[colTel] ?? "").trim()).map((linha) => ({
        telefone: linha[colTel].trim(),
        nome: colNome >= 0 ? (linha[colNome] ?? "").trim() : "",
        campos: usos.flatMap((uso, i) => (uso && uso !== USO_TELEFONE && uso !== USO_NOME && (linha[i] ?? "").trim() ? [{ fieldId: uso, value: linha[i].trim() }] : [])),
      }));
    }
    if (!lista.length) return setAviso({ tom: "erro", texto: modo === "colar" ? "Cole ao menos um telefone com DDD." : "A coluna de telefone está vazia." });
    // Mesmo número em formatos diferentes vira uma linha só (a primeira).
    const vistos = new Set<string>();
    lista = lista.filter((linha) => {
      const digitos = linha.telefone.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
      if (!digitos || vistos.has(digitos)) return false;
      vistos.add(digitos);
      return true;
    });
    if (lista.length > LIMITE_TOTAL) return setAviso({ tom: "erro", texto: `São ${lista.length} telefones; confira até ${LIMITE_TOTAL} por vez.` });
    setLinhas(lista);
    verificar.mutate(lista);
  }

  const porTelefone = useMemo(() => new Map(linhas.map((linha) => [linha.telefone, linha])), [linhas]);
  const visiveis = (verificados ?? []).filter((item) => (filtro === "criar" ? podeCriar(item) : filtro === "tem_deal" ? item.valido && item.temDealAtivo : filtro === "invalido" ? !item.valido : true));
  const contagem = { criar: (verificados ?? []).filter(podeCriar).length, temDeal: (verificados ?? []).filter((i) => i.valido && i.temDealAtivo).length, invalido: (verificados ?? []).filter((i) => !i.valido).length };
  // O botão Criar usa só os marcados que aparecem no filtro atual (e que podem ganhar deal).
  const selecionados = visiveis.filter((item) => marcados.includes(item.telefone) && podeCriar(item));
  const marcaveis = visiveis.filter(podeCriar);
  const todosVisiveisMarcados = marcaveis.length > 0 && marcaveis.every((item) => marcados.includes(item.telefone));

  const criar = useMutation({
    mutationFn: async () => {
      const itens = selecionados.map((item) => ({ telefone: item.telefone, nome: porTelefone.get(item.telefone)?.nome || item.contato?.nome || undefined, campos: porTelefone.get(item.telefone)?.campos ?? [] }));
      const todos: ResultadoCriar[] = [];
      // Cada clique em Criar é um envio registrado no histórico (todas as partes no mesmo envio).
      const envio = await api<{ id: string }>("/api/v1/disparo-crm/lotes", { method: "POST", body: JSON.stringify({ etiqueta: tag.trim() || undefined, arquivo: modo === "planilha" && nomeArquivo ? nomeArquivo : undefined }) });
      setUltimoLote(envio.data.id);
      setProgresso({ feitos: 0, total: itens.length });
      try {
        for (const lote of emLotes(itens, LOTE_CRIAR)) {
          const resposta = await api<ResultadoCriar[]>("/api/v1/disparo-crm/criar", { method: "POST", body: JSON.stringify({ loteId: envio.data.id, tag: tag.trim() || undefined, itens: lote }) });
          todos.push(...resposta.data);
          // Mostra o resultado de cada lote na tabela enquanto os próximos são criados.
          setResultados((atual) => ({ ...atual, ...Object.fromEntries(resposta.data.map((item) => [item.telefone, item])) }));
          setProgresso({ feitos: todos.length, total: itens.length });
        }
      } finally {
        setProgresso(null);
        queryClient.invalidateQueries({ queryKey: ["disparo-crm-lotes"] });
      }
      return { data: todos };
    },
    onSuccess: (resposta) => {
      const n = (s: ResultadoCriar["status"]) => resposta.data.filter((item) => item.status === s).length;
      setAviso({ tom: n("erro") ? "erro" : "info", texto: `${n("criado")} criado(s) em "${destino?.fase ?? "Ativações"}", ${n("ja_estava")} já tinham deal (não mexidos)${n("erro") ? `, ${n("erro")} com erro (veja na tabela)` : ""}.` });
    },
    onError: (error) => setAviso({ tom: "erro", texto: error.message }),
  });

  function alternar(telefone: string) {
    setMarcados((atual) => (atual.includes(telefone) ? atual.filter((t) => t !== telefone) : [...atual, telefone]));
  }

  function escolherArquivo(event: ChangeEvent<HTMLInputElement>) {
    const arquivo = event.target.files?.[0];
    event.target.value = "";
    if (arquivo) lerArquivo.mutate(arquivo);
  }

  const ocupado = verificar.isPending || criar.isPending;

  return (
    <div className="grid gap-5">
      <CabecalhoPagina
        titulo="Disparador pelo CRM"
        descricao="Confira telefones no Bwipo e crie os deals em Candidaturas › Ativações (utm_source disparador, com a etiqueta escolhida e os campos da planilha). A mensagem sai pela automação do CRM. Cada envio fica no Histórico, com o andamento de cada pessoa."
        acoes={<a href={DISPARADOR_INFOJOBS_URL} target="_blank" rel="noreferrer"><Button type="button" variant="secondary"><ExternalLink size={16} /> Abrir disparador Infojobs</Button></a>}
      />
      <FiltroChips rotulo="Abas do disparador" valor={aba} onChange={(id) => irPara(id)} opcoes={[{ id: "novo", rotulo: "Novo envio" }, { id: "historico", rotulo: "Histórico" }]} />
      {aba === "historico" ? <DisparadorHistorico loteId={loteAberto} abrir={(id) => irPara("historico", id)} /> : (<>
      {config.isError ? <Alerta>{config.error instanceof ApiError ? config.error.message : "Não foi possível ler o CRM."}</Alerta> : null}
      {aviso ? (
        <Alerta tom={aviso.tom}>
          {aviso.texto}
          {ultimoLote && !criar.isPending && criar.isSuccess ? <> <button type="button" className="font-semibold underline" onClick={() => irPara("historico", ultimoLote)}>Ver este envio no Histórico</button></> : null}
        </Alerta>
      ) : null}

      <Passo numero={1} titulo="Telefones" texto="Cole os números ou importe uma planilha (.xlsx ou .csv). Até 1000 por vez.">
        <FiltroChips rotulo="Origem dos telefones" valor={modo} onChange={setModo} opcoes={[{ id: "colar", rotulo: "Colar telefones" }, { id: "planilha", rotulo: "Importar planilha" }]} />
        {modo === "colar" ? (
          <Field label="Telefones com DDD (um por linha, ou separados por vírgula)">
            <Textarea rows={6} placeholder={"(11) 97035-0419\n41984941906\n+55 21 99999-0000"} value={colados} onChange={(event) => setColados(event.target.value)} />
          </Field>
        ) : (
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <input ref={arquivoRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={escolherArquivo} />
              <Button type="button" variant="secondary" disabled={lerArquivo.isPending} onClick={() => arquivoRef.current?.click()}>
                {lerArquivo.isPending ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} {planilha ? "Trocar planilha" : "Escolher planilha"}
              </Button>
              {planilha ? (
                <span className="inline-flex items-center gap-1.5 text-sm text-slate-600">
                  <FileSpreadsheet size={15} className="text-emerald-700" /> {nomeArquivo}: {planilha.linhas.length} linhas
                  <button type="button" aria-label="Remover planilha" className="text-slate-400 hover:text-rose-600" onClick={() => { setPlanilha(null); setUsos([]); }}><X size={14} /></button>
                </span>
              ) : <span className="text-xs text-slate-500">A primeira linha precisa ter os títulos das colunas.</span>}
            </div>
            {planilha ? (
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="data-table compact">
                  <thead><tr><th>Coluna da planilha</th><th>Exemplos</th><th className="w-72">Usar como</th></tr></thead>
                  <tbody>
                    {planilha.colunas.map((coluna, i) => (
                      <tr key={`${coluna}-${i}`}>
                        <td className="font-semibold text-navy-900">{coluna}</td>
                        <td className="max-w-80 truncate text-xs text-slate-500">{planilha.linhas.slice(0, 3).map((linha) => linha[i]).filter(Boolean).join(" · ") || "vazia"}</td>
                        <td>
                          <Select aria-label={`Uso da coluna ${coluna}`} value={usos[i] ?? ""} onChange={(event) => setUsos((atual) => atual.map((uso, j) => (j === i ? event.target.value : uso === event.target.value && event.target.value ? USO_IGNORAR : uso)))}>
                            <option value={USO_IGNORAR}>Ignorar</option>
                            <option value={USO_TELEFONE}>Telefone</option>
                            <option value={USO_NOME}>Nome do contato</option>
                            <optgroup label="Campo personalizado do deal">
                              {(cfg?.campos ?? []).map((campo) => <option key={campo.id} value={campo.id}>{campo.rotulo}</option>)}
                            </optgroup>
                          </Select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
        )}
        <div className="flex justify-end">
          <Button type="button" disabled={ocupado || (modo === "planilha" && !planilha)} onClick={conferir}>
            {verificar.isPending ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />} {verificar.isPending ? `Conferindo no CRM… ${progresso ? `${progresso.feitos}/${progresso.total}` : ""}` : "Conferir no CRM"}
          </Button>
        </div>
      </Passo>

      {verificar.isPending ? <Skeleton className="h-48" /> : verificados ? (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start">
          <Passo
            numero={2}
            titulo="Quem vai ganhar deal"
            texto="Só ganha deal quem não tem nenhum, ou só tem deals perdidos. Quem já tem deal aberto ou ganho (em qualquer funil) fica como está e não pode ser marcado."
            acoes={<FiltroChips rotulo="Filtrar resultado" valor={filtro} onChange={setFiltro} opcoes={[{ id: "criar", rotulo: "Vão ganhar deal", contagem: contagem.criar }, { id: "tem_deal", rotulo: "Já têm deal", contagem: contagem.temDeal }, { id: "invalido", rotulo: "Inválidos", contagem: contagem.invalido }, { id: "", rotulo: "Todos", contagem: verificados.length }]} />}
          >
            <div className="overflow-x-auto">
              <table className="data-table min-w-[760px]">
                <thead>
                  <tr>
                    <th className="w-px"><input type="checkbox" aria-label="Marcar todos" className="h-4 w-4 accent-cyan-700" checked={todosVisiveisMarcados} onChange={() => setMarcados((atual) => (todosVisiveisMarcados ? atual.filter((t) => !visiveis.some((v) => v.telefone === t)) : [...new Set([...atual, ...marcaveis.map((v) => v.telefone)])]))} /></th>
                    <th>Telefone</th>
                    <th>Contato</th>
                    <th>Situação</th>
                    <th>Deals</th>
                    <th>Ação</th>
                  </tr>
                </thead>
                <tbody>
                  {visiveis.map((item) => {
                    const linha = porTelefone.get(item.telefone);
                    const resultado = resultados[item.telefone];
                    const abertos = item.deals.filter((deal) => deal.status === "OPEN");
                    return (
                      <tr key={item.telefone} className={marcados.includes(item.telefone) ? "bg-cyan-50" : undefined}>
                        <td>{podeCriar(item) ? <input type="checkbox" aria-label={`Marcar ${item.telefone}`} className="h-4 w-4 accent-cyan-700" checked={marcados.includes(item.telefone)} onChange={() => alternar(item.telefone)} /> : null}</td>
                        <td className="whitespace-nowrap tabular-nums">{telefoneBonito(item.normalizado, item.telefone)}</td>
                        <td>
                          <p className="font-semibold text-navy-900">{item.contato?.nome || linha?.nome || "—"}</p>
                          {linha?.campos.length ? <p className="text-xs text-slate-500">{linha.campos.length} campo(s) da planilha</p> : null}
                        </td>
                        <td>{!item.valido ? <Badge value="recusado">Inválido</Badge> : item.temDealAtivo ? <Badge value="pausada">Já tem deal</Badge> : <Badge value="ativa">{item.existe ? "Só perdidos" : "Sem deal"}</Badge>}
                          {item.jaEnviado ? <p className="mt-0.5 text-xs text-amber-700">Já enviado em {new Date(item.jaEnviado.em).toLocaleDateString("pt-BR")}</p> : null}</td>
                        <td className="text-xs text-slate-600">
                          {abertos.length ? abertos.map((deal) => <p key={deal.id}><span className="font-semibold text-slate-700">{deal.etapa}</span> · {deal.funil}</p>) : item.deals.length ? <span className="text-slate-500">{item.deals.length} fechado(s)</span> : <span className="text-slate-400">Sem deal</span>}
                        </td>
                        <td className="text-xs">
                          {resultado ? (
                            <span className="grid gap-0.5"><Badge value={TOM_RESULTADO[resultado.status]}>{ROTULO_RESULTADO[resultado.status]}</Badge>{resultado.motivo ? <span className="text-slate-500">{resultado.motivo}</span> : null}</span>
                          ) : <span className="text-slate-400">—</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Passo>

          <aside className="grid gap-4 xl:sticky xl:top-0">
            <Passo numero={3} titulo="Criar e ativar" texto={`${selecionados.length} telefone(s) marcado(s).`}>
              <div className="rounded-lg border border-cyan-200 bg-cyan-50 px-3 py-2 text-sm">
                <p className="text-xs font-semibold uppercase tracking-wide text-cyan-800">Destino do deal</p>
                {destino ? (
                  <p className="font-semibold text-navy-900">{destino.funil} › {destino.fase}</p>
                ) : cfg ? (
                  <p className="font-semibold text-rose-700">Funil "Candidaturas" com a etapa "Ativações" não encontrado no CRM.</p>
                ) : <p className="text-slate-500">Lendo o CRM…</p>}
                <p className="text-xs text-slate-600">utm_source: <span className="font-mono">disparador</span></p>
              </div>
              <Field label="Etiqueta do deal (opcional)">
                <Input list="tags-disparo" placeholder="Escolha ou digite uma etiqueta" value={tag} onChange={(event) => setTag(event.target.value)} maxLength={80} disabled={!cfg} />
              </Field>
              <datalist id="tags-disparo">{(cfg?.tags ?? []).map((item) => <option key={item.id} value={item.nome} />)}</datalist>
              {tagNova ? <p className="-mt-2 text-xs text-amber-700">A etiqueta "{tag.trim()}" não existe no CRM e será criada.</p> : null}
              <p className="text-xs text-slate-500">Quem já tem deal (aberto ou ganho, em qualquer funil) não é criado nem movido. Só quem não tem deal, ou só tem perdidos, ganha deal novo.</p>
              <Button type="button" className="w-full" disabled={ocupado || !destino || !selecionados.length} onClick={() => criar.mutate()}>
                {criar.isPending ? <Loader2 size={16} className="animate-spin" /> : <UserPlus size={16} />} {criar.isPending ? `Criando no CRM… ${progresso ? `${progresso.feitos}/${progresso.total}` : ""}` : `Criar ${selecionados.length} no CRM`}
              </Button>
            </Passo>
          </aside>
        </div>
      ) : (
        <Card className={cn("text-sm text-slate-500")}>Depois de conferir, aparece aqui quem já está no CRM, com os deals e as fases, e a opção de criar os deals.</Card>
      )}
      </>)}
    </div>
  );
}
