/**
 * Markdown seguro para a base de conhecimento: o texto vira uma árvore de blocos e trechos, e a tela monta
 * elementos React a partir dela. Nunca há HTML cru nem dangerouslySetInnerHTML: `<script>`, `<img onerror>`
 * etc. aparecem como texto. Links só com http(s) ou mailto; qualquer outro esquema (javascript:, data:) vira texto.
 * Com `linksInternos` (respostas do DNA AI), caminhos do painel como `/vagas/123` também viram link, marcado
 * como `interno` para a tela navegar pelo react-router (classificação em lib/links.ts).
 * Tabelas no formato GFM (`| a | b |` seguido de `|---|---|`) viram o bloco "tabela".
 */
import { classificarLink } from "./links";

export type Trecho =
  | { tipo: "texto"; texto: string }
  | { tipo: "negrito"; filhos: Trecho[] }
  | { tipo: "italico"; filhos: Trecho[] }
  | { tipo: "codigo"; texto: string }
  | { tipo: "link"; href: string; filhos: Trecho[]; interno?: boolean };

export type Alinhamento = "esquerda" | "centro" | "direita" | null;

export type Bloco =
  | { tipo: "titulo"; nivel: 1 | 2 | 3 | 4; trechos: Trecho[] }
  | { tipo: "paragrafo"; trechos: Trecho[] }
  | { tipo: "lista"; ordenada: boolean; itens: Trecho[][] }
  | { tipo: "citacao"; trechos: Trecho[] }
  | { tipo: "codigo"; texto: string }
  | { tipo: "tabela"; cabecalho: Trecho[][]; alinhamentos: Alinhamento[]; linhas: Trecho[][][] }
  | { tipo: "linha" };

export type OpcoesMarkdown = {
  /** Aceita caminhos relativos do painel (ex.: `/vagas/123`) e URLs da `origem` como links internos. */
  linksInternos?: boolean;
  /** Origem atual (ex.: `window.location.origin`), para tratar URL completa do próprio painel como interna. */
  origem?: string;
};

const LIMITE = 100_000;

export function hrefSeguro(href: string): string | null {
  const h = href.trim();
  if (/^mailto:[^\s@]+@[^\s@]+$/i.test(h)) return h;
  try {
    const u = new URL(h);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function trechos(texto: string, profundidade = 0, opcoes: OpcoesMarkdown = {}): Trecho[] {
  if (profundidade > 4) return [{ tipo: "texto", texto }];
  const saida: Trecho[] = [];
  const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*|__[^_\n]+__)|(\*[^*\n]+\*|_[^_\n]+_)|(\[[^\]\n]+\]\([^)\s]+\))/;
  let resto = texto;
  while (resto) {
    const m = re.exec(resto);
    if (!m) { saida.push({ tipo: "texto", texto: resto }); break; }
    if (m.index > 0) saida.push({ tipo: "texto", texto: resto.slice(0, m.index) });
    const t = m[0];
    if (m[1]) saida.push({ tipo: "codigo", texto: t.slice(1, -1) });
    else if (m[2]) saida.push({ tipo: "negrito", filhos: trechos(t.slice(2, -2), profundidade + 1, opcoes) });
    else if (m[3]) saida.push({ tipo: "italico", filhos: trechos(t.slice(1, -1), profundidade + 1, opcoes) });
    else {
      const lm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(t)!;
      const filhos = () => trechos(lm[1], profundidade + 1, opcoes);
      if (opcoes.linksInternos) {
        const destino = classificarLink(lm[2], opcoes.origem);
        if (destino?.tipo === "interno") saida.push({ tipo: "link", href: destino.caminho, filhos: filhos(), interno: true });
        else if (destino) saida.push({ tipo: "link", href: destino.href, filhos: filhos() });
        else saida.push({ tipo: "texto", texto: lm[1] });
      } else {
        const href = hrefSeguro(lm[2]);
        saida.push(href ? { tipo: "link", href, filhos: filhos() } : { tipo: "texto", texto: lm[1] });
      }
    }
    resto = resto.slice(m.index + t.length);
  }
  return saida;
}

const SEPARADOR_TABELA = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/** Divide uma linha de tabela em células; `\|` é uma barra vertical literal dentro da célula. */
export function celulas(linha: string): string[] {
  let l = linha.trim();
  if (l.startsWith("|")) l = l.slice(1);
  if (l.endsWith("|") && !l.endsWith("\\|")) l = l.slice(0, -1);
  const saida: string[] = [];
  let atual = "";
  for (let i = 0; i < l.length; i++) {
    if (l[i] === "\\" && l[i + 1] === "|") { atual += "|"; i++; continue; }
    if (l[i] === "|") { saida.push(atual.trim()); atual = ""; continue; }
    atual += l[i];
  }
  saida.push(atual.trim());
  return saida;
}

function inicioTabela(linhas: string[], i: number): boolean {
  const cab = linhas[i];
  const sep = linhas[i + 1];
  if (sep === undefined || !cab.includes("|") || !sep.includes("-")) return false;
  return (sep.includes("|") || cab.trim().startsWith("|")) && SEPARADOR_TABELA.test(sep);
}

export function analisar(md: string, opcoes: OpcoesMarkdown = {}): Bloco[] {
  const tr = (t: string) => trechos(t, 0, opcoes);
  const linhas = md.slice(0, LIMITE).replace(/\r\n?/g, "\n").split("\n");
  const blocos: Bloco[] = [];
  let i = 0;
  while (i < linhas.length) {
    const l = linhas[i];
    if (!l.trim()) { i++; continue; }
    if (l.trim().startsWith("```")) {
      const corpo: string[] = [];
      i++;
      while (i < linhas.length && !linhas[i].trim().startsWith("```")) corpo.push(linhas[i++]);
      i++;
      blocos.push({ tipo: "codigo", texto: corpo.join("\n") });
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(l);
    if (h) { blocos.push({ tipo: "titulo", nivel: h[1].length as 1 | 2 | 3 | 4, trechos: tr(h[2].trim()) }); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { blocos.push({ tipo: "linha" }); i++; continue; }
    if (/^\s*>/.test(l)) {
      const corpo: string[] = [];
      while (i < linhas.length && /^\s*>/.test(linhas[i])) corpo.push(linhas[i++].replace(/^\s*>\s?/, ""));
      blocos.push({ tipo: "citacao", trechos: tr(corpo.join(" ")) });
      continue;
    }
    if (inicioTabela(linhas, i)) {
      const cabecalho = celulas(l);
      const alinhamentos: Alinhamento[] = celulas(linhas[i + 1]).map((c) => {
        const esq = c.startsWith(":");
        const dir = c.endsWith(":");
        return esq && dir ? "centro" : dir ? "direita" : esq ? "esquerda" : null;
      });
      i += 2;
      const corpoTabela: string[][] = [];
      while (i < linhas.length && linhas[i].trim() && linhas[i].includes("|")) corpoTabela.push(celulas(linhas[i++]));
      const colunas = cabecalho.length;
      blocos.push({
        tipo: "tabela",
        cabecalho: cabecalho.map(tr),
        alinhamentos: Array.from({ length: colunas }, (_, c) => alinhamentos[c] ?? null),
        linhas: corpoTabela.map((linha) => Array.from({ length: colunas }, (_, c) => tr(linha[c] ?? ""))),
      });
      continue;
    }
    const li = /^\s*([-*+]|\d+[.)])\s+/;
    if (li.test(l)) {
      const ordenada = /^\s*\d/.test(l);
      const itens: Trecho[][] = [];
      while (i < linhas.length && li.test(linhas[i])) itens.push(tr(linhas[i++].replace(li, "")));
      blocos.push({ tipo: "lista", ordenada, itens });
      continue;
    }
    const corpo: string[] = [];
    while (i < linhas.length && linhas[i].trim() && !/^(#{1,4})\s|^\s*>|^\s*([-*+]|\d+[.)])\s+|^\s*```/.test(linhas[i]) && !inicioTabela(linhas, i)) corpo.push(linhas[i++].trim());
    blocos.push({ tipo: "paragrafo", trechos: tr(corpo.join(" ")) });
  }
  return blocos;
}
