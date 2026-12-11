/**
 * Documentos do sistema antigo (contratos_gerados / texto_contrato) guardam o texto em HTML.
 * Aqui ele vira um documento para mostrar formatado, nunca executado: o HTML passa por `limparHtmlAntigo`
 * (tira script, iframe, formulário, eventos on* e links javascript:) e leva uma CSP que bloqueia qualquer script.
 */
const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data: https: http:; font-src data:";

const ESTILO = `
  body{margin:0;padding:24px;background:#fff;color:#111827;font:12px/1.45 Arial,Helvetica,sans-serif}
  .documento{max-width:800px;margin:0 auto}
  table{border-collapse:collapse;max-width:100%}
  td,th{padding:2px 4px;vertical-align:top}
  .borda-inferior{border-bottom:1px solid #000}
  img{max-width:100%;height:auto}
  p{margin:0 0 6px}
  @media print{body{padding:0}.documento{max-width:none}}
`;

const BLOQUEADOS = "script, iframe, frame, frameset, object, embed, form, input, button, textarea, select, link, meta, base";

function escapar(texto: string) {
  return texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Parece HTML (tem alguma tag)? Texto puro vira parágrafos com quebra de linha. */
export function pareceHtml(texto: string) {
  return /<\s*[a-z][\s\S]*?>/i.test(texto);
}

/** Remove do HTML antigo tudo o que executa ou envia algo; mantém a formatação (tabelas, negrito, estilos inline). */
export function limparHtmlAntigo(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  doc.querySelectorAll(BLOQUEADOS).forEach((el) => el.remove());
  doc.body.querySelectorAll("*").forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const nome = attr.name.toLowerCase();
      const valor = attr.value.trim().toLowerCase().replace(/\s+/g, "");
      if (nome.startsWith("on") || ((nome === "href" || nome === "src" || nome === "action" || nome === "formaction") && (valor.startsWith("javascript:") || valor.startsWith("vbscript:")))) {
        el.removeAttribute(attr.name);
      }
    }
    if (el.tagName === "A") {
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noreferrer noopener");
    }
  });
  return doc.body.innerHTML;
}

/** Documento completo (com CSP e estilo de impressão) pronto para o iframe ou para abrir em outra aba. */
export function documentoAntigoHtml(texto: string, titulo = "Documento") {
  const corpo = pareceHtml(texto)
    ? limparHtmlAntigo(texto)
    : escapar(texto).split(/\n{2,}/).map((bloco) => `<p>${bloco.replace(/\n/g, "<br>")}</p>`).join("");
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><title>${escapar(titulo)}</title><style>${ESTILO}</style></head><body><div class="documento">${corpo}</div></body></html>`;
}

