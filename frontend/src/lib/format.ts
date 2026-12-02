export function digits(value: string): string {
  return value.replace(/\D/g, "");
}

export function formatCpf(value: string | null | undefined): string {
  const raw = digits(value ?? "");
  if (raw.length !== 11) return value || "—";
  return raw.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
}

export function formatCnpj(value: string | null | undefined): string {
  const raw = digits(value ?? "");
  if (raw.length !== 14) return value || "—";
  return raw.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
}

export function formatPhone(value: string | null | undefined): string {
  const raw = digits(value ?? "");
  if (raw.length === 11) return raw.replace(/(\d{2})(\d{5})(\d{4})/, "($1) $2-$3");
  if (raw.length === 10) return raw.replace(/(\d{2})(\d{4})(\d{4})/, "($1) $2-$3");
  return value || "—";
}

export function money(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "—";
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function dateBr(value: string | null | undefined): string {
  if (!value) return "—";
  const [year, month, day] = value.slice(0, 10).replaceAll("/", "-").split("-");
  if (!year || !month || !day || year.length < 4) return value;
  return `${day}/${month}/${year}`;
}

export function dataHoraBr(value: string | null | undefined): string {
  if (!value) return "—";
  const data = new Date(value);
  if (Number.isNaN(data.getTime())) return dateBr(value);
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(data);
}

/** Dias de calendário entre a abertura e hoje. Null se a data não existir ou estiver no futuro. */
export function diasEmAberto(value: string | null | undefined, hoje = new Date()): number | null {
  if (!value) return null;
  const [year, month, day] = value.slice(0, 10).replaceAll("/", "-").split("-").map(Number);
  if (!year || !month || !day || year < 1000) return null;
  const inicio = new Date(year, month - 1, day);
  const atual = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  const dias = Math.round((atual.getTime() - inicio.getTime()) / 86_400_000);
  return Number.isNaN(dias) || dias < 0 ? null : dias;
}

export function textoDiasEmAberto(dias: number): string {
  if (dias === 0) return "hoje";
  if (dias === 1) return "há 1 dia";
  return `há ${dias} dias`;
}

export const regimeLabel: Record<string, string> = { clt: "CLT", estagio: "Estágio", outro: "Outro" };
export const origemLabel: Record<string, string> = { dnawork: "Captado pela DNAWORK", empresa: "Enviado pela empresa" };
export const etapaLabel: Record<string, string> = {
  recebido: "Recebido",
  encaminhado: "Encaminhado",
  entrevista_agendada: "Entrevista agendada",
  entrevista_realizada: "Entrevista realizada",
  contratado: "Contratado",
  reprovado: "Reprovado",
  desistente: "Desistente",
};
export function textoPlano(valor: string | null | undefined) {
  return (valor ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Os quatro status de vaga do sistema novo; o código do Lightsail é convertido no servidor. */
export const STATUS_VAGA = [
  { id: "aberta", nome: "Aberta" },
  { id: "pausada", nome: "Pausada" },
  { id: "contratada", nome: "Contratada" },
  { id: "fechada", nome: "Fechada" },
] as const;

export const situacaoLabel: Record<string, string> = {
  aberta: "Aberta",
  preenchida: "Preenchida",
  encerrada: "Encerrada",
  capacidade_pendente: "Capacidade pendente",
  pausada: "Pausada",
  contratada: "Contratada",
  fechada: "Fechada",
  ativa: "Ativa",
  indefinida: "Indefinida",
  desfeita: "Desfeita",
  sem_vinculo: "Sem vínculo",
  ativo: "Ativo",
};
