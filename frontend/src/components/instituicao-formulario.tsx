import { Check, Save } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Alerta, CabecalhoPagina } from "@/components/pagina";
import { Button, Field, Input, Select } from "@/components/ui";

/** Campos do formulário de instituição (cadastro e ficha), todos em texto. Datas do convênio em AAAA-MM-DD. */
export type DadosInstituicao = Record<string, string>;

export const DADOS_INICIAIS: DadosInstituicao = { tipo_ensino: "Ensino Médio", tipo_instituicao: "", conveniada: "" };

const TIPOS_ENSINO = ["Ensino Médio", "Ensino Superior", "Ensino Supletivo", "Ensino Técnico"];
const CAMPOS_CONVENIO = ["conveniada", "convenio_inicio", "convenio_termino"];

export const ROTULO_CAMPO: Record<string, string> = {
  tipo_ensino: "Tipo de ensino", tipo_instituicao: "Tipo de instituição", cnpj_inep: "CNPJ / INEP", ie_im: "IE / IM", mantenedora: "Mantenedora",
  razao_social: "Razão social", nome_fantasia: "Nome fantasia", diretor: "Diretor", diretor_email: "E-mail do diretor", diretor_cpf: "CPF do diretor",
  diretor_rg: "RG do diretor", representante_legal: "Representante legal", representante_cpf: "CPF do representante", representante_cargo: "Cargo do representante",
  representante_email: "E-mail do representante", telefone: "Telefone", telefone2: "Segundo telefone", email: "E-mail", cep: "CEP", logradouro: "Rua",
  numero: "Número", complemento: "Complemento", bairro: "Bairro", cidade: "Cidade", uf: "UF", latitude: "Latitude", longitude: "Longitude",
  conveniada: "Convênio",
};

function hoje() {
  const agora = new Date();
  return `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, "0")}-${String(agora.getDate()).padStart(2, "0")}`;
}

/**
 * Só o que mudou em relação ao que veio do banco (edição). Convênio vai inteiro quando qualquer parte dele mudou,
 * para o backend gravar situação e período juntos.
 */
export function alteracoes(inicial: DadosInstituicao, atual: DadosInstituicao) {
  const mudou: DadosInstituicao = {};
  for (const [chave, valor] of Object.entries(atual)) {
    if (CAMPOS_CONVENIO.includes(chave)) continue;
    if ((inicial[chave] ?? "") !== (valor ?? "")) mudou[chave] = valor ?? "";
  }
  if (CAMPOS_CONVENIO.some((chave) => (inicial[chave] ?? "") !== (atual[chave] ?? ""))) {
    for (const chave of CAMPOS_CONVENIO) mudou[chave] = atual[chave] ?? "";
  }
  return mudou;
}

export function FormularioInstituicao({ inicial, titulo, descricao, acoes, aviso, textoBotao, textoRodape, salvando, erro, semColuna = [], convenioDisponivel = true, exigeMudanca = false, onSalvar }: {
  inicial: DadosInstituicao;
  titulo: string;
  descricao: ReactNode;
  acoes?: ReactNode;
  /** Mensagem acima dos blocos (ex.: "Alterações salvas"). */
  aviso?: ReactNode;
  textoBotao: string;
  textoRodape: string;
  salvando: boolean;
  erro?: string | null;
  /** Campos sem coluna no banco: ficam desabilitados na edição. */
  semColuna?: string[];
  convenioDisponivel?: boolean;
  /** Edição: o botão só libera quando algum campo mudou. */
  exigeMudanca?: boolean;
  onSalvar: (dados: DadosInstituicao) => void;
}) {
  const [dados, setDados] = useState<DadosInstituicao>(inicial);
  const semCampo = new Set(semColuna);
  const campo = (chave: string) => ({
    value: dados[chave] ?? "",
    disabled: semCampo.has(chave),
    title: semCampo.has(chave) ? "Este campo não tem coluna no cadastro de instituições do banco." : undefined,
    onChange: (event: { target: { value: string } }) => setDados((atual) => ({ ...atual, [chave]: event.target.value })),
  });
  const conveniada = dados.conveniada ?? "";
  const periodoInvalido = conveniada === "Sim" && Boolean(dados.convenio_inicio) && Boolean(dados.convenio_termino) && dados.convenio_termino < dados.convenio_inicio;
  const razaoOk = (dados.razao_social ?? "").trim().length >= 3;
  const convenioOk = conveniada === "Sim" || conveniada === "Não";
  const mudou = !exigeMudanca || Object.keys(alteracoes(inicial, dados)).length > 0;
  const podeSalvar = razaoOk && convenioOk && !periodoInvalido && mudou && !salvando;
  const tiposEnsino = dados.tipo_ensino && !TIPOS_ENSINO.includes(dados.tipo_ensino) ? [dados.tipo_ensino, ...TIPOS_ENSINO] : TIPOS_ENSINO;

  const blocos = [
    { id: "inst-dados", titulo: "Instituição", feitos: ["razao_social", "nome_fantasia", "cnpj_inep", "tipo_instituicao"].filter((chave) => (dados[chave] ?? "").trim()).length, total: 4 },
    { id: "inst-convenio", titulo: "Convênio", feitos: convenioOk ? 1 : 0, total: 1 },
    { id: "inst-direcao", titulo: "Direção e representante", feitos: ["diretor", "representante_legal", "representante_email"].filter((chave) => (dados[chave] ?? "").trim()).length, total: 3 },
    { id: "inst-contato", titulo: "Contato", feitos: ["telefone", "email"].filter((chave) => (dados[chave] ?? "").trim()).length, total: 2 },
    { id: "inst-endereco", titulo: "Endereço", feitos: ["cep", "logradouro", "numero", "cidade", "uf"].filter((chave) => (dados[chave] ?? "").trim()).length, total: 5 },
  ];
  const texto = (rotulo: string, chave: string, span: string, extra: Record<string, unknown> = {}) => (
    <div className={span}>
      <Field label={rotulo}><Input aria-label={rotulo} {...campo(chave)} {...extra} /></Field>
    </div>
  );
  function escolherConvenio(valor: string) {
    setDados((atual) => ({
      ...atual,
      conveniada: valor,
      // Ao marcar conveniada pela primeira vez, o início sugerido é hoje.
      convenio_inicio: valor === "Sim" && !atual.convenio_inicio ? hoje() : atual.convenio_inicio ?? "",
    }));
  }
  const pendencias = [
    !razaoOk ? "a razão social (bloco 1)" : null,
    !convenioOk ? "se a instituição é conveniada (bloco 2)" : null,
  ].filter(Boolean);

  return (
    <form autoComplete="off" className="grid gap-5" onSubmit={(event) => { event.preventDefault(); if (podeSalvar) onSalvar(dados); }}>
      <CabecalhoPagina titulo={titulo} descricao={descricao} acoes={acoes} />
      {aviso}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_18rem] xl:items-start">
        <div className="grid min-w-0 gap-4">
          <BlocoNumerado id="inst-dados" numero={1} titulo="Instituição" texto="Nomes e documentos como aparecem no convênio.">
            <Grade12>
              {texto("Razão social (obrigatória)", "razao_social", "sm:col-span-7")}
              {texto("Nome fantasia", "nome_fantasia", "sm:col-span-5")}
              <div className="sm:col-span-4">
                <Field label="Tipo de ensino">
                  <Select aria-label="Tipo de ensino" {...campo("tipo_ensino")}>
                    {tiposEnsino.map((tipo) => <option key={tipo} value={tipo}>{tipo.charAt(0) + tipo.slice(1).toLowerCase()}</option>)}
                  </Select>
                </Field>
              </div>
              <div className="sm:col-span-3">
                <Field label="Tipo de instituição">
                  <Select aria-label="Tipo de instituição" {...campo("tipo_instituicao")}>
                    <option value="">Selecione</option>
                    <option value="Particular">Particular</option>
                    <option value="Pública">Pública</option>
                  </Select>
                </Field>
              </div>
              {texto("CNPJ ou INEP", "cnpj_inep", "sm:col-span-5", { placeholder: "00.000.000/0000-00 ou código INEP" })}
              {texto("Mantenedora", "mantenedora", "sm:col-span-8")}
              {texto("IE / IM", "ie_im", "sm:col-span-4")}
            </Grade12>
          </BlocoNumerado>

          <BlocoNumerado id="inst-convenio" numero={2} titulo="Convênio" texto="Confirme se a instituição tem convênio de estágio com a DNA. É o que aparece na coluna Convênio da consulta.">
            {!convenioDisponivel ? (
              <Alerta tom="aviso">A tabela de convênios não existe neste banco: a escolha não será gravada.</Alerta>
            ) : null}
            <div role="radiogroup" aria-label="A instituição é conveniada?" className="grid gap-2 sm:grid-cols-2">
              {[
                { valor: "Sim", titulo: "Sim, é conveniada", texto: "Tem convênio de estágio ativo com a DNA." },
                { valor: "Não", titulo: "Não, sem convênio", texto: "Ainda não tem convênio (ou ele foi encerrado)." },
              ].map((opcao) => {
                const marcada = conveniada === opcao.valor;
                return (
                  <button
                    key={opcao.valor}
                    type="button"
                    role="radio"
                    aria-checked={marcada}
                    onClick={() => escolherConvenio(opcao.valor)}
                    className={marcada
                      ? "flex items-start gap-3 rounded-lg border-2 border-cyan-700 bg-cyan-50 p-3 text-left"
                      : "flex items-start gap-3 rounded-lg border-2 border-slate-200 bg-white p-3 text-left hover:border-slate-300"}
                  >
                    <span className={marcada ? "mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full border-2 border-cyan-700" : "mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 border-slate-300"}>
                      {marcada ? <span className="h-2 w-2 rounded-full bg-cyan-700" /> : null}
                    </span>
                    <span>
                      <span className="block text-sm font-semibold text-navy-900">{opcao.titulo}</span>
                      <span className="block text-xs text-slate-500">{opcao.texto}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            {conveniada === "Sim" ? (
              <Grade12>
                {texto("Início do convênio", "convenio_inicio", "sm:col-span-4", { type: "date" })}
                <div className="sm:col-span-4">
                  <Field label="Término do convênio" error={periodoInvalido ? "O término não pode ser antes do início." : undefined}>
                    <Input aria-label="Término do convênio" type="date" {...campo("convenio_termino")} />
                  </Field>
                </div>
                <p className="self-end pb-2 text-xs text-slate-500 sm:col-span-4">Sem término, aparece como “prazo indeterminado”.</p>
              </Grade12>
            ) : null}
          </BlocoNumerado>

          <BlocoNumerado id="inst-direcao" numero={3} titulo="Direção e representante legal" texto="Quem dirige a escola e quem assina os termos de estágio.">
            <Subtitulo12>Diretor</Subtitulo12>
            <Grade12>
              {texto("Nome do diretor", "diretor", "sm:col-span-6")}
              {texto("E-mail do diretor", "diretor_email", "sm:col-span-6", { type: "email", placeholder: "diretor@escola.edu.br" })}
              {texto("CPF do diretor", "diretor_cpf", "sm:col-span-4", { placeholder: "000.000.000-00", inputMode: "numeric" })}
              {texto("RG do diretor", "diretor_rg", "sm:col-span-4")}
            </Grade12>
            <Subtitulo12>Representante legal (assina o TCE)</Subtitulo12>
            <Grade12>
              {texto("Nome do representante", "representante_legal", "sm:col-span-6")}
              {texto("Cargo", "representante_cargo", "sm:col-span-6", { placeholder: "Ex.: Diretora, Coordenador de estágio" })}
              {texto("CPF do representante", "representante_cpf", "sm:col-span-4", { placeholder: "000.000.000-00", inputMode: "numeric" })}
              {texto("E-mail do representante", "representante_email", "sm:col-span-8", { type: "email", placeholder: "Recebe o TCE para assinar" })}
            </Grade12>
          </BlocoNumerado>

          <BlocoNumerado id="inst-contato" numero={4} titulo="Contato" texto="Telefones e e-mail da secretaria.">
            <Grade12>
              {texto("Telefone", "telefone", "sm:col-span-3", { placeholder: "(11) 0000-0000", inputMode: "tel" })}
              {texto("Outro telefone", "telefone2", "sm:col-span-3", { placeholder: "(11) 90000-0000", inputMode: "tel" })}
              {texto("E-mail da secretaria", "email", "sm:col-span-6", { type: "email", placeholder: "secretaria@escola.edu.br" })}
            </Grade12>
          </BlocoNumerado>

          <BlocoNumerado id="inst-endereco" numero={5} titulo="Endereço" texto="Da unidade onde o estagiário estuda.">
            <Grade12>
              {texto("CEP", "cep", "sm:col-span-3", { placeholder: "00000-000", inputMode: "numeric" })}
              {texto("Rua", "logradouro", "sm:col-span-7")}
              {texto("Número", "numero", "sm:col-span-2")}
              {texto("Complemento", "complemento", "sm:col-span-4")}
              {texto("Bairro", "bairro", "sm:col-span-4")}
              {texto("Cidade", "cidade", "sm:col-span-3")}
              {texto("UF", "uf", "sm:col-span-1", { placeholder: "SP", maxLength: 2, className: "uppercase" })}
              {texto("Latitude (se souber)", "latitude", "sm:col-span-3", { placeholder: "-23.5505" })}
              {texto("Longitude (se souber)", "longitude", "sm:col-span-3", { placeholder: "-46.6333" })}
            </Grade12>
          </BlocoNumerado>
        </div>

        <aside className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm xl:sticky xl:top-0">
          <div>
            <p className="text-[15px] font-bold text-navy-900">{textoBotao}</p>
            <p className="text-sm text-slate-500">Campos principais preenchidos em cada bloco. Clique para ir até ele.</p>
          </div>
          <ol className="grid gap-1">
            {blocos.map((bloco) => (
              <li key={bloco.id}>
                <a href={`#${bloco.id}`} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
                  <span className={bloco.feitos === bloco.total ? "grid h-5 w-5 shrink-0 place-items-center rounded-full bg-emerald-500 text-white" : "grid h-5 w-5 shrink-0 place-items-center rounded-full bg-slate-100"}>
                    {bloco.feitos === bloco.total ? <Check size={12} /> : null}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-slate-700">{bloco.titulo}</span>
                  <span className="tabular-nums text-xs text-slate-500">{bloco.feitos}/{bloco.total}</span>
                </a>
              </li>
            ))}
          </ol>
          {pendencias.length ? <Alerta tom="aviso">Informe {pendencias.join(" e ")} para liberar o botão.</Alerta> : null}
          {erro ? <Alerta>{erro}</Alerta> : null}
          <Button type="submit" className="h-11 w-full" disabled={!podeSalvar}><Save size={16} /> {salvando ? "Salvando…" : textoBotao}</Button>
          <p className="text-xs text-slate-500">{textoRodape}</p>
        </aside>
      </div>
    </form>
  );
}

function BlocoNumerado({ id, numero, titulo, texto, children }: { id: string; numero: number; titulo: string; texto: string; children: ReactNode }) {
  return (
    <section id={id} className="grid scroll-mt-4 gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm md:p-5">
      <header className="flex items-start gap-3">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-cyan-700 text-sm font-bold text-white">{numero}</span>
        <div>
          <h2 className="text-base font-bold text-navy-900">{titulo}</h2>
          <p className="text-sm text-slate-500">{texto}</p>
        </div>
      </header>
      {children}
    </section>
  );
}

function Grade12({ children }: { children: ReactNode }) {
  return <div className="grid gap-3 sm:grid-cols-12">{children}</div>;
}

function Subtitulo12({ children }: { children: ReactNode }) {
  return <p className="-mb-1 border-b border-slate-200 pb-1.5 text-sm font-semibold text-slate-700">{children}</p>;
}
