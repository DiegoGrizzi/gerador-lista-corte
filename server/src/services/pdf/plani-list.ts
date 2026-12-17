/**
 * plani-list.ts
 * ---------------------------------------------------------------------------
 * Lê a "Lista de Corte Simplificada" do Plani. Serve ao PDF com texto de verdade e ao que
 * veio só como imagem (as palavras vêm do OCR, ver pdf-table-extractor.ts):
 *
 *   Descrição            Quantidade  Dimensão           Borda  Descrição da fita  Veio  Matéria-prima
 *   2568-Tampo Linear    20          2300 x 550 x 15.1  [desenho]  19-1-Grafite         Guararapes.Colors.Grafite - MDF - 15.1
 *
 * O texto das colunas sai direto do PDF. A fita está na coluna "Borda", que é um
 * desenho: um retângulo de quatro faixas, as duas horizontais (compridas) e as
 * duas verticais (curtas). A faixa preta cheia é o lado a fitar; a faixa só de
 * contorno, não. Faixa comprida = lado maior da peça, faixa curta = lado menor.
 * O desenho não é texto, então é lido na imagem da página: cada faixa é cheia
 * se quase todos os pixels dela são escuros.
 * ---------------------------------------------------------------------------
 */
import sharp from 'sharp';

import { planiMaterial } from './plani-sheets.js';
import type { OcrWord } from './table-reconstruct.js';

export interface PlaniListPage {
  /** Linhas "Função, Quantidade, Comprimento, Largura, Material, Fita C1, C2, L1, L2" (✓ nos lados fitados). */
  rows: string[];
}

export const PLANI_LIST_HEADER = 'Função\tQuantidade\tComprimento\tLargura\tMaterial\tFita C1\tFita C2\tFita L1\tFita L2';

/** Contagem de faixas cheias do desenho: horizontais (lado maior) e verticais (lado menor). */
export interface BordaSides {
  top: boolean;
  bottom: boolean;
  left: boolean;
  right: boolean;
}

const NUM = '\\d+(?:\\.\\d+)?';
// Sem âncora no início: o OCR deixa sujeira do desenho da borda antes da medida.
const DIMENSION_RE = new RegExp(`(${NUM})\\s*x\\s*(${NUM})(?:\\s*x\\s*(${NUM}))?`);
const sameLine = (a: OcrWord, b: OcrWord): boolean => Math.abs(a.top - b.top) < Math.max(2.5, a.height * 0.5);

/** Mesma linha de texto pelo centro da palavra: o hífen do OCR é baixinho e fica mais embaixo que as letras. */
const sameTextLine = (a: OcrWord, b: OcrWord): boolean =>
  Math.abs(a.top + a.height / 2 - (b.top + b.height / 2)) < Math.max(2.5, Math.max(a.height, b.height) * 0.5);

/** Pixel escuro (traço preto): o contorno fino e a faixa cheia. */
const isDark = (value: number): boolean => value < 110;

/**
 * Lê as quatro faixas de um recorte em tons de cinza (um pixel por byte) com o desenho da borda.
 * Acha o retângulo do desenho pelos pixels escuros (ignorando as linhas da tabela, que cruzam o
 * recorte de ponta a ponta) e vê, em cada faixa, se ela é preta cheia ou só contorno.
 */
export function readBordaSides(gray: Buffer, width: number, height: number): BordaSides | null {
  const at = (x: number, y: number): boolean => isDark(gray[y * width + x]!);
  const rowDark = (y: number): number => {
    let count = 0;
    for (let x = 0; x < width; x++) if (at(x, y)) count++;
    return count / width;
  };
  const colDark = (x: number): number => {
    let count = 0;
    for (let y = 0; y < height; y++) if (at(x, y)) count++;
    return count / height;
  };
  // Linhas e colunas escuras de ponta a ponta são da tabela, não do desenho.
  const rows = Array.from({ length: height }, (_, y) => y).filter((y) => rowDark(y) < 0.9);
  const cols = Array.from({ length: width }, (_, x) => x).filter((x) => colDark(x) < 0.9);
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const y of rows) {
    for (const x of cols) {
      if (!at(x, y)) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  const w = right - left + 1;
  const h = bottom - top + 1;
  if (!isFinite(w) || !isFinite(h) || w < 20 || h < 10) return null;

  // Fração de pixels escuros numa caixa (frações do retângulo do desenho).
  const filled = (x0: number, x1: number, y0: number, y1: number): boolean => {
    let dark = 0;
    let total = 0;
    for (let y = Math.round(top + y0 * h); y <= Math.round(top + y1 * h); y++) {
      for (let x = Math.round(left + x0 * w); x <= Math.round(left + x1 * w); x++) {
        total++;
        if (at(x, y)) dark++;
      }
    }
    return total > 0 && dark / total >= 0.75;
  };
  return {
    top: filled(0.3, 0.7, 0.04, 0.13),
    bottom: filled(0.3, 0.7, 0.87, 0.96),
    left: filled(0.015, 0.07, 0.35, 0.65),
    right: filled(0.93, 0.985, 0.35, 0.65),
  };
}

/** Quais lados da peça levam fita: "maior" é o lado que corre pela dimensão maior. */
export function fitaCells(sides: BordaSides, length: number, width: number): [boolean, boolean, boolean, boolean] {
  const maior = Number(sides.top) + Number(sides.bottom);
  const menor = Number(sides.left) + Number(sides.right);
  const longestIsLength = length >= width;
  const [lengthSides, widthSides] = longestIsLength ? [maior, menor] : [menor, maior];
  return [lengthSides >= 1, lengthSides >= 2, widthSides >= 1, widthSides >= 2];
}

interface Column {
  left: number;
  right: number;
}

/**
 * Lê uma página da Lista de Corte Simplificada do Plani: texto pelas colunas e
 * a borda pela imagem. Devolve null se a página não for dessa lista.
 */
export async function readPlaniListPage(
  words: OcrWord[],
  pageWidth: number,
  imageBuffer: Buffer,
  /** Só dígitos de um recorte (OCR): usado na quantidade, que o OCR comum confunde ("1" vira "i"). */
  readDigits?: DigitReader,
): Promise<PlaniListPage | null> {
  // O OCR cola a barra da tabela no texto ("|Descrição"); no texto nativo não há barra.
  const text = (w: OcrWord): string => w.text.replace(/^\|+|\|+$/g, '');
  const head = words.find((w) => /^Quantidad/.test(text(w)));
  if (!head) return null;
  const header = (name: string): OcrWord | undefined => words.find((w) => text(w) === name && sameLine(w, head));
  // "Descrição" aparece duas vezes na linha: a da coluna do nome (à esquerda da quantidade) e a de
  // "Descrição da fita de borda" (à direita). O OCR pode perder a primeira.
  const descs = words.filter((w) => text(w) === 'Descrição' && sameLine(w, head)).sort((a, b) => a.left - b.left);
  const desc = descs.find((w) => w.left < head.left);
  const dim = header('Dimensão');
  const borda = header('Borda');
  const veio = header('Veio');
  const mat = header('Matéria-prima');
  const fitaHead = descs.find((w) => w.left > head.left);
  if (!dim || !borda || !fitaHead || !veio || !mat) return null;

  // O OCR às vezes não lê a palavra "Descrição" do começo (fica colada a "Cliente:" na 1ª página):
  // a coluna então começa no código da primeira peça ("5095-Distanciador"), que é o que importa.
  const codeLefts = words
    .filter((w) => w.left < head.left && w.top > head.top + head.height && /^\d+-/.test(w.text))
    .map((w) => w.left);
  const nameLeft = desc ? desc.left : codeLefts.length > 0 ? Math.min(...codeLefts) : null;
  if (nameLeft == null) return null;

  const cols: Record<'name' | 'qty' | 'dim' | 'mat', Column> = {
    name: { left: nameLeft - 2, right: head.left - 2 },
    qty: { left: head.left - 2, right: dim.left - 2 },
    dim: { left: dim.left - 2, right: borda.left - 6 },
    mat: { left: mat.left - 2, right: Infinity },
  };
  const inColumn = (w: OcrWord, c: Column): boolean => w.left >= c.left && w.left < c.right;

  // Cada linha começa na palavra do código ("2568-Tampo") da primeira coluna.
  const starts = words
    .filter((w) => inColumn(w, cols.name) && w.top > head.top + head.height && /^\d+-/.test(w.text))
    .sort((a, b) => a.top - b.top);
  if (starts.length === 0) return null;

  const meta = await sharp(imageBuffer).metadata();
  const scale = (meta.width ?? pageWidth) / pageWidth;
  const gray = await sharp(imageBuffer).greyscale().raw().toBuffer({ resolveWithObject: true });

  // Coluna do desenho: da linha à esquerda da "Borda" até o início de "Descrição da fita de borda".
  const bordaRight = fitaHeaderLeft(fitaHead);
  const bordaCenter = borda.left + borda.width / 2;
  const bordaLeft = bordaRight - 2 * (bordaRight - bordaCenter);

  // Quantidade lida só com dígitos, da coluna inteira de uma vez, pela posição de cada linha.
  const digitQty = readDigits ? await readQtyColumn(starts, cols.qty, head, gray, scale, readDigits) : null;

  const rows: string[] = [];
  for (const [index, start] of starts.entries()) {
    const nextTop = starts[index + 1]?.top ?? start.top + (index > 0 ? start.top - starts[index - 1]!.top : 20);
    // A linha vai do meio do espaço até a anterior até o meio do espaço até a seguinte: o texto de uma
    // célula que quebra em duas linhas (a matéria-prima) fica na linha certa mesmo começando mais acima.
    const prevTop = starts[index - 1]?.top ?? start.top - (nextTop - start.top);
    const bandTop = (prevTop + start.top) / 2;
    const bandBottom = (start.top + nextTop) / 2;
    const inBand = (w: OcrWord): boolean => w.top + w.height / 2 >= bandTop + start.height / 2 && w.top + w.height / 2 < bandBottom + start.height / 2;
    const band = words.filter(inBand);
    const join = (c: Column): string =>
      band
        .filter((w) => inColumn(w, c))
        .sort((a, b) => (sameTextLine(a, b) ? a.left - b.left : a.top - b.top))
        .map((w) => w.text)
        .join(' ');

    const name = join(cols.name).replace(/^\d+-/, '').replace(/(^|\s)[-—–_|]+(?=\s|$)/g, '$1').replace(/\s+/g, ' ').replace(/[\s;,.:]+$/, '').trim();
    const qtyText = join(cols.qty);
    const qty = digitQty?.get(index) ?? (/^\d+$/.test(qtyText) ? Number(qtyText) : NaN);
    const dimension = DIMENSION_RE.exec(join(cols.dim));
    // O OCR cola pedaços da linha da tabela no texto ("15)", "|") e troca o hífen por travessão.
    const material = join(cols.mat).replace(/[—–]/g, '-').replace(/(\s*-){2,}/g, ' -').replace(/[|)\]]+/g, '').replace(/^[-\s]+/, '').trim();
    if (!dimension || !Number.isFinite(qty) || qty <= 0) continue;
    const length = Number(dimension[1]);
    const width = Number(dimension[2]);

    // Recorte do desenho, com uma folga para fora das linhas da tabela (que são tiradas na leitura).
    // A caixa da palavra começa ~1,3 pt acima da linha da tabela; o recorte fica 1 pt para dentro das linhas.
    const x0 = Math.max(0, Math.round((bordaLeft + 1.5) * scale));
    const x1 = Math.min(gray.info.width, Math.round((bordaRight - 1.5) * scale));
    const y0 = Math.max(0, Math.round((start.top + 2.5) * scale));
    const y1 = Math.min(gray.info.height, Math.round((nextTop + 0.3) * scale));
    const cellW = x1 - x0;
    const cellH = y1 - y0;
    if (cellW < 20 || cellH < 10) continue;
    const cell = Buffer.alloc(cellW * cellH);
    for (let y = 0; y < cellH; y++) {
      gray.data.copy(cell, y * cellW, (y0 + y) * gray.info.width + x0, (y0 + y) * gray.info.width + x1);
    }
    const sides = readBordaSides(cell, cellW, cellH);
    const fita = sides ? fitaCells(sides, length, width) : ([false, false, false, false] as const);
    rows.push(
      [name, String(qty), dimension[1], dimension[2], planiMaterial(material), ...fita.map((on) => (on ? '✓' : ''))].join('\t'),
    );
  }
  return rows.length > 0 ? { rows } : null;
}

const fitaHeaderLeft = (word: OcrWord): number => word.left - 1;

export type DigitReader = (png: Buffer) => Promise<OcrWord[]>;

/**
 * Lê a coluna Quantidade inteira com OCR só de dígitos e devolve a quantidade de cada linha
 * (índice da linha em `starts`). Linha sem número lido não entra no mapa: vale o OCR comum.
 */
async function readQtyColumn(
  starts: OcrWord[],
  qtyColumn: Column,
  head: OcrWord,
  gray: { data: Buffer; info: { width: number; height: number } },
  scale: number,
  readDigits: DigitReader,
): Promise<Map<number, number> | null> {
  const x0 = Math.max(0, Math.round((qtyColumn.left + 3) * scale));
  const x1 = Math.min(gray.info.width, Math.round((qtyColumn.right - 3) * scale));
  const y0 = Math.max(0, Math.round((starts[0]!.top - 2) * scale));
  const last = starts[starts.length - 1]!;
  const lastHeight = starts.length > 1 ? last.top - starts[starts.length - 2]!.top : 20;
  const y1 = Math.min(gray.info.height, Math.round((last.top + lastHeight) * scale));
  if (x1 - x0 < 10 || y1 - y0 < 10) return null;
  const PAD = 30;
  const cropWidth = x1 - x0;
  const cropHeight = y1 - y0;
  const crop = Buffer.alloc(cropWidth * cropHeight);
  for (let y = 0; y < cropHeight; y++) {
    gray.data.copy(crop, y * cropWidth, (y0 + y) * gray.info.width + x0, (y0 + y) * gray.info.width + x1);
  }
  // As linhas da tabela cruzam o recorte de ponta a ponta e atrapalham o OCR: somem antes.
  for (let y = 0; y < cropHeight; y++) {
    let dark = 0;
    for (let x = 0; x < cropWidth; x++) if (crop[y * cropWidth + x]! < 140) dark++;
    if (dark / cropWidth > 0.6) crop.fill(255, y * cropWidth, (y + 1) * cropWidth);
  }
  const png = await sharp(crop, { raw: { width: cropWidth, height: cropHeight, channels: 1 } })
    .extend({ top: PAD, bottom: PAD, left: PAD, right: PAD, background: { r: 255, g: 255, b: 255 } })
    .threshold(140)
    .png()
    .toBuffer();
  const digits = await readDigits(png);
  const result = new Map<number, number>();
  for (const word of digits) {
    const digitsOnly = word.text.replace(/\.+$/, '');
    if (!/^\d+$/.test(digitsOnly)) continue;
    const centerY = (word.top + word.height / 2 - PAD + y0) / scale;
    // A linha é a última cujo início fica acima do centro do dígito.
    let index = -1;
    for (let i = 0; i < starts.length; i++) if (starts[i]!.top - 2 <= centerY) index = i;
    if (index >= 0 && !result.has(index)) result.set(index, Number(digitsOnly));
  }
  return result;
}
