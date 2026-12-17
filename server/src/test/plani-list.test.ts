import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

import { fitaCells, readBordaSides, readPlaniListPage, type BordaSides } from '../services/pdf/plani-list.js';
import { extractPdfTableText, type PdfTableExtractorDeps } from '../services/pdf/pdf-table-extractor.js';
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

  it('lê a lista que veio como imagem: cabeçalho com barra, sujeira do OCR e quantidade só por dígitos', async () => {
    const { words, image } = await listPage();
    const noisy = words.map((w) => {
      if (w.text === 'Descrição' && w.left > 300) return { ...w, text: '|Descrição' };
      if (w.text === 'Matéria-prima') return { ...w, text: '|Matéria-prima' };
      // O OCR lê a quantidade errado ("20" vira "zo") e o hífen vira travessão.
      if (w.left === 191 && w.top > 80) return { ...w, text: w.text === '20' ? 'zo' : 'i' };
      if (w.text === '-') return { ...w, text: '—' };
      return w;
    });
    // Sujeira do desenho da borda, lida como texto, logo antes da medida e no fim da matéria-prima.
    noisy.push(word('Teo', 310, 88.5), word('4', 312, 108), word(')', 700, 88.5));
    // Leitor de dígitos: devolve a quantidade de cada linha na posição do recorte da coluna (3 px por ponto, 30 de margem).
    const readDigits = async (): Promise<OcrWord[]> => {
      const top = (text: string, rowTop: number): OcrWord => ({
        text,
        left: 40,
        top: (rowTop + 3.75) * 3 - Math.round((88.5 - 2) * 3) + 30 - 10,
        width: 20,
        height: 20,
      });
      return [top('20', 88.5), top('1', 108)];
    };
    const result = await readPlaniListPage(noisy, 842, image, readDigits);
    expect(result?.rows).toEqual([
      'Tampo Linear Reto\t20\t2300\t550\tMDF Grafite 15mm\t✓\t✓\t✓\t✓',
      'Tampo Reto\t1\t100\t550\tMDF Grafite 15mm\t\t\t✓\t',
    ]);
  });

  it('lê a página mesmo quando o OCR perde a palavra "Descrição" do começo do cabeçalho (1ª página, colada a "Cliente:")', async () => {
    const { words, image } = await listPage();
    const semDescricao = words.filter((w) => !(w.text === 'Descrição' && w.left < 100));
    const result = await readPlaniListPage(semDescricao, 842, image);
    expect(result?.rows).toEqual([
      'Tampo Linear Reto\t20\t2300\t550\tMDF Grafite 15mm\t✓\t✓\t✓\t✓',
      'Tampo Reto\t1\t100\t550\tMDF Grafite 15mm\t\t\t✓\t',
    ]);
  });

  it('tira a pontuação que o OCR deixa no fim do nome ("Rodapé ,", "Móvel) ;")', async () => {
    const { words, image } = await listPage();
    const result = await readPlaniListPage([...words, word(';', 100, 108.2)], 842, image);
    expect(result?.rows?.[1]).toMatch(/^Tampo Reto\t1\t/);
  });

  it('sem leitor de dígitos e com a quantidade ilegível, pula a linha em vez de inventar', async () => {
    const { words, image } = await listPage();
    const result = await readPlaniListPage(
      words.map((w) => (w.left === 191 && w.top > 100 ? { ...w, text: 'i' } : w)),
      842,
      image,
    );
    expect(result?.rows).toEqual(['Tampo Linear Reto\t20\t2300\t550\tMDF Grafite 15mm\t✓\t✓\t✓\t✓']);
  });

  it('devolve null para uma página que não é dessa lista', async () => {
    const { image } = await listPage();
    expect(await readPlaniListPage([word('Lista', 10, 10)], 842, image)).toBeNull();
  });
});

describe('extractPdfTableText com a lista Plani em imagem', () => {
  it('sem texto no PDF, usa o OCR para o texto e o desenho da borda para a fita', async () => {
    const { words, image } = await listPage();
    // O OCR devolve a posição em pixels (a imagem tem 3 px por ponto) e erra a quantidade da primeira linha.
    const ocrWords = words.map((w) => ({
      text: w.left === 191 && w.top > 80 ? 'zo' : w.text,
      left: w.left * 3,
      top: w.top * 3,
      width: w.width * 3,
      height: w.height * 3,
    }));
    const deps: PdfTableExtractorDeps = {
      extractNativePdfWords: vi.fn().mockResolvedValue([{ pageNumber: 1, pageWidth: 842, pageHeight: 595, words: [] }]),
      reconstructNativeTableRows: vi.fn().mockReturnValue(null),
      nativeTableRowsToText: vi.fn().mockReturnValue(''),
      renderPdfPages: vi.fn().mockResolvedValue([{ pageNumber: 1, imageBuffer: image }]),
      detectRotation: vi.fn().mockResolvedValue(0),
      rotateImage: vi.fn(),
      recognizeWords: vi.fn().mockResolvedValue(ocrWords),
      reconstructTableText: vi.fn().mockReturnValue(null),
      recognizeDigitWords: vi.fn().mockImplementation(() =>
        Promise.resolve([
          { text: '20', left: 40, top: (88.5 + 3.75) * 3 - Math.round((88.5 - 2) * 3) + 30 - 10, width: 20, height: 20 },
          { text: '1', left: 40, top: (108 + 3.75) * 3 - Math.round((88.5 - 2) * 3) + 30 - 10, width: 20, height: 20 },
        ]),
      ),
      tesseractPath: 'tesseract',
      lang: 'por',
    };
    const text = await extractPdfTableText(Buffer.from('fake-pdf'), deps);
    expect(text.split('\n')).toEqual([
      'Função\tQuantidade\tComprimento\tLargura\tMaterial\tFita C1\tFita C2\tFita L1\tFita L2',
      'Tampo Linear Reto\t20\t2300\t550\tMDF Grafite 15mm\t✓\t✓\t✓\t✓',
      'Tampo Reto\t1\t100\t550\tMDF Grafite 15mm\t\t\t✓\t',
    ]);
  });
});
