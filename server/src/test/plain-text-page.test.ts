import { describe, expect, it, vi } from 'vitest';

import { looksLikePieceList, plainTextLines } from '../services/pdf/plain-text-page.js';
import { extractPdfTableText, type PdfTableExtractorDeps } from '../services/pdf/pdf-table-extractor.js';
import type { OcrWord } from '../services/pdf/table-reconstruct.js';

/** Cada linha é uma lista de [x, texto]; monta as palavras como o leitor de texto nativo do PDF devolve. */
function page(lines: Array<Array<[number, string]>>): OcrWord[] {
  const words: OcrWord[] = [];
  lines.forEach((line, row) => {
    for (const [left, text] of line) words.push({ text, left, top: 100 + row * 20, width: text.length * 6, height: 12 });
  });
  return words;
}

const WORD_DOCUMENT = page([
  [[21, 'PLANO'], [82, 'DE'], [113, 'CORTE'], [174, 'FRAPÊ'], [235, 'DE'], [266, '15MM'], [317, 'FILAMENTO'], [419, 'ABS']],
  [[21, '02'], [38, 'PÇ-'], [59, '77.1'], [87, 'X'], [98, '9.7'], [119, 'fitar'], [152, '4'], [163, 'lados']],
  [[21, '03'], [38, 'pç-'], [59, '8'], [70, 'x'], [80, '2.20'], [116, 'fitar'], [151, 'um'], [169, 'lado'], [198, 'maior']],
]);

describe('plainTextLines / looksLikePieceList', () => {
  it('junta as palavras de cada altura em uma linha, de cima para baixo', () => {
    expect(plainTextLines(WORD_DOCUMENT)).toEqual([
      'PLANO DE CORTE FRAPÊ DE 15MM FILAMENTO ABS',
      '02 PÇ- 77.1 X 9.7 fitar 4 lados',
      '03 pç- 8 x 2.20 fitar um lado maior',
    ]);
  });

  it('só vale como lista com pelo menos duas linhas de medida', () => {
    expect(looksLikePieceList(plainTextLines(WORD_DOCUMENT))).toBe(true);
    expect(looksLikePieceList(['Relatório de vendas', 'Total 120 x 3'])).toBe(false);
    expect(looksLikePieceList(['Título', 'texto qualquer'])).toBe(false);
  });
});

describe('extractPdfTableText — documento de texto corrido (Word)', () => {
  function deps(pages: OcrWord[][]): PdfTableExtractorDeps {
    return {
      extractNativePdfWords: vi.fn().mockResolvedValue(pages.map((words, index) => ({ pageNumber: index + 1, words }))),
      reconstructNativeTableRows: vi.fn().mockReturnValue(null),
      nativeTableRowsToText: vi.fn().mockReturnValue(''),
      renderPdfPages: vi.fn().mockResolvedValue(pages.map((_, index) => ({ pageNumber: index + 1, imageBuffer: Buffer.from('x') }))),
      detectRotation: vi.fn().mockResolvedValue(0),
      recognizeWords: vi.fn().mockResolvedValue([] as OcrWord[]),
      reconstructTableText: vi.fn().mockReturnValue(null),
      rotateImage: vi.fn(),
      tesseractPath: 'tesseract',
      lang: 'por',
    };
  }

  it('devolve as linhas do texto como estão, sem passar pelo OCR', async () => {
    const d = deps([WORD_DOCUMENT]);

    const text = await extractPdfTableText(Buffer.from('fake'), d);

    expect(text).toBe(
      ['PLANO DE CORTE FRAPÊ DE 15MM FILAMENTO ABS', '02 PÇ- 77.1 X 9.7 fitar 4 lados', '03 pç- 8 x 2.20 fitar um lado maior'].join('\n'),
    );
    expect(d.recognizeWords).not.toHaveBeenCalled();
  });

  it('junta as páginas separadas por linha em branco', async () => {
    const second = page([[[21, 'FRAPÊ'], [60, 'DE'], [80, '18MM']], [[21, '01'], [40, 'pç-'], [60, '49.6'], [90, 'x'], [100, '22.7']], [[21, '02'], [40, 'pç-'], [60, '50.1'], [90, 'x'], [100, '45.2']]]);

    const text = await extractPdfTableText(Buffer.from('fake'), deps([WORD_DOCUMENT, second]));

    expect(text.split('\n\n')).toHaveLength(2);
    expect(text).toContain('FRAPÊ DE 18MM');
  });

  it('página de texto sem peças não vira lista (segue o caminho de sempre)', async () => {
    const text = await extractPdfTableText(Buffer.from('fake'), deps([page([[[21, 'Orçamento'], [90, 'final']], [[21, 'Obrigado']]])]));

    expect(text).toBe('');
  });
});
