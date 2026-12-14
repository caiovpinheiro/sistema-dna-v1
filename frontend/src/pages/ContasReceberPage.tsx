import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Download, ExternalLink, FileText, ListChecks, Plus, RefreshCw, Search, Send, X } from "lucide-react";
import { useState } from "react";
import { useConfirmacao } from "@/components/confirmacao";
import { Alerta, CabecalhoPagina, CampoFiltro, ResumoResultados } from "@/components/pagina";
import { RelatorioEmpresaPainel } from "@/components/relatorio-empresa";
import { Badge, Button, Card, Empty, Field, Input, Select, Skeleton } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { dateBr, formatCnpj, money, textoPlano } from "@/lib/format";
import { BuscaOpcao, combinaBusca } from "@/components/busca-opcao";

type Nota = { id: string; tipo: string; valor: number; status: string; pdf_url: string | null };
type ItemNota = { tipo: string; codigo: string; iss: string; descricao: string; valor: string };
type SugestaoNota = { notas: Array<{ tipo: string; codigo: string; iss: number; descricao: string; valor: number }>; origem: "estagio" | "clt" | "misto" | "padrao" };
type Cobranca = {
  id: string;
  id_empresa: string;
  /** Grupo do interno (public.grupo); nulo se a empresa não está lá. */
  grupo_id?: string | null;
  grupo_nome?: string | null;
  empresa_razao: string | null;
  empresa_fantasia: string | null;
  empresa_cnpj: string | null;
  descricao: string;
  valor: number;
  vencimento: string;
  forma: string;
  situacao: string;
  url_pagamento: string | null;
  data_pagamento: string | null;
  envio: string | null;
  notas: Nota[];
  contestacao?: string | null;
};
type Empresa = { id_empresa: string; razao_social: string | null; nome_fantasia: string | null; cnpj: string | null };

/** Alguns nomes vêm do Lightsail com entidades HTML ("Freire &amp; Pinho"). */
function semEntidades(texto: string) {
  return texto.replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#0?39;|&apos;/gi, "'").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">");
}

/** "1.500,00", "1500,5" ou "1500.50" viram número. */
function valorEmNumero(texto: string) {
  const limpo = texto.replace(/[^\d.,]/g, "");
  return Number(limpo.includes(",") ? limpo.replace(/\./g, "").replace(",", ".") : limpo);
}

const situacaoLabel: Record<string, string> = { aberta: "A pagar", paga: "Paga", cancelada: "Cancelada" };

/** Situação da nota no Asaas, em português (agendada → enviada à prefeitura → emitida; ou erro/cancelada). */
const situacaoNota: Record<string, { texto: string; tom: string }> = {
  AUTHORIZED: { texto: "Nota emitida", tom: "ativa" },
  SYNCHRONIZED: { texto: "Nota na prefeitura", tom: "pausada" },
  SCHEDULED: { texto: "Nota agendada", tom: "pausada" },
  PROCESSING_CANCELLATION: { texto: "Nota cancelando", tom: "pausada" },
  CANCELED: { texto: "Nota cancelada", tom: "encerrada" },
  CANCELLED: { texto: "Nota cancelada", tom: "encerrada" },
  CANCELLATION_DENIED: { texto: "Cancelamento negado", tom: "recusado" },
  ERROR: { texto: "Nota com erro", tom: "recusado" },
};
/** Nota que vale: não deu erro nem foi cancelada. Cobrança paga sem nenhuma assim está sem nota fiscal. */
const notaValida = (nota: { status: string }) => !["ERROR", "CANCELED", "CANCELLED"].includes(nota.status);

function dataEnvio(valor: string) {
  const partes = valor.slice(0, 10).split(/[-/]/);
  return partes[0]?.length === 4 && partes[2] ? `${partes[2]}/${partes[1]}/${partes[0]}` : valor;
}

/**
 * Competência da cobrança: "Faturamento 10/2026", também com texto depois ("Faturamento 10/2026 - Brito Confiança").
 * Com "consolidado" na descrição, o relatório junta a matriz e as filiais cobradas por ela.
 */
function competencia(descricao: string) {
  const encontrado = descricao.match(/^Faturamento\s+(\d{1,2})\/(\d{4})(?!\d)/);
  if (!encontrado?.[1] || !encontrado[2]) return null;
  return { mes: String(Number(encontrado[1])), ano: encontrado[2], consolidado: /consolidad/i.test(descricao) };
}

/** Nome da empresa da cobrança, para ordenar e mostrar. */
function nomeDaCobranca(row: Pick<Cobranca, "empresa_fantasia" | "empresa_razao">) {
  return semEntidades(textoPlano(row.empresa_fantasia || row.empresa_razao || "")).trim();
}

/** Gera o PDF do relatório do grupo no servidor e devolve o arquivo (para a prévia e para baixar). */
async function pdfDoGrupo(titulo: string, cobrancas: Array<{ empresa: string; mes: string; ano: string; consolidado: boolean }>) {
  const response = await fetch("/api/v1/faturamento/relatorio/grupo", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ titulo, cobrancas }),
  });
  if (!response.ok) {
    const corpo = await response.json().catch(() => null) as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(response.status, corpo?.error?.code ?? "ERRO", corpo?.error?.message ?? "Não foi possível gerar o relatório do grupo.");
  }
  return response.blob();
}

/** Salva o arquivo já gerado com o nome dado. */
function salvarArquivo(url: string, arquivo: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = arquivo;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function monthStart() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
}

function monthEnd() {
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return last.toISOString().slice(0, 10);
}

export function ContasReceberPage() {
  const client = useQueryClient();
  const [confirmar, modalConfirmacao] = useConfirmacao();
  const [de, setDe] = useState(monthStart());
  const [ate, setAte] = useState(monthEnd());
  const [situacao, setSituacao] = useState("");
  const [busca, setBusca] = useState("");
  const [empresaId, setEmpresaId] = useState("");
  const [grupo, setGrupo] = useState("");
  // Muda ao limpar os filtros, para o campo de grupo apagar o texto digitado.
  const [campoGrupo, setCampoGrupo] = useState(0);
  // Relatório do grupo: título, o título da prévia já gerada (url do PDF) e o estado.
  const [relatorioGrupo, setRelatorioGrupo] = useState<{ titulo: string; tituloPrevia: string; url: string | null; gerando: boolean; erro: string } | null>(null);
  const [valor, setValor] = useState("");
  const [vencimento, setVencimento] = useState(monthEnd());
  const [descricao, setDescricao] = useState("");
  const [forma, setForma] = useState("UNDEFINED");
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [marcadas, setMarcadas] = useState<string[]>([]);
  const [progresso, setProgresso] = useState<{ feito: number; total: number; acao: string } | null>(null);
  const [pagamento, setPagamento] = useState<{ id: string; data: string } | null>(null);
  const [nota, setNota] = useState<{ id: string; origem: SugestaoNota["origem"] | "carregando"; itens: ItemNota[] } | null>(null);
  const [relatorio, setRelatorio] = useState<{ empresaId: string; mes: string; ano: string; consolidado: boolean } | null>(null);
  const [exibir, setExibir] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["cobrancas", de, ate, situacao],
    queryFn: () => api<Cobranca[]>(`/api/v1/asaas/cobrancas?de=${de}&ate=${ate}${situacao ? `&situacao=${situacao === "paga-sem-nota" ? "paga" : situacao}` : ""}`),
  });
  const empresas = useQuery({
    queryKey: ["empresas-asaas", busca],
    queryFn: () => api<Empresa[]>(`/api/v1/empresas?q=${encodeURIComponent(busca)}&pageSize=8`),
    enabled: busca.trim().length >= 2,
  });
  // A busca de empresa também filtra a tabela: escolhida, só ela; digitando, as que batem com o nome ou o CNPJ.
  const termo = semEntidades(busca).trim().toLowerCase();
  const termoCnpj = busca.replace(/\D/g, "");
  // Grupos que aparecem nas cobranças do período, para o filtro.
  const grupos = [...new Map((query.data?.data ?? []).filter((row) => row.grupo_id).map((row) => [row.grupo_id!, textoPlano(row.grupo_nome || "Grupo sem nome")])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));
  // Pesquisa inteligente do grupo: acha pelo nome do grupo ou de qualquer empresa dele (palavras em qualquer ordem, sem acento).
  const opcoesGrupo = grupos.map(([id, nome]) => {
    const empresas = [...new Set((query.data?.data ?? []).filter((row) => row.grupo_id === id).map(nomeDaCobranca))].sort((a, b) => a.localeCompare(b, "pt-BR"));
    return { id, label: nome, detalhe: `${empresas.length} ${empresas.length === 1 ? "empresa" : "empresas"}: ${empresas.join(" · ")}` };
  });
  const rows = (query.data?.data ?? []).filter((row) => {
    if (situacao === "paga-sem-nota" && row.notas.some(notaValida)) return false;
    if (grupo && row.grupo_id !== grupo) return false;
    if (empresaId) return row.id_empresa === empresaId;
    if (termo.length < 2) return true;
    const nomes = semEntidades(`${row.empresa_fantasia ?? ""} ${row.empresa_razao ?? ""}`);
    return combinaBusca(nomes, termo) || (termoCnpj.length >= 3 && (row.empresa_cnpj ?? "").replace(/\D/g, "").includes(termoCnpj));
  });
  const soma = (lista: Cobranca[]) => lista.reduce((sum, row) => sum + Number(row.valor || 0), 0);
  const pagas = rows.filter((row) => row.situacao === "paga");
  const abertas = rows.filter((row) => row.situacao === "aberta");
  const naoCanceladas = rows.filter((row) => row.situacao !== "cancelada");
  const total = soma(abertas);
  const recebido = soma(pagas);
  const visiveis = rows.map((row) => row.id);
  const marcadasVisiveis = marcadas.filter((id) => visiveis.includes(id));
  const selecionadas = rows.filter((row) => marcadasVisiveis.includes(row.id));
  const todasMarcadas = rows.length > 0 && marcadasVisiveis.length === rows.length;
  // Quem cada ação em lote alcança entre as selecionadas.
  const paraRelatorio = selecionadas.filter((row) => row.situacao === "aberta" && !row.envio);
  const paraNota = selecionadas.filter((row) => row.situacao !== "cancelada" && !row.notas.some(notaValida));
  // Pagas sem nota fiscal válida e notas com erro: a nota é manual, então a tela aponta o que falta emitir.
  const pagasSemNota = pagas.filter((row) => !row.notas.some(notaValida));
  const notasComErro = rows.filter((row) => row.situacao !== "cancelada" && row.notas.some((nota) => nota.status === "ERROR") && !row.notas.some(notaValida));
  const paraVerificar = selecionadas.filter((row) => row.situacao !== "cancelada");
  // Relatório do grupo: as selecionadas com competência ("Faturamento M/AAAA"), também as canceladas (o relatório não depende do
  // boleto), uma seção por filial e competência, em ordem de CNPJ (matriz, filial 0002, 0003…).
  const paraGrupo = [...new Map(selecionadas
    .filter((row) => competencia(row.descricao))
    .map((row) => { const c = competencia(row.descricao)!; return [`${row.id_empresa}|${c.mes}|${c.ano}|${c.consolidado}`, row] as const; })).values()]
    .sort((a, b) => (a.empresa_cnpj ?? "").replace(/\D/g, "").localeCompare((b.empresa_cnpj ?? "").replace(/\D/g, "")) || nomeDaCobranca(a).localeCompare(nomeDaCobranca(b), "pt-BR", { numeric: true }));
  const cobrancasDoGrupo = () => paraGrupo.map((row) => { const c = competencia(row.descricao)!; return { empresa: row.id_empresa, mes: c.mes, ano: c.ano, consolidado: c.consolidado }; });
  async function previaGrupo(titulo: string, anterior: string | null) {
    setRelatorioGrupo({ titulo, tituloPrevia: "", url: anterior, gerando: true, erro: "" });
    try {
      const url = URL.createObjectURL(await pdfDoGrupo(titulo, cobrancasDoGrupo()));
      if (anterior) URL.revokeObjectURL(anterior);
      setRelatorioGrupo({ titulo, tituloPrevia: titulo, url, gerando: false, erro: "" });
    } catch (error) {
      setRelatorioGrupo({ titulo, tituloPrevia: "", url: anterior, gerando: false, erro: error instanceof ApiError ? error.message : "Não foi possível gerar o relatório do grupo." });
    }
  }
  function abrirRelatorioGrupo() {
    const competencias = [...new Set(paraGrupo.map((row) => { const c = competencia(row.descricao)!; return `${c.mes.padStart(2, "0")}/${c.ano}`; }))];
    const nomesGrupo = [...new Set(paraGrupo.map((row) => textoPlano(row.grupo_nome || "")).filter(Boolean))];
    const nome = (grupo ? grupos.find(([id]) => id === grupo)?.[1] : null) ?? (nomesGrupo.length === 1 ? nomesGrupo[0] : nomeDaCobranca(paraGrupo[0]!));
    void previaGrupo(`Relatório de faturamento ${competencias.join(", ")} – ${nome}`, null);
  }
  function fecharRelatorioGrupo() {
    if (relatorioGrupo?.url) URL.revokeObjectURL(relatorioGrupo.url);
    setRelatorioGrupo(null);
  }
  function baixarRelatorioGrupo() {
    if (!relatorioGrupo?.url) return;
    const competencias = [...new Set(cobrancasDoGrupo().map((c) => `${c.mes.padStart(2, "0")}-${c.ano}`))];
    const nomeArquivo = relatorioGrupo.tituloPrevia.replace(/^Relatório de faturamento\s*[\d/, ]*[–-]\s*/i, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "") || "Grupo";
    salvarArquivo(relatorioGrupo.url, `Relatorio_Faturamento_${competencias.join("_")}_${nomeArquivo}.pdf`);
  }

  function falha(error: unknown) {
    setErro(error instanceof ApiError ? error.message : "Não foi possível concluir a operação.");
  }
  async function atualizar() {
    await client.invalidateQueries({ queryKey: ["cobrancas"] });
  }
  const criar = useMutation({
    mutationFn: () => {
      const numero = valorEmNumero(valor);
      if (!(numero > 0)) throw new ApiError(400, "VALOR_INVALIDO", "Informe o valor da cobrança.");
      return api<{ emailEnviado?: boolean }>("/api/v1/asaas/cobrancas", {
        method: "POST",
        body: JSON.stringify({ id_empresa: empresaId, valor: numero, vencimento, descricao, forma }),
      });
    },
    onSuccess: async (resultado) => {
      setValor("");
      setDescricao("");
      setErro(resultado.data.emailEnviado === false ? "Cobrança gerada, mas o e-mail da fatura não foi enviado." : "");
      await atualizar();
    },
    onError: falha,
  });
  const sincronizar = useMutation({ mutationFn: (id: string) => api(`/api/v1/asaas/cobrancas/${id}/sincronizar`, { method: "POST" }), onSuccess: atualizar, onError: falha });
  const receber = useMutation({
    mutationFn: () => api(`/api/v1/asaas/cobrancas/${pagamento?.id}/receber`, { method: "POST", body: JSON.stringify({ data: pagamento?.data }) }),
    onSuccess: async () => { setPagamento(null); await atualizar(); },
    onError: falha,
  });
  const excluir = useMutation({ mutationFn: (id: string) => api(`/api/v1/asaas/cobrancas/${id}`, { method: "DELETE" }), onSuccess: atualizar, onError: falha });
  async function abrirNota(row: Cobranca) {
    setErro("");
    setNota({ id: row.id, origem: "carregando", itens: [] });
    try {
      const resposta = await api<SugestaoNota>(`/api/v1/asaas/cobrancas/${row.id}/nota`);
      setNota({
        id: row.id,
        origem: resposta.data.origem,
        itens: resposta.data.notas.map((item) => ({
          tipo: item.tipo,
          codigo: item.codigo,
          iss: String(item.iss),
          descricao: item.descricao,
          valor: String(item.valor),
        })),
      });
    } catch (error) {
      setNota({
        id: row.id,
        origem: "padrao",
        itens: [{ tipo: "Recorrente", codigo: "03158", iss: "5", descricao: "Administração de estagiários", valor: String(row.valor) }],
      });
      falha(error);
    }
  }
  const emitirAgora = useMutation({
    mutationFn: (id: string) => api<{ emitidas: number; motivo: string | null }>(`/api/v1/asaas/cobrancas/${id}/nota/automatica`, { method: "POST" }),
    onSuccess: async (resposta) => {
      setAviso(resposta.data.emitidas ? `${resposta.data.emitidas} nota(s) emitida(s).` : resposta.data.motivo ?? "Nenhuma nota emitida.");
      await atualizar();
    },
    onError: falha,
  });
  const baixarNota = useMutation({
    mutationFn: (id: string) => api<{ pdf_url: string }>(`/api/v1/asaas/notas/${id}/pdf`, { method: "POST" }),
    onSuccess: atualizar,
    onError: falha,
  });
  const emitir = useMutation({
    mutationFn: async () => {
      if (!nota) return;
      const restantes = [...nota.itens];
      try {
        while (restantes.length > 0) {
          const item = restantes[0];
          if (!item) break;
          await api(`/api/v1/asaas/cobrancas/${nota.id}/nota`, {
            method: "POST",
            body: JSON.stringify({
              tipo: item.tipo,
              valor: Number(item.valor.replace(",", ".")),
              codigo_servico: item.codigo,
              iss: Number(item.iss.replace(",", ".")),
              descricao: item.descricao,
            }),
          });
          restantes.shift();
        }
      } catch (error) {
        if (restantes.length !== nota.itens.length) {
          setNota({ ...nota, itens: restantes });
          await atualizar();
        }
        throw error;
      }
    },
    onSuccess: async () => { setNota(null); await atualizar(); },
    onError: falha,
  });

  async function enviarPendentes(ids: string[]) {
    const escolhidas = rows.filter((row) => ids.includes(row.id));
    setProgresso({ feito: 0, total: escolhidas.length, acao: "Enviando relatórios" });
    setAviso("");
    setErro("");
    let enviados = 0;
    let pulados = 0;
    let falhas = 0;
    const motivos = new Set<string>();
    for (const row of escolhidas) {
      const referencia = competencia(row.descricao);
      try {
        if (row.envio) {
          pulados += 1;
        } else if (!referencia) {
          falhas += 1;
          motivos.add("Só o faturamento mensal entra neste envio.");
        } else {
          const resposta = await api<{ enviados: number; pulados?: number; falhas: Array<{ motivo: string }> }>("/api/v1/faturamento/relatorios", {
            method: "POST",
            body: JSON.stringify({ empresas: [row.id_empresa], mes: referencia.mes, ano: referencia.ano, consolidado: referencia.consolidado }),
          });
          enviados += resposta.data.enviados;
          pulados += resposta.data.pulados ?? 0;
          falhas += resposta.data.falhas.length;
          for (const item of resposta.data.falhas) motivos.add(item.motivo);
        }
      } catch (error) {
        falhas += 1;
        motivos.add(error instanceof Error ? error.message : "Falha ao enviar.");
      }
      setProgresso((atual) => atual ? { ...atual, feito: atual.feito + 1 } : null);
    }
    setProgresso(null);
    setMarcadas([]);
    const porque = [...motivos].slice(0, 3).join(" ");
    setAviso(enviados > 0
      ? `${enviados} relatório(s) enviado(s) com o boleto já existente.${pulados ? ` ${pulados} já tinham e-mail e foram pulados.` : ""}${falhas ? ` ${falhas} não saíram. ${porque}` : ""}`
      : pulados > 0 && falhas === 0
        ? "Nenhum e-mail novo. Essas cobranças já tinham relatório e o boleto não foi duplicado."
        : `Nenhum e-mail enviado. ${porque || "O boleto existente foi mantido."}`);
    await atualizar();
  }

  /** Emite as notas sugeridas de cada cobrança. Sem contrato encontrado ("padrao"), pula para conferir à mão. */
  async function emitirNotasEmLote(lista: Cobranca[]) {
    setProgresso({ feito: 0, total: lista.length, acao: "Emitindo notas" });
    setAviso("");
    setErro("");
    let emitidas = 0;
    const conferir: string[] = [];
    const motivos = new Set<string>();
    for (const row of lista) {
      const nome = textoPlano(row.empresa_fantasia) || textoPlano(row.empresa_razao) || "Empresa sem nome";
      try {
        // A mesma emissão automática da criação da cobrança, para as que ficaram sem nota (erro ou cobrança antiga).
        const resposta = await api<{ emitidas: number; motivo: string | null }>(`/api/v1/asaas/cobrancas/${row.id}/nota/automatica`, { method: "POST" });
        emitidas += resposta.data.emitidas;
        if (!resposta.data.emitidas && resposta.data.motivo) conferir.push(`${nome} (${resposta.data.motivo})`);
      } catch (error) {
        motivos.add(`${nome}: ${error instanceof Error ? error.message : "falha ao emitir."}`);
      }
      setProgresso((atual) => atual ? { ...atual, feito: atual.feito + 1 } : null);
    }
    setProgresso(null);
    setMarcadas([]);
    const partes = [
      emitidas ? `${emitidas} nota(s) emitida(s).` : "Nenhuma nota emitida.",
      conferir.length ? `Sem nota: ${conferir.slice(0, 5).join(", ")}${conferir.length > 5 ? "…" : ""}.` : "",
      motivos.size ? `Não saíram: ${[...motivos].slice(0, 3).join(" ")}` : "",
    ].filter(Boolean);
    setAviso(partes.join(" "));
    await atualizar();
  }

  async function verificarEmLote(lista: Cobranca[]) {
    setProgresso({ feito: 0, total: lista.length, acao: "Verificando no Asaas" });
    setAviso("");
    setErro("");
    let falhas = 0;
    for (const row of lista) {
      try {
        await api(`/api/v1/asaas/cobrancas/${row.id}/sincronizar`, { method: "POST" });
      } catch {
        falhas += 1;
      }
      setProgresso((atual) => atual ? { ...atual, feito: atual.feito + 1 } : null);
    }
    setProgresso(null);
    setMarcadas([]);
    setAviso(`${lista.length - falhas} cobrança(s) verificada(s) no Asaas.${falhas ? ` ${falhas} não responderam; tente de novo.` : ""}`);
    await atualizar();
  }

  function executar(acao: "relatorio" | "nota" | "verificar") {
    if (acao === "relatorio") void enviarPendentes(paraRelatorio.map((row) => row.id));
    if (acao === "nota") void emitirNotasEmLote(paraNota);
    if (acao === "verificar") void verificarEmLote(paraVerificar);
  }

  const filtrando = de !== monthStart() || ate !== monthEnd() || Boolean(situacao) || Boolean(busca) || Boolean(empresaId) || Boolean(grupo);
  function limparFiltros() {
    setGrupo("");
    setCampoGrupo((atual) => atual + 1);
    setDe(monthStart());
    setAte(monthEnd());
    setSituacao("");
    setBusca("");
    setEmpresaId("");
  }

  return (
    <div className="grid gap-5">
      {modalConfirmacao}
      <CabecalhoPagina
        titulo="Contas a receber"
        descricao="Cobranças enviadas ao Asaas: gere uma cobrança avulsa, envie o relatório, dê baixa e emita a nota fiscal."
      />
      {erro ? <Alerta>{erro}</Alerta> : null}

      <Card className="grid gap-4">
        <div>
          <h2 className="text-[15px] font-bold text-navy-900">Nova cobrança</h2>
          <p className="text-sm text-slate-500">Escolha a empresa e preencha os dados. O cliente é criado ou atualizado no Asaas e a fatura sai por e-mail.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-6 xl:grid-cols-12 xl:items-start">
          <div className="relative sm:col-span-6 xl:col-span-4">
            <Field label="Empresa">
              <div className="relative">
                <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <Input value={busca} autoComplete="off" placeholder="Razão social, fantasia ou CNPJ" className="pl-9" onChange={(event) => { setBusca(event.target.value); setEmpresaId(""); }} />
              </div>
            </Field>
            {/* Depois de escolher, a lista fecha: aberta, ela cobria o botão "Gerar cobrança". */}
            {!empresaId && empresas.data?.data.length ? (
              <div className="absolute z-10 mt-1 max-h-48 w-full overflow-auto rounded-xl border border-slate-200 bg-white shadow-lg">
                {empresas.data.data.map((empresa) => (
                  <button key={empresa.id_empresa} type="button" className="block w-full px-3 py-2 text-left text-sm transition duration-150 hover:bg-slate-50" onClick={() => { setEmpresaId(empresa.id_empresa); setBusca(semEntidades(empresa.nome_fantasia || empresa.razao_social || "")); setErro(""); }}>
                    <span className="font-medium text-navy-900">{semEntidades(empresa.nome_fantasia || empresa.razao_social || "")}</span>
                    <span className="block text-xs text-slate-500">{semEntidades(empresa.razao_social || "")} · {formatCnpj(empresa.cnpj)}</span>
                  </button>
                ))}
              </div>
            ) : null}
            {empresaId || busca ? (
              <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                {empresaId ? <span className="inline-flex items-center gap-1 font-semibold text-emerald-800"><Check size={13} /> Empresa selecionada. A lista abaixo mostra só ela.</span> : null}
                <button type="button" className="font-semibold text-cyan-700 hover:underline" onClick={() => { setBusca(""); setEmpresaId(""); }}>Limpar e ver todas</button>
              </p>
            ) : null}
          </div>
          <div className="sm:col-span-2 xl:col-span-2"><Field label="Valor"><Input inputMode="decimal" placeholder="0,00" value={valor} onChange={(event) => setValor(event.target.value)} /></Field></div>
          <div className="sm:col-span-2 xl:col-span-2"><Field label="Vencimento"><Input type="date" value={vencimento} onChange={(event) => setVencimento(event.target.value)} /></Field></div>
          <div className="sm:col-span-2 xl:col-span-2">
            <Field label="Forma de pagamento">
              <Select value={forma} onChange={(event) => setForma(event.target.value)}>
                <option value="UNDEFINED">Cliente escolhe</option>
                <option value="BOLETO">Boleto</option>
                <option value="PIX">Pix</option>
                <option value="CREDIT_CARD">Cartão</option>
              </Select>
            </Field>
          </div>
          <div className="sm:col-span-6 xl:col-span-2"><Field label="Descrição"><Input placeholder="Ex.: Faturamento 11/2026" value={descricao} onChange={(event) => setDescricao(event.target.value)} /></Field></div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-3">
          {!empresaId ? <span className="text-xs text-slate-500">Escolha a empresa na lista para liberar o botão.</span> : null}
          <Button type="button" disabled={criar.isPending || !empresaId} onClick={() => criar.mutate()}><Plus size={16} /> {criar.isPending ? "Gerando…" : "Gerar cobrança"}</Button>
        </div>
      </Card>

      <Card>
        <div className="grid gap-3 sm:grid-cols-2 lg:max-w-4xl lg:grid-cols-4">
          <CampoFiltro rotulo="Vencimento de"><Input type="date" aria-label="De" value={de} onChange={(event) => setDe(event.target.value)} /></CampoFiltro>
          <CampoFiltro rotulo="Até"><Input type="date" aria-label="Até" value={ate} onChange={(event) => setAte(event.target.value)} /></CampoFiltro>
          <CampoFiltro rotulo="Situação">
            <Select aria-label="Status" value={situacao} onChange={(event) => setSituacao(event.target.value)}>
              <option value="">Todas</option>
              <option value="aberta">A pagar</option>
              <option value="paga">Paga</option>
              <option value="cancelada">Cancelada</option>
              <option value="paga-sem-nota">Paga sem nota fiscal</option>
            </Select>
          </CampoFiltro>
          <CampoFiltro rotulo="Grupo">
            <BuscaOpcao
              key={campoGrupo}
              ariaLabel="Grupo"
              placeholder="Todos os grupos"
              value={grupo}
              opcoes={opcoesGrupo}
              onChange={(id) => { if (id !== grupo) { setGrupo(id); setMarcadas([]); } }}
            />
          </CampoFiltro>
        </div>
      </Card>
      {!query.isLoading && rows.length ? (
        <dl className="grid gap-3 sm:grid-cols-3">
          <ResumoValor rotulo="Recebido" valor={money(recebido)} detalhe={`${pagas.length} ${pagas.length === 1 ? "cobrança paga" : "cobranças pagas"}`} tom="verde" />
          <ResumoValor rotulo="A receber" valor={money(total)} detalhe={`${abertas.length} ${abertas.length === 1 ? "cobrança em aberto" : "cobranças em aberto"}`} />
          <ResumoValor rotulo="Total do período" valor={money(soma(naoCanceladas))} detalhe={naoCanceladas.length ? `${Math.round((recebido / Math.max(soma(naoCanceladas), 0.01)) * 100)}% já recebido` : "Sem cobranças"} />
        </dl>
      ) : null}
      {!query.isLoading && situacao !== "paga-sem-nota" && (pagasSemNota.length || notasComErro.length) ? (
        <Alerta tom="aviso">
          {pagasSemNota.length ? `${pagasSemNota.length} ${pagasSemNota.length === 1 ? "cobrança paga está" : "cobranças pagas estão"} sem nota fiscal emitida. ` : ""}
          {notasComErro.length ? `${notasComErro.length} com nota que deu erro no Asaas (clique em Verificar para atualizar e emita de novo). ` : ""}
          <button type="button" className="font-semibold underline" onClick={() => setSituacao("paga-sem-nota")}>Ver as pagas sem nota</button>
        </Alerta>
      ) : null}
      <ResumoResultados total={query.isLoading ? null : rows.length} singular="cobrança" plural="cobranças" filtrando={filtrando} carregando={query.isLoading} onLimpar={limparFiltros} />

      {rows.length ? (
        <div className={selecionadas.length ? "flex flex-wrap items-center gap-3 rounded-xl border border-cyan-500/40 bg-cyan-50 px-4 py-2.5" : "flex flex-wrap items-center gap-3"}>
          <Button type="button" variant="secondary" disabled={Boolean(progresso)} onClick={() => setMarcadas(todasMarcadas ? [] : visiveis)}>
            <ListChecks size={16} /> {todasMarcadas ? "Desmarcar todas" : `Selecionar todas (${rows.length})`}
          </Button>
          {selecionadas.length ? (
            <>
              <span className="text-sm text-slate-600">
                <span className="font-bold tabular-nums text-navy-900">{selecionadas.length}</span> {selecionadas.length === 1 ? "selecionada" : "selecionadas"}, <span className="font-semibold tabular-nums">{money(soma(selecionadas))}</span>
              </span>
              <AcaoLote icone={<Send size={16} />} titulo="Enviar relatório e boleto" dica="Por e-mail, para as cobranças a pagar que ainda não tiveram o relatório enviado. Usa o boleto que já existe." alcance={paraRelatorio.length} desligada={Boolean(progresso)} onClick={() => executar("relatorio")} />
              <AcaoLote icone={<FileText size={16} />} titulo="Emitir notas que faltam" dica="Só as cobranças que ficaram sem nota (erro no Asaas ou cobrança antiga), com o serviço e o ISS do relatório do mês." alcance={paraNota.length} desligada={Boolean(progresso)} onClick={async () => {
                if (await confirmar({ titulo: "Emitir notas fiscais?", mensagem: `Emitir a nota fiscal de ${paraNota.length} cobrança(s) no Asaas?`, confirmar: "Emitir notas", perigo: false })) executar("nota");
              }} />
              <AcaoLote icone={<Download size={16} />} titulo="Relatório do grupo (PDF)" dica="Um PDF só com o relatório de cada filial selecionada: uma tabela por CNPJ, o total de cada uma e o total geral. Vale também para cobrança cancelada." alcance={paraGrupo.length} desligada={Boolean(progresso)} onClick={abrirRelatorioGrupo} />
              <AcaoLote icone={<RefreshCw size={16} />} titulo="Verificar no Asaas" dica="Consulta a situação de cada cobrança e atualiza pagamento e régua." alcance={paraVerificar.length} desligada={Boolean(progresso)} onClick={() => executar("verificar")} />
              <button type="button" className="text-sm font-semibold text-slate-500 hover:text-navy-900" onClick={() => setMarcadas([])}>Limpar seleção</button>
            </>
          ) : <span className="text-sm text-slate-500">Marque as cobranças para enviar relatório, emitir nota ou verificar várias de uma vez.</span>}
        </div>
      ) : null}
      {progresso ? (
        <div className="grid gap-1" role="status">
          <div className="h-2 overflow-hidden rounded-full bg-slate-200">
            <div className="h-full bg-cyan-700 transition-[width]" style={{ width: `${Math.round((progresso.feito / progresso.total) * 100)}%` }} />
          </div>
          <p className="text-sm text-slate-500">{progresso.acao}: {progresso.feito} de {progresso.total}…</p>
        </div>
      ) : null}
      {aviso ? <Alerta tom={aviso.startsWith("Nenhum") ? "aviso" : "info"}>{aviso}</Alerta> : null}

      {query.isLoading ? <Skeleton className="h-64" /> : query.isError ? (
        <Alerta>{query.error instanceof ApiError ? query.error.message : "Não foi possível carregar as cobranças."}</Alerta>
      ) : rows.length ? (
        <Card className="overflow-x-auto p-0">
          <table className="data-table min-w-[1120px]">
            <thead>
              <tr>
                <th className="w-px">
                  <input type="checkbox" aria-label="Selecionar todas" className="h-4 w-4 accent-cyan-700" checked={todasMarcadas} onChange={() => setMarcadas(todasMarcadas ? [] : visiveis)} />
                </th>
                <th>Empresa</th>
                <th>Descrição</th>
                <th>Vencimento</th>
                <th className="text-right">Valor</th>
                <th>Situação</th>
                <th>Relatório por e-mail</th>
                <th className="text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const podeEnviar = row.situacao === "aberta" && !row.envio;
                const marcada = marcadas.includes(row.id);
                const nome = textoPlano(row.empresa_fantasia) || textoPlano(row.empresa_razao) || "Empresa sem nome";
                return (
                  <tr key={row.id} className={marcada ? "bg-cyan-50" : undefined}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Selecionar ${nome}`}
                        className="h-4 w-4 accent-cyan-700"
                        checked={marcada}
                        onChange={(event) => setMarcadas((atual) => event.target.checked ? [...atual, row.id] : atual.filter((id) => id !== row.id))}
                      />
                    </td>
                    <td className="min-w-48 max-w-72">
                      <p className="truncate font-semibold text-navy-900" title={nome}>{nome}</p>
                      {row.empresa_cnpj ? <p className="whitespace-nowrap text-xs tabular-nums text-slate-500">{formatCnpj(row.empresa_cnpj)}</p> : null}
                    </td>
                    <td className="min-w-40 text-slate-600">{row.descricao}</td>
                    <td className="whitespace-nowrap tabular-nums text-slate-600">{dateBr(row.vencimento)}</td>
                    <td className="whitespace-nowrap text-right font-semibold tabular-nums text-navy-900">{money(row.valor)}</td>
                    <td className="whitespace-nowrap">
                      <Badge value={row.situacao === "paga" ? "ativa" : row.situacao === "aberta" ? "aberta" : "encerrada"}>{situacaoLabel[row.situacao] ?? row.situacao}</Badge>
                      {row.contestacao === "aberta" || row.contestacao === "em_analise" ? <a href="/financeiro/contestacoes" className="ml-1 inline-flex rounded-md bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 hover:underline">Contestada</a> : null}
                    </td>
                    <td className="whitespace-nowrap text-slate-600">{row.envio ? <span className="tabular-nums">Enviado em {dataEnvio(row.envio)}</span> : <span className="text-slate-400">Não enviado</span>}</td>
                    <td>
                      <div className="flex min-w-56 flex-wrap justify-end gap-1.5">
                        <button type="button" className="acao acao-cyan" onClick={() => { const ref = competencia(row.descricao); setRelatorio({ empresaId: row.id_empresa, mes: ref?.mes ?? "", ano: ref?.ano ?? "", consolidado: ref?.consolidado ?? false }); }}>Relatório</button>
                        {row.url_pagamento ? <a className="acao acao-cyan inline-flex items-center gap-1" href={row.url_pagamento} target="_blank" rel="noreferrer">Link <ExternalLink size={12} /></a> : null}
                        {podeEnviar ? <button type="button" className="acao acao-cyan" disabled={Boolean(progresso)} onClick={() => enviarPendentes([row.id])}>Enviar relatório</button> : null}
                        <button type="button" className="acao acao-cyan" onClick={() => sincronizar.mutate(row.id)}>Verificar</button>
                        {row.situacao === "aberta" ? <button type="button" className="acao acao-cyan" onClick={() => setPagamento({ id: row.id, data: new Date().toISOString().slice(0, 10) })}>Baixar</button> : null}
                        {row.situacao !== "cancelada" ? <button type="button" className="acao acao-cyan" onClick={() => setExibir(row.id)}>Exibir nota fiscal</button> : null}
                        {row.notas.map((item) => (
                          <Badge key={`s-${item.id}`} value={(situacaoNota[item.status] ?? { tom: "pausada" }).tom}>{situacaoNota[item.status]?.texto ?? `Nota: ${item.status}`}</Badge>
                        ))}
                        {row.situacao === "paga" && !row.notas.some(notaValida) ? <Badge value="recusado">Sem nota fiscal</Badge> : null}
                        {row.situacao === "aberta" ? <button type="button" className="acao acao-rose" onClick={() => excluir.mutate(row.id)}>Excluir</button> : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-slate-100 px-4 py-3 text-sm text-slate-500">
            <span>Recebido nesta lista <span className="font-bold tabular-nums text-emerald-800">{money(recebido)}</span></span>
            <span>Em aberto nesta lista <span className="font-bold tabular-nums text-navy-900">{money(total)}</span></span>
          </div>
        </Card>
      ) : busca.trim() || empresaId ? (
        <Empty title="Nenhuma cobrança dessa empresa no período" text="Mude as datas ou use “Limpar e ver todas” para ver as outras empresas." />
      ) : filtrando ? (
        <Empty title="Nenhuma cobrança com esses filtros" text="Amplie o período de vencimento, troque a situação ou limpe os filtros." />
      ) : (
        <Empty title="Nenhuma cobrança com vencimento neste mês" text="Gere uma cobrança acima ou mude o período de vencimento." />
      )}

      {relatorioGrupo ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-navy-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="grupo-titulo" onClick={(event) => { if (event.target === event.currentTarget && !relatorioGrupo.gerando) fecharRelatorioGrupo(); }}>
          <Card className="motion-pop grid max-h-[94vh] w-full max-w-5xl grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="grupo-titulo" className="text-[15px] font-bold text-navy-900">Relatório do grupo</h2>
                <p className="text-sm text-slate-500">{paraGrupo.length} {paraGrupo.length === 1 ? "filial" : "filiais"}: {paraGrupo.map((row) => `${nomeDaCobranca(row)} (${row.descricao.match(/^Faturamento\s+\S+/)?.[0]?.replace("Faturamento ", "") ?? ""})`).join(" · ")}. Cada uma com o relatório da cobrança (o editado e salvo, se houver).</p>
              </div>
              <button type="button" aria-label="Fechar" disabled={relatorioGrupo.gerando} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100" onClick={fecharRelatorioGrupo}><X size={18} /></button>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-0 flex-1">
                <Field label="Título do relatório">
                  <Input value={relatorioGrupo.titulo} maxLength={160} onChange={(event) => setRelatorioGrupo({ ...relatorioGrupo, titulo: event.target.value })} />
                </Field>
              </div>
              {relatorioGrupo.titulo !== relatorioGrupo.tituloPrevia ? (
                <Button type="button" variant="secondary" disabled={relatorioGrupo.gerando || relatorioGrupo.titulo.trim().length < 3} onClick={() => void previaGrupo(relatorioGrupo.titulo, relatorioGrupo.url)}>
                  <RefreshCw size={16} /> Atualizar prévia
                </Button>
              ) : null}
            </div>
            <div className="min-h-[60vh] overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
              {relatorioGrupo.url ? (
                <iframe title="Prévia do relatório do grupo" src={relatorioGrupo.url} className="h-full min-h-[60vh] w-full" />
              ) : relatorioGrupo.gerando ? <Skeleton className="h-full min-h-[60vh]" /> : null}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {relatorioGrupo.erro ? <Alerta>{relatorioGrupo.erro}</Alerta> : null}
              {relatorioGrupo.gerando ? <span className="text-sm text-slate-500">Gerando a prévia…</span> : null}
              <Button type="button" variant="secondary" disabled={relatorioGrupo.gerando} onClick={fecharRelatorioGrupo}>Fechar</Button>
              <Button type="button" disabled={relatorioGrupo.gerando || !relatorioGrupo.url || relatorioGrupo.titulo !== relatorioGrupo.tituloPrevia} onClick={baixarRelatorioGrupo}>
                <Download size={16} /> Baixar PDF
              </Button>
            </div>
          </Card>
        </div>
      ) : null}
      {relatorio ? <RelatorioEmpresaPainel empresaId={relatorio.empresaId} mes={relatorio.mes} ano={relatorio.ano} consolidado={relatorio.consolidado} onClose={() => setRelatorio(null)} /> : null}
      {pagamento ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-navy-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="recebimento-titulo">
          <Card className="motion-pop grid w-full max-w-md gap-4">
            <div>
              <h2 id="recebimento-titulo" className="text-[15px] font-bold text-navy-900">Data do recebimento</h2>
              <p className="text-sm text-slate-500">Dá baixa no Asaas como recebido em dinheiro, com o valor cheio.</p>
            </div>
            <Field label="Data"><Input type="date" value={pagamento.data} onChange={(event) => setPagamento({ ...pagamento, data: event.target.value })} /></Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setPagamento(null)}>Cancelar</Button>
              <Button type="button" disabled={receber.isPending} onClick={() => receber.mutate()}><Check size={16} /> {receber.isPending ? "Confirmando…" : "Confirmar recebimento"}</Button>
            </div>
          </Card>
        </div>
      ) : null}
      {exibir ? (() => {
        const row = rows.find((item) => item.id === exibir) ?? (query.data?.data ?? []).find((item) => item.id === exibir);
        if (!row) return null;
        const valida = row.notas.some(notaValida);
        return (
          <div className="fixed inset-0 z-50 grid place-items-center bg-navy-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="exibir-nota-titulo">
            <Card className="motion-pop grid w-full max-w-xl gap-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 id="exibir-nota-titulo" className="text-[15px] font-bold text-navy-900">Nota fiscal</h2>
                  <p className="text-sm text-slate-500">{textoPlano(row.empresa_fantasia) || textoPlano(row.empresa_razao)} · {row.descricao} · {money(row.valor)}</p>
                </div>
                <button type="button" aria-label="Fechar" className="rounded-lg p-1 text-slate-500 hover:bg-slate-100" onClick={() => setExibir(null)}><X size={18} /></button>
              </div>
              {row.notas.length ? (
                <ul className="grid gap-2">
                  {row.notas.map((item) => (
                    <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2.5">
                      <div>
                        <p className="font-semibold text-navy-900">{item.tipo === "Recrutamento" ? "Recrutamento e Seleção" : item.tipo === "Recorrente" ? "Administração de estagiários" : item.tipo} · {money(item.valor)}</p>
                        <Badge value={(situacaoNota[item.status] ?? { tom: "pausada" }).tom}>{situacaoNota[item.status]?.texto ?? item.status}</Badge>
                      </div>
                      {notaValida(item) ? (
                        <Button type="button" variant="secondary" disabled={baixarNota.isPending} onClick={() => {
                          const aba = window.open("about:blank", "_blank");
                          baixarNota.mutate(item.id, {
                            onSuccess: (resultado) => {
                              const url = resultado.data.pdf_url;
                              if (aba) aba.location.href = url;
                              else window.location.assign(url);
                            },
                            onError: () => aba?.close(),
                          });
                        }}><Download size={16} /> Baixar PDF</Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : <Alerta tom="aviso">Esta cobrança ainda não tem nota fiscal.</Alerta>}
              {!valida ? (
                <p className="text-sm text-slate-500">A nota sai sozinha quando a cobrança é criada. Se ela deu erro ou a cobrança é anterior a isso, emita agora; sem relatório do mês (cobrança avulsa), confira o serviço à mão.</p>
              ) : null}
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => sincronizar.mutate(row.id)} disabled={sincronizar.isPending}><RefreshCw size={16} /> Atualizar situação</Button>
                {!valida ? (
                  <>
                    <Button type="button" variant="secondary" onClick={() => { setExibir(null); void abrirNota(row); }}>Emitir à mão</Button>
                    <Button type="button" disabled={emitirAgora.isPending} onClick={() => emitirAgora.mutate(row.id)}>{emitirAgora.isPending ? "Emitindo…" : "Emitir agora"}</Button>
                  </>
                ) : null}
              </div>
            </Card>
          </div>
        );
      })() : null}
      {nota ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-navy-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="nota-titulo">
          <Card className="motion-pop grid max-h-[90vh] w-full max-w-lg gap-4 overflow-auto">
            <div>
              <h2 id="nota-titulo" className="text-[15px] font-bold text-navy-900">Emitir nota fiscal</h2>
              <p className="text-sm text-slate-500">Confira o serviço, o ISS, o valor e a descrição antes de emitir.</p>
            </div>
            {nota.origem === "carregando" ? <Skeleton className="h-32" /> : null}
            {nota.origem === "misto" ? <Alerta tom="info">Esta cobrança tem estágio e CLT, então saem duas notas.</Alerta> : null}
            {nota.origem === "padrao" ? <Alerta tom="aviso">Não encontrei os contratos deste mês. Confira o serviço antes de emitir.</Alerta> : null}
            {nota.itens.map((item, index) => (
              <div key={`${item.tipo}-${index}`} className="grid gap-3 rounded-lg border border-slate-200 p-3">
                {nota.itens.length > 1 ? <p className="text-sm font-semibold text-navy-900">{item.descricao}</p> : null}
                <div className="grid gap-3 sm:grid-cols-6">
                  <div className="sm:col-span-3"><Field label="Código do serviço municipal"><Input value={item.codigo} onChange={(event) => setNota({ ...nota, itens: nota.itens.map((atual, i) => i === index ? { ...atual, codigo: event.target.value } : atual) })} /></Field></div>
                  <div className="sm:col-span-1"><Field label="ISS (%)"><Input value={item.iss} onChange={(event) => setNota({ ...nota, itens: nota.itens.map((atual, i) => i === index ? { ...atual, iss: event.target.value } : atual) })} /></Field></div>
                  <div className="sm:col-span-2"><Field label="Valor"><Input value={item.valor} onChange={(event) => setNota({ ...nota, itens: nota.itens.map((atual, i) => i === index ? { ...atual, valor: event.target.value } : atual) })} /></Field></div>
                  <div className="sm:col-span-6"><Field label="Descrição"><Input value={item.descricao} onChange={(event) => setNota({ ...nota, itens: nota.itens.map((atual, i) => i === index ? { ...atual, descricao: event.target.value } : atual) })} /></Field></div>
                </div>
              </div>
            ))}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setNota(null)}>Cancelar</Button>
              <Button type="button" disabled={emitir.isPending || nota.itens.length === 0 || nota.itens.some((item) => !item.codigo)} onClick={() => emitir.mutate()}><FileText size={16} /> {emitir.isPending ? "Emitindo…" : nota.itens.length > 1 ? "Emitir as duas" : "Emitir nota"}</Button>
            </div>
          </Card>
        </div>
      ) : null}
    </div>
  );
}

function ResumoValor({ rotulo, valor, detalhe, tom }: { rotulo: string; valor: string; detalhe: string; tom?: "verde" }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-[0_1px_2px_rgb(15_23_42/0.06)]">
      <dt className="text-xs font-semibold text-slate-500">{rotulo}</dt>
      <dd className={tom === "verde" ? "mt-0.5 text-xl font-extrabold tabular-nums text-emerald-800" : "mt-0.5 text-xl font-extrabold tabular-nums text-navy-900"}>{valor}</dd>
      <dd className="text-xs text-slate-500">{detalhe}</dd>
    </div>
  );
}

/** Uma ação em lote na barra da seleção: mostra quantas selecionadas ela alcança e fica desligada se nenhuma. */
function AcaoLote({ icone, titulo, dica, alcance, desligada, onClick }: { icone: React.ReactNode; titulo: string; dica: string; alcance: number; desligada: boolean; onClick: () => void }) {
  return (
    <Button type="button" variant="secondary" title={dica} disabled={desligada || alcance === 0} onClick={onClick}>
      {icone} {titulo}
      <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-slate-600">{alcance}</span>
    </Button>
  );
}
