import assert from "node:assert/strict";
import test from "node:test";
import { duracaoPorExtenso, textoACombinar, type DiaACombinar } from "../src/lib/horario-escala.js";
import { vagaCadastroSchema } from "../src/schemas/cadastro.js";
import { horarioDoEspelho } from "../src/services/triagem.service.js";
import { horarioDe } from "../src/services/vagas-abertas-sync.service.js";

const dia = (horas: string, intervalo: string): DiaACombinar => ({ horas, intervalo });
const semana = [dia("07:12", "01:00"), dia("07:12", "01:00"), dia("07:12", "01:00"), dia("07:12", "01:00"), dia("07:12", "01:00"), null, null];

test("duração por extenso", () => {
  assert.equal(duracaoPorExtenso("07:12"), "7h12");
  assert.equal(duracaoPorExtenso("08:00"), "8h");
  assert.equal(duracaoPorExtenso("00:15"), "15 min");
});

test("texto da vaga a combinar com todos os dias iguais", () => {
  assert.equal(textoACombinar(semana), "Segunda a sexta, horário a combinar (7h12 por dia + 1h de almoço)");
  assert.equal(textoACombinar([dia("06:00", "00:00"), null, dia("06:00", "00:00"), null, null, dia("06:00", "00:00"), null]), "Segunda, quarta e sábado, horário a combinar (6h por dia, sem intervalo)");
});

test("texto da vaga a combinar com horas diferentes por dia", () => {
  assert.equal(
    textoACombinar([dia("09:00", "01:00"), dia("07:12", "01:00"), dia("07:12", "01:00"), dia("07:12", "01:00"), dia("05:00", "00:00"), null, null]),
    "Horário a combinar: seg 9h + 1h almoço · ter a qui 7h12 + 1h almoço · sex 5h sem intervalo",
  );
});

test("texto a combinar sem ';' e curto, como o n8n precisa", () => {
  // O n8n (enviar vagas automaticas) corta o texto do horário no ';' e mostra só 100 caracteres.
  const texto = textoACombinar([dia("09:00", "01:00"), dia("07:12", "01:00"), dia("07:12", "01:00"), dia("07:12", "01:00"), dia("05:00", "00:15"), null, null]);
  assert.equal(texto.includes(";"), false);
  assert.ok(texto.length <= 100, texto);
});

test("o espelho mostra o texto a combinar na triagem", () => {
  const texto = textoACombinar(semana);
  const zeros = Object.fromEntries(["segunda", "terca", "quarta", "quinta", "sexta", "sab", "domindo"].flatMap((d) => [[`${d}_entrada`, "0"], [`${d}_saida`, "0"]]));
  const espelho = horarioDe({ ...zeros, horabase: "0", hora_saida_base: "0", texto_carga: texto, periodo: "", tempo_refeicao: "01:00" });
  assert.equal(horarioDoEspelho(espelho), texto);
});

test("vaga a combinar dispensa entrada e saída; a fixa continua exigindo", () => {
  const base = {
    empresa_id: "00000000-0000-4000-8000-000000000000", quantidade: 1, tipo: "clt", carga_horaria: "40",
    novo_cargo: { nome: "Auxiliar", descricao: "Atende clientes", requisitos: "Ensino médio" }, salario: "2.000,00",
    sexo: "I", idade: 18, idade_ate: 60, atividades: "Atende clientes",
  };
  const dias = { segunda: { horas_dia: "09:00", intervalo: "01:00" }, sexta: { horas_dia: "05:00", intervalo: "00:00" } };
  assert.equal(vagaCadastroSchema.safeParse({ ...base, a_combinar: { dias }, folga: ["terca", "quarta", "quinta", "sab", "domingo"] }).success, true);
  assert.equal(vagaCadastroSchema.safeParse(base).success, false);
  assert.equal(vagaCadastroSchema.safeParse({ ...base, a_combinar: { dias: {} } }).success, false);
});
