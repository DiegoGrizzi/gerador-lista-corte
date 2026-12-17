/**
 * plani-edges.ts
 * ---------------------------------------------------------------------------
 * Fita do plano de corte do Plani. No desenho da chapa, o lado da peça que leva
 * fita vem tracejado, logo por dentro da borda (a legenda mostra "---- 1": o
 * tracejado é a fita 1). O traço é uma sequência de risquinhos de 4 pt com
 * 4 pt de vão, que o PDF guarda como segmentos soltos, então não aparece no
 * texto: lê-se pela geometria do desenho.
 *
 * Aqui saem, de cada página, as peças (retângulos coloridos, a cor é a da letra
 * da legenda) com a informação de quais dos quatro lados têm tracejado.
 * ---------------------------------------------------------------------------
 */

export interface PlaniEdges {
  top: boolean;
  bottom: boolean;
  left: boolean;
  right: boolean;
}

export interface PlaniPieceBox {
  /** Cor de preenchimento ("#e6b8b7"): é a cor da letra da legenda. */
  fill: string;
  left: number;
  top: number;
  width: number;
  height: number;
  edges: PlaniEdges;
}

export interface PlaniSwatch {
  fill: string;
  top: number;
  height: number;
}

export interface PlaniPageEdges {
  /** Quadradinhos de cor da legenda. */
  swatches: PlaniSwatch[];
  pieces: PlaniPieceBox[];
}

/** Segmento reto da página, em pontos com o Y para baixo. */
export interface Segment {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** O tracejado fica entre 0,3 e 3,5 pt para dentro da borda da peça (no PDF do Plani, a 1,5 pt). */
const BAND_NEAR = 0.3;
const BAND_FAR = 3.5;
/** Fração do lado coberta por risquinhos: o tracejado cobre cerca de metade (4 pt de traço, 4 de vão). */
const MIN_COVERAGE = 0.25;
/** Legenda: o quadradinho de cor fica na margem esquerda da página. */
const LEGEND_MAX_LEFT_FRACTION = 0.08;

const overlap = (a0: number, a1: number, b0: number, b1: number): number => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/** Quais lados da caixa têm tracejado logo por dentro da borda. */
export function edgesOfBox(box: { left: number; top: number; width: number; height: number }, segments: Segment[]): PlaniEdges {
  const right = box.left + box.width;
  const bottom = box.top + box.height;
  const covered = { top: 0, bottom: 0, left: 0, right: 0 };
  for (const s of segments) {
    if (Math.abs(s.y0 - s.y1) < 0.01) {
      const along = overlap(Math.min(s.x0, s.x1), Math.max(s.x0, s.x1), box.left, right);
      if (along <= 0) continue;
      if (s.y0 >= box.top + BAND_NEAR && s.y0 <= box.top + BAND_FAR) covered.top += along;
      else if (s.y0 <= bottom - BAND_NEAR && s.y0 >= bottom - BAND_FAR) covered.bottom += along;
    } else if (Math.abs(s.x0 - s.x1) < 0.01) {
      const along = overlap(Math.min(s.y0, s.y1), Math.max(s.y0, s.y1), box.top, bottom);
      if (along <= 0) continue;
      if (s.x0 >= box.left + BAND_NEAR && s.x0 <= box.left + BAND_FAR) covered.left += along;
      else if (s.x0 <= right - BAND_NEAR && s.x0 >= right - BAND_FAR) covered.right += along;
    }
  }
  return {
    top: covered.top >= MIN_COVERAGE * box.width,
    bottom: covered.bottom >= MIN_COVERAGE * box.width,
    left: covered.left >= MIN_COVERAGE * box.height,
    right: covered.right >= MIN_COVERAGE * box.height,
  };
}

type Matrix = [number, number, number, number, number, number];
const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];
const apply = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** Lê as peças e o tracejado de cada página do PDF do Plani. Página sem retângulo colorido: null. */
export async function extractPlaniPageEdges(pdfBuffer: Buffer): Promise<Array<PlaniPageEdges | null>> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(pdfBuffer) }).promise;
  try {
    const ops = pdfjs.OPS;
    const result: Array<PlaniPageEdges | null> = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const { width: pageWidth, height: pageHeight } = page.getViewport({ scale: 1 });
      const list = await page.getOperatorList();
      let ctm: Matrix = [1, 0, 0, 1, 0, 0];
      const stack: Matrix[] = [];
      let fill = '#000000';
      const rects: Array<{ fill: string; left: number; top: number; width: number; height: number }> = [];
      const segments: Segment[] = [];
      for (let i = 0; i < list.fnArray.length; i++) {
        const fn = list.fnArray[i];
        const args = list.argsArray[i] as unknown[] | null;
        if (fn === ops.save) stack.push([...ctm] as Matrix);
        else if (fn === ops.restore) ctm = stack.pop() ?? ctm;
        else if (fn === ops.transform && args) ctm = multiply(ctm, args as unknown as Matrix);
        else if (fn === ops.setFillRGBColor && args) fill = String(args[0]).toLowerCase();
        else if (fn === ops.constructPath && args) {
          const drawOp = args[0];
          const data = (args[1] as unknown[])[0];
          if (!data || typeof data !== 'object') continue;
          const d = Array.from(data as ArrayLike<number>);
          if ((drawOp === ops.fillStroke || drawOp === ops.fill) && d.length === 13) {
            const corners = [apply(ctm, d[1]!, d[2]!), apply(ctm, d[4]!, d[5]!), apply(ctm, d[7]!, d[8]!), apply(ctm, d[10]!, d[11]!)];
            const xs = corners.map((c) => c[0]);
            const ys = corners.map((c) => pageHeight - c[1]);
            rects.push({ fill, left: Math.min(...xs), top: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) });
          } else if (drawOp === ops.stroke && d.length === 6) {
            const [x0, y0] = apply(ctm, d[1]!, d[2]!);
            const [x1, y1] = apply(ctm, d[4]!, d[5]!);
            segments.push({ x0, y0: pageHeight - y0, x1, y1: pageHeight - y1 });
          }
        }
      }
      const legendLimit = pageWidth * LEGEND_MAX_LEFT_FRACTION;
      const swatches = rects.filter((r) => r.left < legendLimit && r.width < legendLimit).map((r) => ({ fill: r.fill, top: r.top, height: r.height }));
      const pieces = rects
        .filter((r) => r.left >= legendLimit && r.width > 5 && r.height > 5)
        .map((r) => ({ ...r, edges: edgesOfBox(r, segments) }));
      result.push(swatches.length > 0 && pieces.length > 0 ? { swatches, pieces } : null);
    }
    return result;
  } finally {
    await doc.destroy();
  }
}
