import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button, Card, Field, Input } from "@/components/ui";
import { FundoLiquido } from "@/components/fundo-liquido";
import { CheckSucesso, TextoDesfoque, duracaoDesfoque } from "@/components/sucesso-animado";
import { ApiError, api } from "@/lib/api";

export function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [entrou, setEntrou] = useState("");
  const navigate = useNavigate();
  // Volta para onde a pessoa estava indo (ex.: autorização do MCP). Só caminho interno: nunca endereço externo.
  const [params] = useSearchParams();
  const proximo = (() => { const n = params.get("next") ?? ""; return n.startsWith("/") && !n.startsWith("//") && !n.includes("\\") ? n : "/"; })();
  const client = useQueryClient();
  const login = useMutation({
    mutationFn: () => api<{ nome?: string }>("/api/v1/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
    onSuccess: async (resposta) => {
      await client.invalidateQueries({ queryKey: ["me"] });
      setEntrou(resposta.data.nome || email);
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Falha no login."),
  });

  useEffect(() => {
    if (!entrou) return;
    // Espera a animação de entrada terminar (e dar tempo de ler); depois segue.
    const timer = window.setTimeout(() => navigate(proximo), Math.max(duracaoDesfoque("Login realizado", 900), duracaoDesfoque(`Boas-vindas, ${entrou}.`, 1250)) + 700);
    return () => window.clearTimeout(timer);
  }, [entrou, navigate, proximo]);

  if (entrou) {
    return (
      <FundoLiquido>
        <div className="grid w-full max-w-sm justify-items-center rounded-[2rem] bg-white px-8 py-9 text-center shadow-2xl" role="status" aria-live="polite">
          <CheckSucesso rotulo="Login realizado" />
          <p className="mt-5 text-[22px] font-extrabold leading-7 text-navy-900"><TextoDesfoque texto="Login realizado" atraso={900} /></p>
          <p className="mt-1 text-[15px] text-slate-500"><TextoDesfoque texto={`Boas-vindas, ${entrou}.`} atraso={1250} /></p>
        </div>
      </FundoLiquido>
    );
  }

  return (
    <FundoLiquido>
      <Card className="w-full max-w-md p-8">
        <div className="mb-6 flex items-center gap-4">
          <img src="/logo-laranja.png" alt="DNA Work" className="h-14 w-24 object-contain" />
          <h1 className="text-sm font-semibold text-slate-500">Acesso administrativo</h1>
        </div>
        <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); setError(""); login.mutate(); }}>
          <Field label="E-mail"><Input type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} /></Field>
          <Field label="Senha"><Input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></Field>
          {error ? <p className="text-sm text-rose-600" role="alert">{error}</p> : null}
          <Button type="submit" disabled={login.isPending}>{login.isPending ? "Entrando…" : "Entrar"}</Button>
        </form>
      </Card>
    </FundoLiquido>
  );
}
