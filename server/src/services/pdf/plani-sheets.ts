/**
 * plani-sheets.ts
 * ---------------------------------------------------------------------------
 * Lê o PDF de plano de corte do Plani (uma página por chapa, desenho com as
 * peças), que tem texto de verdade:
 *
 *   Cliente: AMA AMBIENTES            Projeto: 808-SALA - Ambiente 3D
 *   Chapa 1                           Acabamento: Cores.Branco        Peças: 16
 *   Descrição: Cores.Branco - MDF - 15.1
 *   A 2010 x 795      (legenda: uma letra por medida diferente)
 *   B 794.8 x 70
 *   ...
 *   e, em cada peça desenhada, a etiqueta "1.A", "2.C", "10.AF": o número é a ordem
 *   daquela peça e a letra é a da legenda.
 *
 * A quantidade de cada medida na chapa é quantas etiquetas têm a letra dela.
 * (Chapa com uma peça só vem com a etiqueta "A", sem número.) O cabeçalho
 * "Peças: 16" confere a soma. O material sai da "Descrição":
 * "Cores.Branco - MDF - 15.1" vira "MDF Branco 15mm" (a espessura do Plani vem
 * com décimo, 15.1 e 25.1, de 15 e 25 mm). A mesma medida em várias chapas é
 * somada depois, na tabela final.
 * ---------------------------------------------------------------------------
 */
import type { PlaniPageEdges, PlaniPieceBox } from './plani-edges.js';
import type { OcrWord } from './table-reconstruct.js';

/** Cabeçalho das linhas com a fita lida do tracejado das peças. */
export const PLANI_SHEET_FITA_HEADER = 'Quantidade\tComprimento\tLargura\tFunção\tMaterial\tFita C1\tFita C2\tFita L1\tFita L2';

export interface PlaniSheet {
  /** Linhas "Quantidade, Comprimento, Largura, Função, Material" da chapa (com as quatro colunas de fita no fim, se withFita). */
  rows: string[];
  /** As linhas trazem as colunas de fita, lidas do tracejado do desenho. */
  withFita: boolean;
  /** "Peças: N" do cabeçalho, se achou. */
  statedPieces: number | null;
  /** Soma das quantidades lidas. */
  countedPieces: number;
}

/** A letra da legenda começa na margem esquerda; o desenho (e a etiqueta de uma peça só, "A") vem depois. */
const LEGEND_LETTER_MAX_LEFT_FRACTION = 0.08;
/** Até onde, à direita da letra, vai a medida da legenda ("AG 424.7 x 1553.2"). */
const LEGEND_MEASURE_MAX_LEFT_FRACTION = 0.17;
const NUM = '\\d+(?:\\.\\d+)?';
const LEGEND_RE = new RegExp(`^([A-Z]{1,3})\\s+(${NUM})\\s*x\\s*(${NUM})(?:\\s|$)`);
const LABEL_RE = /^\d+\.([A-Z]{1,3})$/;

interface LegendEntry {
  letter: string;
  length: string;
  width: string;
  /** Posição vertical da letra na legenda: o quadradinho de cor da mesma linha diz a cor da letra. */
  centerY: number;
}

/** Quantos lados do comprimento e da largura levam fita numa peça desenhada (a peça pode estar girada). */
function fitaSides(piece: PlaniPieceBox, entry: LegendEntry): { length: number; width: number } {
  const { top, bottom, left, right } = piece.edges;
  const horizontal = Number(top) + Number(bottom);
  const vertical = Number(left) + Number(right);
  // A legenda é "comprimento x largura"; se o desenho tem a medida maior na vertical, a peça está girada.
  const rotated = Number(entry.length) >= Number(entry.width) !== piece.width >= piece.height;
  return rotated ? { length: vertical, width: horizontal } : { length: horizontal, width: vertical };
}

/**
 * Divide as peças de uma letra pelo tracejado: peças da mesma medida com fita
 * em lados diferentes viram linhas separadas. Devolve null se o desenho não
 * traz tantas peças dessa cor quanto as etiquetas.
 */
function rowsWithFita(
  entry: LegendEntry,
  qty: number,
  material: string,
  edges: PlaniPageEdges,
): string[] | null {
  const swatch = edges.swatches.find((s) => Math.abs(s.top + s.height / 2 - entry.centerY) < Math.max(4, s.height / 2));
  if (!swatch) return null;
  const pieces = edges.pieces.filter((p) => p.fill === swatch.fill);
  if (pieces.length !== qty) return null;
  const groups = new Map<string, number>();
  for (const piece of pieces) {
    const sides = fitaSides(piece, entry);
    const key = `${sides.length}${sides.width}`;
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  return [...groups].map(([key, count]) => {
    const [l, w] = [Number(key[0]), Number(key[1])];
    const mark = (on: boolean): string => (on ? '✓' : '');
    return [String(count), entry.length, entry.width, '', material, mark(l >= 1), mark(l >= 2), mark(w >= 1), mark(w >= 2)].join('\t');
  });
}

function headerText(words: OcrWord[]): string {
  return words.map((w) => w.text).join(' ');
}

/** "Cores.Branco - MDF - 15.1" -> "MDF Branco 15mm". Sem esse formato, devolve a descrição como veio. */
export function planiMaterial(description: string): string {
  const parts = description.split(/\s+-\s+/).map((part) => part.trim());
  if (parts.length === 3 && /^\d+(?:[.,]\d+)?$/.test(parts[2]!)) {
    const color = parts[0]!.split('.').pop() ?? parts[0]!;
    return `${parts[1]} ${color} ${Math.round(Number(parts[2]!.replace(',', '.')))}mm`;
  }
  return description.trim();
}

/**
 * Lê uma página do Plani. Devolve null se a página não for de uma chapa dele
 * (ou se não achar a legenda), para seguir pelos outros leitores.
 */
export function readPlaniSheetPage(words: OcrWord[], pageWidth: number, edges?: PlaniPageEdges | null): PlaniSheet | null {
  const text = headerText(words);
  if (!/\bAproveitamento:/.test(text) || !/\bChapa\s+\d+/.test(text)) return null;
  const description = /Descrição:\s*(.*?)\s+Material:/.exec(text)?.[1];
  if (!description) return null;
  const stated = /Peças:\s*(\d+)/.exec(text)?.[1];

  // Cada linha da legenda começa com a letra na margem esquerda; a medida vem na mesma altura.
  const letterLimit = pageWidth * LEGEND_LETTER_MAX_LEFT_FRACTION;
  const measureLimit = pageWidth * LEGEND_MEASURE_MAX_LEFT_FRACTION;
  const legend: LegendEntry[] = [];
  for (const letter of words.filter((w) => w.left < letterLimit && /^[A-Z]{1,3}$/.test(w.text))) {
    const line = words
      .filter((w) => w.left >= letter.left && w.left < measureLimit && Math.abs(w.top - letter.top) < Math.max(3, letter.height * 0.4))
      .sort((a, b) => a.left - b.left);
    const match = LEGEND_RE.exec(line.map((w) => w.text).join(' '));
    if (match && !legend.some((entry) => entry.letter === match[1])) {
      legend.push({ letter: match[1]!, length: match[2]!, width: match[3]!, centerY: letter.top + letter.height / 2 });
    }
  }
  if (legend.length === 0) return null;

  const drawing = words.filter((w) => w.left >= letterLimit);
  const material = planiMaterial(description);
  const plain: string[] = [];
  const withFita: string[] = [];
  let fitaOk = edges != null;
  let counted = 0;
  for (const entry of legend) {
    let qty = drawing.filter((w) => LABEL_RE.exec(w.text)?.[1] === entry.letter).length;
    // Chapa com uma peça só: a etiqueta é a letra, sem número.
    if (qty === 0) qty = drawing.filter((w) => w.text === entry.letter).length;
    if (qty === 0) continue;
    counted += qty;
    plain.push([String(qty), entry.length, entry.width, '', material].join('\t'));
    const split = edges ? rowsWithFita(entry, qty, material, edges) : null;
    if (split) withFita.push(...split);
    else fitaOk = false;
  }
  // O tracejado só vale se deu para ler todas as letras da página; senão fica a leitura sem fita.
  const useFita = fitaOk && withFita.length > 0;
  return {
    rows: useFita ? withFita : plain,
    withFita: useFita,
    statedPieces: stated ? Number(stated) : null,
    countedPieces: counted,
  };
}
