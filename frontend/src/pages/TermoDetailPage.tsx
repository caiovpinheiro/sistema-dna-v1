import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Copy, Download, ExternalLink, Eye, EyeOff, GraduationCap, Mail, Paperclip, Pencil, Printer, RefreshCw, Send, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useParams } from "react-router-dom";
import { Alerta, CabecalhoPagina } from "@/components/pagina";
import { Badge, Button, Card, Skeleton, Textarea } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { dateBr, textoPlano } from "@/lib/format";

type Papel = "estagiario" | "responsavel" | "empresa" | "escola";
type Signatario = { nome: string; email: string; status: string; url: string | null; papel?: Papel | null };
type Termo = {
  id: string;
  id_contratacao: number | null;
  nome: string;
  status: string;
  arquivo_assinado: string | null;
  signatarios: Signatario[];
  candidato_nome: string | null;
  empresa_nome: string | null;
  assinado_papel_em?: string | null;
  id_candidato?: string | null;
  id_empresa?: string | null;
  escola_busca?: string | null;
};

/** Para onde leva o nome de cada signatário: ficha do candidato (estagiário e responsável), da empresa ou a consulta de Instituições. */
function linkDoSignatario(termo: Termo, papel: Papel | null | undefined): { href: string; titulo: string } | null {
  if ((papel === "estagiario" || papel === "responsavel") && termo.id_candidato) return { href: `/candidatos/${termo.id_candidato}`, titulo: "Abrir a ficha do candidato" };
  if (papel === "empresa" && termo.id_empresa) return { href: `/empresas/${termo.id_empresa}`, titulo: "Abrir a ficha da empresa" };
  if (papel === "escola" && termo.escola_busca) return { href: `/instituicoes?q=${encodeURIComponent(termo.escola_busca)}`, titulo: "Abrir a instituição em Instituições" };
  return null;
}

function NomeSignatario({ termo, signer, padrao }: { termo: Termo; signer: Signatario; padrao?: string }) {
  const nome = signer.nome || padrao || "";
  const link = linkDoSignatario(termo, signer.papel);
  if (!link) return <p className="text-sm font-semibold text-slate-700">{nome}</p>;
  return (
    <p className="text-sm font-semibold">
      <Link to={link.href} title={link.titulo} className="text-cyan-700 hover:underline">{nome}</Link>
    </p>
  );
}

const labels: Record<string, string> = {
  gerado: "Gerado",
  enviado: "Aguardando",
  assinado: "Assinado",
  recusado: "Recusado",
  cancelado: "Cancelado",
};

function PdfPreview({ id }: { id: string }) {
  const [url, setUrl] = useState("");
  const [erro, setErro] = useState("");
  useEffect(() => {
    let objectUrl = "";
    let active = true;
    fetch(`/api/v1/tce/${id}/pdf`, { credentials: "include", cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        return response.blob();
      })
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => { if (active) setErro("Não foi possível abrir o PDF gerado."); });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id]);
  if (erro) return <Alerta>{erro}</Alerta>;
  if (!url) return <Skeleton className="h-[720px]" />;
  return <iframe title="Prévia do TCE" src={url} className="h-[720px] w-full rounded-xl border border-slate-200" />;
}

/** Mostra na própria página o termo assinado em papel que foi anexado (PDF em iframe, foto como imagem). */
function ArquivoAssinadoPreview({ id }: { id: string }) {
  const [arquivo, setArquivo] = useState<{ url: string; imagem: boolean } | null>(null);
  const [erro, setErro] = useState("");
  useEffect(() => {
    let objectUrl = "";
    let active = true;
    fetch(`/api/v1/tce/${id}/assinado-papel`, { credentials: "include", cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) {
          const corpo = await response.json().catch(() => null) as { error?: { message?: string } } | null;
          throw new Error(corpo?.error?.message || "Não foi possível abrir o termo assinado.");
        }
        return response.blob();
      })
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setArquivo({ url: objectUrl, imagem: blob.type.startsWith("image/") });
      })
      .catch((error: unknown) => { if (active) setErro(error instanceof Error ? error.message : "Não foi possível abrir o termo assinado."); });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id]);
  if (erro) return <Alerta>{erro}</Alerta>;
  if (!arquivo) return <Skeleton className="h-[720px]" />;
  if (arquivo.imagem) {
    return (
      <div className="max-h-[720px] overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-2">
        <img src={arquivo.url} alt="Termo assinado em papel anexado" className="mx-auto max-w-full" />
      </div>
    );
  }
  return <iframe title="Termo assinado em papel" src={arquivo.url} className="h-[720px] w-full rounded-xl border border-slate-200" />;
}

/**
 * Baixa o TCE pronto para imprimir e assinar a caneta (nome e documento de cada parte embaixo da linha).
 * É só um arquivo: não envia nada e não muda o status do termo.
 */
function BotaoPapel({ id, onErro }: { id: string; onErro: (mensagem: string) => void }) {
  const [baixando, setBaixando] = useState(false);
  async function baixar() {
    setBaixando(true);
    onErro("");
    try {
      const response = await fetch(`/api/v1/tce/${id}/pdf-papel`, { credentials: "include" });
      if (!response.ok) {
        const corpo = await response.json().catch(() => null) as { error?: { message?: string } } | null;
        throw new Error(corpo?.error?.message || "Não foi possível gerar o PDF para assinatura em papel.");
      }
      const nome = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? "TCE-assinatura-em-papel.pdf";
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = nome;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      onErro(error instanceof Error ? error.message : "Não foi possível gerar o PDF para assinatura em papel.");
    } finally {
      setBaixando(false);
    }
  }
  return (
    <Button type="button" variant="secondary" disabled={baixando} onClick={() => void baixar()}>
      <Printer size={16} /> {baixando ? "Gerando PDF…" : "Baixar para assinar em papel"}
    </Button>
  );
}

type PreviaDesfazer = {
  contratacao: { id_contratacao: number; cargo: string | null; empresa: string | null; data_inicio: string | null } | null;
  zapsign: boolean;
};

/**
 * "Desfazer contrato": para quando o estagiário nem chegou a começar e o TCE não foi concluído. Mostra antes o que vai
 * acontecer (contratação que será desfeita), pede um motivo opcional e confirma. Não gera rescisão.
 */
function ModalDesfazer({ id, onFechar, onFeito }: { id: string; onFechar: () => void; onFeito: (mensagem: string) => void }) {
  const caixa = useRef<HTMLDivElement>(null);
  const [motivo, setMotivo] = useState("");
  const previa = useQuery({ queryKey: ["termo-desfazer", id], queryFn: () => api<PreviaDesfazer>(`/api/v1/tce/${id}/desfazer`), retry: false, gcTime: 0 });
  const client = useQueryClient();
  const desfazer = useMutation({
    mutationFn: () => api(`/api/v1/tce/${id}/desfazer`, {
      method: "POST",
      body: JSON.stringify({ id_contratacao: previa.data?.data.contratacao?.id_contratacao ?? null, motivo }),
    }),
    onSuccess: async () => {
      const contratacao = previa.data?.data.contratacao;
      await Promise.all([
        client.invalidateQueries({ queryKey: ["termo", id] }),
        client.invalidateQueries({ queryKey: ["termos"] }),
        client.invalidateQueries({ queryKey: ["contratacoes"] }),
        client.invalidateQueries({ queryKey: ["contratacao"] }),
      ]);
      onFeito(contratacao
        ? "Contrato desfeito: o TCE foi cancelado, os links de assinatura pararam de funcionar e a contratação ficou como desfeita, sem rescisão."
        : "TCE cancelado e links de assinatura desativados. Não havia contratação ativa ligada a este termo.");
    },
  });
  const podeFechar = useRef(onFechar);
  podeFechar.current = desfazer.isPending ? () => undefined : onFechar;
  useEffect(() => {
    caixa.current?.querySelector<HTMLButtonElement>("button[data-cancelar]")?.focus();
    const tecla = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") podeFechar.current(); };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, []);
  const dados = previa.data?.data;
  const contratacao = dados?.contratacao;
  const erro = previa.error ?? desfazer.error;
  return createPortal(
    <div className="fixed inset-0 z-[100] grid place-items-center bg-navy-950/40 p-4" role="alertdialog" aria-modal="true" aria-labelledby="desfazer-titulo"
      onClick={(e) => { if (e.target === e.currentTarget && !desfazer.isPending) onFechar(); }}>
      <div ref={caixa} className="grid w-full max-w-lg gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-rose-50 text-rose-700"><AlertTriangle size={18} /></span>
          <div className="grid gap-1">
            <h2 id="desfazer-titulo" className="text-base font-bold text-navy-900">Desfazer contrato?</h2>
            <p className="text-sm text-slate-600">Use quando o estagiário não chegou a começar e o TCE não foi concluído. Não gera rescisão.</p>
          </div>
        </div>
        {previa.isLoading ? <Skeleton className="h-24" /> : null}
        {dados ? (
          <ul className="grid gap-1.5 rounded-lg bg-slate-50 px-3 py-2.5 text-sm text-slate-700">
            <li>• O TCE fica <strong>cancelado</strong>{dados.zapsign ? " e os links de assinatura da ZapSign param de funcionar" : ""}.</li>
            {contratacao ? (
              <>
                <li>
                  • A contratação <strong>{contratacao.cargo || "sem cargo"}</strong>{contratacao.empresa ? ` em ${textoPlano(contratacao.empresa)}` : ""}
                  {contratacao.data_inicio ? ` (início ${dateBr(contratacao.data_inicio)})` : ""} fica como <strong>desfeita</strong>, sem data de demissão e sem rescisão.
                </li>
                <li>• A vaga volta a ficar aberta se esta era a posição ocupada, e o processo seletivo vai para “desistente”.</li>
              </>
            ) : (
              <li>• Não achamos contratação ativa ligada a este termo: só o TCE será cancelado.</li>
            )}
          </ul>
        ) : null}
        {dados ? (
          <label className="grid gap-1 text-sm font-semibold text-slate-700">
            Motivo (opcional)
            <Textarea rows={2} maxLength={400} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: desistiu antes de começar" />
          </label>
        ) : null}
        {erro ? <Alerta>{erro instanceof ApiError ? erro.message : "Não foi possível desfazer o contrato."}</Alerta> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" data-cancelar disabled={desfazer.isPending} onClick={onFechar}>Cancelar</Button>
          <Button type="button" variant="danger" disabled={!dados || desfazer.isPending} onClick={() => desfazer.mutate()}>
            <Undo2 size={16} /> {desfazer.isPending ? "Desfazendo…" : "Desfazer contrato"}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const TIPOS_PAPEL = ["application/pdf", "image/jpeg", "image/png"];
const MAXIMO_PAPEL = 10 * 1024 * 1024;

/** Lê o arquivo escolhido como base64 (sem o prefixo data:). */
function lerBase64(arquivo: File) {
  return new Promise<string>((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(String(leitor.result).replace(/^data:[^,]*,/, ""));
    leitor.onerror = () => reject(new Error("Não foi possível ler o arquivo."));
    leitor.readAsDataURL(arquivo);
  });
}

/**
 * Anexa o TCE assinado a caneta (escaneado ou foto). O termo passa a "Assinado" e o arquivo fica em
 * "Baixar termo assinado". Também serve para trocar o arquivo já anexado.
 */
function AnexarPapel({ id, trocar, onFeito, onErro }: { id: string; trocar?: boolean; onFeito: (mensagem: string) => void; onErro: (mensagem: string) => void }) {
  const entrada = useRef<HTMLInputElement>(null);
  const [enviando, setEnviando] = useState(false);
  async function escolher(arquivo: File | undefined) {
    if (!arquivo) return;
    onErro("");
    if (!TIPOS_PAPEL.includes(arquivo.type) && !/\.(pdf|jpe?g|png)$/i.test(arquivo.name)) {
      onErro("Envie o termo assinado em PDF, JPG ou PNG.");
      return;
    }
    if (arquivo.size > MAXIMO_PAPEL) {
      onErro("O arquivo passa de 10 MB. Escaneie com resolução menor ou envie em PDF.");
      return;
    }
    setEnviando(true);
    try {
      await api(`/api/v1/tce/${id}/assinado-papel`, { method: "POST", body: JSON.stringify({ arquivo: { nome: arquivo.name, base64: await lerBase64(arquivo) } }) });
      onFeito(trocar ? "Arquivo do termo assinado trocado." : "Termo assinado em papel anexado. O TCE ficou como assinado.");
    } catch (error) {
      onErro(error instanceof Error ? error.message : "Não foi possível anexar o termo assinado.");
    } finally {
      setEnviando(false);
      if (entrada.current) entrada.current.value = "";
    }
  }
  return (
    <>
      <input ref={entrada} type="file" accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png" className="hidden" aria-label="Arquivo do termo assinado em papel" onChange={(event) => void escolher(event.target.files?.[0])} />
      <Button type="button" variant="secondary" disabled={enviando} onClick={() => entrada.current?.click()}>
        <Paperclip size={16} /> {enviando ? "Anexando…" : trocar ? "Trocar arquivo assinado" : "Anexar termo assinado em papel"}
      </Button>
    </>
  );
}

export function TermoDetailPage() {
  const { id } = useParams();
  const client = useQueryClient();
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [copiado, setCopiado] = useState("");
  const [desfazendo, setDesfazendo] = useState(false);
  const [vendoAssinado, setVendoAssinado] = useState(false);
  const query = useQuery({ queryKey: ["termo", id], queryFn: () => api<Termo>(`/api/v1/termos/${id}`) });
  const email = useMutation({
    mutationFn: () => api(`/api/v1/tce/${id}/email`, { method: "POST" }),
    onSuccess: () => { setErro(""); setAviso("PDF enviado por documentos@dnawork.ai."); },
    onError: (error) => setErro(error instanceof ApiError ? error.message : "Não foi possível enviar o e-mail."),
  });
  const assinatura = useMutation({
    mutationFn: () => api(`/api/v1/tce/${id}/email-assinatura`, { method: "POST" }),
    onSuccess: () => { setErro(""); setAviso("E-mails de assinatura enviados por contratos@dnawork.ai."); },
    onError: (error) => setErro(error instanceof ApiError ? error.message : "Não foi possível enviar os e-mails de assinatura."),
  });
  const escola = useMutation({
    mutationFn: () => api(`/api/v1/tce/${id}/email-escola`, { method: "POST" }),
    onSuccess: () => { setErro(""); setAviso("Pedido de assinatura enviado para a escola, com cópia para documentos@dnawork.ai."); },
    onError: (error) => setErro(error instanceof ApiError ? error.message : "Não foi possível enviar o pedido para a escola."),
  });
  const enviar = useMutation({
    mutationFn: () => api<Termo>(`/api/v1/tce/${id}/enviar`, { method: "POST" }),
    onSuccess: async (result) => {
      setErro("");
      const emailEnviado = Boolean((result.data as { email_enviado?: boolean }).email_enviado);
      setAviso(emailEnviado
        ? "TCE enviado para assinatura e os e-mails saíram por contratos@dnawork.ai."
        : "TCE enviado para a ZapSign. O e-mail automático não está configurado neste servidor: use os links de assinatura abaixo.");
      await client.invalidateQueries({ queryKey: ["termo", id] });
      await client.invalidateQueries({ queryKey: ["termos"] });
    },
    onError: async (error) => {
      setErro(error instanceof ApiError ? error.message : "Não foi possível enviar para assinatura.");
      await client.invalidateQueries({ queryKey: ["termo", id] });
    },
  });
  async function papelAnexado(mensagem: string) {
    setErro("");
    setAviso(mensagem);
    await client.invalidateQueries({ queryKey: ["termo", id] });
    await client.invalidateQueries({ queryKey: ["termos"] });
  }
  if (query.isLoading) return <Skeleton className="h-64" />;
  if (!query.data) {
    return (
      <div className="grid gap-3">
        <Alerta>Termo não encontrado. Ele pode ter sido excluído.</Alerta>
        <Link className="text-sm font-semibold text-cyan-700" to="/termos">Voltar para os termos</Link>
      </div>
    );
  }
  const data = query.data.data;
  const signers = Array.isArray(data.signatarios) ? data.signatarios : [];

  async function copiar(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setErro("");
      setCopiado(url);
      window.setTimeout(() => setCopiado((atual) => atual === url ? "" : atual), 2000);
    } catch {
      setErro("Não foi possível copiar o link de assinatura.");
    }
  }
  const gerado = data.status === "gerado";
  const cancelado = data.status === "cancelado";
  const podeDesfazer = data.status !== "assinado" && !cancelado;
  const botaoDesfazer = podeDesfazer ? (
    <Button type="button" variant="secondary" className="text-rose-700" onClick={() => { setAviso(""); setErro(""); setDesfazendo(true); }}>
      <Undo2 size={16} /> Desfazer contrato
    </Button>
  ) : null;
  const assinaram = signers.filter((signer) => (signer.status ?? "").toLowerCase() === "signed").length;
  const mensagens = (
    <>
      {erro ? <Alerta>{erro}</Alerta> : null}
      {aviso ? <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{aviso}</p> : null}
    </>
  );
  return (
    <div className="grid gap-5">
      <CabecalhoPagina
        titulo={data.candidato_nome || data.nome}
        descricao={data.empresa_nome ? textoPlano(data.empresa_nome) : "Empresa não informada"}
        acoes={(
          <>
            {data.id_contratacao ? <Link to={`/contratacoes/${data.id_contratacao}`}><Button type="button" variant="secondary"><ExternalLink size={16} /> Abrir contratação</Button></Link> : null}
            {podeDesfazer ? <Link to={`/termos/${data.id}/editar`}><Button type="button" variant="secondary"><Pencil size={16} /> Editar dados</Button></Link> : null}
          </>
        )}
      >
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-500">Termo de compromisso de estágio</span>
          <Badge value={data.status}>{labels[data.status] ?? data.status}</Badge>
        </div>
        {gerado ? (
          <ol className="mt-2 flex flex-wrap items-center gap-2 text-xs font-semibold">
            <li className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1 text-emerald-800"><Check size={12} /> TCE gerado</li>
            <li className="rounded-full bg-cyan-700 px-3 py-1 text-white">Agora: enviar para assinatura</li>
          </ol>
        ) : null}
      </CabecalhoPagina>
      {gerado ? (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start">
          <Card className="grid gap-3">
            <div>
              <h2 className="text-[15px] font-bold text-navy-900">Conferir o PDF</h2>
              <p className="text-sm text-slate-500">Se algo estiver errado, use “Editar dados” e gere de novo antes de enviar.</p>
            </div>
            <PdfPreview id={data.id} />
          </Card>
          <Card className="grid gap-4 xl:sticky xl:top-4">
            <div>
              <h2 className="text-[15px] font-bold text-navy-900">Enviar para assinatura</h2>
              <p className="text-sm text-slate-500">A ZapSign recebe o documento e cada pessoa abaixo recebe o e-mail de assinatura da DNA Work.</p>
            </div>
            <ul className="grid gap-2">
              {signers.map((signer) => (
                <li key={`${signer.nome}-${signer.email}`} className="rounded-lg bg-slate-50 px-3 py-2">
                  <NomeSignatario termo={data} signer={signer} padrao="Signatário" />
                  <p className="truncate text-xs text-slate-500">{signer.email || "Sem e-mail"}</p>
                </li>
              ))}
            </ul>
            {mensagens}
            <div className="grid gap-2">
              <Button type="button" disabled={enviar.isPending} onClick={() => enviar.mutate()}><Send size={16} /> {enviar.isPending ? "Enviando…" : "Enviar para assinatura"}</Button>
              <Button type="button" variant="secondary" disabled={email.isPending} onClick={() => email.mutate()}><Mail size={16} /> {email.isPending ? "Enviando e-mail…" : "Enviar PDF por e-mail"}</Button>
              <Button type="button" variant="secondary" disabled={escola.isPending} onClick={() => escola.mutate()}><GraduationCap size={16} /> {escola.isPending ? "Enviando…" : "Pedir assinatura da escola"}</Button>
            </div>
            <div className="grid gap-2 border-t border-slate-100 pt-4">
              <div>
                <h3 className="text-[13px] font-bold text-navy-900">Ou assinar em papel</h3>
                <p className="text-sm text-slate-500">Baixe o TCE com o nome de cada parte embaixo da linha, imprima e colha as assinaturas a caneta. Depois, anexe aqui o termo assinado (PDF, JPG ou PNG): ele fica como assinado.</p>
              </div>
              <BotaoPapel id={data.id} onErro={setErro} />
              <AnexarPapel id={data.id} onFeito={(mensagem) => void papelAnexado(mensagem)} onErro={setErro} />
            </div>
            <div className="grid gap-2 border-t border-slate-100 pt-4">
              <p className="text-sm text-slate-500">O estagiário não vai mais começar? Desfaça o contrato sem gerar rescisão.</p>
              {botaoDesfazer}
            </div>
          </Card>
        </div>
      ) : (
        <Card className="grid gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-bold text-navy-900">Assinaturas</h2>
              <p className="text-sm text-slate-500">
                {data.assinado_papel_em
                  ? <>Assinado em papel; arquivo anexado em <span className="font-semibold tabular-nums text-slate-700">{new Date(data.assinado_papel_em).toLocaleDateString("pt-BR")}</span>.</>
                  : <><span className="font-semibold tabular-nums text-slate-700">{assinaram} de {signers.length}</span> {cancelado ? `${assinaram === 1 ? "tinha assinado" : "tinham assinado"} antes do cancelamento.` : `${assinaram === 1 ? "assinou" : "assinaram"}. Copie o link de quem ainda não assinou para mandar por outro canal.`}</>}
              </p>
            </div>
            {data.arquivo_assinado ? (
              <div className="flex flex-wrap gap-2">
                {data.assinado_papel_em ? (
                  <Button type="button" variant="secondary" aria-expanded={vendoAssinado} onClick={() => setVendoAssinado((atual) => !atual)}>
                    {vendoAssinado ? <><EyeOff size={16} /> Ocultar termo assinado</> : <><Eye size={16} /> Ver termo assinado</>}
                  </Button>
                ) : null}
                {data.assinado_papel_em
                  ? <a href={data.arquivo_assinado} download><Button type="button"><Download size={16} /> Baixar termo assinado</Button></a>
                  : <a href={data.arquivo_assinado} target="_blank" rel="noreferrer"><Button type="button"><Download size={16} /> Baixar PDF assinado</Button></a>}
              </div>
            ) : null}
          </div>
          {data.assinado_papel_em && vendoAssinado ? <ArquivoAssinadoPreview key={data.assinado_papel_em} id={data.id} /> : null}
          <ul className="grid">
            {signers.map((signer) => (
              <li key={signer.email} className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 py-3">
                <div className="min-w-0">
                  <NomeSignatario termo={data} signer={signer} />
                  <p className="truncate text-xs text-slate-500">{signer.email}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <SituacaoSignatario status={signer.status} />
                  {signer.url && podeDesfazer ? (
                    <>
                      <button type="button" className="acao acao-cyan inline-flex items-center gap-1" onClick={() => void copiar(signer.url!)}>
                        {copiado === signer.url ? <><Check size={13} /> Link copiado</> : <><Copy size={13} /> Copiar link</>}
                      </button>
                      <a className="acao acao-cyan inline-flex items-center gap-1" href={signer.url} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Abrir assinatura</a>
                    </>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          {mensagens}
          {cancelado ? (
            <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
              Termo cancelado: os links de assinatura não valem mais. Para um novo contrato, gere outro TCE.
            </p>
          ) : (
          <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
            {!data.assinado_papel_em ? <Button type="button" variant="secondary" disabled={assinatura.isPending} onClick={() => assinatura.mutate()}><RefreshCw size={16} /> {assinatura.isPending ? "Enviando…" : "Reenviar e-mails de assinatura"}</Button> : null}
            <Button type="button" variant="secondary" disabled={escola.isPending} onClick={() => escola.mutate()}><GraduationCap size={16} /> {escola.isPending ? "Enviando…" : "Pedir assinatura da escola"}</Button>
            <Button type="button" variant="secondary" disabled={email.isPending} onClick={() => email.mutate()}><Mail size={16} /> {email.isPending ? "Enviando e-mail…" : "Enviar PDF por e-mail"}</Button>
            {data.status !== "assinado" ? <BotaoPapel id={data.id} onErro={setErro} /> : null}
            {data.status !== "assinado" || data.assinado_papel_em
              ? <AnexarPapel id={data.id} trocar={Boolean(data.assinado_papel_em)} onFeito={(mensagem) => void papelAnexado(mensagem)} onErro={setErro} />
              : null}
            {botaoDesfazer}
          </div>
          )}
        </Card>
      )}
      {desfazendo ? (
        <ModalDesfazer
          id={data.id}
          onFechar={() => setDesfazendo(false)}
          onFeito={(mensagem) => { setDesfazendo(false); setErro(""); setAviso(mensagem); }}
        />
      ) : null}
    </div>
  );
}

/** Situação de cada signatário na ZapSign (signed, new, link-opened, refused…) em português. */
function SituacaoSignatario({ status }: { status: string | null | undefined }) {
  const valor = (status ?? "").toLowerCase();
  if (valor === "signed") return <Badge value="assinado">Assinou</Badge>;
  if (valor.includes("refus")) return <Badge value="recusado">Recusou</Badge>;
  if (valor === "link-opened") return <Badge value="enviado">Abriu o link</Badge>;
  return <Badge value="enviado">Aguardando</Badge>;
}
