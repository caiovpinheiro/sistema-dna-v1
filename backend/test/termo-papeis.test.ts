import assert from "node:assert/strict";
import test from "node:test";
import { papeisDosSignatarios } from "../src/services/termo.service.js";

const s = (email: string) => ({ nome: email, email, status: "signed", url: null });

test("liga cada signatário do TCE ao papel pelo e-mail, sem repetir papel", () => {
  const papeis = papeisDosSignatarios(
    [s("Aluna@x.com"), s("mae@x.com"), s("rh@empresa.com"), s("escola@x.com"), s("outro@x.com")],
    { estagiario: "aluna@x.com", responsavel: "mae@x.com", empresa: "rh@empresa.com", escola: "escola@x.com" },
  );
  assert.deepEqual(papeis, ["estagiario", "responsavel", "empresa", "escola", null]);
});

test("mesmo e-mail em empresa e escola: o primeiro é a empresa, o segundo a escola", () => {
  const papeis = papeisDosSignatarios([s("a@x.com"), s("igual@x.com"), s("igual@x.com")], {
    estagiario: "a@x.com", empresa: "igual@x.com", escola: "igual@x.com",
  });
  assert.deepEqual(papeis, ["estagiario", "empresa", "escola"]);
});

test("sem dados do TCE gravado, nenhum papel", () => {
  assert.deepEqual(papeisDosSignatarios([s("a@x.com")], {}), [null]);
});
