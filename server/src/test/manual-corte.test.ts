import { describe, expect, it, vi } from 'vitest';

import { cmToMm, fitaFromText, newManualState, readManualPage } from '../services/pdf/manual-corte.js';
import { extractPdfTableText, type PdfTableExtractorDeps } from '../services/pdf/pdf-table-extractor.js';
import type { OcrWord } from '../services/pdf/table-reconstruct.js';

const w = (text: string, left: number, top: number): OcrWord => ({ text, left, top, width: text.length * 5, height: 8 });
/** Várias palavras na mesma linha: [texto, left]. */
const line = (top: number, ...items: Array<[string, number]>): OcrWord[] => items.map(([text, left]) => w(text, left, top));

/** Página do manual como o PDF traz: materiais no começo, tabela das peças amadeiradas e a das internas. */
const materialsPage = (): OcrWord[] => [
  ...line(85, ['Material', 58], ['/', 99], ['Insumo', 108], ['Quantidade', 202]),
  ...line(108, ['MDF', 58], ['15', 79], ['mm', 95], ['Amadeirado', 111], ['(2', 169], ['1', 202], ['chapa', 211]),
  ...line(123, ['faces)', 58]),
  ...line(145, ['MDF', 58], ['15', 79], ['mm', 94], ['Branco', 110], ['TX', 146], ['(2', 162], ['1', 202], ['chapa', 211]),
  ...line(182, ['MDF', 58], ['6', 78], ['mm', 88], ['Branco', 102], ['(1', 137], ['face)', 152], ['1', 202], ['chapa', 211]),
];

const piecesPage = (): OcrWord[] => [
  ...line(40, ['3.', 51], ['PLANO', 76], ['DE', 127], ['CORTE', 152], ['—', 203], ['PEÇAS', 220], ['AMADEIRADAS', 271], ['(MDF', 372], ['15', 415], ['MM)', 440]),
  ...line(55, ['Cód.', 65], ['Qtd.', 111], ['Nome', 146], ['da', 173], ['Peça', 190], ['Medidas', 251], ['(cm)', 297], ['Posição', 370], ['e', 409], ['Fitagem', 419]),
  ...line(78, ['A1', 70], ['1', 118], ['Lateral', 146], ['Externa', 181], ['220,0', 251], ['×', 286], ['30,0', 297], ['Fecha', 370], ['a', 396], ['esquerda;', 457], ['fitar', 500]),
  ...line(93, ['Esquerda', 146], ['frente', 370], ['e', 399], ['base', 408]),
  ...line(152, ['A3', 70], ['2', 118], ['Tampo', 146], ['e', 177], ['Base', 187], ['163,0', 251], ['×', 286], ['30,0', 297], ['Topo', 370], ['e', 391], ['base', 399], ['(entre', 501]),
  ...line(166, ['Principais', 146], ['laterais);', 370], ['fitar', 409], ['frente', 430]),
  ...line(225, ['A5', 70], ['2', 118], ['Frentes', 146], ['das', 184], ['Gavetas', 202], ['22,0', 251], ['×', 280], ['49,4', 291], ['Frentes', 370], ['embutidas', 403]),
  ...line(240, ['fitar', 370], ['4', 392], ['lados', 400]),
  ...line(274, ['4.', 51], ['PLANO', 76], ['DE', 125], ['CORTE', 149], ['—', 199], ['PEÇAS', 215], ['INTERNAS', 264], ['(MDF', 338], ['15', 379], ['MM', 403], ['E', 428], ['6', 444], ['MM)', 461]),
  ...line(309, ['Cód.', 65], ['Qtd.', 111], ['Nome', 146], ['da', 170], ['Peça', 185], ['(Material)', 208], ['Medidas', 280], ['(cm)', 326], ['Posição', 399], ['e', 439], ['Função', 449]),
  ...line(369, ['B2', 70], ['1', 118], ['Divisória', 146], ['Vertical', 185], ['Direita', 220], ['(15', 251], ['217,0', 280], ['×', 315], ['24,5', 326], ['Separa', 399], ['cabideiro', 429]),
  ...line(383, ['mm)', 146], ['lateral', 399], ['direito', 428]),
  ...line(699, ['C1', 70], ['1', 118], ['Fundo', 146], ['Parede', 173], ['Principal', 204], ['(6', 248], ['218,5', 280], ['×', 315], ['164,5', 326], ['Fecha', 399]),
  ...line(714, ['mm)', 146], ['esquadro', 399]),
  // Tabela de ferragem logo abaixo: não é peça de corte.
  ...line(735, ['Cód.', 65], ['Qtd.', 111], ['Item', 146], ['Onde', 381]),
  ...line(750, ['F1', 70], ['120', 112], ['Parafuso', 146], ['4,0', 270], ['×', 287], ['40', 295], ['mm', 308]),
];

describe('readManualPage', () => {
  it('lê as peças, converte cm em mm e põe a fita pelo texto: frente = lado maior, base = lado menor', () => {
    const state = newManualState();
    expect(readManualPage(materialsPage(), 595, state)).toBeNull();
    const page = readManualPage(piecesPage(), 595, state);
    expect(page?.rows).toEqual([
      'Lateral Externa Esquerda\t1\t2200\t300\tMDF Amadeirado 15mm\t✓\t\t✓\t',
      'Tampo e Base Principais\t2\t1630\t300\tMDF Amadeirado 15mm\t✓\t\t\t',
      'Frentes das Gavetas\t2\t220\t494\tMDF Amadeirado 15mm\t✓\t✓\t✓\t✓',
      'Divisória Vertical Direita\t1\t2170\t245\tMDF Branco TX 15mm\t\t\t\t',
      'Fundo Parede Principal\t1\t2185\t1645\tMDF Branco 6mm\t\t\t\t',
    ]);
  });

  it('a largura maior ganha a fita da frente: a frente é sempre o lado maior', () => {
    const state = newManualState();
    readManualPage(materialsPage(), 595, state);
    const page = readManualPage(piecesPage(), 595, state);
    // A5 é 22 x 49,4: o lado maior é a largura, e "fitar 4 lados" pega os quatro.
    expect(page?.rows.find((r) => r.startsWith('Frentes'))).toBe('Frentes das Gavetas\t2\t220\t494\tMDF Amadeirado 15mm\t✓\t✓\t✓\t✓');
  });

  it('devolve null para uma página sem tabela de peças', () => {
    expect(readManualPage(materialsPage(), 595, newManualState())).toBeNull();
  });

  it('sem a tabela de materiais, usa a cor do título da seção quando existe', () => {
    const page = readManualPage(piecesPage(), 595, newManualState());
    expect(page?.rows[0]).toContain('\tMDF 15mm\t');
  });
});

describe('cmToMm', () => {
  it('converte sem sobra de ponto flutuante', () => {
    expect(cmToMm('49,4')).toBe('494');
    expect(cmToMm('220,0')).toBe('2200');
    expect(cmToMm('218.5')).toBe('2185');
    expect(cmToMm('19,125')).toBe('191.25');
  });
});

describe('fitaFromText', () => {
  it('só conta o que vem depois de "fitar"', () => {
    expect(fitaFromText('Topo e base do corpo principal (entre laterais); fitar frente')).toEqual({ frente: true, base: false, all: false });
    expect(fitaFromText('Fecha a extremidade esquerda; fitar frente e base')).toEqual({ frente: true, base: true, all: false });
    expect(fitaFromText('Frentes embutidas no nicho inferior; fitar 4 lados')).toMatchObject({ all: true });
    expect(fitaFromText('Separa prateleiras esquerdas do cabideiro')).toEqual({ frente: false, base: false, all: false });
  });
});

describe('extractPdfTableText com um manual de móvel', () => {
  it('junta as tabelas de peças num texto só, com a fita, e não deixa o texto corrido do manual', async () => {
    const pages = [materialsPage(), piecesPage()];
    const deps: PdfTableExtractorDeps = {
      extractNativePdfWords: vi.fn().mockResolvedValue(pages.map((words, i) => ({ pageNumber: i + 1, pageWidth: 595, pageHeight: 841, words }))),
      reconstructNativeTableRows: vi.fn().mockReturnValue(null),
      nativeTableRowsToText: vi.fn().mockReturnValue(''),
      renderPdfPages: vi.fn().mockResolvedValue(pages.map((_, i) => ({ pageNumber: i + 1, imageBuffer: Buffer.from('fake') }))),
      detectRotation: vi.fn().mockResolvedValue(0),
      rotateImage: vi.fn(),
      recognizeWords: vi.fn().mockResolvedValue([]),
      reconstructTableText: vi.fn().mockReturnValue(null),
      tesseractPath: 'tesseract',
      lang: 'por',
    };
    const text = await extractPdfTableText(Buffer.from('fake-pdf'), deps);
    const lines = text.split('\n');
    expect(lines[0]).toBe('Função\tQuantidade\tComprimento\tLargura\tMaterial\tFita C1\tFita C2\tFita L1\tFita L2');
    expect(lines).toHaveLength(6);
    expect(lines[1]).toBe('Lateral Externa Esquerda\t1\t2200\t300\tMDF Amadeirado 15mm\t✓\t\t✓\t');
  });
});
