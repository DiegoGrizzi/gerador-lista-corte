import { describe, expect, it, vi } from 'vitest';

import { fitaFromSides, materialFromTitle, readCutListTablePage } from '../services/pdf/cut-list-table.js';
import { extractPdfTableText, type PdfTableExtractorDeps } from '../services/pdf/pdf-table-extractor.js';
import type { OcrWord } from '../services/pdf/table-reconstruct.js';

/** Uma célula por coluna, nas posições aproximadas do PDF real; cada palavra vira um OcrWord. */
function line(top: number, cells: Array<[number, string]>): OcrWord[] {
  return cells.flatMap(([left, text]) => {
    let x = left;
    return text.split(' ').map((word) => {
      const item = { text: word, left: x, top, width: word.length * 4, height: 8, conf: 100 } as OcrWord;
      x += word.length * 4 + 4;
      return item;
    });
  });
}

const header = (top: number): OcrWord[] =>
  line(top, [[40, 'Cód.'], [75, 'Peça'], [188, 'Qtd'], [220, 'Medida (mm)'], [300, 'Fita de borda branca'], [490, 'Obs.']]);

const piece = (top: number, code: string, name: string, qty: string, dim: string, fita: string): OcrWord[] =>
  line(top, [[40, code], [75, name], [188, qty], [220, dim], [300, fita], [490, 'Furação pág. 4']]);

describe('plano de corte para a loja', () => {
  it('lê as duas tabelas, cada uma com o material do título', () => {
    const page = readCutListTablePage([
      ...line(30, [[36, 'Medidas finais, já com fita · MDF branco sem veio']]),
      ...line(80, [[36, 'MDF branco 15 mm']]),
      ...header(100),
      ...piece(115, 'M1', 'Lateral do móvel', '2', '770 × 394', '1 lado de 770 (frente)'),
      ...piece(128, 'M2', 'Tampo', '1', '1000 × 394', '1 lado de 1000 (frente) + 2 lados de 394 (pontas)'),
      ...piece(141, 'M5', 'Divisória', '4', '377,5 × 394', '1 lado de 377,5 (frente)'),
      ...piece(154, 'B2', 'Frente do baú', '3', '308 × 335', '4 lados'),
      ...line(180, [[36, 'MDF 6 mm (branco)']]),
      ...header(200),
      ...piece(215, 'M6', 'Fundo do móvel', '1', '998 × 798', 'sem fita'),
      ...line(240, [[36, '• 15 mm: cerca de 3,7 metros quadrados de peças.']]),
    ]);

    expect(page!.rows).toEqual([
      'M1 Lateral do móvel\t2\t770\t394\tMDF Branco 15mm\t✓\t\t\t',
      'M2 Tampo\t1\t1000\t394\tMDF Branco 15mm\t✓\t\t✓\t✓',
      'M5 Divisória\t4\t377.5\t394\tMDF Branco 15mm\t✓\t\t\t',
      'B2 Frente do baú\t3\t308\t335\tMDF Branco 15mm\t✓\t✓\t✓\t✓',
      'M6 Fundo do móvel\t1\t998\t798\tMDF Branco 6mm\t\t\t\t',
    ]);
  });

  it('junta a fita que quebrou de linha', () => {
    const page = readCutListTablePage([
      ...header(100),
      ...piece(115, 'M2', 'Tampo', '1', '1000 × 394', '1 lado de 1000 (frente)'),
      ...line(125, [[300, '+ 2 lados de 394 (pontas)']]),
    ]);

    expect(page!.rows).toEqual(['M2 Tampo\t1\t1000\t394\t\t✓\t\t✓\t✓']);
  });

  it('manda para a conferência a fita que não bate com a medida', () => {
    const page = readCutListTablePage([...header(100), ...piece(115, 'M1', 'Lateral', '2', '770 × 394', '1 lado de 700')]);

    expect(page!.rows).toEqual(['FITA NÃO LIDA ("1 lado de 700") M1 Lateral 2\t0\t770\t394\t\t\t\t\t']);
  });

  it('não pega a tabela de furação nem texto corrido', () => {
    expect(
      readCutListTablePage([
        ...line(100, [[40, 'Peça'], [90, 'Furo'], [360, 'Posição (mm)'], [600, 'Qtd/']]),
        ...line(115, [[40, 'M1'], [90, 'Tambor minifix Ø15 × 12'], [360, 'alturas 34 e 736'], [600, '4']]),
      ]),
    ).toBeNull();
  });

  it('entende o título do material e a fita', () => {
    expect(materialFromTitle('MDF branco 15 mm')).toBe('MDF Branco 15mm');
    expect(materialFromTitle('MDF 6 mm (branco)')).toBe('MDF Branco 6mm');
    expect(materialFromTitle('Chapas')).toBeNull();
    // Peça quadrada: os dois grupos citados vão um em cada par de lados.
    expect(fitaFromSides('1 lado de 300 + 2 lados de 300', 300, 300)).toEqual([true, false, true, true]);
  });
});

describe('extractPdfTableText num projeto de móvel', () => {
  it('fica só com a tabela de corte: as medidas soltas no texto das outras páginas não viram peça', async () => {
    const drawing = [...line(100, [[40, 'Interno: 278 x 354 x 329']]), ...line(115, [[40, 'frente e traseira (308 x 335)']])];
    const table = [...line(80, [[36, 'MDF branco 15 mm']]), ...header(100), ...piece(115, 'M1', 'Lateral', '2', '770 × 394', 'sem fita')];
    const pages = [drawing, table].map((words, i) => ({ pageNumber: i + 1, pageWidth: 595, pageHeight: 842, words }));
    const deps: PdfTableExtractorDeps = {
      extractNativePdfWords: vi.fn().mockResolvedValue(pages),
      reconstructNativeTableRows: vi.fn().mockReturnValue(null),
      nativeTableRowsToText: vi.fn().mockReturnValue(''),
      renderPdfPages: vi.fn().mockResolvedValue(pages.map((p) => ({ pageNumber: p.pageNumber, imageBuffer: Buffer.from('png') }))),
      detectRotation: vi.fn().mockResolvedValue(0),
      rotateImage: vi.fn(),
      recognizeWords: vi.fn().mockResolvedValue([]),
      reconstructTableText: vi.fn().mockReturnValue(null),
      tesseractPath: 'tesseract',
      lang: 'por',
    };

    const text = await extractPdfTableText(Buffer.from('fake-pdf'), deps);

    expect(text.split('\n').slice(1)).toEqual(['M1 Lateral\t2\t770\t394\tMDF Branco 15mm\t\t\t\t']);
  });
});
