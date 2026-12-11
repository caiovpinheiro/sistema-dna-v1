import assert from "node:assert/strict";
import test from "node:test";
import { novoCodigoVaga, sortearCodigoVaga } from "../src/lib/codigo-vaga.js";

/** Banco falso: responde "já existe" para os códigos da lista, ignorando maiúsculas e espaços. */
function bancoCom(existentes: string[]) {
  const usados = new Set(existentes.map((codigo) => codigo.trim().toUpperCase()));
  const consultas: string[] = [];
  return {
    consultas,
    async query(texto: string, valores: unknown[] = []) {
      consultas.push(texto);
      if (texto.includes("pg_advisory_xact_lock")) return { rows: [] };
      return { rows: usados.has(String(valores[0]).trim().toUpperCase()) ? [{ existe: 1 }] : [] };
    },
  };
}

test("código sorteado segue o padrão do Notion (ABC-1234)", () => {
  for (let i = 0; i < 200; i += 1) assert.match(sortearCodigoVaga(), /^[A-Z]{3}-\d{4}$/);
});

test("pula códigos que já existem, mesmo escritos em minúsculas ou com espaço", async () => {
  const fila = ["sql-0525 ", "PCN-5306", "ABC-0001"];
  const banco = bancoCom(["SQL-0525", " pcn-5306"]);
  const codigo = await novoCodigoVaga(banco, () => fila.shift()!);
  assert.equal(codigo, "ABC-0001");
  // Cada tentativa trava o código antes de conferir as duas tabelas.
  assert.equal(banco.consultas.filter((sql) => sql.includes("pg_advisory_xact_lock")).length, 3);
  assert.ok(banco.consultas.some((sql) => sql.includes("dna_work.codigo_vaga") && sql.includes("dna_work.vaga ")));
});

test("desiste com erro claro se não achar código livre", async () => {
  const banco = bancoCom(["AAA-0000"]);
  await assert.rejects(novoCodigoVaga(banco, () => "AAA-0000"), (erro: { code?: string }) => erro.code === "CODIGO_INDISPONIVEL");
});
