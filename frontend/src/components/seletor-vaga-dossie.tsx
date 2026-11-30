import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft, BookOpen, Briefcase, Building2, Check, CheckCircle2, ChevronDown, Clock, FileText, Gift, GraduationCap, Hash, MapPin, Search, Sun, Users, Wallet, X,
} from "lucide-react";
import { combinaBusca } from "@/components/busca-opcao";
import { FiltroChips } from "@/components/pagina";
import { Button, Input, Select, cn } from "@/components/ui";

/** Detalhes reais da vaga vindos de GET /triagem/dossie/vagas (null quando o cadastro não tem). */
export type DetalhesVaga = {
  codigo: string | null;
  razaoSocial: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  turno: string | null;
  horario: string | null;
  salario: number | null;
  beneficios: string | null;
  escolaridade: string | null;
  posicoes: number | null;
  disponiveis: number | null;
};

export type VagaSeletor = {
  id: string;
  cargo: string;
  empresa: string;
  tipo: "CLT" | "Estágio";
  local: string;
  endereco?: string;
  detalhes?: DetalhesVaga;
};

type FiltroTipo = "" | "Estágio" | "CLT";

const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

/** Código curto do cadastro; sem ele, o começo do id (o id inteiro fica no title). */
export function idCurto(vaga: Pick<VagaSeletor, "id" | "detalhes">) {
  return vaga.detalhes?.codigo ? `#${vaga.detalhes.codigo}` : `#${vaga.id.slice(0, 8)}`;
}

/** "Bairro, Cidade/UF" com o que houver; sem as partes, o local já montado pelo servidor. */
export function localizacao(vaga: Pick<VagaSeletor, "local" | "detalhes">) {
  const d = vaga.detalhes;
  const cidade = [d?.cidade, d?.uf].filter(Boolean).join("/");
  return [d?.bairro, cidade].filter(Boolean).join(", ") || vaga.local;
}

/** Busca por cargo, empresa, razão social, bairro, cidade, rua, CEP, tipo ou código; filtros de tipo, cidade e turno. */
export function filtrarVagas(vagas: VagaSeletor[], filtro: { texto: string; tipo: FiltroTipo; cidade: string; turno: string }) {
  const texto = filtro.texto.trim();
  return vagas.filter((vaga) => {
    if (filtro.tipo && vaga.tipo !== filtro.tipo) return false;
    if (filtro.cidade && (vaga.detalhes?.cidade ?? "") !== filtro.cidade) return false;
    if (filtro.turno && (vaga.detalhes?.turno ?? "") !== filtro.turno) return false;
    if (!texto) return true;
    const d = vaga.detalhes;
    return combinaBusca([vaga.cargo, vaga.empresa, d?.razaoSocial, vaga.local, d?.bairro, d?.cidade, vaga.endereco, vaga.tipo, d?.codigo].filter(Boolean).join(" "), texto);
  });
}

function opcoesDe(valores: Array<string | null | undefined>) {
  const contagem = new Map<string, number>();
  for (const valor of valores) if (valor) contagem.set(valor, (contagem.get(valor) ?? 0) + 1);
  return [...contagem.entries()].sort(([a], [b]) => a.localeCompare(b, "pt-BR"));
}

/** Etiqueta do tipo nas cores do resto do sistema (Badge): Estágio em roxo, CLT em azul. */
export function EtiquetaTipo({ tipo }: { tipo: VagaSeletor["tipo"] }) {
  const estagio = tipo === "Estágio";
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold", estagio ? "bg-violet-50 text-violet-800" : "bg-blue-50 text-blue-800")}>
      {estagio ? <GraduationCap size={13} aria-hidden /> : <FileText size={13} aria-hidden />}
      {tipo}
    </span>
  );
}

function plural(total: number) {
  return `${total.toLocaleString("pt-BR")} ${total === 1 ? "vaga" : "vagas"}`;
}

/**
 * Seletor de vaga do Gerador de dossiês: botão compacto com a vaga escolhida; ao abrir, busca, filtros rápidos,
 * lista com rolagem própria e painel com os detalhes reais da vaga. Só devolve o id escolhido (onSelecionar).
 */
export function SeletorVagaDossie({ vagas, carregando, vagaId, onSelecionar }: {
  vagas: VagaSeletor[];
  carregando: boolean;
  vagaId: string;
  onSelecionar: (id: string) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState("");
  const [tipo, setTipo] = useState<FiltroTipo>("");
  const [cidade, setCidade] = useState("");
  const [turno, setTurno] = useState("");
  const [marcada, setMarcada] = useState(vagaId);
  // Em tela estreita, lista e detalhes se alternam (no computador ficam lado a lado).
  const [verDetalhes, setVerDetalhes] = useState(false);
  const escolhida = vagas.find((vaga) => vaga.id === vagaId) ?? null;

  const semTipo = useMemo(() => filtrarVagas(vagas, { texto, tipo: "", cidade, turno }), [vagas, texto, cidade, turno]);
  const visiveis = useMemo(() => (tipo ? semTipo.filter((vaga) => vaga.tipo === tipo) : semTipo), [semTipo, tipo]);
  const cidades = useMemo(() => opcoesDe(vagas.map((vaga) => vaga.detalhes?.cidade)), [vagas]);
  const turnos = useMemo(() => opcoesDe(vagas.map((vaga) => vaga.detalhes?.turno)), [vagas]);
  const emFoco = vagas.find((vaga) => vaga.id === marcada) ?? null;

  useEffect(() => {
    if (!aberto) return;
    setMarcada(vagaId);
    setVerDetalhes(false);
    const fechar = (event: KeyboardEvent) => { if (event.key === "Escape") setAberto(false); };
    window.addEventListener("keydown", fechar);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", fechar);
      document.body.style.overflow = overflow;
    };
  }, [aberto, vagaId]);

  function confirmar() {
    if (!emFoco) return;
    onSelecionar(emFoco.id);
    setAberto(false);
  }

  const filtrando = Boolean(texto.trim() || tipo || cidade || turno);

  return (
    <>
      <button
        type="button"
        disabled={carregando || !vagas.length}
        onClick={() => setAberto(true)}
        className="flex w-full items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left transition hover:border-cyan-600 disabled:cursor-not-allowed disabled:opacity-60"
        aria-haspopup="dialog"
      >
        {escolhida ? (
          <>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-cyan-50 text-cyan-700"><Briefcase size={17} aria-hidden /></span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold text-navy-900">{escolhida.cargo}</span>
              <span className="block truncate text-xs text-slate-600">{escolhida.empresa || "Empresa sem nome"}</span>
              {localizacao(escolhida) ? (
                <span className="flex items-center gap-1 truncate text-xs text-slate-500"><MapPin size={12} className="shrink-0" aria-hidden />{localizacao(escolhida)}</span>
              ) : null}
            </span>
            <span className="grid shrink-0 justify-items-end gap-1">
              <EtiquetaTipo tipo={escolhida.tipo} />
              <span className="text-[11px] tabular-nums text-slate-400" title={escolhida.id}>{idCurto(escolhida)}</span>
            </span>
          </>
        ) : (
          <span className="flex-1 text-sm text-slate-600">
            {carregando ? "Carregando vagas…" : vagas.length ? `Selecione uma vaga (${plural(vagas.length)})` : "Nenhuma vaga aberta"}
          </span>
        )}
        <ChevronDown size={18} className="shrink-0 text-slate-400" aria-hidden />
      </button>

      {aberto ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-2 sm:p-4"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setAberto(false); }}
        >
          <div role="dialog" aria-modal="true" aria-label="Selecionar vaga" className="flex h-[92vh] max-h-[860px] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
            <div className="grid gap-3 border-b border-slate-100 p-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-extrabold text-navy-900">Selecionar vaga</h2>
                <button type="button" onClick={() => setAberto(false)} className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100" aria-label="Fechar">
                  <X size={18} />
                </button>
              </div>
              <div className="relative">
                <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden />
                <Input
                  autoFocus
                  autoComplete="off"
                  className="pl-9"
                  aria-label="Buscar vaga"
                  placeholder="Buscar por cargo, empresa, bairro, rua ou CEP"
                  value={texto}
                  onChange={(event) => setTexto(event.target.value)}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <FiltroChips<FiltroTipo>
                  rotulo="Tipo de vaga"
                  valor={tipo}
                  onChange={setTipo}
                  opcoes={[
                    { id: "", rotulo: "Todas", contagem: semTipo.length },
                    { id: "Estágio", rotulo: "Estágio", contagem: semTipo.filter((vaga) => vaga.tipo === "Estágio").length },
                    { id: "CLT", rotulo: "CLT", contagem: semTipo.filter((vaga) => vaga.tipo === "CLT").length },
                  ]}
                />
                <Select aria-label="Cidade" className="h-9 w-auto min-w-36 text-sm" value={cidade} onChange={(event) => setCidade(event.target.value)} disabled={!cidades.length}>
                  <option value="">{cidades.length ? "Todas as cidades" : "Sem cidade cadastrada"}</option>
                  {cidades.map(([nome, total]) => <option key={nome} value={nome}>{nome} ({total})</option>)}
                </Select>
                <Select aria-label="Turno" className="h-9 w-auto min-w-32 text-sm" value={turno} onChange={(event) => setTurno(event.target.value)} disabled={!turnos.length}>
                  <option value="">{turnos.length ? "Todos os turnos" : "Sem turno cadastrado"}</option>
                  {turnos.map(([nome, total]) => <option key={nome} value={nome}>{nome} ({total})</option>)}
                </Select>
                {filtrando ? (
                  <button type="button" className="text-sm font-semibold text-cyan-700 hover:underline" onClick={() => { setTexto(""); setTipo(""); setCidade(""); setTurno(""); }}>
                    Limpar filtros
                  </button>
                ) : null}
              </div>
              <p className="text-sm text-slate-500" aria-live="polite">
                <span className="font-bold tabular-nums text-navy-900">{visiveis.length.toLocaleString("pt-BR")}</span>
                {visiveis.length === 1 ? " vaga" : " vagas"}{filtrando ? ` de ${vagas.length.toLocaleString("pt-BR")}` : " disponíveis"}
              </p>
            </div>

            <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_360px]">
              <ul className={cn("min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto p-2", verDetalhes && emFoco ? "hidden lg:block" : "")} aria-label="Vagas">
                {visiveis.length ? visiveis.map((vaga) => {
                  const ativa = vaga.id === marcada;
                  const onde = localizacao(vaga);
                  return (
                    <li key={vaga.id}>
                      <button
                        type="button"
                        aria-pressed={ativa}
                        onClick={() => { setMarcada(vaga.id); setVerDetalhes(true); }}
                        onDoubleClick={() => { onSelecionar(vaga.id); setAberto(false); }}
                        className={cn("flex w-full items-start gap-3 rounded-xl px-3 py-3 text-left transition", ativa ? "bg-cyan-50 ring-1 ring-cyan-600" : "hover:bg-slate-50")}
                      >
                        <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg", ativa ? "bg-white text-cyan-700" : "bg-slate-100 text-slate-500")}>
                          <Briefcase size={17} aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-bold text-navy-900">{vaga.cargo}</span>
                          <span className="block truncate text-sm text-slate-600">{vaga.empresa || "Empresa sem nome"}</span>
                          {onde ? <span className="flex items-center gap-1 truncate text-xs text-slate-500"><MapPin size={12} className="shrink-0" aria-hidden />{onde}</span> : null}
                        </span>
                        <span className="grid shrink-0 justify-items-end gap-1">
                          <EtiquetaTipo tipo={vaga.tipo} />
                          <span className="text-[11px] tabular-nums text-slate-400" title={vaga.id}>{idCurto(vaga)}</span>
                        </span>
                        {ativa ? <CheckCircle2 size={20} className="mt-2 shrink-0 text-cyan-700" aria-hidden /> : <span className="w-5 shrink-0" aria-hidden />}
                      </button>
                    </li>
                  );
                }) : (
                  <li className="px-3 py-10 text-center text-sm text-slate-500">Nenhuma vaga com esses filtros.</li>
                )}
              </ul>

              <aside
                className={cn("min-h-0 flex-1 flex-col border-slate-100 bg-slate-50 lg:flex lg:border-l", verDetalhes && emFoco ? "flex" : "hidden")}
                aria-label="Detalhes da vaga"
              >
                {emFoco ? (
                  <DetalhesDaVaga vaga={emFoco} onConfirmar={confirmar} onVoltar={() => setVerDetalhes(false)} jaEscolhida={emFoco.id === vagaId} />
                ) : (
                  <p className="px-4 py-10 text-center text-sm text-slate-500">Clique numa vaga para ver os detalhes.</p>
                )}
              </aside>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function Linha({ icone, rotulo, children }: { icone: React.ReactNode; rotulo: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[20px_110px_minmax(0,1fr)] items-start gap-2 text-sm">
      <span className="mt-0.5 text-slate-400" aria-hidden>{icone}</span>
      <dt className="font-semibold text-slate-600">{rotulo}</dt>
      <dd className="min-w-0 break-words text-slate-700">{children}</dd>
    </div>
  );
}

/** Painel com os campos que a vaga tem; os que faltam no cadastro não aparecem. */
function DetalhesDaVaga({ vaga, onConfirmar, onVoltar, jaEscolhida }: { vaga: VagaSeletor; onConfirmar: () => void; onVoltar: () => void; jaEscolhida: boolean }) {
  const d = vaga.detalhes;
  const onde = localizacao(vaga);
  const estagio = vaga.tipo === "Estágio";
  return (
    <>
    <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto p-4">
      <button type="button" onClick={onVoltar} className="inline-flex items-center gap-1 justify-self-start text-sm font-semibold text-cyan-700 lg:hidden">
        <ArrowLeft size={16} /> Voltar à lista
      </button>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold tabular-nums text-slate-500" title={vaga.id}>Vaga {idCurto(vaga)}</span>
        <EtiquetaTipo tipo={vaga.tipo} />
      </div>
      <dl className="grid gap-3">
        <Linha icone={<Briefcase size={16} />} rotulo="Cargo">{vaga.cargo}</Linha>
        <Linha icone={<Hash size={16} />} rotulo="ID da vaga"><span className="break-all font-mono text-xs">{d?.codigo ? `${d.codigo} · ${vaga.id}` : vaga.id}</span></Linha>
        {vaga.empresa ? <Linha icone={<Building2 size={16} />} rotulo="Empresa / unidade">{vaga.empresa}</Linha> : null}
        {d?.razaoSocial && d.razaoSocial !== vaga.empresa ? <Linha icone={<Building2 size={16} />} rotulo="Razão social">{d.razaoSocial}</Linha> : null}
        {onde || vaga.endereco ? (
          <Linha icone={<MapPin size={16} />} rotulo="Localização">
            {onde}
            {vaga.endereco ? <span className="block text-xs text-slate-500">{vaga.endereco}</span> : null}
          </Linha>
        ) : null}
        <Linha icone={estagio ? <GraduationCap size={16} /> : <FileText size={16} />} rotulo="Contratação">{vaga.tipo}</Linha>
        {d?.horario ? <Linha icone={<Clock size={16} />} rotulo="Horário"><span className="whitespace-pre-line">{d.horario}</span></Linha> : null}
        {d?.turno ? <Linha icone={<Sun size={16} />} rotulo="Turno">{d.turno}</Linha> : null}
        {d?.salario != null ? <Linha icone={<Wallet size={16} />} rotulo={estagio ? "Bolsa-auxílio" : "Salário"}>{moeda.format(d.salario)}</Linha> : null}
        {d?.beneficios ? <Linha icone={<Gift size={16} />} rotulo="Benefícios"><span className="whitespace-pre-line">{d.beneficios}</span></Linha> : null}
        {d?.escolaridade ? <Linha icone={<BookOpen size={16} />} rotulo="Escolaridade">{d.escolaridade}</Linha> : null}
        {d?.posicoes != null ? (
          <Linha icone={<Users size={16} />} rotulo="Posições">
            {d.disponiveis != null ? `${d.disponiveis} ${d.disponiveis === 1 ? "disponível" : "disponíveis"} de ${d.posicoes}` : `${d.posicoes}`}
          </Linha>
        ) : null}
      </dl>
    </div>
    <div className="border-t border-slate-200 p-4">
      <Button type="button" className="w-full" onClick={onConfirmar}>
        <Check size={16} /> {jaEscolhida ? "Manter esta vaga" : "Selecionar vaga"}
      </Button>
    </div>
    </>
  );
}
