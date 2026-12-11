import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import {
  budgetRowsToText,
  findBudgetHeader,
  readCorteCloudBudgetPage,
  type BudgetDeps,
  type BudgetRow,
} from '../services/pdf/cortecloud-budget.js';
import type { OcrWord } from '../services/pdf/table-reconstruct.js';

const word = (text: string, left: number, top: number, width = 60, height = 20): OcrWord => ({ text, left, top, width, height });

/** Cabeçalho da lista de peças como o OCR da página inteira o devolve. */
const HEADER_WORDS: OcrWord[] = [
  word('Função', 180, 130),
  word('Qtde.', 400, 130, 55),
  word('Cliente', 507, 130),
  word('Chapa', 711, 130),
  word('Girar', 1166, 130, 53),
  word('Fita', 1272, 130, 37),
];

const CIRCLE_X = [1480, 1533, 1587, 1641];
/** Centro vertical de cada linha da página de teste (entre as linhas cinzas). */
const ROW_Y = [226, 316];

/**
 * Página de 1785 x 520 só com retângulos e bolinhas: linhas cinzas horizontais
 * (a do topo e a de baixo do cabeçalho, e uma depois de cada linha de peça) e
 * 4 bolinhas por linha, azuis nas marcadas e cinza nas outras.
 */
async function fakePage(checked: boolean[][]): Promise<Buffer> {
  const rules = [95, 180, 270, 360].map((y) => `<rect x="120" y="${y}" width="1550" height="3" fill="#eeeeee"/>`);
  const circles = ROW_Y.flatMap((cy, r) =>
    CIRCLE_X.map((cx, c) =>
      checked[r]![c]
        ? `<circle cx="${cx}" cy="${cy}" r="14" fill="white" stroke="#0d6efd" stroke-width="3"/><path d="M ${cx - 6} ${cy} L ${cx - 1} ${cy + 5} L ${cx + 7} ${cy - 5}" stroke="#0d6efd" stroke-width="3" fill="none"/>`
        : `<circle cx="${cx}" cy="${cy}" r="14" fill="white" stroke="#cccccc" stroke-width="2"/>`,
    ),
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1785" height="520"><rect width="1785" height="520" fill="white"/>${rules.join('')}${circles.join('')}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/** Dublês do Tesseract: devolvem as palavras de cada recorte, na ordem em que o leitor as pede. */
function fakeDeps(): BudgetDeps {
  const digitCalls: OcrWord[][] = [
    // Qtde (recorte começa na linha das peças, y = 183)
    [word('4', 20, 33), word('8', 20, 123)],
    // C: o OCR perdeu o ponto de "97.5"? não: perdeu o de 1500.0 → "15000"
    [word('97.5', 20, 33), word('15000', 10, 123)],
    // L
    [word('792.0', 10, 33), word('4000', 10, 123)],
  ];
  const textCalls: OcrWord[][] = [
    // Função (o recorte é ampliado 2x: as posições vêm em dobro)
    [word('Frente', 20, 60), word('gaveta', 120, 60), word('Lateral', 20, 240), word('direita', 120, 240)],
    // Chapa: duas linhas por célula, e o ® lido como "(R)"
    [
      word('Mdf', 20, 60),
      word('15', 80, 60),
      word('Mm', 120, 60),
      word('Cumaru', 20, 100),
      word('Árauco', 120, 100),
      word('(R)', 260, 100),
      word('Maf', 20, 240),
      word('15', 80, 240),
      word('Mm', 120, 240),
      word('Cumaru', 20, 280),
      word('Arauco', 120, 280),
    ],
  ];
  return {
    recognizeDigitWords: async () => digitCalls.shift() ?? [],
    recognizeWords: async () => textCalls.shift() ?? [],
  };
}

describe('findBudgetHeader', () => {
  it('acha as colunas da lista de peças', () => {
    const header = findBudgetHeader(HEADER_WORDS);
    expect(header).toMatchObject({ funcaoLeft: 180, qtdeLeft: 400, chapaLeft: 711, girarLeft: 1166, fitaLeft: 1272 });
  });

  it('não confunde com outras tabelas "Qtde." do orçamento', () => {
    const words = [word('Qtde.', 141, 112, 55), word('Descrição', 250, 112), word('Fração', 1500, 112)];
    expect(findBudgetHeader(words)).toBeNull();
  });
});

describe('readCorteCloudBudgetPage', () => {
  it('lê quantidade, medidas, função, chapa e as bolinhas de fita de cada linha', async () => {
    const page = await fakePage([
      [false, false, true, true],
      [true, false, true, false],
    ]);
    const result = await readCorteCloudBudgetPage(page, HEADER_WORDS, fakeDeps());
    expect(result).not.toBeNull();
    expect(result!.rows).toEqual([
      { funcao: 'Frente gaveta', qty: 4, length: '97.5', width: '792.0', material: 'Mdf 15 Mm Cumaru Arauco', fita: [false, false, true, true] },
      { funcao: 'Lateral direita', qty: 8, length: '1500.0', width: '400.0', material: 'Maf 15 Mm Cumaru Arauco', fita: [true, false, true, false] },
    ]);
  });

  it('devolve null quando a página não é a lista de peças', async () => {
    const page = await fakePage([
      [false, false, false, false],
      [false, false, false, false],
    ]);
    expect(await readCorteCloudBudgetPage(page, [word('Resumo', 100, 100)], fakeDeps())).toBeNull();
  });

  it('devolve null quando não acha as quatro bolinhas de fita', async () => {
    const blank = await sharp({ create: { width: 1785, height: 520, channels: 3, background: 'white' } }).png().toBuffer();
    expect(await readCorteCloudBudgetPage(blank, HEADER_WORDS, fakeDeps())).toBeNull();
  });
});

describe('budgetRowsToText', () => {
  const row = (material: string, over: Partial<BudgetRow> = {}): BudgetRow => ({
    funcao: 'Base',
    qty: 1,
    length: '770.0',
    width: '400.0',
    material,
    fita: [true, false, false, false],
    ...over,
  });

  it('escreve a tabela com a fita lado a lado e corrige o material pela leitura mais comum', () => {
    const text = budgetRowsToText([
      row('Mdf 15 Mm Cumaru 2f Arauco'),
      row('Maf 15 Mm Cumaru 2f Arauco'),
      row('Mdf 15 Mm Cumaru 2f Arauco', { fita: [false, false, true, true] }),
      row('Mdf 3 Mm Branco Texturizado 1f', { fita: [false, false, false, false] }),
    ]);
    const lines = text.split('\n');
    expect(lines[0]).toBe('Função\tQuantidade\tComprimento\tLargura\tMaterial\tFita C1\tFita C2\tFita L1\tFita L2');
    expect(lines[1]).toBe('Base\t1\t770.0\t400.0\tMdf 15 Mm Cumaru 2f Arauco\t✓\t\t\t');
    expect(lines[2]).toBe('Base\t1\t770.0\t400.0\tMdf 15 Mm Cumaru 2f Arauco\t✓\t\t\t');
    expect(lines[3]).toBe('Base\t1\t770.0\t400.0\tMdf 15 Mm Cumaru 2f Arauco\t\t\t✓\t✓');
    expect(lines[4]).toBe('Base\t1\t770.0\t400.0\tMdf 3 Mm Branco Texturizado 1f\t\t\t\t');
  });
});
