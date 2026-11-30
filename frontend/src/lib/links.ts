/**
 * Classifica o destino de um link do Markdown das respostas do DNA AI:
 * - "interno": caminho relativo do próprio painel (ex.: `/vagas/123`, `/candidatos/abc`) ou URL completa da mesma origem;
 *   a tela navega pelo react-router, sem recarregar.
 * - "externo": http(s) ou mailto de outro site; abre em nova aba com `rel="noopener noreferrer"`.
 * - null: qualquer outra coisa (javascript:, data:, `//host`, barra invertida, espaços) vira texto puro.
 * Função pura: nada de `window` aqui; a origem atual vem por parâmetro.
 */
export type DestinoLink = { tipo: "interno"; caminho: string } | { tipo: "externo"; href: string };

// Caminho do painel: começa com uma única "/" e só tem caracteres comuns de URL (sem espaço, barra invertida ou controle).
const CAMINHO_INTERNO = /^\/(?![/\\])[A-Za-z0-9\-._~!$&'()*+,;=:@%/?#]*$/;

export function classificarLink(href: string, origem?: string): DestinoLink | null {
  const h = href.trim();
  if (!h) return null;
  if (h.startsWith("/")) return CAMINHO_INTERNO.test(h) ? { tipo: "interno", caminho: h } : null;
  if (/^mailto:[^\s@]+@[^\s@]+$/i.test(h)) return { tipo: "externo", href: h };
  let url: URL;
  try {
    url = new URL(h);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (origem && url.origin === origem) {
    const caminho = `${url.pathname}${url.search}${url.hash}`;
    return CAMINHO_INTERNO.test(caminho) ? { tipo: "interno", caminho } : null;
  }
  return { tipo: "externo", href: url.toString() };
}
