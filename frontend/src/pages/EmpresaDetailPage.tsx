import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Copy, KeyRound, Pencil, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { CobrancaEmpresa, type ValorEmpresa } from "@/components/cobranca-empresa";
import { useConfirmacao } from "@/components/confirmacao";
import { Alerta, CabecalhoPagina } from "@/components/pagina";
import { Badge, Button, Card, Input, Skeleton } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { dataHoraBr, dateBr, formatCnpj, formatPhone, regimeLabel, situacaoLabel, textoPlano } from "@/lib/format";

type Company = {
  id_empresa: string; razao_social: string; nome_fantasia: string | null; cnpj: string; email: string | null;
  telefone: string | null; celular: string | null; cep: string | null; logradouro: string | null; numero: string | null;
  complemento: string | null; bairro: string | null; cidade: string | null; uf: string | null; responsavel: string | null;
  matriz: string | null; ie: string | null; site: string | null; obs: string | null; status: number | null;
  /** Empresa que paga por esta (o boleto sai no CNPJ dela); null = a própria empresa é cobrada. */
  cobranca_por?: { id: string; nome: string; cnpj: string } | null;
  acesso_portal?: boolean;
  portal?: { ativo: boolean; email: string | null; nome: string | null; outras?: string[] };
  uso_portal?: { ultimo_login: string | null; ultimo_uso: string | null; logins: number; email: string | null } | null;
};
type Job = { id_vaga: string; cargo: string; regime: string; situacao: string; quantidade_posicoes: number | null; ocupadas: number; disponiveis: number | null; codigo: string | null; dataabertura: string | null };

const ORDEM_SITUACAO = ["aberta", "pausada", "contratada", "fechada"];

/** Abertas primeiro, depois pausadas, contratadas e fechadas; dentro de cada uma, a mais recente primeiro. */
function ordenarVagas(lista: Job[]) {
  const posicao = (situacao: string) => {
    const indice = ORDEM_SITUACAO.indexOf(situacao);
    return indice < 0 ? ORDEM_SITUACAO.length : indice;
  };
  return [...lista].sort((a, b) => posicao(a.situacao) - posicao(b.situacao) || (b.dataabertura ?? "").localeCompare(a.dataabertura ?? ""));
}

type Contract = { id_contratacao: number; candidato_nome: string | null; cargo: string | null; situacao: string };

export function EmpresaDetailPage() {
  const { id } = useParams();
  // Aviso que a edição manda ao salvar (o que aconteceu com o login do portal).
  const avisoEdicao = (useLocation().state as { aviso?: string } | null)?.aviso ?? "";
  const company = useQuery({ queryKey: ["empresa", id], queryFn: () => api<Company>(`/api/v1/empresas/${id}`) });
  // Todas as vagas da empresa (a API devolve 20 por página por padrão): de 100 em 100, até 1.000.
  const jobs = useQuery({
    queryKey: ["empresa-vagas", id],
    queryFn: async () => {
      const todas: Job[] = [];
      for (let page = 1; page <= 10; page += 1) {
        const resposta = await api<Job[]>(`/api/v1/empresas/${id}/vagas?page=${page}&pageSize=100`);
        todas.push(...resposta.data);
        if (resposta.data.length < 100) break;
      }
      return { data: todas };
    },
  });
  const contracts = useQuery({ queryKey: ["empresa-contratos", id], queryFn: () => api<Contract[]>(`/api/v1/empresas/${id}/contratacoes`) });
  const cobranca = useQuery({ queryKey: ["empresa-cobranca", id], queryFn: () => api<ValorEmpresa | null>(`/api/v1/empresas/${id}/cobranca`) });
  if (company.isLoading) return <Skeleton className="h-64" />;
  if (!company.data) {
    return (
      <div className="grid gap-3">
        <Alerta>Empresa não encontrada. Ela pode ter sido removida ou o endereço está errado.</Alerta>
        <Link className="text-sm font-semibold text-cyan-700" to="/empresas">Voltar para as empresas</Link>
      </div>
    );
  }
  const data = company.data.data;
  const nome = textoPlano(data.nome_fantasia || data.razao_social);
  const endereco = [[data.logradouro, data.numero, data.complemento].filter(Boolean).join(", "), data.bairro, data.cep].filter(Boolean).join(" · ");
  const telefones = [data.telefone, data.celular].filter(Boolean).map((item) => formatPhone(item)).join(" · ");
  const listaVagas = jobs.data ? ordenarVagas(jobs.data.data) : [];
  const listaContratos = contracts.data?.data ?? [];
  return (
    <div className="grid gap-5">
      {avisoEdicao ? <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{avisoEdicao}</p> : null}
      <CabecalhoPagina
        titulo={nome}
        descricao={[data.nome_fantasia ? textoPlano(data.razao_social) : null, formatCnpj(data.cnpj)].filter(Boolean).join(" · ")}
        acoes={(
          <>
            <Link to={`/empresas/${id}/editar`}><Button variant="secondary"><Pencil size={16} /> Editar</Button></Link>
            <Link to="/grupos-empresas?aba=vaga"><Button><Plus size={16} /> Nova vaga</Button></Link>
          </>
        )}
      >
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {data.status === 1 || data.status === 0 ? <Badge value={data.status === 1 ? "ativa" : "encerrada"}>{data.status === 1 ? "Ativa" : "Inativa"}</Badge> : null}
        </div>
      </CabecalhoPagina>
      <Card className="grid gap-3">
        <h2 className="text-[15px] font-bold text-navy-900">Dados da empresa</h2>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          <Dado rotulo="Cidade">{[data.cidade, data.uf].filter(Boolean).join(" / ") || "Não informada"}</Dado>
          <Dado rotulo="Endereço" largo>{endereco || "Não informado"}</Dado>
          <Dado rotulo="Responsável">{data.responsavel || "Não informado"}</Dado>
          <Dado rotulo="E-mail">{data.email || "Não informado"}</Dado>
          <Dado rotulo="Telefone">{telefones || "Não informado"}</Dado>
          <Dado rotulo="Cobrança">
            {data.cobranca_por ? (
              <>Pelo CNPJ de <Link className="font-semibold text-cyan-700 hover:underline" to={`/empresas/${data.cobranca_por.id}`}>{textoPlano(data.cobranca_por.nome)}</Link> · {formatCnpj(data.cobranca_por.cnpj)}</>
            ) : "Pela própria empresa"}
          </Dado>
          <Dado rotulo="IE / site">{[data.ie ? `IE ${data.ie}` : "", data.site || ""].filter(Boolean).join(" · ") || "Não informados"}</Dado>
        </dl>
      </Card>
      {cobranca.data?.data ? <CobrancaEmpresa valor={cobranca.data.data} aberto titulo={false} /> : null}
      <div className={data.obs ? "grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:items-start" : "grid gap-5"}>
        <AcessoPortal empresaId={data.id_empresa} emailEmpresa={data.email} portal={data.portal} uso={data.uso_portal} />
        {data.obs ? (
          <Card className="grid gap-2">
            <h2 className="text-[15px] font-bold text-navy-900">Observações</h2>
            <p className="whitespace-pre-line text-sm text-slate-700">{data.obs}</p>
          </Card>
        ) : null}
      </div>
      <Card className="p-0">
        <TituloLista titulo="Vagas" total={jobs.data ? listaVagas.length : null} texto="Abertas primeiro, depois pausadas, contratadas e fechadas." />
        {jobs.isLoading ? <div className="p-4"><Skeleton className="h-24" /></div> : jobs.isError ? <div className="p-4"><Alerta>Não foi possível carregar as vagas.</Alerta></div> : listaVagas.length ? (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Cargo</th>
                  <th>Modalidade</th>
                  <th>Situação</th>
                  <th>Código</th>
                  <th>Aberta em</th>
                  <th><span className="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {listaVagas.map((job) => (
                  <tr key={job.id_vaga}>
                    <td className="max-w-80"><Link className="block truncate" to={`/vagas/${job.id_vaga}`}>{job.cargo}</Link></td>
                    <td className="whitespace-nowrap"><Badge value={job.regime}>{regimeLabel[job.regime] ?? job.regime}</Badge></td>
                    <td className="whitespace-nowrap"><Badge value={job.situacao}>{situacaoLabel[job.situacao] ?? job.situacao}</Badge></td>
                    <td className="whitespace-nowrap tabular-nums text-slate-600">{job.codigo || "—"}</td>
                    <td className="whitespace-nowrap tabular-nums text-slate-600">{dateBr(job.dataabertura)}</td>
                    <td className="w-px whitespace-nowrap text-right">
                      <Link to={`/vagas/${job.id_vaga}`} aria-label={`Abrir ${job.cargo}`} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs">Abrir <ChevronRight size={14} /></Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="px-4 pb-4 text-sm text-slate-500">Nenhuma vaga ligada a esta empresa. Use “Nova vaga” para abrir a primeira.</p>}
      </Card>
      <Card className="p-0">
        <TituloLista titulo="Contratações" total={contracts.data ? listaContratos.length : null} texto="Pessoas contratadas por esta empresa pela DNA Work." />
        {contracts.isLoading ? <div className="p-4"><Skeleton className="h-24" /></div> : contracts.isError ? <div className="p-4"><Alerta>Não foi possível carregar as contratações.</Alerta></div> : listaContratos.length ? (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Candidato</th>
                  <th>Cargo</th>
                  <th>Situação</th>
                  <th><span className="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {listaContratos.map((item) => (
                  <tr key={item.id_contratacao}>
                    <td className="max-w-80"><Link className="block truncate" to={`/contratacoes/${item.id_contratacao}`}>{item.candidato_nome || "Sem nome"}</Link></td>
                    <td className="max-w-80 truncate text-slate-600">{item.cargo || "—"}</td>
                    <td className="whitespace-nowrap"><Badge value={item.situacao}>{situacaoLabel[item.situacao] ?? item.situacao}</Badge></td>
                    <td className="w-px whitespace-nowrap text-right">
                      <Link to={`/contratacoes/${item.id_contratacao}`} aria-label={`Abrir contratação de ${item.candidato_nome ?? "candidato"}`} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs">Abrir <ChevronRight size={14} /></Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="px-4 pb-4 text-sm text-slate-500">Nenhuma contratação desta empresa ainda.</p>}
      </Card>
    </div>
  );
}

/** Título das listas em card sem padding (tabela encostada nas bordas). */
function TituloLista({ titulo, total, texto }: { titulo: string; total: number | null; texto: string }) {
  return (
    <div className="px-4 pb-3 pt-4">
      <h2 className="text-[15px] font-bold text-navy-900">
        {titulo}{total != null ? <span className="ml-2 text-sm font-semibold tabular-nums text-slate-400">{total}</span> : null}
      </h2>
      <p className="text-sm text-slate-500">{texto}</p>
    </div>
  );
}

/** Par rótulo/valor da ficha. */
function Dado({ rotulo, largo, children }: { rotulo: string; largo?: boolean; children: ReactNode }) {
  return (
    <div className={largo ? "min-w-0 sm:col-span-2" : "min-w-0"}>
      <dt className="text-xs text-slate-500">{rotulo}</dt>
      <dd className="break-words text-sm text-slate-700">{children}</dd>
    </div>
  );
}

function resumoUso(uso: Company["uso_portal"]) {
  if (!uso?.ultimo_login) return "Ainda não entrou no portal.";
  const maisRecente = uso.ultimo_uso && uso.ultimo_uso > uso.ultimo_login ? uso.ultimo_uso : uso.ultimo_login;
  const acao = maisRecente === uso.ultimo_login ? "Última entrada" : "Último uso";
  const entradas = uso.logins === 1 ? "1 entrada" : `${uso.logins} entradas`;
  return `${acao} em ${dataHoraBr(maisRecente)} · ${entradas}.`;
}

function AcessoPortal({ empresaId, emailEmpresa, portal, uso }: { empresaId: string; emailEmpresa: string | null; portal?: Company["portal"]; uso?: Company["uso_portal"] }) {
  const queryClient = useQueryClient();
  const [confirmar, modalConfirmacao] = useConfirmacao();
  const [email, setEmail] = useState(emailEmpresa ?? "");
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  // A senha só existe na resposta de "Gerar": não fica salva, então some ao reabrir a ficha.
  // Guarda de qual empresa ela é, para não aparecer na ficha de outra.
  const [gerada, setGerada] = useState<{ empresaId: string; senha: string } | null>(null);
  const senhaGerada = gerada?.empresaId === empresaId ? gerada.senha : "";
  const acesso = portal ?? { ativo: false, email: null, nome: null };
  type Gerado = NonNullable<Company["portal"]> & { senha: string; criado: boolean; juntado?: boolean; empresas?: string[] };
  const gerar = useMutation({
    mutationFn: async (redefinir: boolean) => {
      const enviar = (juntar: boolean) => api<Gerado>(`/api/v1/empresas/${empresaId}/acesso-portal`, {
        method: "POST",
        body: JSON.stringify({ email: email.trim(), redefinir, ...(juntar ? { juntar: true } : {}) }),
      });
      try {
        return await enviar(false);
      } catch (error) {
        // E-mail que já é login de outra empresa: com a confirmação, esta empresa entra pelo mesmo login.
        if (!(error instanceof ApiError) || error.code !== "EMAIL_EM_USO") throw error;
        if (!(await confirmar({ titulo: "Usar o mesmo login?", mensagem: `${error.message} A empresa vai entrar no portal com o mesmo login e a mesma senha. Continuar?`, confirmar: "Continuar", perigo: false }))) throw error;
        return enviar(true);
      }
    },
    onSuccess: async (resposta) => {
      setErro("");
      setGerada(resposta.data?.senha ? { empresaId, senha: resposta.data.senha } : null);
      setAviso(resposta.data?.juntado
        ? `Pronto: a empresa entra no portal pelo login ${resposta.data.email}, junto com ${(resposta.data.empresas ?? []).join(", ")}. A senha é a desse login.`
        : resposta.data?.criado ? "Acesso criado. Envie o e-mail e a senha para a empresa." : "Nova senha gerada. A anterior deixa de funcionar.");
      await queryClient.invalidateQueries({ queryKey: ["empresa", empresaId] });
      await queryClient.invalidateQueries({ queryKey: ["empresas"] });
    },
    onError: (error) => setErro(error instanceof ApiError ? error.message : "Não foi possível gerar o acesso."),
  });
  const [editandoEmail, setEditandoEmail] = useState(false);
  const [emailNovo, setEmailNovo] = useState("");
  type Troca = { acao: "trocado" | "separado" | "juntado" | "igual"; email: string; empresas?: string[]; senha?: string };
  const trocar = useMutation({
    mutationFn: async (destino: string) => {
      const enviar = (juntar: boolean) => api<Troca>(`/api/v1/empresas/${empresaId}/acesso-portal/email`, {
        method: "POST",
        body: JSON.stringify({ email: destino.trim(), ...(juntar ? { juntar: true } : {}) }),
      });
      try {
        return await enviar(false);
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== "EMAIL_EM_USO") throw error;
        if (!(await confirmar({ titulo: "Usar o mesmo login?", mensagem: `${error.message} A empresa vai entrar no portal com o mesmo login e a mesma senha. Continuar?`, confirmar: "Continuar", perigo: false }))) throw new ApiError(409, "EMAIL_EM_USO", "E-mail de acesso não alterado.");
        return enviar(true);
      }
    },
    onSuccess: async (resposta) => {
      const r = resposta.data;
      setErro("");
      setEditandoEmail(false);
      setGerada(r.senha ? { empresaId, senha: r.senha } : null);
      setAviso(r.acao === "trocado" ? `Pronto: o login do portal agora é ${r.email}. A senha continua a mesma.`
        : r.acao === "separado" ? `O login antigo também abria outras empresas e continua com elas. Esta empresa ganhou um login só dela: ${r.email}. Envie a senha abaixo; no primeiro acesso o portal pede para trocar.`
          : r.acao === "juntado" ? `Pronto: a empresa entra no portal pelo login ${r.email}, junto com ${(r.empresas ?? []).join(", ")}. A senha é a desse login.`
            : `O login do portal já é ${r.email}.`);
      await queryClient.invalidateQueries({ queryKey: ["empresa", empresaId] });
      await queryClient.invalidateQueries({ queryKey: ["empresas"] });
    },
    onError: (error) => setErro(error instanceof ApiError ? error.message : "Não foi possível trocar o e-mail de acesso."),
  });
  const emailDaFicha = (emailEmpresa ?? "").trim().toLowerCase();
  const loginDiferente = acesso.ativo && Boolean(emailDaFicha) && emailDaFicha !== (acesso.email ?? "").trim().toLowerCase();
  async function copiar(valor: string) {
    await navigator.clipboard.writeText(valor);
    setAviso("Copiado.");
  }
  return (
    <Card className="grid gap-3">
      {modalConfirmacao}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-bold text-navy-900">Portal de empresas</h2>
          <p className="text-sm text-slate-500">{resumoUso(uso)}</p>
        </div>
        <Badge value={acesso.ativo ? "ativa" : "encerrada"}>{acesso.ativo ? "Com acesso" : "Sem acesso"}</Badge>
      </div>
      {acesso.ativo ? (
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          <div className="min-w-0">
            <dt className="text-xs text-slate-500">E-mail de acesso</dt>
            <dd className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-700">
              <span className="break-all">{acesso.email || "—"}</span>
              {acesso.email ? <button type="button" className="acao acao-cyan inline-flex items-center gap-1" onClick={() => void copiar(acesso.email!)}><Copy size={12} /> Copiar</button> : null}
            </dd>
            {acesso.outras?.length ? <p className="mt-1 text-xs text-slate-500">Este login também abre: {acesso.outras.join(", ")}.</p> : null}
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-slate-500">Senha</dt>
            {senhaGerada ? (
              <>
                <dd className="flex flex-wrap items-center gap-2 text-sm font-semibold tracking-wide text-slate-700">
                  <span>{senhaGerada}</span>
                  <button type="button" className="acao acao-cyan inline-flex items-center gap-1 tracking-normal" onClick={() => void copiar(senhaGerada)}><Copy size={12} /> Copiar</button>
                </dd>
                <p className="mt-1 text-xs font-semibold text-amber-700">Copie agora. Por segurança, ela não fica salva.</p>
              </>
            ) : (
              <dd className="text-xs text-slate-500">Por segurança, a senha nunca fica salva no sistema. Para enviar uma senha à empresa, gere uma nova: no primeiro acesso, o portal pede para ela criar outra.</dd>
            )}
          </div>
        </dl>
      ) : (
        <label className="grid gap-1.5 md:max-w-md">
          <span className="text-sm font-medium text-slate-700">E-mail de acesso</span>
          <Input aria-label="E-mail de acesso" type="email" maxLength={255} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="email@empresa.com" />
          <span className="text-xs text-slate-500">Esta empresa ainda não entra no portal. Este e-mail vira o login.</span>
        </label>
      )}
      {loginDiferente && !editandoEmail ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <span>O e-mail da empresa é <strong>{emailDaFicha}</strong>, mas o login do portal é outro.</span>
          <Button type="button" variant="secondary" className="h-8" disabled={trocar.isPending} onClick={() => { setAviso(""); trocar.mutate(emailDaFicha); }}>
            {trocar.isPending ? "Trocando…" : "Usar este e-mail no login"}
          </Button>
        </div>
      ) : null}
      {acesso.ativo && editandoEmail ? (
        <form className="grid gap-2 md:max-w-md" onSubmit={(event) => { event.preventDefault(); setAviso(""); trocar.mutate(emailNovo); }}>
          <span className="text-sm font-medium text-slate-700">Novo e-mail de acesso</span>
          <Input aria-label="Novo e-mail de acesso" type="email" maxLength={255} value={emailNovo} onChange={(event) => setEmailNovo(event.target.value)} placeholder="email@empresa.com" autoFocus />
          <div className="flex gap-2">
            <Button type="submit" disabled={trocar.isPending || !emailNovo.includes("@")}>{trocar.isPending ? "Salvando…" : "Salvar e-mail"}</Button>
            <Button type="button" variant="ghost" onClick={() => setEditandoEmail(false)}>Cancelar</Button>
          </div>
        </form>
      ) : null}
      {erro ? <Alerta>{erro}</Alerta> : null}
      {aviso ? <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{aviso}</p> : null}
      <div>
        {acesso.ativo ? (
          <Button type="button" variant="secondary" disabled={gerar.isPending} onClick={async () => {
            if (!(await confirmar({ titulo: "Gerar nova senha?", mensagem: "A senha atual deixa de funcionar. Gerar uma nova para enviar à empresa?", confirmar: "Gerar nova senha", perigo: true }))) return;
            setAviso("");
            gerar.mutate(true);
          }}><KeyRound size={16} /> {gerar.isPending ? "Gerando…" : "Gerar nova senha"}</Button>
        ) : null}
        {acesso.ativo && !editandoEmail ? (
          <Button type="button" variant="ghost" className="ml-2" onClick={() => { setEmailNovo(emailDaFicha || acesso.email || ""); setEditandoEmail(true); }}><Pencil size={16} /> Trocar e-mail de acesso</Button>
        ) : null}
        {!acesso.ativo ? (
          <Button type="button" disabled={gerar.isPending || !email.includes("@")} onClick={() => { setAviso(""); gerar.mutate(false); }}><KeyRound size={16} /> {gerar.isPending ? "Gerando…" : "Gerar acesso"}</Button>
        ) : null}
      </div>
    </Card>
  );
}
