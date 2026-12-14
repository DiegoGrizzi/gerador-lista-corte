import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { fitaCells, readBordaSides, readPlaniListPage, type BordaSides } from '../services/pdf/plani-list.js';
import type { OcrWord } from '../services/pdf/table-reconstruct.js';

const WIDTH = 160;
const HEIGHT = 80;

/** Recorte em tons de cinza com o desenho da borda: faixa cheia (preta) ou só contorno de 1 px. */
function bordaCell(sides: BordaSides): Buffer {
  const gray = Buffer.alloc(WIDTH * HEIGHT, 255);
  const rect = (x0: number, y0: number, x1: number, y1: number, filled: boolean): void => {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (filled || x === x0 || x === x1 || y === y0 || y === y1) gray[y * WIDTH + x] = 0;
      }
    }
  };
  // Desenho de 120 x 60 px com 14 px de margem à esquerda e 10 em cima.
  const [l, t, r, b] = [14, 10, 133, 69];
  rect(l + 11, t, r - 11, t + 11, sides.top);
  rect(l + 11, b - 11, r - 11, b, sides.bottom);
  rect(l, t + 9, l + 11, b - 9, sides.left);
  rect(r - 11, t + 9, r, b - 9, sides.right);
  return gray;
}

describe('readBordaSides', () => {
  it.each<[string, BordaSides]>([
    ['os quatro lados', { top: true, bottom: true, left: true, right: true }],
    ['nenhum lado (só contorno)', { top: false, bottom: false, left: false, right: false }],
    ['só em cima', { top: true, bottom: false, left: false, right: false }],
    ['só embaixo', { top: false, bottom: true, left: false, right: false }],
    ['em cima e à esquerda', { top: true, bottom: false, left: true, right: false }],
    ['dois menores', { top: false, bottom: false, left: true, right: true }],
  ])('%s', (_name, sides) => {
    expect(readBordaSides(bordaCell(sides), WIDTH, HEIGHT)).toEqual(sides);
  });

  it('ignora a linha da tabela que cruza o recorte de ponta a ponta', () => {
    const gray = bordaCell({ top: false, bottom: false, left: false, right: false });
    for (let x = 0; x < WIDTH; x++) gray[0 * WIDTH + x] = 0;
    for (let y = 0; y < HEIGHT; y++) gray[y * WIDTH + (WIDTH - 1)] = 0;
    expect(readBordaSides(gray, WIDTH, HEIGHT)).toEqual({ top: false, bottom: false, left: false, right: false });
  });

  it('devolve null para um recorte em branco', () => {
    expect(readBordaSides(Buffer.alloc(WIDTH * HEIGHT, 255), WIDTH, HEIGHT)).toBeNull();
  });
});

describe('fitaCells', () => {
  const all = { top: true, bottom: true, left: true, right: true };
  const none = { top: false, bottom: false, left: false, right: false };

  it('faixa comprida é o lado maior: com o comprimento maior, fita o lado do comprimento', () => {
    expect(fitaCells({ ...none, top: true, left: true }, 1949.8, 624)).toEqual([true, false, true, false]);
  });

  it('com a largura maior, o lado maior é o da largura', () => {
    expect(fitaCells({ ...none, top: true }, 65, 833.3)).toEqual([false, false, true, false]);
    expect(fitaCells({ ...none, bottom: true }, 624, 899.8)).toEqual([false, false, true, false]);
  });

  it('um lado menor com o comprimento maior cai na largura', () => {
    expect(fitaCells({ ...none, left: true }, 520, 262)).toEqual([false, false, true, false]);
    expect(fitaCells({ ...none, left: true }, 489.8, 624)).toEqual([true, false, false, false]);
  });

  it('quatro lados e nenhum', () => {
    expect(fitaCells(all, 100, 550)).toEqual([true, true, true, true]);
    expect(fitaCells(none, 100, 550)).toEqual([false, false, false, false]);
  });
});

const word = (text: string, left: number, top: number, width = text.length * 4, height = 7.5): OcrWord => ({ text, left, top, width, height });

/** Página A4 deitada (842 x 595 pt) da Lista de Corte Simplificada, com duas linhas e o desenho da borda de cada uma. */
async function listPage(): Promise<{ words: OcrWord[]; image: Buffer }> {
  const words = [
    word('Descrição', 23.3, 70.3),
    word('Quantidad', 191, 70.3),
    word('Dimensão', 233, 70.3),
    word('Borda', 326.4, 70.3, 22.1),
    word('Descrição', 358.8, 70.3),
    word('Veio', 539, 70.3),
    word('Matéria-prima', 568.5, 70.3),
    word('2568-Tampo', 23.3, 88.5),
    word('Linear', 60, 88.5),
    word('Reto', 80, 88.5),
    word('20', 191, 88.5),
    ...['2300', 'x', '550', 'x', '15.1'].map((t, i) => word(t, 233 + i * 12, 88.5)),
    ...['Guararapes.Colors.Grafite', '-', 'MDF', '-', '15.1'].map((t, i) => word(t, 568.5 + i * 12, 88.5)),
    word('1596-Tampo', 23.3, 108),
    word('Reto', 60, 108),
    word('1', 191, 108),
    ...['100', 'x', '550', 'x', '15.1'].map((t, i) => word(t, 233 + i * 12, 108)),
    ...['Guararapes.Colors.Grafite', '-', 'MDF', '-', '15.1'].map((t, i) => word(t, 568.5 + i * 12, 108)),
  ];
  // Desenho (em pontos): 30 x 14 em cada linha. Linha 1 com os quatro lados cheios; linha 2 só a faixa de cima.
  const drawing = (top: number, filled: { t: boolean; b: boolean; l: boolean; r: boolean }): string => {
    const [x0, x1, h] = [322, 352, 14];
    const strip = (x: number, y: number, w: number, hh: number, on: boolean): string =>
      `<rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="${on ? 'black' : 'white'}" stroke="black" stroke-width="0.3"/>`;
    return [
      strip(x0 + 2.7, top, x1 - x0 - 5.4, 2.8, filled.t),
      strip(x0 + 2.7, top + h - 2.8, x1 - x0 - 5.4, 2.8, filled.b),
      strip(x0, top + 2.1, 2.7, h - 4.2, filled.l),
      strip(x1 - 2.7, top + 2.1, 2.7, h - 4.2, filled.r),
    ].join('');
  };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2526" height="1785" viewBox="0 0 842 595"><rect width="842" height="595" fill="white"/>${drawing(
    93,
    { t: true, b: true, l: true, r: true },
  )}${drawing(113, { t: true, b: false, l: false, r: false })}</svg>`;
  return { words, image: await sharp(Buffer.from(svg)).png().toBuffer() };
}

describe('readPlaniListPage', () => {
  it('lê o texto das colunas e a fita pelo desenho da coluna Borda', async () => {
    const { words, image } = await listPage();
    const result = await readPlaniListPage(words, 842, image);
    expect(result?.rows).toEqual([
      'Tampo Linear Reto\t20\t2300\t550\tMDF Grafite 15mm\t✓\t✓\t✓\t✓',
      'Tampo Reto\t1\t100\t550\tMDF Grafite 15mm\t\t\t✓\t',
    ]);
  });

  it('devolve null para uma página que não é dessa lista', async () => {
    const { image } = await listPage();
    expect(await readPlaniListPage([word('Lista', 10, 10)], 842, image)).toBeNull();
  });
});
