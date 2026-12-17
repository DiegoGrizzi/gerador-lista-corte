/**
 * plan-drawing.ts
 * ---------------------------------------------------------------------------
 * Lê o PDF de plano de corte DESENHADO (uma página por chapa, com cada peça
 * como um retângulo colorido e uma legenda "A 900 x 370", "B 740 x 380"...),
 * como o que o CorteCloud imprime com "Microsoft Print to PDF". O texto sai
 * como contorno de letras, sem camada de texto: o OCR sozinho lê mal as
 * etiquetas pequenas das peças. O que o PDF tem de confiável é a geometria:
 * cada peça é um retângulo preenchido, com a cor do quadradinho da legenda.
 *
 * Por isso a leitura combina:
 *   - geometria (pdf.js): os retângulos das peças e os quadradinhos da legenda,
 *     com a cor de cada um. Contar retângulos dá a quantidade de cada peça;
 *   - OCR só do que é fácil: a medida "900 x 370" ao lado de cada quadradinho
 *     da legenda (uma linha curta, recortada e ampliada) e o cabeçalho da
 *     página (material, espessura e "Peças: 22").
 *
 * As medidas em mm vêm do texto da legenda; a escala do desenho (pontos por mm)
 * sai de comparar o tamanho de cada retângulo com a medida da legenda de mesma
 * cor, e serve para ligar cada retângulo a uma linha da legenda.
 * ---------------------------------------------------------------------------
 */
import sharp from 'sharp';

import type { OcrWord } from './table-reconstruct.js';

export interface PlanRect {
  /** Canto inferior esquerdo, em pontos do PDF (Y para cima). */
  x: number;
  y: number;
  w: number;
  h: number;
  fill: string;
}

export interface PlanPageGeometry {
  pageWidth: number;
  pageHeight: number;
  /** Quadradinhos da legenda (cor de cada peça), na ordem em que a legenda lista. */
  swatches: PlanRect[];
  /** Retângulos coloridos das peças. */
  pieces: PlanRect[];
  /** "row": a legenda corre na horizontal da página (página girada); "column": na vertical (página em pé). */
  legendAxis: 'row' | 'column';
  /** Contornos das letras e números (preenchimentos pretos), para redesenhar um trecho em alta resolução. */
  glyphs: GlyphPath[];
}

/** Um contorno preto da página (letra, número ou traço) já em pontos do PDF, com o caminho em SVG. */
export interface GlyphPath {
  d: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface LegendEntry {
  fill: string;
  /** Medida da legenda ("900 x 370"), ou null se o OCR não leu. */
  dims: [number, number] | null;
}

export interface PlanPieceCount {
  qty: number;
  /** Comprimento e largura como estão escritos na legenda. */
  dims: [number, number];
}

export interface PlanPageResult {
  counts: PlanPieceCount[];
  /** Retângulos que não bateram com nenhuma linha da legenda. */
  unmatched: Array<{ widthMm: number; heightMm: number }>;
  /** Peças no total (soma de counts + não reconhecidas). */
  totalPieces: number;
}

export interface PlanHeader {
  /** "mdf branco 15mm" (antes de passar tudo para minúsculas), ou null. */
  material: string | null;
  /** Total de peças que a página informa ("Peças: 22"), ou null. */
  statedPieces: number | null;
}

const BLACK = '#000000';
const LEGEND_SYMBOL_GRAY = '#d2d2d2';
const NUM = '\\d+(?:[.,]\\d+)?';
const DIMS_RE = new RegExp(`(${NUM})\\s*[x×X]+\\s*(${NUM})`);

/** Retângulo (4 ou 5 pontos) alinhado aos eixos, ou null. */
function axisAlignedBox(points: number[][]): { x: number; y: number; w: number; h: number } | null {
  if (points.length !== 4 && points.length !== 5) return null;
  const corners = points.slice(0, 4);
  const aligned = corners.every((p, i) => {
    const q = corners[(i + 1) % 4]!;
    return Math.abs(p[0]! - q[0]!) < 0.01 || Math.abs(p[1]! - q[1]!) < 0.01;
  });
  if (!aligned) return null;
  const xs = corners.map((p) => p[0]!);
  const ys = corners.map((p) => p[1]!);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

type Matrix = [number, number, number, number, number, number];

function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

/** Separa, entre os retângulos preenchidos, os quadradinhos da legenda e as peças. */
export function splitLegendAndPieces(rects: PlanRect[]): Pick<PlanPageGeometry, 'swatches' | 'pieces' | 'legendAxis'> | null {
  const colored = rects.filter((r) => r.fill !== BLACK);
  // Quadradinhos da legenda: o maior grupo de retângulos do mesmo tamanho e
  // alinhados na mesma linha (ou coluna) da página. Inclui os dois cinzas dos
  // símbolos "1º corte" e "0.4", que saem depois.
  const key = (r: PlanRect, axis: 'row' | 'column') =>
    `${r.w.toFixed(1)}|${r.h.toFixed(1)}|${(axis === 'row' ? r.y : r.x).toFixed(1)}`;
  let best: { axis: 'row' | 'column'; group: PlanRect[] } | null = null;
  for (const axis of ['row', 'column'] as const) {
    const groups = new Map<string, PlanRect[]>();
    for (const rect of colored) {
      const k = key(rect, axis);
      groups.set(k, [...(groups.get(k) ?? []), rect]);
    }
    for (const group of groups.values()) {
      if (group.length >= 3 && (!best || group.length > best.group.length)) best = { axis, group };
    }
  }
  if (!best) return null;
  const legendGroup = new Set(best.group);
  const swatches = best.group
    .filter((r) => r.fill !== LEGEND_SYMBOL_GRAY)
    // A legenda lista de cima para baixo na página já girada: na linha, do X maior para o menor; na coluna, do Y maior para o menor.
    .sort((a, b) => (best!.axis === 'row' ? b.x - a.x : b.y - a.y));
  const pieces = colored.filter((r) => !legendGroup.has(r) && r.fill !== LEGEND_SYMBOL_GRAY);
  if (swatches.length === 0 || pieces.length === 0) return null;
  return { swatches, pieces, legendAxis: best.axis };
}

/**
 * Lê os comandos de um caminho do pdf.js (0 = moveTo x y, 1 = lineTo x y,
 * 2 = curveTo com 3 pontos, 3 = fecha) já passados pela matriz da página.
 * Devolve o caminho em SVG e, se for um retângulo alinhado aos eixos, a caixa.
 */
function parsePath(values: number[], ctm: Matrix): { glyph: GlyphPath; box: ReturnType<typeof axisAlignedBox> } | null {
  const at = (x: number, y: number): [number, number] => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];
  const corners: number[][] = [];
  const parts: string[] = [];
  let onlyStraight = true;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const take = (x: number, y: number): [number, number] => {
    const p = at(x, y);
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minY = Math.min(minY, p[1]);
    maxY = Math.max(maxY, p[1]);
    return p;
  };
  let k = 0;
  while (k < values.length) {
    const code = values[k]!;
    if (code === 0 || code === 1) {
      const p = take(values[k + 1]!, values[k + 2]!);
      parts.push(`${code === 0 ? 'M' : 'L'}${p[0].toFixed(3)} ${p[1].toFixed(3)}`);
      corners.push(p);
      k += 3;
    } else if (code === 2) {
      onlyStraight = false;
      const p1 = take(values[k + 1]!, values[k + 2]!);
      const p2 = take(values[k + 3]!, values[k + 4]!);
      const p3 = take(values[k + 5]!, values[k + 6]!);
      parts.push(`C${p1[0].toFixed(3)} ${p1[1].toFixed(3)} ${p2[0].toFixed(3)} ${p2[1].toFixed(3)} ${p3[0].toFixed(3)} ${p3[1].toFixed(3)}`);
      k += 7;
    } else if (code === 3) {
      parts.push('Z');
      k += 1;
    } else {
      return null;
    }
  }
  if (parts.length === 0) return null;
  return {
    glyph: { d: parts.join(' '), x0: minX, y0: minY, x1: maxX, y1: maxY },
    box: onlyStraight ? axisAlignedBox(corners) : null,
  };
}

/** Retângulos preenchidos de cada página, lidos das operações de desenho do PDF. */
export async function extractPlanPageGeometry(pdfBuffer: Buffer): Promise<Array<PlanPageGeometry | null>> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(pdfBuffer) }).promise;
  try {
    const ops = pdfjs.OPS;
    const result: Array<PlanPageGeometry | null> = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const list = await page.getOperatorList();
      let ctm: Matrix = [1, 0, 0, 1, 0, 0];
      const stack: Matrix[] = [];
      let fill = BLACK;
      const rects: PlanRect[] = [];
      const glyphs: GlyphPath[] = [];
      for (let i = 0; i < list.fnArray.length; i++) {
        const fn = list.fnArray[i];
        const args = list.argsArray[i] as unknown[] | null;
        if (fn === ops.save) stack.push([...ctm] as Matrix);
        else if (fn === ops.restore) ctm = stack.pop() ?? ctm;
        else if (fn === ops.transform && args) ctm = multiply(ctm, args as unknown as Matrix);
        else if (fn === ops.setFillRGBColor && args) fill = String(args[0]).toLowerCase();
        else if (fn === ops.constructPath && args) {
          const drawOp = args[0];
          if (drawOp !== ops.fill && drawOp !== ops.eoFill && drawOp !== ops.fillStroke) continue;
          const data = (args[1] as unknown[])[0];
          if (!data || typeof data !== 'object') continue;
          const parsed = parsePath(Array.from(data as ArrayLike<number>), ctm);
          if (!parsed) continue;
          if (fill === BLACK) {
            glyphs.push(parsed.glyph);
          }
          if (parsed.box) rects.push({ ...parsed.box, fill });
        }
      }
      const split = splitLegendAndPieces(rects);
      result.push(
        split ? { pageWidth: viewport.width, pageHeight: viewport.height, ...split, glyphs } : null,
      );
    }
    return result;
  } finally {
    await doc.destroy();
  }
}

/** "900 x 370" -> [900, 370]; devolve null se o texto não tem duas medidas. */
export function parseLegendDims(text: string): [number, number] | null {
  const match = DIMS_RE.exec(text.replace(/,/g, '.'));
  if (!match) return null;
  const a = Number(match[1]);
  const b = Number(match[2]);
  return a > 0 && b > 0 ? [a, b] : null;
}

/** Região, em pontos do PDF (Y para cima), onde fica a medida escrita ao lado de um quadradinho da legenda. */
export function legendRegion(
  swatch: PlanRect,
  legendAxis: PlanPageGeometry['legendAxis'],
): { x0: number; x1: number; y0: number; y1: number } {
  const reach = 95; // comprimento da faixa onde o texto cabe, em pontos; só os contornos juntos valem (ver legendLineImage)
  const margin = 1.5;
  return legendAxis === 'row'
    ? { x0: swatch.x - margin, x1: swatch.x + swatch.w + margin, y0: swatch.y - reach, y1: swatch.y - 1 }
    : { x0: swatch.x + swatch.w + 1, x1: swatch.x + swatch.w + reach, y0: swatch.y - margin, y1: swatch.y + swatch.h + margin };
}

/**
 * Imagem da medida de uma linha da legenda, em pé e em alta resolução, pronta
 * para o OCR de uma linha só. Em vez de recortar a página já renderizada (o
 * texto tem poucos pixels e o OCR erra um dígito aqui e ali), redesenha só os
 * contornos das letras daquela região, numa escala bem maior.
 */
export async function legendLineImage(
  geometry: Pick<PlanPageGeometry, 'legendAxis' | 'glyphs'>,
  swatch: PlanRect,
): Promise<Buffer> {
  const region = legendRegion(swatch, geometry.legendAxis);
  const along = geometry.legendAxis === 'row' ? 'y' : 'x';
  const inRegion = geometry.glyphs.filter(
    (g) => g.x0 >= region.x0 - 0.2 && g.x1 <= region.x1 + 0.2 && g.y0 >= region.y0 - 0.2 && g.y1 <= region.y1 + 0.2,
  );
  // A medida é uma fileira de contornos colados um ao outro, logo depois do
  // quadradinho; o que vem depois de um vazio grande já é outra coisa do desenho.
  const ordered = inRegion.sort((a, b) => (along === 'y' ? b.y1 - a.y1 : a.x0 - b.x0));
  const run: GlyphPath[] = [];
  const maxGap = 7;
  for (const glyph of ordered) {
    const previous = run[run.length - 1];
    const gap = !previous
      ? along === 'y'
        ? region.y1 - glyph.y1
        : glyph.x0 - region.x0
      : along === 'y'
        ? previous.y0 - glyph.y1
        : glyph.x0 - previous.x1;
    if (gap > maxGap) break;
    run.push(glyph);
  }
  if (run.length === 0) return sharp({ create: { width: 10, height: 10, channels: 3, background: '#ffffff' } }).png().toBuffer();
  const pad = 1;
  const x0 = Math.min(...run.map((g) => g.x0)) - pad;
  const x1 = Math.max(...run.map((g) => g.x1)) + pad;
  const yBottom = Math.min(...run.map((g) => g.y0)) - pad;
  const yTop = Math.max(...run.map((g) => g.y1)) + pad;
  const inside = run;
  const scale = 24; // pixels por ponto
  const width = Math.max(1, Math.round((x1 - x0) * scale));
  const height = Math.max(1, Math.round((yTop - yBottom) * scale));
  const paths = inside.map((g) => `<path d="${g.d}"/>`).join('');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${x1 - x0} ${yTop - yBottom}">` +
    `<rect width="100%" height="100%" fill="#fff"/>` +
    `<g fill="#000" transform="matrix(1 0 0 -1 ${-x0} ${yTop})">${paths}</g></svg>`;
  const raw = await sharp(Buffer.from(svg)).png().toBuffer();
  const upright = geometry.legendAxis === 'row' ? await sharp(raw).rotate(270).toBuffer() : raw;
  return sharp(upright)
    .resize({ height: 120, fit: 'inside' })
    .extend({ top: 24, bottom: 24, left: 24, right: 24, background: '#ffffff' })
    .grayscale()
    .png()
    .toBuffer();
}

/** Escala (pontos por mm) que melhor liga os retângulos às medidas da legenda de mesma cor, ou null. */
export function estimateScale(pieces: PlanRect[], legend: LegendEntry[]): number | null {
  const candidates: number[] = [];
  for (const piece of pieces) {
    const [p1, p2] = [piece.w, piece.h].sort((a, b) => a - b) as [number, number];
    for (const entry of legend) {
      if (entry.fill !== piece.fill || !entry.dims) continue;
      const [m1, m2] = [...entry.dims].sort((a, b) => a - b) as [number, number];
      const long = p2 / m2;
      const short = p1 / m1;
      if (Math.abs(long - short) / long < 0.004) candidates.push(long);
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a - b);
  // Maior grupo de valores iguais (dentro de 0,3%).
  let best = { start: 0, size: 0 };
  for (let i = 0; i < candidates.length; i++) {
    let j = i;
    while (j < candidates.length && candidates[j]! / candidates[i]! < 1.003) j++;
    if (j - i > best.size) best = { start: i, size: j - i };
  }
  const group = candidates.slice(best.start, best.start + best.size);
  return group[Math.floor(group.length / 2)]!;
}

/**
 * O OCR da legenda às vezes erra UM dígito ("580" lido como "980"). Quando o
 * retângulo não bate com nenhuma linha, mas a linha de mesma cor acerta uma das
 * duas medidas, a outra vem do tamanho do desenho (arredondada para o mm
 * inteiro, só se der um valor redondo). Devolve null quando não há como.
 */
function repairDims(
  piece: PlanRect,
  legend: LegendEntry[],
  scale: number,
  fits: (pt: number, mm: number) => boolean,
): [number, number] | null {
  const sizes = [piece.w, piece.h];
  for (const entry of legend) {
    if (entry.fill !== piece.fill || !entry.dims) continue;
    for (const first of [0, 1] as const) {
      const known = entry.dims[first];
      const other = entry.dims[1 - first as 0 | 1];
      // Qual lado do retângulo é a medida que bate: o w ou o h.
      for (const hit of [0, 1] as const) {
        if (!fits(sizes[hit]!, known)) continue;
        const guess = sizes[1 - hit]! / scale;
        const rounded = Math.round(guess);
        if (Math.abs(guess - rounded) > 0.3 || rounded <= 0 || rounded === other) continue;
        return first === 0 ? [known, rounded] : [rounded, known];
      }
    }
  }
  return null;
}

/** Liga cada retângulo a uma linha da legenda e conta quantas peças de cada medida. */
export function countPlanPieces(pieces: PlanRect[], legend: LegendEntry[]): PlanPageResult | null {
  const scale = estimateScale(pieces, legend);
  if (scale == null) return null;
  const counts = new Map<string, PlanPieceCount>();
  const unmatched: PlanPageResult['unmatched'] = [];
  const fits = (pt: number, mm: number): boolean => Math.abs(pt / scale - mm) <= Math.max(0.6, mm * 0.0004);

  for (const piece of pieces) {
    const [p1, p2] = [piece.w, piece.h].sort((a, b) => a - b) as [number, number];
    const matching = (entries: LegendEntry[]): LegendEntry | undefined =>
      entries.find((entry) => {
        if (!entry.dims) return false;
        const [m1, m2] = [...entry.dims].sort((a, b) => a - b) as [number, number];
        return fits(p1, m1) && fits(p2, m2);
      });
    const entry = matching(legend.filter((e) => e.fill === piece.fill)) ?? matching(legend);
    let dims = entry?.dims ?? null;
    if (!dims) dims = repairDims(piece, legend, scale, fits);
    if (!dims) {
      unmatched.push({ widthMm: Math.round(piece.w / scale), heightMm: Math.round(piece.h / scale) });
      continue;
    }
    const key = dims.join('x');
    const current = counts.get(key);
    if (current) current.qty++;
    else counts.set(key, { qty: 1, dims });
  }
  const list = [...counts.values()];
  return { counts: list, unmatched, totalPieces: list.reduce((sum, c) => sum + c.qty, 0) + unmatched.length };
}

/** Une as palavras do OCR numa linha só, da esquerda para a direita, quebrando onde há um espaço grande (colunas diferentes). */
function lineSegments(words: OcrWord[]): string[] {
  const sorted = [...words].sort((a, b) => a.top - b.top || a.left - b.left);
  const rows: OcrWord[][] = [];
  for (const word of sorted) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(word.top - row[0]!.top) <= Math.max(6, row[0]!.height * 0.6)) row.push(word);
    else rows.push([word]);
  }
  const segments: string[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.left - b.left);
    let current: string[] = [];
    let previous: OcrWord | null = null;
    for (const word of row) {
      const gap = previous ? word.left - (previous.left + previous.width) : 0;
      if (previous && gap > Math.max(60, previous.height * 4)) {
        segments.push(current.join(' '));
        current = [];
      }
      current.push(word.text);
      previous = word;
    }
    segments.push(current.join(' '));
  }
  return segments;
}

/** "Cores.Branco" -> "Branco"; "Duratex.Trama.Grafite" -> "Duratex Trama Grafite". */
function finishName(raw: string): string {
  return raw
    .replace(/^Cores\.\s*/i, '')
    .replace(/\.\s*/g, ' ')
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Material, espessura e total de peças do cabeçalho da página (texto lido por OCR, página em pé). */
export function parsePlanHeader(words: OcrWord[]): PlanHeader {
  let description: string | null = null;
  let thickness: string | null = null;
  let stated: number | null = null;
  for (const segment of lineSegments(words)) {
    const desc = /Descri\S*:\s*(.+?)(?:\s+(?:Material|Dimens\S*|Projeto|Acabamento|Fornecedor|Pe[çc]as|Cortes|Aproveitamento):|$)/i.exec(segment);
    if (desc && !description) description = desc[1]!.trim();
    const dimension = /Dimens\S*:\s*\d+\s*[x×]\s*\d+\s*[x×]\s*(\d+(?:[.,]\d+)?)/i.exec(segment);
    if (dimension && !thickness) thickness = dimension[1]!.replace(',', '.');
    const pieces = /Pe[çc]as:\s*(\d+)/i.exec(segment);
    if (pieces && stated == null) stated = Number(pieces[1]);
  }
  let material: string | null = null;
  if (description) {
    // O OCR às vezes lê o traço como "–" ou "—", ou cola o espaço: aceita os três.
    const parts = description.split(/\s+[-–—]\s+/).map((p) => p.trim()).filter(Boolean);
    // "Cores.Branco - MDF - 15" = acabamento - material - espessura
    if (parts.length >= 2) {
      const thick = thickness ?? (/^\d+(?:[.,]\d+)?$/.test(parts[parts.length - 1]!) ? parts[parts.length - 1]!.replace(',', '.') : null);
      const finish = finishName(parts[0]!);
      material = [parts[1], finish, thick ? `${thick}mm` : ''].filter(Boolean).join(' ');
    } else {
      // Sem os traços: "Duratex.Original.Branco Ártico MDF 15" = acabamento, material, espessura.
      const loose = /^(.*?)\s*[-–—]?\s*(MDF|MDP|HDF|compensado)\s*[-–—]?\s*(\d+(?:[.,]\d+)?)\s*$/i.exec(description);
      material = loose
        ? [loose[2], finishName(loose[1]!), `${thickness ?? loose[3]!.replace(',', '.')}mm`].filter(Boolean).join(' ')
        : finishName(description);
    }
  }
  return { material, statedPieces: stated };
}

/** Cabeçalho da tabela que as páginas lidas formam. */
export const PLAN_TABLE_HEADER = 'Quantidade\tComprimento\tLargura\tFunção\tMaterial';

/** Linhas da tabela (Quantidade, Comprimento, Largura, Função, Material) de uma página lida. */
export function planPageRows(result: PlanPageResult, material: string | null, pageNumber: number): string[] {
  const rows = result.counts.map((c) => [String(c.qty), String(c.dims[0]), String(c.dims[1]), '', material ?? ''].join('\t'));
  for (const piece of result.unmatched) {
    // Quantidade 0: o leitor não aceita a linha e a manda para a conferência, com a medida e a página à vista.
    rows.push(['0', String(piece.widthMm), String(piece.heightMm), `MEDIDA NÃO LIDA (página ${pageNumber})`, material ?? ''].join('\t'));
  }
  return rows;
}
