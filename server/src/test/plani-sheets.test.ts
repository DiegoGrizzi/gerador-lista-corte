import { describe, expect, it } from 'vitest';

import { planiMaterial, readPlaniSheetPage } from '../services/pdf/plani-sheets.js';
import type { OcrWord } from '../services/pdf/table-reconstruct.js';

const word = (text: string, left: number, top: number): OcrWord => ({ text, left, top, width: text.length * 5, height: 8 });

/** Página do Plani (842 pt de largura): cabeçalho, legenda na margem e etiquetas no desenho. */
function sheet(options: { description?: string; pieces?: number; legend: Array<[string, string, string]>; labels: Array<[string, number, number]> }): OcrWord[] {
  const words: OcrWord[] = [
    word('Cliente:', 23, 21),
    word('AMA', 78, 21),
    word('Chapa', 23, 34),
    word('1', 61, 34),
    word('Descrição:', 23, 47),
    ...(options.description ?? 'Cores.Branco - MDF - 15.1').split(' ').map((t, i) => word(t, 84 + i * 6, 47)),
    word('Material:', 400, 47),
    word('MDF', 440, 47),
    word('Peças:', 700, 34),
    word(String(options.pieces ?? 0), 730, 34),
    word('Aproveitamento:', 650, 70),
    word('94.47%', 720, 70),
  ];
  options.legend.forEach(([letter, length, width], i) => {
    const top = 109 + i * 13;
    words.push(word(letter, 52, top), word(length, 68, top), word('x', 68 + length.length * 5 + 4, top), word(width, 68 + length.length * 5 + 14, top));
  });
  for (const [label, left, top] of options.labels) words.push(word(label, left, top));
  return words;
}

describe('readPlaniSheetPage', () => {
  it('conta as etiquetas de cada letra da legenda e dá o material da descrição', () => {
    const words = sheet({
      pieces: 5,
      legend: [
        ['A', '2010', '795'],
        ['AF', '747.25', '248'],
      ],
      labels: [
        ['1.A', 140, 109],
        ['1.AF', 140, 300],
        ['2.AF', 140, 400],
        ['3.AF', 300, 400],
        ['4.AF', 400, 400],
      ],
    });
    const result = readPlaniSheetPage(words, 842);
    expect(result).toEqual({
      withFita: false,
      rows: ['1\t2010\t795\t\tMDF Branco 15mm', '4\t747.25\t248\t\tMDF Branco 15mm'],
      statedPieces: 5,
      countedPieces: 5,
    });
  });

  it('chapa de uma peça só vem com a etiqueta "A", sem número', () => {
    const words = sheet({ pieces: 1, legend: [['A', '2388', '1560']], labels: [['A', 142, 109]] });
    expect(readPlaniSheetPage(words, 842)?.rows).toEqual(['1\t2388\t1560\t\tMDF Branco 15mm']);
  });

  it('acha a legenda mesmo quando o desenho começa perto dela e as etiquetas ficam na mesma altura', () => {
    const words = sheet({ pieces: 2, legend: [['F', '186', '350']], labels: [['7.F', 114, 109], ['8.F', 114, 200]] });
    expect(readPlaniSheetPage(words, 842)?.rows).toEqual(['2\t186\t350\t\tMDF Branco 15mm']);
  });

  it('devolve null para uma página que não é de chapa do Plani', () => {
    expect(readPlaniSheetPage([word('Lista', 10, 10), word('de', 40, 10), word('cortes', 60, 10)], 842)).toBeNull();
  });
});

describe('planiMaterial', () => {
  it.each([
    ['Cores.Branco - MDF - 15.1', 'MDF Branco 15mm'],
    ['Guararapes.Colors.Grafite - MDF - 25.1', 'MDF Grafite 25mm'],
    ['Guararapes.Colors.Grafite - MDF - 6', 'MDF Grafite 6mm'],
    ['Madeira qualquer', 'Madeira qualquer'],
  ])('%s -> %s', (description, expected) => {
    expect(planiMaterial(description)).toBe(expected);
  });
});

describe('readPlaniSheetPage com o tracejado das peças', () => {
  const w = (text: string, left: number, top: number): OcrWord => ({ text, left, top, width: text.length * 4, height: 8 });
  const words: OcrWord[] = [
    w('Aproveitamento:', 400, 20),
    w('Chapa', 20, 20),
    w('1', 50, 20),
    w('Descrição:', 20, 30),
    w('Cores.Branco', 60, 30),
    w('-', 100, 30),
    w('MDF', 110, 30),
    w('-', 130, 30),
    w('15.1', 140, 30),
    w('Material:', 200, 30),
    w('Peças:', 300, 30),
    w('3', 330, 30),
    w('A', 20, 100),
    w('754.8', 40, 100),
    w('x', 62, 100),
    w('400', 70, 100),
    w('1.A', 200, 120),
    w('2.A', 400, 120),
    w('3.A', 600, 120),
  ];
  const piece = (left: number, edges: Partial<Record<'top' | 'bottom' | 'left' | 'right', boolean>>, rotated: boolean) => ({
    fill: '#e6b8b7',
    left,
    top: 110,
    // 754.8 x 400: deitada tem o lado de 754.8 na horizontal.
    width: rotated ? 97 : 182,
    height: rotated ? 182 : 97,
    edges: { top: false, bottom: false, left: false, right: false, ...edges },
  });
  const edges = {
    swatches: [{ fill: '#e6b8b7', top: 98, height: 10 }],
    pieces: [
      piece(150, { top: true, bottom: true, left: true }, false),
      piece(350, { top: true, bottom: true, left: true }, false),
      // Girada (em pé): os lados compridos são o esquerdo e o direito.
      piece(550, { left: true, right: true, top: true }, true),
    ],
  };

  it('lê a fita de cada peça, com a peça girada contando os lados pelo comprimento', () => {
    const result = readPlaniSheetPage(words, 842, edges);
    expect(result?.withFita).toBe(true);
    expect(result?.rows).toEqual(['3\t754.8\t400\t\tMDF Branco 15mm\t✓\t✓\t✓\t']);
  });

  it('peças da mesma letra com fita diferente viram linhas separadas', () => {
    const mixed = { ...edges, pieces: [edges.pieces[0]!, edges.pieces[1]!, piece(550, {}, false)] };
    const result = readPlaniSheetPage(words, 842, mixed);
    expect(result?.rows.sort()).toEqual(['1\t754.8\t400\t\tMDF Branco 15mm\t\t\t\t', '2\t754.8\t400\t\tMDF Branco 15mm\t✓\t✓\t✓\t']);
  });

  it('se o desenho não tem as peças da etiqueta, fica sem fita (leitura de antes)', () => {
    const result = readPlaniSheetPage(words, 842, { ...edges, pieces: edges.pieces.slice(0, 2) });
    expect(result?.withFita).toBe(false);
    expect(result?.rows).toEqual(['3\t754.8\t400\t\tMDF Branco 15mm']);
  });
});
