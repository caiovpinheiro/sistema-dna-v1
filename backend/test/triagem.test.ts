import assert from "node:assert/strict";
import test from "node:test";
import { distanciaKm, geocodeCepServidor, limparCacheCep } from "../src/lib/triagem-geo.js";
import { formatarHorario } from "../src/lib/triagem-horario.js";
import { fraseHorario, gradeDe, localDe, turnosDe, vagaDaLinha } from "../src/lib/triagem-notion.js";
import { horarioEspelho } from "../src/services/notion-sync.service.js";
import { msAteProximoSlot, slotDe } from "../src/lib/agenda-sync.js";
import { beneficiosDe, faixaDaSemana, horarioAlinhado, horarioDe } from "../src/services/vagas-abertas-sync.service.js";
import { moneyToNumber } from "../src/lib/money.js";
import { ordenarResultado, type Prioridade, type VagaProxima } from "../src/services/triagem.service.js";

function candidata(id: string, distanceKm: number, prioridade: Prioridade = "media", grupo = id): VagaProxima & { grupo: string } {
  return {
    id, grupo, title: id, company: "", location: "", contractType: "CLT", salaryLabel: "", hasBenefits: false,
    homeOffice: false, schedule: null, schedules: [], distanceKm, prioridade,
  };
}

test("triagem: alta no topo, baixa no fim, ordem de distância dentro de cada faixa", () => {
  const ordem = ordenarResultado([
    candidata("perto", 1), candidata("alta-longe", 9, "alta"), candidata("baixa-perto", 0.5, "baixa"),
    candidata("alta-perto", 4, "alta"), candidata("meio", 3), candidata("baixa-longe", 7, "baixa"),
  ]);
  assert.deepEqual(ordem.map((vaga) => vaga.id), ["alta-perto", "alta-longe", "perto", "meio", "baixa-perto", "baixa-longe"]);
  assert.equal("grupo" in ordem[0], false);
});

test("triagem: grupo repetido mostra a unidade mais próxima e herda a prioridade alta do grupo", () => {
  const ordem = ordenarResultado([
    candidata("outra", 1),
    candidata("unidade-longe", 8, "alta", "g1"),
    candidata("unidade-perto", 2, "media", "g1"),
  ]);
  assert.deepEqual(ordem.map((vaga) => [vaga.id, vaga.prioridade]), [["unidade-perto", "alta"], ["outra", "media"]]);
});

test("triagem: grupo com unidade baixa e unidade média conta como média", () => {
  const ordem = ordenarResultado([
    candidata("unidade-perto", 1, "baixa", "g1"), candidata("unidade-longe", 6, "media", "g1"), candidata("outra", 5),
  ]);
  assert.deepEqual(ordem.map((vaga) => [vaga.id, vaga.prioridade]), [["unidade-perto", "media"], ["outra", "media"]]);
});

test("agrupa dias com o mesmo horário", () => {
  assert.equal(
    formatarHorario({ semanas_inicio: "Segunda Feira", semanas_fim: "Sexta Feira", horabase: "08:00", hora_saida_base: "17:00", texto_carga: "" }),
    "Segunda a sexta, 08:00 às 17:00",
  );
});

test("separa o dia com horário próprio", () => {
  assert.equal(
    formatarHorario({ semanas_inicio: "Segunda Feira", semanas_fim: "Sexta Feira", horabase: "06:00", hora_saida_base: "14:20", sab_saida: "15:20", texto_carga: "" }),
    "Segunda a sexta, 06:00 às 14:20; sábado, 06:00 às 15:20, com folga na semana",
  );
});

test("folga vem do texto_carga ou da jornada de 6 a 7 dias", () => {
  assert.equal(
    formatarHorario({ semanas_inicio: "Segunda Feira", semanas_fim: "Domingo", horabase: "07:00", hora_saida_base: "15:20", texto_carga: "Segunda à Domingo, das 07:00 às 15:20, com folgas alternadas." }),
    "Segunda a domingo, 07:00 às 15:20, com folgas alternadas",
  );
  assert.equal(
    formatarHorario({ semanas_inicio: "Segunda Feira", semanas_fim: "Sábado", horabase: "09:00", hora_saida_base: "15:00", texto_carga: "" }),
    "Segunda a sábado, 09:00 às 15:00, com folga na semana",
  );
});

test("início igual ao fim vale a semana inteira", () => {
  assert.equal(
    formatarHorario({ semanas_inicio: "Segunda Feira", semanas_fim: "Segunda Feira", horabase: "14:00", hora_saida_base: "22:20", segunda_entrada: "0", segunda_saida: "0" }),
    "Segunda a domingo, 14:00 às 22:20, com folga na semana",
  );
});

test("sem horário não monta texto", () => {
  assert.equal(formatarHorario({ semanas_inicio: "", semanas_fim: "", horabase: "", hora_saida_base: "" }), null);
});

test("distância em linha reta", () => {
  const km = distanciaKm({ lat: -23.5505, lng: -46.6333 }, { lat: -22.9068, lng: -43.1729 });
  assert.ok(km > 355 && km < 365, `distância SP-RJ fora do esperado: ${km}`);
});

test("Notion: horário da linha 🕐 com dias, horas e folga", () => {
  assert.equal(fraseHorario("🕐 Segunda Feira a Domingo das 11:00 ás 16:00, com uma folga alternada na semana."), "Segunda a domingo, 11:00 às 16:00 • Uma folga alternada na semana");
  assert.equal(fraseHorario("🕐Segunda à sexta 8h00 as 17h00"), "Segunda a sexta, 08:00 às 17:00");
  assert.equal(fraseHorario("🕐 Segunda á sexta 11h às 16h30 Sábado - 7h30 às 13h"), "Segunda a sexta, 11:00 às 16:30; sábado, 07:30 às 13:00");
  assert.equal(fraseHorario("🕐 6x1 das 13h30 ás 21h20."), "6x1 das 13:30 às 21:20");
});

test("Notion: local no formato Bairro - Cidade / UF", () => {
  assert.equal(localDe("📍 Bairro: Jardim Tango", "Bairro: Jardim Tango\nCidade: São Paulo/SP"), "Jardim Tango - São Paulo / SP");
  assert.equal(localDe("📍 Cidade Jardim Cumbica / Guarulhos", "Cidade: Guarulhos/SP"), "Cidade Jardim Cumbica - Guarulhos / SP");
  assert.equal(localDe("📍 Presidente Altino - Osasco / SP"), "Presidente Altino - Osasco / SP");
  assert.equal(localDe("📍 Bairro: Santo Antônio", "Endereço: Avenida Goiás, 3141 – Santo Antônio - São Caetano do Sul / SP"), "Santo Antônio - São Caetano do Sul / SP");
  assert.equal(localDe("📍 Vila Yara"), "Vila Yara");
});

test("Notion: linha da tabela com código em qualquer célula", () => {
  const linha = vagaDaLinha([
    "ZONA Leste",
    "Empresa: Bengala - mizq-4227\nCidade: São Paulo/SP",
    "Operador de Loja\n📍 Bairro: Jardim Tango\n💰 Bolsa: R$ 780.00\n🕐 Segunda Feira a Domingo das 11:00 ás 16:00",
  ]);
  assert.deepEqual(linha?.codigos, ["MIZQ-4227"]);
  assert.deepEqual(linha?.vaga.horarios, ["Segunda a domingo, 11:00 às 16:00"]);
  assert.equal(linha?.vaga.local, "Jardim Tango - São Paulo / SP");
  assert.deepEqual(linha?.vaga.localPartes, { bairro: "Jardim Tango", cidade: "São Paulo", uf: "SP" });
  assert.equal(vagaDaLinha(["Zona", "Endereços", "Mensagem"]), null);
});

test("sync: grade de segunda a domingo com folga", () => {
  const grade = gradeDe("🕐 Segunda à Domingo, das 14:00 ás 22:20, com folgas alternadas.");
  assert.deepEqual(grade, {
    semanasInicio: 2, semanasFim: 1, entrada: "14:00", saida: "22:20",
    texto: "Segunda a domingo, 14:00 às 22:20 • Folgas alternadas", refeicao: null, dias: [1, 2, 3, 4, 5, 6, 7],
    diasTexto: "Segunda a domingo", folga: "Folgas alternadas",
  });
});

test("sync: faixa que vira a semana e intervalo em minutos", () => {
  const grade = gradeDe("🕐 Sexta a segunda das 8h às 14h, com intervalo de 15 minutos a definir");
  assert.equal(grade?.semanasInicio, 6);
  assert.equal(grade?.semanasFim, 2);
  assert.deepEqual(grade?.dias, [1, 2, 6, 7]);
  assert.equal(grade?.refeicao, "00:15");
});

test("sync: texto sem dois dias e duas horas não vira grade", () => {
  assert.equal(gradeDe("🕐 6x1 das 13h30 ás 21h20"), null);
  assert.equal(gradeDe("🕐 Segunda Feira, Domingo e feriados das 15:30 às 21:30"), null);
  assert.equal(gradeDe("🕐 Manhã: 06:00 às 14:00"), null);
});

test("sync: ponto e vírgula do texto vira vírgula", () => {
  assert.equal(gradeDe("🕐 Segunda á sexta 11h às 16h30 Sábado - 7h30 às 13h")?.texto, "Segunda a sexta, 11:00 às 16:30, sábado, 07:30 às 13:00");
});

test("sync: horário no formato do espelho mantém o turno", () => {
  const turnos = turnosDe(["🕐 Segunda a sexta, 09:00 às 16:00"])!;
  assert.equal(
    horarioEspelho(turnos, "00:00", "Manha;2-6;00:00;1=;2=09:00-15:00;3=;4=;5=;6=;7=;texto=antigo"),
    "Manha;2-6;00:00;1=;2=09:00-16:00;3=09:00-16:00;4=09:00-16:00;5=09:00-16:00;6=09:00-16:00;7=;texto=Segunda a sexta, 09:00 às 16:00",
  );
});

test("sync: slots pelo relógio de São Paulo", () => {
  const as1310 = new Date("2026-10-29T16:10:00Z"); // 13:10 em São Paulo
  assert.equal(slotDe(as1310), "2026-10-29-12");
  assert.equal(msAteProximoSlot(as1310), (4 * 60 + 50) * 60 * 1000);
  assert.equal(slotDe(new Date("2026-10-30T02:59:00Z")), "2026-10-29-18");
  assert.equal(slotDe(new Date("2026-10-30T03:00:00Z")), "2026-10-30-00");
});

test("sync: dois turnos do Notion entram juntos, o primeiro vai para a grade", () => {
  const turnos = turnosDe(["🕐 Segunda à Domingo, das 07:00 às 15:20, com folgas alternadas.", "🕐 Segunda à Domingo, das 13:00 às 21:20, com folgas alternadas."])!;
  assert.equal(turnos.texto, "Segunda a domingo, 07:00 às 15:20 ou 13:00 às 21:20 • Folgas alternadas");
  assert.equal(turnos.principal.entrada, "07:00");
  assert.equal(turnos.turnos.length, 2);
});

test("sync: turnos em dias diferentes preenchem cada dia na grade", () => {
  const turnos = turnosDe(["🕐 Segunda a sexta, 08:00 às 17:00", "🕐 Sábado a sábado, 08:00 às 12:00"])!;
  assert.equal(turnos.texto, "Segunda a sexta, 08:00 às 17:00 e Sábado, 08:00 às 12:00");
  assert.equal(
    horarioEspelho(turnos, "00:00", null),
    ";2-6;00:00;1=;2=08:00-17:00;3=08:00-17:00;4=08:00-17:00;5=08:00-17:00;6=08:00-17:00;7=08:00-12:00;texto=Segunda a sexta, 08:00 às 17:00 e Sábado, 08:00 às 12:00",
  );
});

test("sync: linha 🕐 fora do padrão não gera turno", () => {
  assert.equal(turnosDe(["🕐 6x1 das 13h30 ás 21h20"]), null);
});

test("cópia: grade usa as colunas do dia e a base dentro da faixa", () => {
  assert.equal(
    horarioDe({ periodo: "", semanas_inicio: 4, semanas_fim: 5, horabase: "16:00", hora_saida_base: "01:30", texto_carga: "" }),
    ";4-5;00:00;1=;2=;3=;4=16:00-01:30;5=16:00-01:30;6=;7=",
  );
  assert.equal(
    horarioDe({ periodo: "Manha", semanas_inicio: 2, semanas_fim: 7, horabase: "12:00", hora_saida_base: "18:00", domindo_entrada: "0", domindo_saida: "0", segunda_entrada: "12:00", segunda_saida: "18:00", texto_carga: "Seg a sáb" }),
    "Manha;2-7;00:00;1=;2=12:00-18:00;3=12:00-18:00;4=12:00-18:00;5=12:00-18:00;6=12:00-18:00;7=12:00-18:00;texto=Seg a sáb",
  );
});

test("cópia: intervalo vem do tempo_refeicao; dia \"0\" dentro da faixa usa o horário base, como no Lightsail", () => {
  assert.equal(
    horarioDe({ periodo: "", semanas_inicio: 2, semanas_fim: 6, horabase: "08:00", hora_saida_base: "17:00", tempo_refeicao: "01:00", segunda_entrada: "0", segunda_saida: "0", sab_entrada: "0", sab_saida: "0", texto_carga: "x" }),
    ";2-6;01:00;1=;2=08:00-17:00;3=08:00-17:00;4=08:00-17:00;5=08:00-17:00;6=08:00-17:00;7=;texto=x",
  );
});

test("faixa da semana: do primeiro ao último dia com horário, a partir de segunda", () => {
  const dia = (entrada: string) => ({ entrada, saida: entrada === "0" ? "0" : "17:00" });
  const vaga = (dias: Record<string, string>) => Object.fromEntries(Object.entries(dias).flatMap(([nome, entrada]) => [[`${nome}_entrada`, dia(entrada).entrada], [`${nome}_saida`, dia(entrada).saida]]));
  assert.deepEqual(faixaDaSemana(vaga({ segunda: "08:00", terca: "08:00", quarta: "08:00", quinta: "08:00", sexta: "08:00", sab: "0", domindo: "0" })), { inicio: 2, fim: 6 });
  assert.deepEqual(faixaDaSemana(vaga({ segunda: "08:00", sab: "08:00", domindo: "08:00" })), { inicio: 2, fim: 1 });
  assert.deepEqual(faixaDaSemana(vaga({ quinta: "16:00", sexta: "16:00" })), { inicio: 5, fim: 6 });
  assert.equal(faixaDaSemana(vaga({ segunda: "0" })), null);
});

test("espelho: grade segue o Lightsail e o texto com emoji fica quando é o mesmo texto", () => {
  const lightsail = "Manha;2-1;01:00;1=09:00-15:00;texto=Operador ?Bairro: Helena ?Bolsa";
  assert.equal(horarioAlinhado("Manha;2-1;00:00;1=09:00-15:00;texto=Operador 📍Bairro: Helena 💰Bolsa: R$ 1100", lightsail), "Manha;2-1;01:00;1=09:00-15:00;texto=Operador 📍Bairro: Helena 💰Bolsa: R$ 1100");
  assert.equal(horarioAlinhado("Manha;2-1;01:00;1=09:00-15:00;texto=Operador 📍Bairro: Helena 💰Bolsa", lightsail), null);
  assert.equal(horarioAlinhado("Segunda a sexta, 09:00 às 18:00", ";2-6;00:00;2=09:00-18:00;texto=Segunda a sexta, 09:00 às 18:00"), ";2-6;00:00;2=09:00-18:00;texto=Segunda a sexta, 09:00 às 18:00");
  assert.equal(horarioAlinhado(";4-7;00:00;4=16:00-01:30;texto=Outro texto", ";4-5;00:00;4=16:00-01:30;texto=Novo"), ";4-5;00:00;4=16:00-01:30;texto=Novo");
});

test("cópia: benefícios em ordem alfabética com valor e periodicidade", () => {
  assert.equal(
    beneficiosDe([{ nome: "Seguro de Vida", valor: "", tipo: "M" }, { nome: "Auxílio Transporte", valor: "10,00", tipo: "D" }]),
    "Auxílio Transporte — R$ 10,00 — Diário\nSeguro de Vida — Mensal",
  );
  assert.equal(beneficiosDe([]), null);
});

test("cópia: salário com ponto decimal não é multiplicado por 100", () => {
  for (const [bruto, esperado] of [["800.00", 800], ["2137.60", 2137.6], ["1800,00", 1800], ["1.800,00", 1800], ["3000.00", 3000]] as const) {
    assert.equal(moneyToNumber(bruto), esperado, bruto);
  }
});

test("vaga em home office não repete o home office no horário", async () => {
  const { semHomeOffice, horarioDoEspelho } = await import("../src/services/triagem.service.js");
  assert.equal(semHomeOffice("Segunda a sexta, 13:00 às 22:00; sábado por escala, 4 horas. Home Office."), "Segunda a sexta, 13:00 às 22:00; sábado por escala, 4 horas.");
  assert.equal(semHomeOffice("Segunda a sexta, 09:00 às 18:00"), "Segunda a sexta, 09:00 às 18:00");
  assert.equal(horarioDoEspelho(";2-6;00:00;1=;2=09:00-19:00;3=09:00-19:00;4=09:00-19:00;5=09:00-19:00;6=09:00-19:00;7="), "Segunda a sexta, 09:00 às 19:00");
});

test("horário do Notion: dias ligados por 'e', dia único e vários trechos na mesma linha", () => {
  assert.equal(
    turnosDe(["🕐 Quarta e Quinta: 16h às 00h00; Sexta e sábado das 16h00 às 01h30 e Domingo das 11h30 às 20h30. "])?.texto,
    "Quarta a quinta, 16:00 às 00:00, Sexta a sábado, 16:00 às 01:30 e Domingo, 11:30 às 20:30",
  );
  const tap = turnosDe(["🕐 Quarta e Quinta: 16h às 00h00; Sexta e sábado das 16h00 às 01h30 e Domingo das 11h30 às 20h30."])!;
  assert.deepEqual(tap.turnos.flatMap((turno) => turno.dias).sort(), [1, 4, 5, 6, 7]);
  assert.equal(
    turnosDe([
      "🕐 Segunda à sexta das 11h às 16h30  - Sábado: 7h30 às 13h, 30 minutos de pausa",
      "🕐Segunda à Sábado das 08:30 às 14:00, 30 minutos de almoço",
      "🕐Segunda à Sábado, das 7h30 às 13:00, 30 minutos de almoço",
    ])?.texto,
    "Segunda a sexta, 11:00 às 16:30 e Sábado, 07:30 às 13:00 ou Segunda a sábado, 08:30 às 14:00 ou 07:30 às 13:00",
  );
  assert.equal(turnosDe(["🕐 Segunda a sexta: 09h às 18h", "🕐 Segunda a sexta: 13h às 22h"])?.texto, "Segunda a sexta, 09:00 às 18:00 ou 13:00 às 22:00");
  // "e" entre dias não seguidos não vira intervalo (pularia a terça).
  assert.equal(gradeDe("🕐 Segunda e quarta: 09h às 18h"), null);
});

test("vaga no mesmo CEP da pessoa fica a 0 km, mesmo com o ponto da empresa longe do centro do CEP", async () => {
  const { distanciaDaVaga } = await import("../src/services/triagem.service.js");
  const origem = { lat: -23.52272, lng: -46.835 };
  assert.equal(distanciaDaVaga(origem, "06386590", { cep: "06386-590", latitude: -23.5313, longitude: -46.8369 }), 0);
  assert.equal(distanciaDaVaga(origem, "06386590", { cep: "06386-590", latitude: null, longitude: null }), 0);
  assert.ok(distanciaDaVaga(origem, "06386590", { cep: "06010-000", latitude: -23.5313, longitude: -46.8369 }) > 0.5);
  assert.ok(Number.isNaN(distanciaDaVaga(origem, "06386590", { cep: "06010-000", latitude: null, longitude: null })));
});

test("endereço da ficha diferente do da triagem pede coordenada nova", async () => {
  const { enderecoMudou, localDaEmpresa } = await import("../src/lib/empresa-endereco.js");
  const triagem = { cep: "06280-000", logradouro: "Av. dos Autonomistas", numero: "100" };
  const ficha = { cep: "06386-590", logradouro: "Rua Ana Maria", numero: "1186", cidade: "Carapicuíba" };
  assert.equal(enderecoMudou(triagem, ficha), true);
  // Só formatação diferente (máscara, acento, caixa, espaços) não conta como mudança.
  assert.equal(enderecoMudou({ cep: "06386590", logradouro: "RUA  ANA MARIA", numero: "1186" }, ficha), false);
  // Ficha incompleta não sobrescreve a triagem.
  assert.equal(enderecoMudou(triagem, { ...ficha, cep: "" }), false);
  assert.equal(enderecoMudou(triagem, { ...ficha, logradouro: null }), false);
  assert.equal(localDaEmpresa("Jardim Ana Maria", "Carapicuíba", "sp"), "Jardim Ana Maria - Carapicuíba / SP");
  assert.equal(localDaEmpresa("", "Carapicuíba", "SP"), "Carapicuíba / SP");
});

test("ficha completa tem CEP de 8 dígitos, rua e cidade", async () => {
  const { fichaCompleta } = await import("../src/lib/empresa-endereco.js");
  assert.equal(fichaCompleta({ cep: "06386-590", logradouro: "Rua Ana Maria", cidade: "Carapicuíba" }), true);
  assert.equal(fichaCompleta({ cep: "0638659", logradouro: "Rua Ana Maria", cidade: "Carapicuíba" }), false);
  assert.equal(fichaCompleta({ cep: "06386590", logradouro: " ", cidade: "Carapicuíba" }), false);
  assert.equal(fichaCompleta({ cep: "06386590", logradouro: "Rua Ana Maria", cidade: null }), false);
});

test("CEP da pessoa: Google primeiro, AwesomeAPI só de reserva, resultado guardado", async () => {
  limparCacheCep();
  const chamadas: string[] = [];
  const google = async (cep: string) => { chamadas.push(`google:${cep}`); return cep === "04854410" ? { lat: -23.776, lng: -46.693 } : null; };
  const awesome = async (cep: string) => { chamadas.push(`awesome:${cep}`); return { lat: -23.537, lng: -46.652 }; };
  // Google acha: a AwesomeAPI (que errava esse CEP em ~27 km) nem é chamada.
  assert.deepEqual(await geocodeCepServidor("04854410", "chave", { google, awesome }), { lat: -23.776, lng: -46.693 });
  assert.deepEqual(chamadas, ["google:04854410"]);
  // Mesmo CEP de novo: vem do cache, sem nova consulta.
  await geocodeCepServidor("04854410", "chave", { google, awesome });
  assert.deepEqual(chamadas, ["google:04854410"]);
  // Google sem resultado: usa a AwesomeAPI.
  assert.deepEqual(await geocodeCepServidor("01310100", "chave", { google, awesome }), { lat: -23.537, lng: -46.652 });
  assert.deepEqual(chamadas.slice(1), ["google:01310100", "awesome:01310100"]);
  // Nenhuma fonte acha: null (a busca usa a coordenada de quem chamou, se houver) e nada fica guardado.
  const nada = async () => null;
  assert.equal(await geocodeCepServidor("99999999", "chave", { google: nada, awesome: nada }), null);
  limparCacheCep();
});

test("enderecoDaEmpresa: rua, número, complemento e CEP formatado; vazio sem nada", async () => {
  const { enderecoDaEmpresa } = await import("../src/services/triagem.service.js");
  assert.equal(enderecoDaEmpresa({ logradouro: "Av. Rui Barbosa", numero: "1200", complemento: "sala 2", cep: "06322000" }), "Av. Rui Barbosa, 1200, sala 2 · CEP 06322-000");
  assert.equal(enderecoDaEmpresa({ logradouro: " Rua  das Flores ", numero: "", complemento: null, cep: "06322-000" }), "Rua das Flores · CEP 06322-000");
  assert.equal(enderecoDaEmpresa({ cep: "123" }), "");
  assert.equal(enderecoDaEmpresa({}), "");
});

test("localDoCartao: endereço próprio da vaga vence o da empresa; sem ele, vale o da empresa", async () => {
  const { localDoCartao } = await import("../src/services/triagem.service.js");
  const empresa = {
    local: "BARRA FUNDA - SAO PAULO / SP", logradouro: "DOUTOR ALFREDO DE CASTRO", numero: "200", complemento: null,
    empresa_cep: "01155-060", cep: "01155-060",
  };
  const semEndereco = { vaga_logradouro: null, vaga_numero: null, vaga_complemento: null, vaga_bairro: null, vaga_cidade: null, vaga_uf: null, vaga_cep: null };
  assert.deepEqual(localDoCartao({ ...empresa, ...semEndereco }), {
    location: "BARRA FUNDA, SAO PAULO SP",
    address: "DOUTOR ALFREDO DE CASTRO, 200 · CEP 01155-060",
  });
  assert.deepEqual(localDoCartao({
    ...empresa,
    vaga_logradouro: "Rua da Consolação", vaga_numero: null, vaga_complemento: null,
    vaga_bairro: "Consolação", vaga_cidade: "São Paulo", vaga_uf: "sp", vaga_cep: "01309-020",
  }), {
    location: "Consolação, São Paulo SP",
    address: "Rua da Consolação · CEP 01309-020",
  });
});
