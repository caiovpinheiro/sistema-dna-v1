import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, RefreshCw, Save, Trash2, Users } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useConfirmacao } from "@/components/confirmacao";
import { Alerta, CampoFiltro, FiltroChips } from "@/components/pagina";
import { Badge, Button, Card, Empty, Field, Input, Select, Skeleton, Textarea, cn } from "@/components/ui";
import { ApiError, api } from "@/lib/api";

/**
 * Aba "Assistente IA" de Configurações (só administrador): configuração do DNA AI, integrações MCP que o
 * assistente usa, consumo do mês e status. Tudo vem de /api/v1/configuracoes/assistente/* (docs/dna-ai/contrato.md, seção 3).
 * Quem pode usar o assistente NÃO é definido aqui: é a página "DNA AI" na aba Acessos.
 */
const BASE = "/api/v1/configuracoes/assistente";
const CHAVE = "assistente-admin";

type Config = {
  ativo: boolean;
  modelo: string;
  instrucoes: string;
  max_tokens_saida: number;
  max_chamadas_ferramentas: number;
  mensagens_por_dia: number;
  mensagens_por_minuto: number;
  orcamento_mensal_usd: number;
  preco_entrada_1m_usd: number;
  preco_saida_1m_usd: number;
  retencao_dias: number;
  contexto_max_mensagens: number;
  /** Só na leitura: modelo usado quando `modelo` fica vazio (DNA_AI_MODELO_PADRAO do servidor). */
  modelo_padrao?: string;
  atualizado_em?: string | null;
};
type CampoNumero = Exclude<keyof Config, "ativo" | "modelo" | "instrucoes" | "modelo_padrao" | "atualizado_em">;

type Autenticacao = "token_usuario" | "nenhuma" | "ambiente";
type Integracao = {
  id: string;
  nome: string;
  tipo: "interno" | "mcp_remoto";
  slug_interno?: string | null;
  url?: string | null;
  autenticacao: Autenticacao;
  variavel_ambiente?: string | null;
  prefixo: string;
  ativa: boolean;
  ultimo_erro?: string | null;
  ultimo_erro_em?: string | null;
};

// Consumo e status não têm formato detalhado no contrato: os nomes seguem o backend (backend/src/assistente) e a
// leitura é tolerante (campo ausente vira 0 / "—"; aceita também custo_estimado_usd / por_colaborador).
type Numeros = Partial<Record<"conversas" | "mensagens" | "tokens_entrada" | "tokens_saida" | "custo_usd" | "custo_estimado_usd" | "chamadas_ferramentas" | "chamadas_com_erro" | "erros", number>>;
type LinhaConsumo = Numeros & { id?: string; usuario_id?: string; nome?: string | null; email?: string | null };
type Consumo = {
  mes?: string;
  totais?: Numeros;
  por_usuario?: LinhaConsumo[];
  por_colaborador?: LinhaConsumo[];
  orcamento?: { limite_usd?: number | null; usado_usd?: number | null };
  /** Aviso quando os preços por 1M tokens estão zerados. */
  custo_estimado?: string | null;
};
type ErroRecente = { quando?: string; criado_em?: string; codigo?: string | null; ferramenta?: string | null; colaborador?: string | null; mensagem?: string | null };
type Status = {
  flag?: boolean | { DNA_AI_ENABLED?: boolean; ativo_no_painel?: boolean };
  worker?: {
    configurado?: boolean; ok?: boolean; pronto?: boolean; latencia_ms?: number | null; erro?: string | null;
    detalhe?: { pronto?: boolean; openai?: boolean; ativos?: number; maxConcorrencia?: number } | null;
  };
  mcp_interno_ligado?: boolean;
  integracoes?: Array<{ id: string; nome: string; tipo?: string; ativa?: boolean; ultimo_erro?: string | null; ultimo_erro_em?: string | null }>;
  erros?: { respostas?: ErroRecente[]; ferramentas?: ErroRecente[] } | ErroRecente[];
};
const custo = (n: Numeros) => n.custo_usd ?? n.custo_estimado_usd;

const erroDe = (e: unknown) => (e instanceof ApiError ? e.message : e ? "Não foi possível concluir a operação." : "");
const quando = (v?: string | null) => (v ? new Date(v).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");
const inteiro = (v?: number | null) => (v ?? 0).toLocaleString("pt-BR");
const dolar = (v?: number | null) => (v ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
const mesAtual = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

const SECOES = [
  { id: "configuracao", rotulo: "Configuração" },
  { id: "integracoes", rotulo: "Integrações" },
  { id: "crm", rotulo: "Vínculo com o CRM" },
  { id: "consumo", rotulo: "Consumo" },
  { id: "status", rotulo: "Status" },
] as const;
type SecaoId = (typeof SECOES)[number]["id"];

export function ConfiguracoesAssistente() {
  const [secao, setSecao] = useState<SecaoId>("configuracao");
  return (
    <div className="grid gap-4">
      <Alerta tom="info">
        <span className="inline-flex flex-wrap items-center gap-x-1.5">
          <Users size={14} className="inline" /> Quem pode usar o DNA AI é definido na aba <Link to="/configuracoes" className="font-semibold underline">Acessos</Link>, marcando a página “DNA AI” de cada pessoa. O administrador sempre tem acesso.
        </span>
      </Alerta>
      <FiltroChips rotulo="Área do Assistente IA" opcoes={SECOES.map((s) => ({ id: s.id, rotulo: s.rotulo }))} valor={secao} onChange={setSecao} />
      {secao === "configuracao" ? <Configuracao /> : secao === "integracoes" ? <Integracoes /> : secao === "crm" ? <VinculoCrm /> : secao === "consumo" ? <ConsumoMes /> : <StatusAssistente />}
    </div>
  );
}

// ------------------------------------------------------------------ pequenos blocos

function Secao({ titulo, texto, children, acoes }: { titulo: string; texto?: ReactNode; children: ReactNode; acoes?: ReactNode }) {
  return (
    <section className="grid gap-3 border-t border-slate-100 pt-4 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-navy-900">{titulo}</h3>
          {texto ? <p className="text-xs text-slate-500">{texto}</p> : null}
        </div>
        {acoes}
      </div>
      {children}
    </section>
  );
}

function Indicador({ titulo, valor, dica }: { titulo: string; valor: ReactNode; dica?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <dt className="text-xs font-semibold text-slate-500">{titulo}</dt>
      <dd className="mt-0.5 text-xl font-extrabold tabular-nums text-navy-900">{valor}</dd>
      {dica ? <p className="text-[11px] text-slate-400">{dica}</p> : null}
    </div>
  );
}

function Caixa({ rotulo, dica, checked, onChange }: { rotulo: string; dica?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-2.5 text-sm text-slate-700">
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-cyan-700" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="font-medium">{rotulo}</span>
        {dica ? <span className="block text-xs text-slate-500">{dica}</span> : null}
      </span>
    </label>
  );
}

function Carregando() {
  return <div className="grid gap-3"><Skeleton className="h-20" /><Skeleton className="h-64" /></div>;
}

// ------------------------------------------------------------------ configuração

// Faixas iguais às do configSchema do backend (backend/src/assistente/config.ts); sem "decimal" = número inteiro.
const NUMEROS: Array<{ campo: CampoNumero; rotulo: string; dica: string; min: number; max: number; decimal?: boolean }> = [
  { campo: "max_tokens_saida", rotulo: "Máximo de tokens por resposta", dica: "Tamanho máximo de cada resposta (256 a 32.000).", min: 256, max: 32_000 },
  { campo: "max_chamadas_ferramentas", rotulo: "Máximo de consultas por resposta", dica: "Chamadas de ferramentas (vagas, candidatos, base de conhecimento) numa resposta (0 a 30).", min: 0, max: 30 },
  { campo: "mensagens_por_dia", rotulo: "Mensagens por dia (por pessoa)", dica: "Limite diário de cada colaborador.", min: 1, max: 10_000 },
  { campo: "mensagens_por_minuto", rotulo: "Mensagens por minuto (por pessoa)", dica: "Evita envio em rajada (1 a 120).", min: 1, max: 120 },
  { campo: "contexto_max_mensagens", rotulo: "Mensagens de contexto", dica: "Quantas mensagens anteriores da conversa vão junto com a pergunta (2 a 100).", min: 2, max: 100 },
  { campo: "retencao_dias", rotulo: "Retenção (dias)", dica: "Conversas sem atividade há mais tempo são apagadas (30 a 3.650).", min: 30, max: 3650 },
  { campo: "orcamento_mensal_usd", rotulo: "Orçamento mensal (US$)", dica: "Ao atingir, o assistente para de responder até o mês virar. 0 = sem limite.", min: 0, max: 1_000_000, decimal: true },
  { campo: "preco_entrada_1m_usd", rotulo: "Preço de entrada por 1M tokens (US$)", dica: "Usado para estimar o custo. Confira a tabela da OpenAI.", min: 0, max: 1000, decimal: true },
  { campo: "preco_saida_1m_usd", rotulo: "Preço de saída por 1M tokens (US$)", dica: "Usado para estimar o custo.", min: 0, max: 1000, decimal: true },
];

function Configuracao() {
  const config = useQuery({ queryKey: [CHAVE, "config"], queryFn: () => api<Config>(BASE) });
  const [aviso, setAviso] = useState("");
  if (config.isLoading) return <Carregando />;
  if (!config.data) return <Alerta>Não foi possível carregar a configuração do assistente. {erroDe(config.error)}</Alerta>;
  // O formulário remonta quando a configuração recarrega (ex.: depois de salvar); o aviso fica aqui para não sumir.
  return <FormConfig key={JSON.stringify(config.data.data)} inicial={config.data.data} aviso={aviso} setAviso={setAviso} />;
}

function FormConfig({ inicial, aviso, setAviso }: { inicial: Config; aviso: string; setAviso: (texto: string) => void }) {
  const client = useQueryClient();
  const [ativo, setAtivo] = useState(inicial.ativo);
  const [modelo, setModelo] = useState(inicial.modelo ?? "");
  const [instrucoes, setInstrucoes] = useState(inicial.instrucoes ?? "");
  const [numeros, setNumeros] = useState<Record<CampoNumero, string>>(() =>
    Object.fromEntries(NUMEROS.map(({ campo }) => [campo, inicial[campo] == null ? "" : String(inicial[campo])])) as Record<CampoNumero, string>);
  const [erroLocal, setErroLocal] = useState("");

  const salvar = useMutation({
    mutationFn: (corpo: Config) => api<Config>(BASE, { method: "PUT", body: JSON.stringify(corpo) }),
    onSuccess: () => {
      setAviso("Configuração salva. Vale a partir da próxima mensagem.");
      void client.invalidateQueries({ queryKey: [CHAVE, "config"] });
      void client.invalidateQueries({ queryKey: [CHAVE, "status"] });
      void client.invalidateQueries({ queryKey: ["assistente", "estado"] });
    },
  });

  function enviar(e: FormEvent) {
    e.preventDefault();
    setAviso("");
    setErroLocal("");
    const convertidos = {} as Record<CampoNumero, number>;
    for (const { campo, rotulo, min, max, decimal } of NUMEROS) {
      const v = Number(numeros[campo].replace(",", "."));
      if (numeros[campo].trim() === "" || !Number.isFinite(v) || v < min || v > max || (!decimal && !Number.isInteger(v))) {
        setErroLocal(`Confira o campo “${rotulo}”: ${decimal ? "número" : "número inteiro"} de ${min.toLocaleString("pt-BR")} a ${max.toLocaleString("pt-BR")}.`);
        return;
      }
      convertidos[campo] = v;
    }
    if (instrucoes.trim().length < 20) { setErroLocal("As instruções institucionais precisam ter pelo menos 20 caracteres."); return; }
    salvar.mutate({ ativo, modelo: modelo.trim(), instrucoes, ...convertidos });
  }

  return (
    <Card>
      <form className="grid gap-5" onSubmit={enviar}>
        <Secao titulo="Funcionamento" texto="Desligar aqui pausa o assistente para todos sem precisar de deploy. A chave geral DNA_AI_ENABLED (no servidor) também precisa estar ligada.">
          <Caixa rotulo="Assistente ativo" dica="Com a caixa desmarcada, a página DNA AI mostra que o assistente está pausado." checked={ativo} onChange={setAtivo} />
          <Field label="Modelo da OpenAI">
            <Input value={modelo} onChange={(e) => setModelo(e.target.value)} placeholder={inicial.modelo_padrao || "gpt-5-mini"} maxLength={80} pattern="[A-Za-z0-9._:\-]*" title="Letras, números, ponto, dois-pontos, _ e -" className="max-w-sm font-mono" />
            <span className="text-xs text-slate-500">Vazio = modelo padrão do servidor{inicial.modelo_padrao ? ` (${inicial.modelo_padrao})` : ""}.</span>
          </Field>
        </Secao>
        <Secao titulo="Instruções institucionais" texto="Como o assistente deve se comportar: tom, regras da DNA Work, o que não pode fazer. Não coloque senhas, tokens nem dados pessoais aqui.">
          <Textarea value={instrucoes} onChange={(e) => setInstrucoes(e.target.value)} className="min-h-72 font-mono text-[13px]" maxLength={20000} placeholder="Você é o DNA AI, assistente interno da DNA Work…" />
          <p className="text-right text-[11px] tabular-nums text-slate-400">{instrucoes.length.toLocaleString("pt-BR")} / 20.000</p>
        </Secao>
        <Secao titulo="Limites, custos e retenção" texto="Valores por colaborador, salvo o orçamento, que é do ambiente inteiro.">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {NUMEROS.map(({ campo, rotulo, dica, min, max, decimal }) => (
              <label key={campo} className="grid content-start gap-1.5">
                <span className="text-sm font-medium text-slate-700">{rotulo}</span>
                <Input type="number" inputMode={decimal ? "decimal" : "numeric"} step={decimal ? "any" : "1"} min={min} max={max} value={numeros[campo]} onChange={(e) => setNumeros({ ...numeros, [campo]: e.target.value })} className="tabular-nums" />
                <span className="text-[11px] text-slate-400">{dica}</span>
              </label>
            ))}
          </div>
        </Secao>
        {erroLocal || erroDe(salvar.error) ? <Alerta>{erroLocal || erroDe(salvar.error)}</Alerta> : null}
        {aviso ? <Alerta tom="info">{aviso}</Alerta> : null}
        <div className="flex flex-wrap items-center justify-end gap-3">
          {inicial.atualizado_em ? <span className="text-xs text-slate-400">Última alteração: {quando(inicial.atualizado_em)}</span> : null}
          <Button type="submit" disabled={salvar.isPending}><Save size={16} /> {salvar.isPending ? "Salvando…" : "Salvar configuração"}</Button>
        </div>
      </form>
    </Card>
  );
}

// ------------------------------------------------------------------ integrações

const ROTULO_AUT: Record<Autenticacao, string> = {
  token_usuario: "Token do próprio colaborador",
  nenhuma: "Sem autenticação",
  ambiente: "Variável de ambiente do worker",
};

function Integracoes() {
  const client = useQueryClient();
  const [confirmar, modalConfirmacao] = useConfirmacao();
  const lista = useQuery({
    queryKey: [CHAVE, "integracoes"],
    queryFn: async () => {
      const r = await api<Integracao[] | { itens: Integracao[] }>(`${BASE}/integracoes`);
      return Array.isArray(r.data) ? r.data : r.data.itens ?? [];
    },
  });
  const [editando, setEditando] = useState<Integracao | "nova" | null>(null);
  const [aviso, setAviso] = useState("");
  const apagar = useMutation({
    mutationFn: (id: string) => api<{ ok: true }>(`${BASE}/integracoes/${id}`, { method: "DELETE" }),
    onSuccess: async () => { setAviso("Integração removida."); setEditando(null); await client.invalidateQueries({ queryKey: [CHAVE] }); },
  });
  const itens = lista.data ?? [];

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      {modalConfirmacao}
      <Card className="overflow-hidden p-0">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
          <p className="text-xs font-semibold text-slate-500">Integrações usadas pelo assistente</p>
          <Button type="button" variant="secondary" className="h-8 px-2.5" onClick={() => { setAviso(""); setEditando("nova"); }}><Plus size={14} /> Nova</Button>
        </div>
        {lista.isLoading ? <div className="grid gap-2 p-3"><Skeleton className="h-16" /><Skeleton className="h-16" /></div> : null}
        {lista.isError ? <div className="p-3"><Alerta>Não foi possível carregar as integrações. {erroDe(lista.error)}</Alerta></div> : null}
        {aviso ? <div className="p-3"><Alerta tom="info">{aviso}</Alerta></div> : null}
        {erroDe(apagar.error) ? <div className="p-3"><Alerta>{erroDe(apagar.error)}</Alerta></div> : null}
        <ul>
          {itens.map((i) => (
            <li key={i.id} className={cn("flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3 last:border-b-0", editando !== "nova" && editando?.id === i.id ? "bg-cyan-50" : "")}>
              <div className="grid min-w-0 gap-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-navy-900">{i.nome}</span>
                  {i.ativa ? <Badge value="ativa">Ativa</Badge> : <Badge value="encerrada">Desativada</Badge>}
                  <Badge>{i.tipo === "interno" ? "Interno" : "MCP remoto"}</Badge>
                </span>
                <span className="truncate font-mono text-xs text-slate-500">{i.prefixo}__… · {i.tipo === "interno" ? i.slug_interno || "—" : i.url || "—"}</span>
                <span className="text-xs text-slate-500">{ROTULO_AUT[i.autenticacao] ?? i.autenticacao}{i.autenticacao === "ambiente" && i.variavel_ambiente ? `: ${i.variavel_ambiente}` : ""}</span>
                {i.ultimo_erro ? <span className="text-xs text-rose-700">Último erro ({quando(i.ultimo_erro_em)}): {i.ultimo_erro}</span> : null}
              </div>
              <span className="flex shrink-0 gap-1">
                <Button type="button" variant="ghost" className="h-8 px-2" aria-label={`Editar ${i.nome}`} title="Editar" onClick={() => { setAviso(""); setEditando(i); }}><Pencil size={14} /></Button>
                <Button type="button" variant="ghost" className="h-8 px-2 text-rose-600" aria-label={`Remover ${i.nome}`} title="Remover" disabled={apagar.isPending}
                  onClick={async () => { if (await confirmar({ titulo: "Remover integração?", mensagem: `“${i.nome}”: o assistente deixa de usar as ferramentas dela na próxima mensagem.`, confirmar: "Remover" })) apagar.mutate(i.id); }}><Trash2 size={14} /></Button>
              </span>
            </li>
          ))}
        </ul>
        {!lista.isLoading && !lista.isError && !itens.length ? <p className="px-4 py-6 text-sm text-slate-500">Nenhuma integração. Sem integração o assistente só conversa, sem consultar o sistema.</p> : null}
      </Card>
      {editando ? (
        <FormIntegracao
          key={editando === "nova" ? "nova" : editando.id}
          inicial={editando === "nova" ? null : editando}
          onCancel={() => setEditando(null)}
          onSalva={async (msg) => { setAviso(msg); setEditando(null); await client.invalidateQueries({ queryKey: [CHAVE] }); }}
        />
      ) : <Empty title="Nenhuma integração escolhida" text="Edite uma integração da lista ou crie uma nova. A integração interna usa o gateway MCP do DNA Work com o token do próprio colaborador, então ele só vê o que já pode ver no ChatGPT." />}
    </div>
  );
}

function FormIntegracao({ inicial, onCancel, onSalva }: { inicial: Integracao | null; onCancel: () => void; onSalva: (mensagem: string) => void }) {
  const [f, setF] = useState({
    nome: inicial?.nome ?? "",
    tipo: inicial?.tipo ?? "interno",
    slug_interno: inicial?.slug_interno ?? "",
    url: inicial?.url ?? "",
    autenticacao: inicial?.autenticacao ?? "token_usuario",
    variavel_ambiente: inicial?.variavel_ambiente ?? "DNA_AI_MCP_",
    prefixo: inicial?.prefixo ?? "",
    ativa: inicial?.ativa ?? false,
  });
  const salvar = useMutation({
    mutationFn: () => {
      const corpo = {
        nome: f.nome.trim(),
        tipo: f.tipo,
        ...(f.tipo === "interno" ? { slug_interno: f.slug_interno.trim() } : { url: f.url.trim() }),
        autenticacao: f.autenticacao,
        ...(f.autenticacao === "ambiente" ? { variavel_ambiente: f.variavel_ambiente.trim() } : {}),
        prefixo: f.prefixo.trim(),
        ativa: f.ativa,
      };
      return inicial
        ? api<Integracao>(`${BASE}/integracoes/${inicial.id}`, { method: "PATCH", body: JSON.stringify(corpo) })
        : api<Integracao>(`${BASE}/integracoes`, { method: "POST", body: JSON.stringify(corpo) });
    },
    onSuccess: () => onSalva(inicial ? "Integração salva." : "Integração criada."),
  });
  return (
    <Card className="grid gap-4">
      <div>
        <h2 className="text-lg font-bold text-navy-900">{inicial ? `Editar “${inicial.nome}”` : "Nova integração"}</h2>
        <p className="text-sm text-slate-500">Ferramentas de um servidor MCP que o assistente pode chamar. Nenhum token é mostrado ou guardado nesta tela.</p>
      </div>
      <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); salvar.mutate(); }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nome"><Input required minLength={2} maxLength={80} value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} placeholder="DNA Work (interno)" /></Field>
          <Field label="Prefixo das ferramentas">
            <Input required value={f.prefixo} onChange={(e) => setF({ ...f, prefixo: e.target.value.toLowerCase() })} pattern="[a-z][a-z0-9]{1,15}" title="Letras minúsculas e números (2 a 16), começando por letra" placeholder="dna" className="font-mono" />
          </Field>
        </div>
        <p className="-mt-2 text-xs text-slate-500">O prefixo entra no nome de cada função, por exemplo <code className="font-mono">{f.prefixo || "dna"}__buscar_vagas</code>.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <CampoFiltro rotulo="Tipo">
            <Select value={f.tipo} onChange={(e) => {
              const tipo = e.target.value as Integracao["tipo"];
              // A interna sempre usa o token do próprio colaborador; a remota nunca.
              setF({ ...f, tipo, autenticacao: tipo === "interno" ? "token_usuario" : f.autenticacao === "token_usuario" ? "ambiente" : f.autenticacao });
            }}>
              <option value="interno">Interno (gateway MCP do DNA Work)</option>
              <option value="mcp_remoto">MCP remoto (ex.: Bwipo)</option>
            </Select>
          </CampoFiltro>
          {f.tipo === "interno" ? (
            <Field label="Integração MCP interna (slug)">
              <Input required value={f.slug_interno} onChange={(e) => setF({ ...f, slug_interno: e.target.value.toLowerCase() })} placeholder="mcpinterno" pattern="[a-z0-9][a-z0-9\-]{0,58}[a-z0-9]" title="Letras minúsculas, números e hífens (2 a 60)" className="font-mono" />
            </Field>
          ) : (
            <Field label="URL do servidor MCP">
              <Input required type="url" pattern="https://.+" title="Use a URL https do servidor MCP" maxLength={500} value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://…/mcp" className="font-mono" />
            </Field>
          )}
        </div>
        {f.tipo === "interno" ? <p className="-mt-2 text-xs text-slate-500">É o slug de uma integração da aba “Integrações MCP”; as ferramentas e permissões de cada colaborador são as de lá.</p> : null}
        <CampoFiltro rotulo="Autenticação">
          <Select value={f.autenticacao} disabled={f.tipo === "interno"} onChange={(e) => setF({ ...f, autenticacao: e.target.value as Autenticacao })}>
            {f.tipo === "interno" ? <option value="token_usuario">{ROTULO_AUT.token_usuario} (emitido pelo DNA Work a cada mensagem)</option> : (
              <>
                <option value="ambiente">{ROTULO_AUT.ambiente}</option>
                <option value="nenhuma">{ROTULO_AUT.nenhuma}</option>
              </>
            )}
          </Select>
        </CampoFiltro>
        {f.autenticacao === "ambiente" ? (
          <Field label="Nome da variável">
            <Input required value={f.variavel_ambiente} onChange={(e) => setF({ ...f, variavel_ambiente: e.target.value.toUpperCase() })} pattern="DNA_AI_MCP_[A-Z0-9_]{1,60}" title="Começa com DNA_AI_MCP_ e só tem letras maiúsculas, números e _" placeholder="DNA_AI_MCP_BWIPO_TOKEN" className="font-mono" />
            <span className="text-xs text-slate-500">O token de verdade fica no ambiente do serviço <strong>dna-ai-worker</strong> (EasyPanel), numa variável que começa com <code className="font-mono">DNA_AI_MCP_</code>. Aqui vai só o nome dela.</span>
          </Field>
        ) : null}
        <Caixa rotulo="Integração ativa" dica="Desativada, o assistente não vê as ferramentas dela." checked={f.ativa} onChange={(v) => setF({ ...f, ativa: v })} />
        {erroDe(salvar.error) ? <Alerta>{erroDe(salvar.error)}</Alerta> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>Cancelar</Button>
          <Button type="submit" disabled={salvar.isPending}>{salvar.isPending ? "Salvando…" : inicial ? "Salvar integração" : "Criar integração"}</Button>
        </div>
      </form>
    </Card>
  );
}

// ------------------------------------------------------------------ consumo

function ConsumoMes() {
  const [mes, setMes] = useState(mesAtual);
  const consumo = useQuery({ queryKey: [CHAVE, "consumo", mes], queryFn: () => api<Consumo>(`${BASE}/consumo?mes=${encodeURIComponent(mes)}`), enabled: /^\d{4}-\d{2}$/.test(mes) });
  const d = consumo.data?.data;
  const t = d?.totais ?? {};
  const limite = d?.orcamento?.limite_usd ?? 0;
  const usado = d?.orcamento?.usado_usd ?? custo(t) ?? 0;
  const pct = limite > 0 ? (usado / limite) * 100 : 0;
  const pessoas = d?.por_usuario ?? d?.por_colaborador ?? [];
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <CampoFiltro rotulo="Mês" className="w-48">
          <Input type="month" value={mes} max={mesAtual()} onChange={(e) => setMes(e.target.value)} />
        </CampoFiltro>
        <Button type="button" variant="secondary" onClick={() => void consumo.refetch()} disabled={consumo.isFetching}><RefreshCw size={14} className={consumo.isFetching ? "animate-spin" : ""} /> Atualizar</Button>
      </div>
      {consumo.isLoading ? <Carregando /> : null}
      {consumo.isError ? <Alerta>Não foi possível carregar o consumo. {erroDe(consumo.error)}</Alerta> : null}
      {d ? (
        <>
          <Card className="grid gap-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-bold text-navy-900">Orçamento do mês</h3>
              <p className="text-sm tabular-nums text-slate-600"><strong className="text-navy-900">{dolar(usado)}</strong> de {limite > 0 ? dolar(limite) : "sem limite"}{limite > 0 ? ` (${pct.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%)` : ""}</p>
            </div>
            {limite > 0 ? (
              <div className="h-2.5 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label="Orçamento usado">
                <div className={cn("h-full rounded-full", pct >= 100 ? "bg-rose-600" : pct >= 80 ? "bg-amber-500" : "bg-cyan-600")} style={{ width: `${Math.min(100, pct)}%` }} />
              </div>
            ) : null}
            <p className="text-[11px] text-slate-400">Custo estimado pelos preços por 1M tokens da configuração; a fatura da OpenAI é a referência final.</p>
            {d.custo_estimado ? <Alerta tom="aviso">{d.custo_estimado}</Alerta> : null}
          </Card>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Indicador titulo="Conversas" valor={inteiro(t.conversas)} />
            <Indicador titulo="Mensagens" valor={inteiro(t.mensagens)} />
            <Indicador titulo="Tokens de entrada" valor={inteiro(t.tokens_entrada)} />
            <Indicador titulo="Tokens de saída" valor={inteiro(t.tokens_saida)} />
            <Indicador titulo="Custo estimado" valor={dolar(custo(t))} />
            <Indicador titulo="Consultas a ferramentas" valor={inteiro(t.chamadas_ferramentas)} dica={t.chamadas_com_erro ? `${inteiro(t.chamadas_com_erro)} com erro` : undefined} />
            <Indicador titulo="Erros" valor={inteiro(t.erros)} />
          </dl>
          <Card className="overflow-hidden p-0">
            <p className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-500">Por colaborador</p>
            {pessoas.length ? (
              <div className="overflow-x-auto">
                <table className="data-table">
                  <thead>
                    <tr><th>Colaborador</th><th className="text-right">Conversas</th><th className="text-right">Mensagens</th><th className="text-right">Tokens entrada</th><th className="text-right">Tokens saída</th><th className="text-right">Consultas</th><th className="text-right">Custo</th></tr>
                  </thead>
                  <tbody>
                    {pessoas.map((p, i) => (
                      <tr key={p.usuario_id ?? p.id ?? i}>
                        <td><span className="font-semibold text-navy-900">{p.nome || "—"}</span>{p.email ? <span className="block text-xs text-slate-500">{p.email}</span> : null}</td>
                        <td className="text-right tabular-nums">{inteiro(p.conversas)}</td>
                        <td className="text-right tabular-nums">{inteiro(p.mensagens)}</td>
                        <td className="text-right tabular-nums">{inteiro(p.tokens_entrada)}</td>
                        <td className="text-right tabular-nums">{inteiro(p.tokens_saida)}</td>
                        <td className="text-right tabular-nums">{inteiro(p.chamadas_ferramentas)}</td>
                        <td className="text-right tabular-nums">{dolar(custo(p))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="px-4 py-6 text-sm text-slate-500">Ninguém usou o assistente neste mês.</p>}
          </Card>
        </>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ status

function Ponto({ ok, children }: { ok: boolean | undefined; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-slate-700">
      <span className={cn("h-2.5 w-2.5 rounded-full", ok === undefined ? "bg-slate-300" : ok ? "bg-emerald-500" : "bg-rose-500")} aria-hidden />
      {children}
    </span>
  );
}

function StatusAssistente() {
  const status = useQuery({ queryKey: [CHAVE, "status"], queryFn: () => api<Status>(`${BASE}/status`) });
  const s = status.data?.data;
  const flag = typeof s?.flag === "object" ? s.flag.DNA_AI_ENABLED : s?.flag;
  const ativoPainel = typeof s?.flag === "object" ? s.flag.ativo_no_painel : undefined;
  const w = s?.worker;
  const pronto = w?.ok ?? w?.pronto ?? w?.detalhe?.pronto;
  const erros: Array<ErroRecente & { origem: string }> = !s?.erros ? [] : Array.isArray(s.erros)
    ? s.erros.map((e) => ({ ...e, origem: e.ferramenta ? "Ferramenta" : "Resposta" }))
    : [...(s.erros.respostas ?? []).map((e) => ({ ...e, origem: "Resposta" })), ...(s.erros.ferramentas ?? []).map((e) => ({ ...e, origem: "Ferramenta" }))]
      .sort((a, b) => String(b.quando ?? b.criado_em ?? "").localeCompare(String(a.quando ?? a.criado_em ?? "")));
  return (
    <div className="grid gap-4">
      <div className="flex justify-end">
        <Button type="button" variant="secondary" onClick={() => void status.refetch()} disabled={status.isFetching}><RefreshCw size={14} className={status.isFetching ? "animate-spin" : ""} /> Verificar de novo</Button>
      </div>
      {status.isLoading ? <Carregando /> : null}
      {status.isError ? <Alerta>Não foi possível carregar o status. {erroDe(status.error)}</Alerta> : null}
      {s ? (
        <>
          <Card className="grid gap-4">
            <Secao titulo="Recurso" texto="A chave geral DNA_AI_ENABLED fica no ambiente do servidor; “Assistente ativo” é a caixa da Configuração.">
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                <Ponto ok={flag}>DNA_AI_ENABLED {flag === undefined ? "—" : flag ? "ligada" : "desligada"}</Ponto>
                {ativoPainel !== undefined ? <Ponto ok={ativoPainel}>Assistente {ativoPainel ? "ativo" : "pausado"} no painel</Ponto> : null}
                {s.mcp_interno_ligado !== undefined ? <Ponto ok={s.mcp_interno_ligado}>Gateway MCP interno {s.mcp_interno_ligado ? "ligado" : "desligado"}</Ponto> : null}
              </div>
            </Secao>
            <Secao titulo="Worker (dna-ai-worker)" texto="Resposta do /ready do serviço que conversa com a OpenAI e executa as ferramentas.">
              {w ? (
                <div className="flex flex-wrap gap-x-6 gap-y-2">
                  {w.configurado === false ? <Ponto ok={false}>DNA_AI_WORKER_URL / DNA_AI_WORKER_SECRET não configurados</Ponto> : null}
                  <Ponto ok={pronto}>{pronto ? "Pronto" : "Não está pronto"}</Ponto>
                  {w.detalhe?.openai !== undefined ? <Ponto ok={w.detalhe.openai}>OpenAI {w.detalhe.openai ? "configurada" : "não configurada"}</Ponto> : null}
                  {w.latencia_ms != null ? <span className="text-sm tabular-nums text-slate-500">Latência: {inteiro(w.latencia_ms)} ms</span> : null}
                  {w.detalhe?.ativos != null ? <span className="text-sm tabular-nums text-slate-500">Gerando agora: {w.detalhe.ativos}{w.detalhe.maxConcorrencia ? ` de ${w.detalhe.maxConcorrencia}` : ""}</span> : null}
                </div>
              ) : <p className="text-sm text-slate-500">Sem informação do worker.</p>}
              {w?.erro ? <Alerta tom="aviso">{w.erro}</Alerta> : null}
            </Secao>
          </Card>
          <Card className="overflow-hidden p-0">
            <p className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-500">Integrações</p>
            {s.integracoes?.length ? (
              <ul>
                {s.integracoes.map((i) => (
                  <li key={i.id} className="grid gap-1 border-b border-slate-100 px-4 py-3 last:border-b-0">
                    <span className="flex flex-wrap items-center gap-2">
                      <Ponto ok={i.ativa === false ? undefined : !i.ultimo_erro}>{i.nome}</Ponto>
                      {i.ativa === false ? <Badge value="encerrada">Desativada</Badge> : null}
                      {i.tipo ? <Badge>{i.tipo === "interno" ? "Interno" : "MCP remoto"}</Badge> : null}
                    </span>
                    {i.ultimo_erro ? <span className="text-xs text-rose-700">Último erro ({quando(i.ultimo_erro_em)}): {i.ultimo_erro}</span> : <span className="text-xs text-slate-400">Sem erro registrado.</span>}
                  </li>
                ))}
              </ul>
            ) : <p className="px-4 py-6 text-sm text-slate-500">Nenhuma integração configurada.</p>}
          </Card>
          <Card className="overflow-hidden p-0">
            <p className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-500">Erros recentes</p>
            {erros.length ? (
              <div className="overflow-x-auto">
                <table className="data-table">
                  <thead><tr><th>Quando</th><th>Origem</th><th>Código</th><th>Detalhe</th><th>Colaborador</th></tr></thead>
                  <tbody>
                    {erros.map((e, i) => (
                      <tr key={i}>
                        <td className="whitespace-nowrap tabular-nums">{quando(e.quando ?? e.criado_em)}</td>
                        <td>{e.origem}</td>
                        <td><code className="font-mono text-xs">{e.codigo ?? "—"}</code></td>
                        <td>{e.ferramenta ? <code className="font-mono text-xs">{e.ferramenta}</code> : e.mensagem ?? "—"}</td>
                        <td>{e.colaborador ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="px-4 py-6 text-sm text-slate-500">Nenhum erro recente.</p>}
          </Card>
        </>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ vínculo com o CRM

type VinculosCrm = {
  crm_disponivel: boolean;
  atendentes: Array<{ id: string; nome: string }>;
  usuarios: Array<{
    id: string; nome: string; email: string; ativo: boolean;
    vinculo: { crm_usuario_id: string; crm_nome: string | null; origem: "auto" | "manual" } | null;
    sugestao: { crm_usuario_id: string; crm_nome: string } | null;
    ambiguo: boolean;
  }>;
};

function VinculoCrm() {
  const client = useQueryClient();
  const vinculos = useQuery({ queryKey: [CHAVE, "crm-vinculos"], queryFn: () => api<VinculosCrm>(`${BASE}/crm-vinculos`) });
  const [aviso, setAviso] = useState("");
  const salvar = useMutation({
    mutationFn: (input: { id: string; crm_usuario_id: string | null }) =>
      api(`${BASE}/crm-vinculos/${input.id}`, { method: "PUT", body: JSON.stringify({ crm_usuario_id: input.crm_usuario_id }) }),
    onSuccess: async () => { setAviso("Vínculo salvo."); await client.invalidateQueries({ queryKey: [CHAVE, "crm-vinculos"] }); },
  });
  if (vinculos.isLoading) return <Carregando />;
  if (vinculos.error) return <Alerta>{vinculos.error instanceof ApiError ? vinculos.error.message : "Não foi possível carregar os vínculos."}</Alerta>;
  const dados = vinculos.data?.data;
  if (!dados) return null;
  return (
    <Secao
      titulo="Vínculo com o CRM"
      texto="As ferramentas de atendimento (crm_meus_atendimentos e crm_conversa_candidato) só mostram as conversas do atendente vinculado a cada colaborador. O vínculo é automático pelo nome quando há um único atendente correspondente; aqui você confirma ou corrige. Sem vínculo, o colaborador não vê conversas (o administrador vê todas)."
      acoes={<Button type="button" variant="secondary" onClick={() => void vinculos.refetch()}><RefreshCw size={16} /> Atualizar</Button>}
    >
      {!dados.crm_disponivel ? <Alerta>Não foi possível consultar o CRM agora (confira CRM_DNA_API_URL e CRM_DNA_API_TOKEN no servidor).</Alerta> : null}
      {aviso ? <Alerta tom="info">{aviso}</Alerta> : null}
      {salvar.error ? <Alerta>{salvar.error instanceof ApiError ? salvar.error.message : "Não foi possível salvar."}</Alerta> : null}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
              <th className="py-2 pr-3 font-semibold">Colaborador</th>
              <th className="py-2 pr-3 font-semibold">Atendente no CRM</th>
              <th className="py-2 font-semibold">Situação</th>
            </tr>
          </thead>
          <tbody>
            {dados.usuarios.map((u) => {
              const atual = u.vinculo?.crm_usuario_id ?? "";
              return (
                <tr key={u.id} className={cn("border-b border-slate-100 align-middle", !u.ativo && "opacity-60")}>
                  <td className="py-2 pr-3">
                    <div className="font-medium text-navy-900">{u.nome}</div>
                    <div className="text-xs text-slate-500">{u.email}</div>
                  </td>
                  <td className="py-2 pr-3">
                    <Select
                      aria-label={`Atendente do CRM de ${u.nome}`}
                      value={atual}
                      disabled={salvar.isPending || !dados.crm_disponivel}
                      onChange={(event) => { setAviso(""); salvar.mutate({ id: u.id, crm_usuario_id: event.target.value || null }); }}
                    >
                      <option value="">— sem vínculo —</option>
                      {dados.atendentes.map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
                    </Select>
                  </td>
                  <td className="py-2 text-xs">
                    {u.vinculo ? (
                      <Badge value={u.vinculo.origem === "manual" ? "ativa" : "estagio"}>{u.vinculo.origem === "manual" ? "Definido pelo administrador" : "Automático pelo nome"}</Badge>
                    ) : u.sugestao ? (
                      <span className="text-slate-600">Será vinculado a <b>{u.sugestao.crm_nome}</b> no primeiro uso</span>
                    ) : u.ambiguo ? (
                      <span className="text-amber-700">Nome ambíguo: escolha o atendente</span>
                    ) : (
                      <span className="text-slate-500">Sem correspondência no CRM</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Secao>
  );
}
