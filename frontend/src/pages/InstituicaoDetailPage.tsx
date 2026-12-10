import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { FormularioInstituicao, ROTULO_CAMPO, alteracoes, type DadosInstituicao } from "@/components/instituicao-formulario";
import { Alerta, CabecalhoPagina } from "@/components/pagina";
import { Badge, Button, Skeleton } from "@/components/ui";
import { ApiError, api } from "@/lib/api";
import { dateBr, textoPlano } from "@/lib/format";

type Ficha = {
  id: string;
  dados: DadosInstituicao;
  sem_coluna: string[];
  convenio: { disponivel: boolean; conveniada: "Sim" | "Não"; tem_registro: boolean; data_inicio: string; data_termino: string };
  experiencia: string;
};

/** Ficha da instituição: os mesmos blocos do cadastro, já preenchidos, com "Salvar alterações". */
export function InstituicaoDetailPage() {
  const { id = "" } = useParams();
  const queryClient = useQueryClient();
  const [resultado, setResultado] = useState<{ ignorados: string[] } | null>(null);
  const ficha = useQuery({
    queryKey: ["instituicao", id],
    queryFn: () => api<Ficha>(`/api/v1/instituicoes/${encodeURIComponent(id)}`),
    enabled: Boolean(id),
    // O formulário remonta quando os dados chegam de novo: não recarregar sozinho para não apagar o que está sendo digitado.
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  });
  const salvar = useMutation({
    mutationFn: (mudancas: DadosInstituicao) => api<{ id: string; ignorados: string[] }>(`/api/v1/instituicoes/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(mudancas) }),
    onSuccess: async (resposta) => {
      setResultado({ ignorados: resposta.data.ignorados });
      await queryClient.invalidateQueries({ queryKey: ["instituicoes"] });
      await queryClient.invalidateQueries({ queryKey: ["instituicao", id] });
    },
  });

  if (ficha.isLoading) return <Skeleton className="h-96" />;
  if (ficha.isError || !ficha.data) {
    const naoAchou = ficha.error instanceof ApiError && ficha.error.status === 404;
    return (
      <div className="grid gap-5">
        <CabecalhoPagina titulo={naoAchou ? "Instituição não encontrada" : "Instituição"} acoes={<Link to="/instituicoes"><Button variant="secondary">Ver instituições</Button></Link>} />
        <Alerta>{naoAchou ? "Ela pode ter sido apagada no sistema antigo." : `Não foi possível abrir a instituição. ${ficha.error instanceof Error ? ficha.error.message : ""}`}</Alerta>
      </div>
    );
  }

  const { dados, convenio, sem_coluna } = ficha.data.data;
  const inicial: DadosInstituicao = {
    ...dados,
    conveniada: convenio.conveniada,
    convenio_inicio: convenio.data_inicio,
    convenio_termino: convenio.data_termino,
  };
  const nome = textoPlano(dados.nome_fantasia) || textoPlano(dados.razao_social) || "Instituição";
  const ativo = convenio.conveniada === "Sim";
  const periodo = ativo ? `de ${dateBr(convenio.data_inicio)} ${convenio.data_termino ? `até ${dateBr(convenio.data_termino)}` : "por prazo indeterminado"}` : null;

  return (
    <FormularioInstituicao
      // Remonta com os dados novos depois de salvar (o formulário guarda o próprio estado).
      key={ficha.dataUpdatedAt}
      inicial={inicial}
      titulo={nome}
      descricao={(
        <span className="flex flex-wrap items-center gap-2">
          <Badge value={ativo ? "ativa" : "encerrada"}>{ativo ? "Conveniada" : "Sem convênio"}</Badge>
          {periodo ? <span className="text-sm text-slate-500">{periodo}</span> : null}
          {dados.razao_social && textoPlano(dados.razao_social) !== nome ? <span className="text-sm text-slate-500">· {textoPlano(dados.razao_social)}</span> : null}
        </span>
      )}
      acoes={<Link to="/instituicoes"><Button type="button" variant="secondary">Ver instituições</Button></Link>}
      aviso={resultado ? (
        <Alerta tom={resultado.ignorados.length ? "aviso" : "info"}>
          Alterações salvas.
          {resultado.ignorados.length ? ` Estes campos não têm coluna no banco e não foram gravados: ${resultado.ignorados.map((chave) => ROTULO_CAMPO[chave] ?? chave).join(", ")}.` : ""}
        </Alerta>
      ) : null}
      textoBotao="Salvar alterações"
      textoRodape="Só os campos alterados são gravados. Apagar um campo limpa o valor no banco."
      salvando={salvar.isPending}
      erro={salvar.isError ? salvar.error.message : null}
      semColuna={sem_coluna}
      convenioDisponivel={convenio.disponivel}
      exigeMudanca
      onSalvar={(atual) => { setResultado(null); salvar.mutate(alteracoes(inicial, atual)); }}
    />
  );
}
