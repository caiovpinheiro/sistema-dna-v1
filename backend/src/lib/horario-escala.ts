/**
 * Cada dia da vaga é Fixo, Escala ou Folga. O Lightsail não tem coluna para escala: os horários continuam nos campos
 * de cada dia e a escala vai no texto do horário ("sábado e domingo por escala, 08:00 às 14:00").
 * Cópia em frontend/src/lib/horario-escala.ts: as duas precisam gerar o mesmo texto.
 */
export const DIAS_ESCALA = ["segunda", "terca", "quarta", "quinta", "sexta", "sab", "domingo"] as const;
export type DiaEscala = (typeof DIAS_ESCALA)[number];
export type ModoDia = "fixo" | "escala" | "folga";
export type DiaDoHorario = { modo: ModoDia; entrada: string; saida: string };

const NOMES = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];
const HORA = /^\d{2}:\d{2}$/;

function nomeDoGrupo(inicio: number, fim: number) {
  if (inicio === fim) return NOMES[inicio];
  return `${NOMES[inicio]} ${fim - inicio === 1 ? "e" : "a"} ${NOMES[fim]}`;
}

/** Dias em ordem (segunda a domingo). Junta dias seguidos com o mesmo modo e horário; folga e dia sem horário ficam fora. */
export function textoDoHorario(dias: DiaDoHorario[]): string {
  const partes: string[] = [];
  let inicio = -1;
  const fechar = (fim: number) => {
    if (inicio < 0) return;
    const dia = dias[inicio];
    const nome = nomeDoGrupo(inicio, fim);
    partes.push(dia.modo === "escala" ? `${nome} por escala, ${dia.entrada} às ${dia.saida}` : `${nome}, ${dia.entrada} às ${dia.saida}`);
    inicio = -1;
  };
  dias.forEach((dia, indice) => {
    const trabalha = dia.modo !== "folga" && HORA.test(dia.entrada) && HORA.test(dia.saida);
    const anterior = inicio >= 0 ? dias[inicio] : null;
    const continua = trabalha && anterior && anterior.modo === dia.modo && anterior.entrada === dia.entrada && anterior.saida === dia.saida;
    if (continua) return;
    fechar(indice - 1);
    if (trabalha) inicio = indice;
  });
  fechar(dias.length - 1);
  const texto = partes.join("; ");
  return (texto.charAt(0).toUpperCase() + texto.slice(1)).slice(0, 255);
}

/** "07:12" vira "7h12", "08:00" vira "8h" e "00:15" vira "15 min". */
export function duracaoPorExtenso(hhmm: string): string {
  const [horas, minutos] = hhmm.split(":").map(Number);
  if (!horas) return `${minutos} min`;
  return minutos ? `${horas}h${String(minutos).padStart(2, "0")}` : `${horas}h`;
}

/** Horas de trabalho e intervalo (HH:MM) de um dia da vaga a combinar; null é folga. */
export type DiaACombinar = { horas: string; intervalo: string } | null;

/**
 * Vaga sem horário fixo. Todos os dias iguais: "Segunda a sexta, horário a combinar (7h12 por dia + 1h de almoço)".
 * Dias diferentes: "Horário a combinar: seg 9h + 1h almoço · ter a qui 7h12 + 1h almoço · sex 5h sem intervalo".
 * Sem ";" (o n8n corta o horário nele) e com dias abreviados (o n8n mostra só 100 caracteres).
 * `dias` vem em ordem (segunda a domingo); dias seguidos iguais ficam juntos.
 */
export function textoACombinar(dias: DiaACombinar[]): string {
  const pausa = (intervalo: string, separador: string) => intervalo && intervalo !== "00:00" ? ` + ${duracaoPorExtenso(intervalo)} de almoço` : `${separador} sem intervalo`;
  const chave = (dia: DiaACombinar) => (dia ? `${dia.horas}|${dia.intervalo}` : "");
  const iguais = new Set(dias.filter(Boolean).map(chave)).size <= 1;
  // Grupos de dias seguidos: com todos iguais basta trabalhar ou não; com dias diferentes, as horas também contam.
  const grupos: Array<{ inicio: number; fim: number; dia: NonNullable<DiaACombinar> }> = [];
  dias.forEach((dia, indice) => {
    if (!dia) return;
    const anterior = grupos[grupos.length - 1];
    if (anterior && anterior.fim === indice - 1 && (iguais || chave(anterior.dia) === chave(dia))) anterior.fim = indice;
    else grupos.push({ inicio: indice, fim: indice, dia });
  });
  if (!grupos.length) return "";
  let texto: string;
  if (iguais) {
    const nomes = grupos.map((grupo) => nomeDoGrupo(grupo.inicio, grupo.fim));
    const nomeDias = nomes.length > 1 ? `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}` : nomes[0];
    const dia = grupos[0].dia;
    texto = `${nomeDias}, horário a combinar (${duracaoPorExtenso(dia.horas)} por dia${pausa(dia.intervalo, ",")})`;
  } else {
    const curto = (inicio: number, fim: number) => { const n = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"]; return inicio === fim ? n[inicio] : `${n[inicio]} ${fim - inicio === 1 ? "e" : "a"} ${n[fim]}`; };
    const pausaCurta = (intervalo: string) => intervalo && intervalo !== "00:00" ? ` + ${duracaoPorExtenso(intervalo)} almoço` : " sem intervalo";
    texto = `Horário a combinar: ${grupos.map((grupo) => `${curto(grupo.inicio, grupo.fim)} ${duracaoPorExtenso(grupo.dia.horas)}${pausaCurta(grupo.dia.intervalo)}`).join(" · ")}`;
  }
  return (texto.charAt(0).toUpperCase() + texto.slice(1)).slice(0, 255);
}

/** Índices (0 segunda … 6 domingo) que o texto marca como "por escala", no formato gerado por textoDoHorario. */
export function diasPorEscala(texto: string | null | undefined): Set<number> {
  const dias = new Set<number>();
  const nome = "(segunda|terça|terca|quarta|quinta|sexta|sábado|sabado|domingo)";
  const busca = new RegExp(`${nome}(?:\\s+(a|e)\\s+${nome})?\\s+por escala`, "gi");
  const indice = (valor: string) => NOMES.indexOf(valor.toLowerCase().replace("terca", "terça").replace("sabado", "sábado"));
  for (const match of (texto ?? "").matchAll(busca)) {
    const inicio = indice(match[1]);
    const fim = match[3] ? indice(match[3]) : inicio;
    if (inicio < 0 || fim < 0) continue;
    for (let dia = inicio; dia <= fim; dia += 1) dias.add(dia);
  }
  return dias;
}

/**
 * Lê de volta um texto gerado por textoDoHorario ("Segunda a sexta, 08:00 às 17:00; sábado por escala, 08:00 às 14:00").
 * Dia que o texto não cita é folga. Devolve null quando o texto está em outro formato.
 */
export function diasDoTexto(texto: string | null | undefined): DiaDoHorario[] | null {
  const partes = (texto ?? "").split(";").map((parte) => parte.trim()).filter(Boolean);
  if (!partes.length) return null;
  const nome = "(segunda|terça|terca|quarta|quinta|sexta|sábado|sabado|domingo)";
  const formato = new RegExp(`^${nome}(?:\\s+(?:a|e)\\s+${nome})?(\\s+por escala)?,\\s*(\\d{2}:\\d{2}) às (\\d{2}:\\d{2})$`, "i");
  const indice = (valor: string) => NOMES.indexOf(valor.toLowerCase().replace("terca", "terça").replace("sabado", "sábado"));
  const dias: DiaDoHorario[] = DIAS_ESCALA.map(() => ({ modo: "folga", entrada: "", saida: "" }));
  for (const parte of partes) {
    const match = formato.exec(parte);
    if (!match) return null;
    const inicio = indice(match[1]);
    const fim = match[2] ? indice(match[2]) : inicio;
    if (inicio < 0 || fim < inicio) return null;
    for (let dia = inicio; dia <= fim; dia += 1) {
      dias[dia] = { modo: match[3] ? "escala" : "fixo", entrada: match[4], saida: match[5] };
    }
  }
  return dias;
}
