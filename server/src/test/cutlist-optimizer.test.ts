import { describe, expect, it, vi } from 'vitest';
import { analyzeText } from '@corte-cloud/parser';
import { cutlistOptimizerRows, newCutlistState, readCutlistOptimizerPage } from '../services/pdf/cutlist-optimizer.js';
import { extractPdfTableText, type PdfTableExtractorDeps } from '../services/pdf/pdf-table-extractor.js';
import type { OcrWord } from '../services/pdf/table-reconstruct.js';

/** Uma linha de palavras a partir de `left`, como o OCR devolve (pixels da página renderizada). */
function line(text: string, left: number, top: number): OcrWord[] {
  let x = left;
  return text.split(' ').map((t) => {
    const word = { text: t, left: x, top, width: t.length * 9, height: 18 };
    x += word.width + 8;
    return word;
  });
}

const title = [...line('CutList Optimizer', 76, 66), ...line('21/12/2026', 76, 2445), ...line('1/3', 1688, 2445)];

/** Página 1: a lista pedida e as chapas no topo; embaixo, a tabela da primeira chapa. */
function firstPage(stock: string, label: string): OcrWord[] {
  return [
    ...title,
    ...line('Painéis de stock utilizados 3', 76, 116),
    // As barras "\" que separam os itens saem como "+", "1", "Y"; "Lateral 2 x2" sai colado.
    ...line('Painéis', 730, 116),
    ...line('1370x480 Meio x1 + 1680x550 Base/ chapéu x2 *', 889, 116),
    ...line('1360x860 Portas x2 1 540x550 Lateral 2x2 1', 889, 142),
    ...line('885x500 Portas x2', 889, 165),
    ...line('Stock', 730, 198),
    ...line(stock, 888, 198),
    ...line(label, 1512, 339),
    ...line('Painel de stock 2740x1830', 82, 361),
    ...line('Painel', 82, 584),
    ...line('Nome', 216, 584),
    ...line('Qtd', 388, 584),
    ...line('1360x860', 83, 612),
    ...line('Portas', 216, 612),
    ...line('a', 389, 612),
    ...line('# Painel Corte Result', 82, 690),
    ...line('1 2740x1830 y=1360', 82, 720),
  ];
}

function sheetPage(label: string, rows: string[]): OcrWord[] {
  return [
    ...title,
    ...line(label, 1511, 154),
    ...line('Painel', 71, 398),
    ...line('Nome', 188, 398),
    ...line('quo', 338, 398),
    ...rows.flatMap((row, i) => {
      const [dimension, ...name] = row.split(' ');
      return [...line(dimension!, 82, 426 + i * 28), ...line(name.join(' '), 213, 426 + i * 28)];
    }),
    ...line('Corte', 106, 560),
    ...line('1 2740x1830 x=1680', 82, 590),
  ];
}

describe('readCutlistOptimizerPage', () => {
  it('lê quantidade, nome e ordem das medidas da lista do topo, com a chapa única para todas', () => {
    const state = newCutlistState();
    expect(readCutlistOptimizerPage(firstPage('2740x1830 Branco 15 mm x3', 'Branco 15 mm'), state)).toBe(true);
    expect(cutlistOptimizerRows(state)).toEqual([
      'Meio\t1\t1370\t480\tBranco 15mm',
      'Base/ chapéu\t2\t1680\t550\tBranco 15mm',
      'Portas\t2\t1360\t860\tBranco 15mm',
      'Lateral 2\t2\t540\t550\tBranco 15mm',
      'Portas\t2\t885\t500\tBranco 15mm',
    ]);
  });

  it('com duas chapas, o material vem da página em que a medida aparece', () => {
    const state = newCutlistState();
    readCutlistOptimizerPage(firstPage('2740x1830 Branco 15 mm x2 + 2750x1850 Cumaru 18 mm x1', 'Branco 15 mm'), state);
    // Tabela gira as medidas em relação à lista ("550x1680" para "1680x550").
    readCutlistOptimizerPage(sheetPage('Cumaru 18 mm', ['550x1680 Base/ chapéu', '1370x480 Meio']), state);
    readCutlistOptimizerPage(sheetPage('Branco 15 mm', ['540x550 Lateral 2']), state);
    expect(cutlistOptimizerRows(state).map((row) => row.split('\t').pop())).toEqual([
      'Cumaru 18mm',
      'Cumaru 18mm',
      'Branco 15mm',
      'Branco 15mm',
      '', // 885x500 não apareceu em tabela nenhuma: o sistema pergunta.
    ]);
  });

  it('quantidade que o OCR não leu vira item para conferir, não some', () => {
    const state = newCutlistState();
    const words = firstPage('2740x1830 Branco 15 mm x3', 'Branco 15 mm').map((w) =>
      w.text === 'x1' ? { ...w, text: 'xi' } : w,
    );
    readCutlistOptimizerPage(words, state);
    expect(cutlistOptimizerRows(state)[0]).toBe('QUANTIDADE NÃO LIDA (página 1, linha 1): Meio xi +\t0\t1370\t480\tBranco 15mm');
  });

  it('devolve false para uma página que não é do CutList Optimizer', () => {
    expect(readCutlistOptimizerPage(line('Lista de Corte Simplificada', 100, 100), newCutlistState())).toBe(false);
  });
});

describe('extractPdfTableText com o relatório do CutList Optimizer', () => {
  it('só o "1/3" é texto no PDF: lê pelo OCR e o parser recebe as peças com material', async () => {
    const native = [{ text: '1/3', left: 562, top: 814, width: 8, height: 6 }];
    const deps: PdfTableExtractorDeps = {
      extractNativePdfWords: vi.fn().mockResolvedValue([{ pageNumber: 1, pageWidth: 595, pageHeight: 842, words: native }]),
      reconstructNativeTableRows: vi.fn().mockReturnValue(null),
      nativeTableRowsToText: vi.fn().mockReturnValue(''),
      renderPdfPages: vi.fn().mockResolvedValue([{ pageNumber: 1, imageBuffer: Buffer.from('png') }]),
      detectRotation: vi.fn().mockResolvedValue(0),
      rotateImage: vi.fn(),
      recognizeWords: vi.fn().mockResolvedValue(firstPage('2740x1830 Branco 15 mm x3', 'Branco 15 mm')),
      reconstructTableText: vi.fn().mockReturnValue(null),
      tesseractPath: 'tesseract',
      lang: 'por',
    };
    const result = analyzeText(await extractPdfTableText(Buffer.from('fake-pdf'), deps), () => 'id');

    expect(result.discarded).toEqual([]);
    expect(result.materialMentioned).toBe(true);
    expect(result.pieces.map((p) => [p.funcao, p.qtd, p.compr, p.larg, p.material, p.thicknessMm])).toEqual([
      ['Meio', 1, 1370, 480, 'Branco 15mm', 15],
      ['Base/ chapéu', 2, 1680, 550, 'Branco 15mm', 15],
      ['Portas', 2, 1360, 860, 'Branco 15mm', 15],
      ['Lateral 2', 2, 540, 550, 'Branco 15mm', 15],
      ['Portas', 2, 885, 500, 'Branco 15mm', 15],
    ]);
  });
});
