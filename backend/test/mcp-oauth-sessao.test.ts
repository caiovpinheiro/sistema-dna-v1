import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { criarAmbiente, criarIntegracao, criarUsuario, obterTokens, renovar, requisicaoInterna, type Ambiente, type UsuarioTeste } from "./mcp-suporte.js";

// A conexão do ChatGPT não pode cair quando a sessão de login do navegador acaba (ela dura poucos minutos).
// O ChatGPT pede "openid mcp:read" (sem offline_access); sem ajuste, o oidc-provider amarra o refresh token
// à sessão e a renovação falha, forçando nova autorização.

let amb: Ambiente;
let ana: UsuarioTeste;
let recurso: string;

before(async () => {
  amb = await criarAmbiente();
  ana = await criarUsuario(amb, "Ana", ["vagas"]);
  recurso = (await criarIntegracao(amb, "recrutamento", { usuarios: [{ id: ana.id }] })).recurso;
});
after(async () => { await amb?.fechar(); });

const sessoes = () => amb.db.query("SELECT count(*)::int AS n FROM dna_work.mcp_oauth_registro WHERE tipo = 'Session'").then((r) => r.rows[0].n as number);
const autentica = (token: string) => requisicaoInterna(amb, { slug: "recrutamento", operacao: "autenticar", token });

test("renovação funciona depois que a sessão de login acaba (a conexão não exige nova autorização)", async () => {
  const tokens = await obterTokens(amb, ana, recurso);
  assert.ok(tokens.refresh_token, "precisa emitir refresh token");
  assert.ok((await sessoes()) >= 1, "o fluxo cria uma sessão de login");

  // Simula a sessão vencida ou o logout no painel.
  await amb.db.query("DELETE FROM dna_work.mcp_oauth_registro WHERE tipo = 'Session'");
  assert.equal(await sessoes(), 0);

  // O token de acesso já emitido continua valendo até vencer.
  assert.equal((await autentica(tokens.access_token)).statusCode, 200);

  // A renovação dá novo par de tokens, e ele funciona.
  const r1 = await renovar(amb, { refresh: tokens.refresh_token, resource: recurso });
  assert.equal(r1.statusCode, 200, r1.body);
  const t1 = r1.json() as { access_token: string; refresh_token: string };
  assert.equal((await autentica(t1.access_token)).statusCode, 200);

  // E continua renovando nas próximas vezes (com rotação).
  const r2 = await renovar(amb, { refresh: t1.refresh_token, resource: recurso });
  assert.equal(r2.statusCode, 200, r2.body);
  assert.equal((await autentica((r2.json() as { access_token: string }).access_token)).statusCode, 200);
});

test("a segurança continua: refresh token já usado é recusado e quem perde o vínculo perde o acesso", async () => {
  const tokens = await obterTokens(amb, ana, recurso);
  const r1 = await renovar(amb, { refresh: tokens.refresh_token, resource: recurso });
  assert.equal(r1.statusCode, 200, r1.body);
  // Reuso do refresh antigo (rotação): recusado.
  assert.equal((await renovar(amb, { refresh: tokens.refresh_token, resource: recurso })).statusCode, 400);

  // Usuário desativado no painel: o token deixa de valer na próxima chamada, mesmo sem depender de sessão.
  const bia = await criarUsuario(amb, "Bia", ["vagas"]);
  const integ = await amb.db.query("SELECT id FROM dna_work.mcp_integracao WHERE slug = 'recrutamento'");
  await amb.db.query("INSERT INTO dna_work.mcp_integracao_usuario (id_integracao, id_usuario) VALUES ($1, $2) ON CONFLICT DO NOTHING", [integ.rows[0].id, bia.id]);
  const tb = await obterTokens(amb, bia, recurso);
  assert.equal((await autentica(tb.access_token)).statusCode, 200);
  await amb.db.query("UPDATE dna_work.app_usuario SET ativo = false WHERE id = $1", [bia.id]);
  assert.notEqual((await autentica(tb.access_token)).statusCode, 200);
});

test("prazos: o refresh token vence por inatividade e a autorização dura o prazo máximo da conexão", async () => {
  const tokens = await obterTokens(amb, ana, recurso);
  const r = await renovar(amb, { refresh: tokens.refresh_token, resource: recurso });
  assert.equal(r.statusCode, 200, r.body);
  const linhas = await amb.db.query(
    "SELECT tipo, extract(epoch FROM expira_em - now())::int AS segundos FROM dna_work.mcp_oauth_registro WHERE tipo IN ('Grant', 'RefreshToken') ORDER BY expira_em DESC",
  );
  const grant = linhas.rows.find((l) => l.tipo === "Grant");
  const refresh = linhas.rows.find((l) => l.tipo === "RefreshToken");
  assert.ok(grant && refresh, JSON.stringify(linhas.rows));
  const dia = 86_400;
  assert.ok(grant.segundos > 300 * dia, `grant vence em ${grant.segundos / dia} dias`);
  assert.ok(refresh.segundos > 29 * dia && refresh.segundos <= 30 * dia + 60, `refresh vence em ${refresh.segundos / dia} dias`);
});
