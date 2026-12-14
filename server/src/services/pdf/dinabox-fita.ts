/**
 * dinabox-fita.ts
 * ---------------------------------------------------------------------------
 * Fita do plano de corte do DinaBox. O desenho da chapa é uma imagem (não tem
 * texto nem vetor): cada peça é um retângulo azul claro e o lado que leva fita
 * vem marcado com uma linha azul forte logo por dentro da borda. Um lado sem
 * fita fica sem linha ou com um pontilhado cinza.
 *
 * Lê-se pelos pixels: acha os retângulos azuis, vê em cada lado se tem a linha
 * azul, e casa cada retângulo com uma linha da "Lista de Peças" pela medida
 * (a escala sai do próprio desenho). Duas linhas com a mesma medida ("Base" e
 * "Topo", "Direita" e "Esquerda") só se distinguem pela etiqueta no centro da
 * peça ("7.1" = código 7, etiqueta 1): essa é lida por OCR só quando precisa.
 * ---------------------------------------------------------------------------
 */
import sharp from 'sharp';

import type { PlaniEdges } from './plani-edges.js';

export interface DinaboxTableRow {
  code: number;
  qty: number;
  name: string;
  length: string;
  width: string;
}

/** Um retângulo de peça no desenho (em pixels da página renderizada). */
export interface DinaboxShape {
  left: number;
  top: number;
  width: number;
  height: number;
  edges: PlaniEdges;
}

/** Lê o código da peça (o "7" de "7.1") de um recorte do centro da peça. Devolve null se não conseguir. */
export type LabelReader = (png: Buffer) => Promise<number | null>;

const MIN_AREA = 1200;
const MIN_SIDE = 20;
const MIN_FILL = 0.5;
/** A linha de fita fica a uns 14 px da borda (a 3x); procura nessa faixa. */
const EDGE_BAND_PX = 26;
const EDGE_MIN_COVERAGE = 0.7;
/** Linha azul forte, a de fita (o fundo da peça é azul claro, o texto é preto). */
const isFitaBlue = (r: number, g: number, b: number): boolean => r < 90 && g < 90 && b > 190;
/** Qualquer azul (fundo claro ou linha): é o que forma o retângulo da peça. */
const isBluish = (r: number, b: number): boolean => b - r > 20;

interface RawBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  area: number;
}

/** Retângulos azuis da imagem (peças) com os lados que têm a linha de fita. */
export async function readDinaboxShapes(imageBuffer: Buffer): Promise<DinaboxShape[]> {
  const { data, info } = await sharp(imageBuffer).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H, channels: C } = info;
  const total = W * H;
  const mask = new Uint8Array(total);
  for (let i = 0; i < total; i++) mask[i] = isBluish(data[i * C]!, data[i * C + 2]!) ? 1 : 0;

  const seen = new Uint8Array(total);
  const boxes: RawBox[] = [];
  for (let start = 0; start < total; start++) {
    if (!mask[start] || seen[start]) continue;
    const stack = [start];
    seen[start] = 1;
    const box: RawBox = { x0: W, y0: H, x1: 0, y1: 0, area: 0 };
    while (stack.length > 0) {
      const p = stack.pop()!;
      const x = p % W;
      const y = (p - x) / W;
      box.area++;
      if (x < box.x0) box.x0 = x;
      if (x > box.x1) box.x1 = x;
      if (y < box.y0) box.y0 = y;
      if (y > box.y1) box.y1 = y;
      const neighbors = [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, y > 0 ? p - W : -1, y < H - 1 ? p + W : -1];
      for (const q of neighbors) {
        if (q >= 0 && mask[q] && !seen[q]) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    boxes.push(box);
  }

  const side = (b: RawBox): { w: number; h: number } => ({ w: b.x1 - b.x0 + 1, h: b.y1 - b.y0 + 1 });
  const isPiece = (b: RawBox): boolean => {
    const { w, h } = side(b);
    return b.area >= MIN_AREA && w >= MIN_SIDE && h >= MIN_SIDE && b.area / (w * h) >= MIN_FILL;
  };
  const pieces = boxes.filter(isPiece);
  // Uma linha verde ou cinza na borda corta uma faixa fina do fundo azul: volta para a peça vizinha.
  for (const strip of boxes.filter((b) => !isPiece(b) && b.area >= 100 && Math.min(side(b).w, side(b).h) <= 14)) {
    const owner = pieces.find(
      (p) => strip.x0 <= p.x1 + 6 && strip.x1 >= p.x0 - 6 && strip.y0 <= p.y1 + 6 && strip.y1 >= p.y0 - 6,
    );
    if (owner) {
      owner.x0 = Math.min(owner.x0, strip.x0);
      owner.y0 = Math.min(owner.y0, strip.y0);
      owner.x1 = Math.max(owner.x1, strip.x1);
      owner.y1 = Math.max(owner.y1, strip.y1);
    }
  }

  const blueAt = (x: number, y: number): boolean => isFitaBlue(data[(y * W + x) * C]!, data[(y * W + x) * C + 1]!, data[(y * W + x) * C + 2]!);
  return pieces.map((p) => {
    const { w, h } = side(p);
    // Fração das linhas (ou colunas) do lado em que há azul forte na faixa de dentro.
    const coverage = (vertical: boolean, fromStart: boolean): number => {
      const length = vertical ? h : w;
      const skip = Math.round(length * 0.1);
      let hit = 0;
      let n = 0;
      for (let k = skip; k < length - skip; k++) {
        n++;
        let found = false;
        for (let d = 0; d < EDGE_BAND_PX && !found; d++) {
          const x = vertical ? (fromStart ? p.x0 + d : p.x1 - d) : p.x0 + k;
          const y = vertical ? p.y0 + k : fromStart ? p.y0 + d : p.y1 - d;
          found = blueAt(x, y);
        }
        if (found) hit++;
      }
      return n > 0 ? hit / n : 0;
    };
    return {
      left: p.x0,
      top: p.y0,
      width: w,
      height: h,
      edges: {
        top: coverage(false, true) >= EDGE_MIN_COVERAGE,
        bottom: coverage(false, false) >= EDGE_MIN_COVERAGE,
        left: coverage(true, true) >= EDGE_MIN_COVERAGE,
        right: coverage(true, false) >= EDGE_MIN_COVERAGE,
      },
    };
  });
}

/** Recorte do centro da peça, em pé e ampliado, para o OCR da etiqueta ("7.1"). */
export async function labelCrop(imageBuffer: Buffer, shape: DinaboxShape, rotate: 0 | 90): Promise<Buffer> {
  const cx = Math.round(shape.left + shape.width / 2);
  const cy = Math.round(shape.top + shape.height / 2);
  const half = 55;
  const meta = await sharp(imageBuffer).metadata();
  const left = Math.max(0, cx - half);
  const top = Math.max(0, cy - half);
  const crop = {
    left,
    top,
    width: Math.min(half * 2, (meta.width ?? 0) - left),
    height: Math.min(half * 2, (meta.height ?? 0) - top),
  };
  // O recorte sai primeiro: o sharp gira a imagem inteira antes de recortar se as duas operações vão juntas.
  const cropped = await sharp(imageBuffer).extract(crop).greyscale().threshold(110).png().toBuffer();
  const image = rotate ? sharp(cropped).rotate(rotate) : sharp(cropped);
  return image
    .resize({ width: crop.width * 3, kernel: 'lanczos3' })
    .extend({ top: 20, bottom: 20, left: 20, right: 20, background: '#ffffff' })
    .png()
    .toBuffer();
}

const tolerance = (mm: number, scale: number): number => Math.max(0.03 * mm * scale, 8);

/** A forma (em pixels) cabe numa linha da tabela, com a escala dada (px por mm)? */
function fits(shape: DinaboxShape, row: DinaboxTableRow, scale: number): boolean {
  const a = Number(row.length);
  const l = Number(row.width);
  const ok = (w: number, h: number): boolean =>
    Math.abs(shape.width - w * scale) <= tolerance(w, scale) && Math.abs(shape.height - h * scale) <= tolerance(h, scale);
  return ok(a, l) || ok(l, a);
}

/** Escala do desenho (px por mm): a que faz mais peças casarem com alguma linha da tabela. */
export function drawingScale(shapes: DinaboxShape[], rows: DinaboxTableRow[]): number | null {
  const candidates = new Set<number>();
  for (const row of rows) {
    for (const mm of [Number(row.length), Number(row.width)]) {
      for (const px of [shapes[0]?.width, shapes[0]?.height]) if (px) candidates.add(px / mm);
    }
  }
  let best: { scale: number; score: number } | null = null;
  for (const scale of candidates) {
    const score = shapes.filter((s) => rows.some((r) => fits(s, r, scale))).length;
    if (score > (best?.score ?? 0)) best = { scale, score };
  }
  return best && best.score === shapes.length ? best.scale : null;
}

/** Quantos lados do comprimento (A) e da largura (L) da peça levam fita. */
function sidesOf(shape: DinaboxShape, row: DinaboxTableRow): { length: number; width: number } {
  const { top, bottom, left, right } = shape.edges;
  const horizontal = Number(top) + Number(bottom);
  const vertical = Number(left) + Number(right);
  const rotated = Number(row.length) >= Number(row.width) !== shape.width >= shape.height;
  return rotated ? { length: vertical, width: horizontal } : { length: horizontal, width: vertical };
}

/**
 * Linhas da página com as quatro colunas de fita, uma por linha da tabela e
 * padrão de fita. Devolve null se o desenho não bate com a tabela (número de
 * peças ou medidas), para a página seguir sem fita.
 */
export async function dinaboxRowsWithFita(
  table: DinaboxTableRow[],
  material: string,
  imageBuffer: Buffer,
  readLabel?: LabelReader,
): Promise<string[] | null> {
  const shapes = await readDinaboxShapes(imageBuffer);
  const expected = table.reduce((sum, r) => sum + r.qty, 0);
  if (shapes.length !== expected) return null;
  const scale = drawingScale(shapes, table);
  if (scale == null) return null;

  const remaining = new Map(table.map((r) => [r.code, r.qty]));
  const patterns = new Map<number, Map<string, number>>();
  const assign = (shape: DinaboxShape, row: DinaboxTableRow): void => {
    remaining.set(row.code, remaining.get(row.code)! - 1);
    const sides = sidesOf(shape, row);
    const byPattern = patterns.get(row.code) ?? new Map<string, number>();
    const key = `${sides.length}${sides.width}`;
    byPattern.set(key, (byPattern.get(key) ?? 0) + 1);
    patterns.set(row.code, byPattern);
  };

  const pending: Array<{ shape: DinaboxShape; candidates: DinaboxTableRow[] }> = [];
  for (const shape of shapes) {
    const candidates = table.filter((r) => fits(shape, r, scale));
    // Só uma linha com essa medida: não precisa ler a etiqueta.
    if (candidates.length === 1) assign(shape, candidates[0]!);
    else pending.push({ shape, candidates });
  }
  for (const { shape, candidates } of pending) {
    let code: number | null = null;
    if (readLabel) {
      for (const rotate of [90, 0] as const) {
        code = await readLabel(await labelCrop(imageBuffer, shape, rotate));
        if (code != null && candidates.some((r) => r.code === code)) break;
        code = null;
      }
    }
    const row = candidates.find((r) => r.code === code);
    if (!row) return null;
    assign(shape, row);
  }
  if ([...remaining.values()].some((n) => n !== 0)) return null;

  const mark = (on: boolean): string => (on ? '✓' : '');
  const out: string[] = [];
  for (const row of table) {
    for (const [key, count] of patterns.get(row.code) ?? []) {
      const [l, w] = [Number(key[0]), Number(key[1])];
      out.push([String(count), row.length, row.width, row.name, material, mark(l >= 1), mark(l >= 2), mark(w >= 1), mark(w >= 2)].join('\t'));
    }
  }
  return out;
}
