import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

/** Uma linha do relatório de faturamento (um candidato cobrado). */
export type LinhaRelatorioGrupo = {
  nome: string | null;
  cargo: string | null;
  modalidade: string | null;
  inicio: string | null;
  situacao: string;
  desligamento?: string | null;
  valor: number;
};

/** Uma filial (CNPJ) do grupo: título "Loja 2 — CNPJ …" e as linhas dela. */
export type SecaoRelatorioGrupo = { titulo: string; linhas: LinhaRelatorioGrupo[] };

export type RelatorioGrupoPdf = { titulo: string; subtitulo: string; secoes: SecaoRelatorioGrupo[] };

const NAVY = rgb(0.13, 0.17, 0.29);
const INK = rgb(0.12, 0.14, 0.18);
const MUTED = rgb(0.35, 0.39, 0.45);
const LINE = rgb(0.8, 0.82, 0.86);
const ZEBRA = rgb(0.96, 0.97, 0.98);
const WHITE = rgb(1, 1, 1);

// A4 deitado, como o modelo enviado pelo financeiro.
const LARGURA = 841.89;
const ALTURA = 595.28;
const MARGEM = 36;
const TABELA_X = 72;
const TABELA_LARGURA = LARGURA - TABELA_X - MARGEM - 24;
const LINHA_ALTURA = 18;
const CABECALHO_ALTURA = 18;

/** Colunas com a fração da largura da tabela (somam 1). */
const COLUNAS: Array<{ titulo: string; fracao: number; direita?: boolean }> = [
  { titulo: "Candidato", fracao: 0.355 },
  { titulo: "Cargo", fracao: 0.143 },
  { titulo: "Modalidade", fracao: 0.1 },
  { titulo: "Início", fracao: 0.1 },
  { titulo: "Situação", fracao: 0.1 },
  { titulo: "Desligamento", fracao: 0.115 },
  { titulo: "Valor", fracao: 0.087, direita: true },
];

const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

/** "R$ 110,00" com espaço comum (o Intl usa espaço não separável, que a fonte padrão não tem). */
export function valorBr(valor: number) {
  return moeda.format(valor).replace(/\s/g, " ");
}

/** "2026/09/07", "2026-09-07" ou "07/09/2026" viram "07/09/2026"; o resto fica como veio. */
export function dataBr(valor: string | null | undefined) {
  const texto = String(valor ?? "").trim();
  const iso = texto.match(/^(\d{4})[-/](\d{2})[-/](\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  return texto;
}

/** Códigos de caracteres em regex sem colocar o caractere (invisível) no código. */
const c = (codigo: number) => String.fromCharCode(codigo);
const ESPACOS = new RegExp(`[${c(0xa0)}${c(0x202f)}]`, "g");
const ASPAS_SIMPLES = new RegExp(`[${c(0x2018)}${c(0x2019)}]`, "g");
const ASPAS_DUPLAS = new RegExp(`[${c(0x201c)}${c(0x201d)}]`, "g");
const ACENTOS = new RegExp(`[${c(0x300)}-${c(0x36f)}]`, "g");

/** A fonte padrão do PDF (WinAnsi) não tem todos os caracteres: troca o que ela não desenha. */
function seguro(fonte: PDFFont, texto: string) {
  const limpo = texto.replace(ESPACOS, " ").replace(ASPAS_SIMPLES, "'").replace(ASPAS_DUPLAS, '"').replace(/\s+/g, " ").trim();
  let saida = "";
  for (const letra of limpo) {
    try {
      fonte.encodeText(letra);
      saida += letra;
    } catch {
      // Ligaduras e letras compostas viram as simples (a ligadura "fi" vira "f" + "i"); o que ainda não der, vira "?".
      for (const simples of letra.normalize("NFKD").replace(ACENTOS, "")) {
        try {
          fonte.encodeText(simples);
          saida += simples;
        } catch {
          saida += "?";
        }
      }
    }
  }
  return saida;
}

/** Corta o texto com "…" para caber na largura. */
function caber(fonte: PDFFont, texto: string, tamanho: number, largura: number) {
  if (fonte.widthOfTextAtSize(texto, tamanho) <= largura) return texto;
  let corte = texto;
  while (corte.length > 1 && fonte.widthOfTextAtSize(`${corte}…`, tamanho) > largura) corte = corte.slice(0, -1);
  return `${corte.trimEnd()}…`;
}

export async function buildRelatorioGrupoPdf(dados: RelatorioGrupoPdf): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(dados.titulo);
  pdf.setCreator("DNA Work");
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const negrito = await pdf.embedFont(StandardFonts.HelveticaBold);
  const italicoNegrito = await pdf.embedFont(StandardFonts.HelveticaBoldOblique);

  let pagina: PDFPage = pdf.addPage([LARGURA, ALTURA]);
  let y = ALTURA - MARGEM;

  const texto = (p: PDFPage, valor: string, x: number, yy: number, fonte: PDFFont, tamanho: number, cor = INK) =>
    p.drawText(seguro(fonte, valor), { x, y: yy, size: tamanho, font: fonte, color: cor });

  const novaPagina = () => {
    pagina = pdf.addPage([LARGURA, ALTURA]);
    y = ALTURA - MARGEM;
  };

  const larguras = COLUNAS.map((coluna) => coluna.fracao * TABELA_LARGURA);

  const desenharCabecalho = () => {
    pagina.drawRectangle({ x: TABELA_X, y: y - CABECALHO_ALTURA, width: TABELA_LARGURA, height: CABECALHO_ALTURA, color: NAVY });
    let x = TABELA_X;
    COLUNAS.forEach((coluna, indice) => {
      const largura = larguras[indice]!;
      const rotulo = seguro(negrito, coluna.titulo);
      const tx = coluna.direita ? x + largura - 6 - negrito.widthOfTextAtSize(rotulo, 8.5) : x + 6;
      pagina.drawText(rotulo, { x: tx, y: y - 12.5, size: 8.5, font: negrito, color: WHITE });
      if (indice > 0) pagina.drawLine({ start: { x, y }, end: { x, y: y - CABECALHO_ALTURA }, thickness: 0.6, color: WHITE });
      x += largura;
    });
    y -= CABECALHO_ALTURA;
  };

  // Título e subtítulo.
  const titulo = caber(negrito, seguro(negrito, dados.titulo), 17, LARGURA - 2 * MARGEM);
  texto(pagina, titulo, (LARGURA - negrito.widthOfTextAtSize(titulo, 17)) / 2, y - 14, negrito, 17);
  y -= 30;
  texto(pagina, dados.subtitulo, MARGEM, y, normal, 8, MUTED);
  y -= 22;

  let totalGeral = 0;
  let linhasGeral = 0;
  for (const secao of dados.secoes) {
    // Título da seção, cabeçalho e ao menos uma linha precisam caber juntos.
    if (y - 16 - CABECALHO_ALTURA - LINHA_ALTURA < MARGEM) novaPagina();
    texto(pagina, caber(italicoNegrito, seguro(italicoNegrito, secao.titulo), 10, LARGURA - 2 * MARGEM), MARGEM, y - 2, italicoNegrito, 10);
    y -= 10;
    desenharCabecalho();
    secao.linhas.forEach((linha, indice) => {
      if (y - LINHA_ALTURA < MARGEM) {
        novaPagina();
        desenharCabecalho();
      }
      const topo = y;
      if (indice % 2 === 1) pagina.drawRectangle({ x: TABELA_X, y: topo - LINHA_ALTURA, width: TABELA_LARGURA, height: LINHA_ALTURA, color: ZEBRA });
      const celulas = [
        linha.nome ?? "",
        linha.cargo ?? "",
        linha.modalidade ?? "",
        dataBr(linha.inicio),
        linha.situacao,
        linha.situacao === "Desligado" ? dataBr(linha.desligamento) : "",
        valorBr(linha.valor),
      ];
      let x = TABELA_X;
      celulas.forEach((celula, coluna) => {
        const largura = larguras[coluna]!;
        const valor = caber(normal, seguro(normal, celula), 8, largura - 12);
        const tx = COLUNAS[coluna]!.direita ? x + largura - 6 - normal.widthOfTextAtSize(valor, 8) : x + 6;
        pagina.drawText(valor, { x: tx, y: topo - 12.5, size: 8, font: normal, color: INK });
        if (coluna > 0) pagina.drawLine({ start: { x, y: topo }, end: { x, y: topo - LINHA_ALTURA }, thickness: 0.5, color: LINE });
        x += largura;
      });
      pagina.drawRectangle({ x: TABELA_X, y: topo - LINHA_ALTURA, width: TABELA_LARGURA, height: LINHA_ALTURA, borderColor: LINE, borderWidth: 0.5 });
      y -= LINHA_ALTURA;
    });
    const total = secao.linhas.reduce((soma, linha) => soma + linha.valor, 0);
    totalGeral += total;
    linhasGeral += secao.linhas.length;
    if (y - 14 < MARGEM) novaPagina();
    const rodape = seguro(negrito, `Total: ${valorBr(total)} · ${secao.linhas.length} ${secao.linhas.length === 1 ? "linha" : "linhas"}`);
    pagina.drawText(rodape, { x: LARGURA - MARGEM - negrito.widthOfTextAtSize(rodape, 8.5), y: y - 13, size: 8.5, font: negrito, color: INK });
    y -= 32;
  }

  // Depois da última seção o espaço já reservado (32) basta: o total geral desce até perto da borda,
  // para não ir sozinho para outra página. Só pula se nem isso couber.
  let yGeral = y - 2;
  if (yGeral < 16) {
    novaPagina();
    yGeral = y - 14;
  }
  const geral = seguro(negrito, `Total geral: ${valorBr(totalGeral)} · ${linhasGeral} ${linhasGeral === 1 ? "linha" : "linhas"}`);
  pagina.drawText(geral, { x: LARGURA - MARGEM - negrito.widthOfTextAtSize(geral, 11), y: yGeral, size: 11, font: negrito, color: INK });

  return Buffer.from(await pdf.save());
}
