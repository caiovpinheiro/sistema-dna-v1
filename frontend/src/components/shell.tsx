import { BarChart3, Briefcase, Building2, ChevronDown, ExternalLink, FileSignature, FileWarning, GraduationCap, Handshake, Layers, LayoutDashboard, ListChecks, LogOut, Mail, Menu, Moon, Percent, Receipt, Search, Send, Settings, Sparkles, Sun, Users, Wallet, X } from "lucide-react";
import { useEffect, useState, type ComponentType } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { registrarPagina } from "../lib/voltar";
import { api } from "@/lib/api";
import { SinoNotificacoes, usePendentesContestacao } from "./notificacoes";
import { cn } from "./ui";

/** `externo`: abre `to` (URL completa) numa aba nova, em vez de navegar dentro do sistema. */
type LinkItem = { id: string; to: string; label: string; end?: boolean; externo?: boolean; contador?: number };

const items = [
  { id: "painel", to: "/", label: "Painel", icon: LayoutDashboard, end: true },
  { id: "candidatos", to: "/candidatos", label: "Candidatos", icon: Users },
  { id: "empresas", to: "/empresas", label: "Empresas", icon: Building2 },
  { id: "empresas", to: "/grupos-empresas", label: "Grupos", icon: Layers },
];

const triagemLinks: LinkItem[] = [
  { id: "triagem", to: "/triagem", label: "Pesquisar vagas + CEP", end: true },
  { id: "triagem", to: "/triagem/dossie", label: "Gerador de dossiês" },
];

const DISPARADOR_URL = "https://dnaworkia-disparador-infojobs.vkfaze.easypanel.host/";

const disparadorLinks: LinkItem[] = [
  { id: "disparador-crm", to: "/disparador/crm", label: "Pelo CRM" },
  { id: "disparador", to: DISPARADOR_URL, label: "Infojobs", externo: true },
];

const metricasLinks: LinkItem[] = [
  { id: "metricas", to: "/metricas", label: "Indicadores", end: true },
  { id: "metricas", to: "/metricas/relatorio", label: "Relatório mensal" },
];

const afterVagas = [
  { id: "processos", to: "/processos", label: "Processos", icon: ListChecks },
];

const contratacaoLinks: LinkItem[] = [
  { id: "contratacoes", to: "/contratacoes", label: "Consultar", end: true },
  { id: "contratacoes", to: "/contratacoes/rescisao", label: "Rescisão" },
];

const termoLinks: LinkItem[] = [
  { id: "termos", to: "/termos", label: "Consultar", end: true },
  { id: "termos-gerar", to: "/termos/gerar", label: "Gerar TCE" },
  { id: "termos-documento", to: "/termos/documentos", label: "Gerar documento" },
];

const vagaLinks: LinkItem[] = [
  { id: "vagas", to: "/vagas", label: "Consultar", end: true },
  { id: "vagas-modelos", to: "/vagas/modelos", label: "Consultar Modelos", end: true },
];

const instituicaoLinks: LinkItem[] = [
  { id: "instituicoes", to: "/instituicoes", label: "Consultar", end: true },
  { id: "instituicoes-nova", to: "/instituicoes/nova", label: "Cadastrar" },
];

const financeLinks: LinkItem[] = [
  { id: "faturamento", to: "/financeiro/faturamento", label: "Gerar Faturamento" },
  { id: "contas", to: "/financeiro/contas-a-receber", label: "Contas a Receber" },
  { id: "contestacoes", to: "/financeiro/contestacoes", label: "Contestações" },
  { id: "regua", to: "/financeiro/regua", label: "Régua de cobrança" },
  { id: "procfy", to: "/financeiro/relatorio-procfy", label: "Relatório Procfy" },
];

const comissaoLinks: LinkItem[] = [
  { id: "comissao", to: "/financeiro/comissao", label: "Consultar", end: true },
  { id: "comissao-empresas", to: "/financeiro/comissao/empresas", label: "Empresas" },
];

const CAMINHOS: Array<[string, string]> = [
  ["/financeiro/comissao/empresas", "comissao-empresas"],
  ["/financeiro/comissao", "comissao"],
  ["/financeiro/faturamento", "faturamento"],
  ["/financeiro/contas-a-receber", "contas"],
  ["/financeiro/contestacoes", "contestacoes"],
  ["/financeiro/regua", "regua"],
  ["/financeiro/relatorio-procfy", "procfy"],
  ["/financeiro/holerite", "holerite"],
  ["/vagas/modelos/novo", "vagas-modelo"],
  ["/vagas/modelos", "vagas-modelos"],
  ["/vagas", "vagas"],
  ["/termos/documentos", "termos-documento"],
  ["/termos/gerar", "termos-gerar"],
  ["/termos", "termos"],
  ["/instituicoes/nova", "instituicoes-nova"],
  ["/instituicoes", "instituicoes"],
  ["/candidatos", "candidatos"],
  ["/triagem", "triagem"],
  ["/grupos-empresas", "empresas"],
  ["/empresas", "empresas"],
  ["/processos", "processos"],
  ["/contratacoes/rescisao", "contratacoes"],
  ["/contratacoes", "contratacoes"],
  ["/emails", "emails"],
  ["/disparador/crm", "disparador-crm"],
  ["/documentos-pendentes", "documentos"],
  ["/assistente", "assistente"],
];

export function paginaDoCaminho(pathname: string) {
  if (pathname === "/") return "painel";
  return CAMINHOS.find(([prefixo]) => pathname === prefixo || pathname.startsWith(`${prefixo}/`))?.[1] ?? null;
}

function SideGroup({ label, icon: Icon, active, expanded, links, onNavigate }: {
  label: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  active: boolean;
  expanded: boolean;
  links: Array<{ to: string; label: string; end?: boolean; externo?: boolean; contador?: number }>;
  onNavigate: () => void;
}) {
  if (!links.length) return null;
  const [open, setOpen] = useState(active);
  useEffect(() => {
    if (!expanded) setOpen(false);
    else if (active) setOpen(true);
  }, [expanded, active]);
  const visivel = open && expanded;
  const contador = links.reduce((soma, item) => soma + (item.contador ?? 0), 0);
  const subClass = ({ isActive }: { isActive: boolean }) => cn(
    "block rounded-lg px-3 py-1.5 text-[13px] font-medium transition duration-150",
    isActive ? "bg-white/10 text-cyan-100" : "text-slate-400 hover:bg-white/10 hover:text-white",
  );
  return (
    <div className="grid gap-1">
      <button type="button" aria-expanded={visivel} title={label} onClick={() => setOpen((value) => !value)}
        className={cn("flex h-10 w-full items-center gap-3 rounded-lg px-2.5 text-[13px] font-semibold transition duration-150", active ? "bg-white/10 text-white" : "text-slate-300 hover:bg-white/10 hover:text-white")}>
        <span className="relative shrink-0">
          <Icon size={18} />
          {contador && !visivel ? <span className="absolute -right-2 -top-2 grid h-4 w-4 place-items-center rounded-full bg-rose-600 text-[11px] font-black leading-none text-white" aria-label="Tem algo esperando resposta">!</span> : null}
        </span>
        <span className={cn("min-w-0 overflow-hidden whitespace-nowrap text-left transition-all duration-300", expanded ? "max-w-56 opacity-100" : "max-w-0 opacity-0")}>{label}</span>
        <ChevronDown size={16} className={cn("ml-auto shrink-0 transition duration-200", expanded ? "" : "w-0 opacity-0", open ? "" : "-rotate-90")} />
      </button>
      {visivel ? (
        <div className="nav-sub grid gap-1 pl-8">
          {links.map((item) => item.externo ? (
            <a key={item.to} href={item.to} target="_blank" rel="noreferrer" onClick={onNavigate} title={`${item.label} (abre em nova aba)`} className={cn(subClass({ isActive: false }), "flex items-center gap-1.5")}>
              {item.label} <ExternalLink size={12} className="shrink-0 opacity-70" />
            </a>
          ) : (
            <NavLink key={item.to} to={item.to} end={item.end} onClick={onNavigate} className={(estado) => cn(subClass(estado), item.contador ? "flex items-center justify-between gap-2" : "")}>
              {item.label}
              {item.contador ? <span className="rounded-full bg-rose-600 px-1.5 text-[11px] font-bold leading-[18px] text-white" aria-label={`${item.contador} esperando resposta`}>{item.contador}</span> : null}
            </NavLink>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function tituloDaRota(pathname: string) {
  if (pathname === "/") return "Painel";
  const rotas: Array<[string, string]> = [
    ["/configuracoes", "Configurações"],
    ["/assistente", "DNA AI"],
    ["/metricas/relatorio", "Relatório mensal"],
    ["/metricas", "Métricas"],
    ["/emails", "E-mails"],
    ["/disparador", "Disparador"],
    ["/documentos-pendentes", "Documentos pendentes"],
    ["/financeiro/comissao", "Comissão"],
    ["/financeiro/holerite", "Holerite"],
    ["/financeiro", "Financeiro"],
    ["/instituicoes", "Instituições"],
    ["/termos/documentos", "Gerar documento"],
    ["/termos", "Termos e documentos"],
    ["/processos", "Processos"],
    ["/vagas", "Vagas"],
    ["/contratacoes", "Contratações"],
    ["/candidatos", "Candidatos"],
    ["/triagem/dossie", "Gerador de dossiês"],
    ["/triagem", "Triagem"],
    ["/grupos-empresas", "Grupos"],
    ["/empresas", "Empresas"],
  ];
  return rotas.find(([prefixo]) => pathname.startsWith(prefixo))?.[1] ?? "Interno";
}

/** `recursos.dnaAi`: vem de `/auth/me` (`recursos.dna_ai`); ausente conta como desligado. */
export function Shell({ email, admin, paginas, recursos, notify }: { email: string; admin: boolean; paginas: string[]; recursos?: { dnaAi: boolean }; notify: (message: string, error?: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const [escuro, setEscuro] = useState(() => localStorage.getItem("dnawork-tema") !== "claro");
  const { pathname, search } = useLocation();
  // Caminho de navegação da aba, usado pelo "Voltar" das fichas (lib/voltar.ts).
  useEffect(() => {
    registrarPagina(`${pathname}${search}`);
  }, [pathname, search]);
  useEffect(() => {
    const tema = escuro ? "escuro" : "claro";
    localStorage.setItem("dnawork-tema", tema);
    document.documentElement.dataset.tema = tema;
    window.dispatchEvent(new Event("dnawork-tema"));
  }, [escuro]);

  const financeiroActive = pathname.startsWith("/financeiro") && !pathname.startsWith("/financeiro/comissao") && !pathname.startsWith("/financeiro/holerite");
  const comissaoActive = pathname.startsWith("/financeiro/comissao");
  const vagaActive = pathname.startsWith("/vagas");
  const triagemActive = pathname.startsWith("/triagem");
  const instituicaoActive = pathname.startsWith("/instituicoes");
  const termoActive = pathname.startsWith("/termos");
  const contratacaoActive = pathname.startsWith("/contratacoes");
  const expanded = open || hover;
  const linkClass = ({ isActive }: { isActive: boolean }) => cn(
    "flex h-10 items-center gap-3 rounded-lg px-2.5 text-[13px] font-semibold transition duration-150",
    isActive ? "bg-white/10 text-white shadow-[inset_2px_0_0_#22d3ee]" : "text-slate-300 hover:bg-white/10 hover:text-white",
  );
  const label = (text: string) => <span className={cn("min-w-0 overflow-hidden whitespace-nowrap transition-all duration-300", expanded ? "max-w-56 opacity-100" : "max-w-0 opacity-0")}>{text}</span>;

  async function logout() {
    await api("/api/v1/auth/logout", { method: "POST" });
    notify("Sessão encerrada.");
    window.location.href = "/login";
  }

  const permitido = (id: string) => admin || paginas.includes(id);
  // Contestações de fatura esperando resposta: sino no topo e contador no menu Financeiro.
  const veContestacoes = permitido("contestacoes") || permitido("contas");
  const contestacoes = usePendentesContestacao(veContestacoes).data?.data?.total ?? 0;
  const triagem = <SideGroup label="Triagem" icon={Search} active={triagemActive} expanded={expanded} links={triagemLinks.filter((link) => permitido(link.id))} onNavigate={() => setOpen(false)} />;
  // DNA AI: só com o recurso ligado no servidor e a página "assistente" (administrador: sempre).
  const dnaAi = recursos?.dnaAi === true && permitido("assistente");
  const nav = (
    <nav className="grid gap-1">
      {dnaAi ? (
        <NavLink to="/assistente" onClick={() => setOpen(false)} title="DNA AI" className={linkClass}>
          <Sparkles size={18} className="shrink-0" /> {label("DNA AI")}
        </NavLink>
      ) : null}
      {!permitido("painel") ? triagem : null}
      {items.filter((item) => permitido(item.id)).map((item, indice) => (
        <div key={item.to} className="contents">
          <NavLink to={item.to} end={item.end} onClick={() => setOpen(false)} title={item.label} className={linkClass}>
            <item.icon size={18} className="shrink-0" /> {label(item.label)}
          </NavLink>
          {indice === 0 && item.id === "painel" ? triagem : null}
        </div>
      ))}
      <SideGroup label="Vagas" icon={Briefcase} active={vagaActive} expanded={expanded} links={vagaLinks.filter((item) => permitido(item.id))} onNavigate={() => setOpen(false)} />
      {afterVagas.filter((item) => permitido(item.id)).map((item) => (
        <NavLink key={item.to} to={item.to} onClick={() => setOpen(false)} title={item.label} className={linkClass}>
          <item.icon size={18} className="shrink-0" /> {label(item.label)}
        </NavLink>
      ))}
      <SideGroup label="Contratações" icon={Handshake} active={contratacaoActive} expanded={expanded} links={contratacaoLinks.filter((item) => permitido(item.id))} onNavigate={() => setOpen(false)} />
      <SideGroup label="Termos e documentos" icon={FileSignature} active={termoActive} expanded={expanded} links={termoLinks.filter((item) => permitido(item.id))} onNavigate={() => setOpen(false)} />
      <SideGroup label="Instituições" icon={GraduationCap} active={instituicaoActive} expanded={expanded} links={instituicaoLinks.filter((item) => permitido(item.id))} onNavigate={() => setOpen(false)} />
      <SideGroup label="Financeiro" icon={Wallet} active={financeiroActive} expanded={expanded} links={financeLinks.filter((item) => permitido(item.id)).map((item) => item.id === "contestacoes" ? { ...item, contador: contestacoes } : item)} onNavigate={() => setOpen(false)} />
      <SideGroup label="Comissão" icon={Percent} active={comissaoActive} expanded={expanded} links={comissaoLinks.filter((item) => permitido(item.id))} onNavigate={() => setOpen(false)} />
      {permitido("holerite") ? (
        <NavLink to="/financeiro/holerite" onClick={() => setOpen(false)} title="Holerite" className={linkClass}>
          <Receipt size={18} className="shrink-0" /> {label("Holerite")}
        </NavLink>
      ) : null}
      {permitido("emails") ? (
        <NavLink to="/emails" onClick={() => setOpen(false)} title="E-mails" className={linkClass}>
          <Mail size={18} className="shrink-0" /> {label("E-mails")}
        </NavLink>
      ) : null}
      {/* Disparador: "Pelo CRM" (página do sistema, permissão disparador-crm) e "Infojobs" (link externo, permissão disparador). */}
      <SideGroup label="Disparador" icon={Send} active={pathname.startsWith("/disparador")} expanded={expanded} links={disparadorLinks.filter((item) => permitido(item.id))} onNavigate={() => setOpen(false)} />
      {permitido("documentos") ? (
        <NavLink to="/documentos-pendentes" onClick={() => setOpen(false)} title="Documentos Pendentes" className={linkClass}>
          <FileWarning size={18} className="shrink-0" /> {label("Documentos Pendentes")}
        </NavLink>
      ) : null}
      {/* Métricas: "Indicadores" (a página de métricas) e "Relatório mensal". Só administrador. */}
      {admin ? <SideGroup label="Métricas" icon={BarChart3} active={pathname.startsWith("/metricas")} expanded={expanded} links={metricasLinks} onNavigate={() => setOpen(false)} /> : null}
      {admin ? (
        <NavLink to="/configuracoes" onClick={() => setOpen(false)} title="Configurações" className={linkClass}>
          <Settings size={18} className="shrink-0" /> {label("Configurações")}
        </NavLink>
      ) : null}
    </nav>
  );

  return (
    <div className={cn("app-canvas flex h-screen overflow-hidden", escuro ? "escuro" : "claro")}>
      <div className="relative hidden h-screen w-[76px] shrink-0 lg:block">
      <aside
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        className={cn("absolute inset-y-0 left-0 z-30 flex h-screen flex-col overflow-x-hidden border-r border-white/10 bg-[#0b0d12] text-white transition-[width] duration-300 ease-out", hover ? "w-72" : "w-[76px]")}
      >
        <div className={cn("flex items-center py-5", expanded ? "gap-3 px-4" : "justify-center px-2")}>
          <img src="/logo-laranja.png" alt="DNA Work" className={cn("shrink-0 object-contain", expanded ? "h-9 w-16" : "h-8 w-12")} />
          <div className={cn("overflow-hidden whitespace-nowrap transition-all duration-300", expanded ? "w-auto opacity-100" : "w-0 opacity-0")}>
            <div className="text-sm font-extrabold tracking-wide">DNAWORK</div>
            <div className="text-xs text-slate-400">Recrutamento</div>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2">{nav}</div>
        <div className="mt-auto border-t border-white/10 p-2">
          <button type="button" title="Sair" onClick={() => void logout()} className="flex h-10 w-full items-center gap-3 rounded-lg px-2.5 text-[13px] font-semibold text-slate-300 transition duration-150 hover:bg-white/10 hover:text-white">
            <LogOut size={18} className="shrink-0" />
            <span className={cn("min-w-0 overflow-hidden whitespace-nowrap transition-all duration-300", expanded ? "max-w-56 opacity-100" : "max-w-0 opacity-0")}>Sair</span>
          </button>
          <p className={cn("truncate px-3 pt-2 text-xs text-slate-400", expanded ? "" : "hidden")}>{email}</p>
        </div>
      </aside>
      </div>
      {open ? <div className="fixed inset-0 z-40 bg-navy-950/50 lg:hidden" onClick={() => setOpen(false)} /> : null}
      <aside className={cn("fixed inset-y-0 left-0 z-50 flex w-80 flex-col border-r border-white/10 bg-[#0b0d12] p-4 text-white lg:hidden", open ? "translate-x-0" : "hidden")}>
        <div className="mb-6 flex items-center justify-between">
          <strong>DNAWORK</strong>
          <button aria-label="Fechar menu" onClick={() => setOpen(false)}><X /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{nav}</div>
        <button type="button" onClick={() => void logout()} className="mt-4 flex h-11 w-full items-center gap-3 rounded-xl bg-white/10 px-3 text-sm font-semibold text-white">
          <LogOut size={18} /> Sair
        </button>
        <p className="truncate px-3 pt-2 text-xs text-slate-400">{email}</p>
      </aside>
      <div className="flex h-screen min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-14 shrink-0 items-center gap-4 border-b border-white/10 bg-[#0e1014] px-4">
          <button className="grid h-9 w-9 place-items-center rounded-lg text-slate-300 hover:bg-white/10 lg:hidden" aria-label="Abrir menu" onClick={() => setOpen(true)}><Menu size={18} /></button>
          <p className="hidden text-sm font-semibold text-white sm:block">{tituloDaRota(pathname)}</p>
          <div className="ml-auto flex items-center gap-1">
          <SinoNotificacoes ativo={veContestacoes} notify={notify} />
          <button
            type="button"
            className="grid h-9 w-9 place-items-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white"
            aria-label={escuro ? "Usar visual claro" : "Usar visual escuro"}
            title={escuro ? "Visual claro" : "Visual escuro"}
            onClick={() => setEscuro((atual) => !atual)}
          >
            {escuro ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          </div>
        </header>
        {/* O DNA AI ocupa a área inteira (chat com rolagem própria); as demais páginas têm margem e rolagem da página. */}
        <main className={cn("min-h-0 w-full flex-1", pathname.startsWith("/assistente") ? "overflow-hidden" : "overflow-y-auto p-4 md:p-6")}>
          {pathname.startsWith("/configuracoes") && !admin ? <p className="text-sm text-slate-300">Somente o administrador configura os acessos.</p> : pathname.startsWith("/metricas") && !admin ? <p className="text-sm text-slate-300">Somente o administrador vê as métricas.</p> : paginaDoCaminho(pathname) && !permitido(paginaDoCaminho(pathname)!) ? <p className="text-sm text-slate-300">Você não tem acesso a esta página.</p> : <Outlet />}
        </main>
      </div>
    </div>
  );
}
