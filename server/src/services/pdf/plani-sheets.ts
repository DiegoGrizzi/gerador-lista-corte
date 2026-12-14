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
import type { OcrWord } from './table-reconstruct.js';

export interface PlaniSheet {
  /** Linhas "Quantidade, Comprimento, Largura, Função, Material" da chapa. */
  rows: string[];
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
export function readPlaniSheetPage(words: OcrWord[], pageWidth: number): PlaniSheet | null {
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
      legend.push({ letter: match[1]!, length: match[2]!, width: match[3]! });
    }
  }
  if (legend.length === 0) return null;

  const drawing = words.filter((w) => w.left >= letterLimit);
  const material = planiMaterial(description);
  const rows: string[] = [];
  let counted = 0;
  for (const entry of legend) {
    let qty = drawing.filter((w) => LABEL_RE.exec(w.text)?.[1] === entry.letter).length;
    // Chapa com uma peça só: a etiqueta é a letra, sem número.
    if (qty === 0) qty = drawing.filter((w) => w.text === entry.letter).length;
    if (qty === 0) continue;
    counted += qty;
    rows.push([String(qty), entry.length, entry.width, '', material].join('\t'));
  }
  return { rows, statedPieces: stated ? Number(stated) : null, countedPieces: counted };
}
