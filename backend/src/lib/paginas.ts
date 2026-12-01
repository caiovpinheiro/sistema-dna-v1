export const PAGINAS = [
  { id: "painel", nome: "Painel", grupo: "Geral" },
  { id: "triagem", nome: "Triagem", grupo: "Geral" },
  { id: "candidatos", nome: "Candidatos", grupo: "Geral" },
  { id: "empresas", nome: "Empresas", grupo: "Geral" },
  { id: "vagas", nome: "Consultar vagas", grupo: "Vagas" },
  { id: "vagas-modelos", nome: "Consultar modelos", grupo: "Vagas" },
  { id: "vagas-modelo", nome: "Cadastrar modelo", grupo: "Vagas" },
  { id: "processos", nome: "Processos", grupo: "Geral" },
  { id: "contratacoes", nome: "Contratações", grupo: "Geral" },
  { id: "termos", nome: "Consultar termos", grupo: "Termos e documentos" },
  { id: "termos-gerar", nome: "Gerar TCE", grupo: "Termos e documentos" },
  { id: "termos-documento", nome: "Gerar documento", grupo: "Termos e documentos" },
  { id: "instituicoes", nome: "Consultar instituições", grupo: "Instituições" },
  { id: "instituicoes-nova", nome: "Cadastrar instituição", grupo: "Instituições" },
  { id: "faturamento", nome: "Gerar faturamento", grupo: "Financeiro" },
  { id: "contas", nome: "Contas a receber", grupo: "Financeiro" },
  { id: "contestacoes", nome: "Contestações de fatura", grupo: "Financeiro" },
  { id: "regua", nome: "Régua de cobrança", grupo: "Financeiro" },
  { id: "procfy", nome: "Relatório Procfy", grupo: "Financeiro" },
  { id: "comissao", nome: "Consultar comissão", grupo: "Comissão" },
  { id: "comissao-empresas", nome: "Empresas da comissão", grupo: "Comissão" },
  { id: "holerite", nome: "Holerite", grupo: "Financeiro" },
  { id: "emails", nome: "E-mails", grupo: "Geral" },
  // Link externo do menu (abre o disparador Infojobs em nova aba): a caixa só mostra ou esconde o item.
  { id: "disparador", nome: "Disparador Infojobs", grupo: "Geral" },
  // Cria deals e dispara WhatsApp pelo CRM: liberada só por quem administra os acessos.
  { id: "disparador-crm", nome: "Disparador pelo CRM", grupo: "Geral" },
  { id: "documentos", nome: "Documentos pendentes", grupo: "Geral" },
  // Assistente DNA AI (/assistente): quem tem esta página pode conversar com o assistente.
  { id: "assistente", nome: "DNA AI", grupo: "Geral" },
] as const;

export const IDS_PAGINA = new Set<string>(PAGINAS.map((pagina) => pagina.id));

const REGRAS_API: Array<[string, string[]]> = [
  ["/api/v1/dashboard", ["painel"]],
  ["/api/v1/triagem", ["triagem"]],
  ["/api/v1/candidatos", ["candidatos"]],
  ["/api/v1/empresas", ["empresas"]],
  ["/api/v1/grupos-empresas", ["empresas"]],
  ["/api/v1/cargos", ["empresas", "vagas", "vagas-modelos", "vagas-modelo"]],
  ["/api/v1/grupos", ["empresas"]],
  ["/api/v1/modalidades", ["vagas", "vagas-modelos", "vagas-modelo"]],
  ["/api/v1/vagas", ["vagas", "vagas-modelos", "vagas-modelo"]],
  ["/api/v1/processos", ["processos"]],
  ["/api/v1/contratacoes", ["contratacoes"]],
  ["/api/v1/tce", ["termos", "termos-gerar"]],
  ["/api/v1/termos", ["termos", "termos-gerar", "termos-documento"]],
  ["/api/v1/emails", ["emails"]],
  ["/api/v1/contestacoes", ["contestacoes", "contas"]],
  ["/api/v1/asaas/regua", ["regua"]],
  ["/api/v1/asaas", ["contas", "faturamento"]],
  ["/api/v1/faturamento/relatorio", ["faturamento", "contas"]],
  ["/api/v1/faturamento", ["faturamento"]],
  ["/api/v1/procfy", ["procfy"]],
  ["/api/v1/comissao/empresas", ["comissao-empresas"]],
  ["/api/v1/comissao", ["comissao"]],
  ["/api/v1/holerite", ["holerite"]],
  ["/api/v1/documentos-pendentes", ["documentos"]],
  ["/api/v1/modelos", ["vagas-modelos", "vagas-modelo"]],
  ["/api/v1/disparo-crm", ["disparador-crm"]],
  ["/api/v1/instituicoes/nova", ["instituicoes-nova"]],
  ["/api/v1/instituicoes", ["instituicoes", "instituicoes-nova"]],
  ["/api/v1/assistente", ["assistente"]],
];

export function paginasDaApi(path: string): string[] {
  const regra = REGRAS_API.find(([prefixo]) => path === prefixo || path.startsWith(`${prefixo}/`));
  return regra?.[1] ?? [];
}
