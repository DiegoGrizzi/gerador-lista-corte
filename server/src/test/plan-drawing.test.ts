import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

import {
  countPlanPieces,
  estimateScale,
  parseLegendDims,
  parsePlanHeader,
  planPageRows,
  splitLegendAndPieces,
  type LegendEntry,
  type PlanPageGeometry,
  type PlanRect,
} from '../services/pdf/plan-drawing.js';
import { extractPdfTableText, type PdfTableExtractorDeps } from '../services/pdf/pdf-table-extractor.js';
import type { OcrWord } from '../services/pdf/table-reconstruct.js';

/** Pontos do PDF por mm nos dados de teste. */
const S = 0.25;
const A = '#ccbfd9';
const B = '#e5b8b7';

function piece(fill: string, widthMm: number, heightMm: number, x = 0, y = 0): PlanRect {
  return { x, y, w: widthMm * S, h: heightMm * S, fill };
}

/** Quadradinhos da legenda: mesmo tamanho, mesma linha da página (Y igual), um ao lado do outro. */
function swatch(fill: string, x: number): PlanRect {
  return { x, y: 778, w: 9, h: 18, fill };
}

describe('parseLegendDims', () => {
  it.each([
    ['900 x 370', [900, 370]],
    ['129.95 x 210', [129.95, 210]],
    ['729 X 129.95', [729, 129.95]],
    ['377 Xx 380', [377, 380]],
    ['70x750', [70, 750]],
    ['132,5 x 210', [132.5, 210]],
  ])('%s', (text, expected) => {
    expect(parseLegendDims(text)).toEqual(expected);
  });

  it('sem duas medidas devolve null', () => {
    expect(parseLegendDims('')).toBeNull();
    expect(parseLegendDims('900')).toBeNull();
  });
});

describe('splitLegendAndPieces', () => {
  it('separa os quadradinhos da legenda (mesmo tamanho e linha) das peças e ignora o cinza dos símbolos', () => {
    const gray = swatch('#d2d2d2', 100);
    const rects = [swatch(A, 300), swatch(B, 280), gray, piece(A, 900, 370, 10, 10), piece(B, 740, 380, 300, 10), piece('#000000', 5, 5)];

    const split = splitLegendAndPieces(rects);

    expect(split?.legendAxis).toBe('row');
    // A legenda lista do X maior para o menor: A (300) vem antes de B (280).
    expect(split?.swatches.map((s) => s.fill)).toEqual([A, B]);
    expect(split?.pieces.map((p) => p.fill)).toEqual([A, B]);
  });

  it('sem um grupo de quadradinhos iguais devolve null (página que não é plano desenhado)', () => {
    expect(splitLegendAndPieces([piece(A, 900, 370), piece(B, 740, 380)])).toBeNull();
  });
});

describe('countPlanPieces', () => {
  const legend: LegendEntry[] = [
    { fill: A, dims: [900, 370] },
    { fill: B, dims: [740, 380] },
  ];

  it('acha a escala e conta quantas peças de cada medida, com a medida da legenda e em qualquer giro', () => {
    const pieces = [piece(A, 900, 370), piece(A, 370, 900), piece(B, 740, 380), piece(B, 740, 380), piece(B, 380, 740)];

    expect(estimateScale(pieces, legend)).toBeCloseTo(S, 3);
    const result = countPlanPieces(pieces, legend);

    expect(result?.counts).toEqual([
      { qty: 2, dims: [900, 370] },
      { qty: 3, dims: [740, 380] },
    ]);
    expect(result?.totalPieces).toBe(5);
    expect(result?.unmatched).toEqual([]);
  });

  it('um dígito errado no OCR da legenda é corrigido pelo tamanho do desenho ("980" em vez de "580")', () => {
    const misread: LegendEntry[] = [...legend, { fill: '#e6f2f1', dims: [980, 220] }];
    const pieces = [piece(A, 900, 370), piece(B, 740, 380), piece('#e6f2f1', 580, 220)];

    const result = countPlanPieces(pieces, misread);

    expect(result?.counts).toContainEqual({ qty: 1, dims: [580, 220] });
    expect(result?.unmatched).toEqual([]);
  });

  it('retângulo que não é de nenhuma linha da legenda vai para os não lidos, com a medida do desenho', () => {
    const result = countPlanPieces([piece(A, 900, 370), piece(B, 740, 380), piece('#123456', 321, 133)], legend);

    expect(result?.unmatched).toEqual([{ widthMm: 321, heightMm: 133 }]);
    expect(result?.totalPieces).toBe(3);
  });

  it('sem nenhuma medida da legenda lida não dá para achar a escala', () => {
    expect(countPlanPieces([piece(A, 900, 370)], [{ fill: A, dims: null }])).toBeNull();
  });
});

describe('parsePlanHeader', () => {
  const word = (text: string, left: number, top: number): OcrWord => ({ text, left, top, width: text.length * 14, height: 24 });
  const lineOf = (top: number, left: number, text: string): OcrWord[] => {
    let x = left;
    return text.split(' ').map((t) => {
      const w = word(t, x, top);
      x += t.length * 14 + 12;
      return w;
    });
  };

  it('lê material, espessura e o total de peças do cabeçalho', () => {
    const words = [
      ...lineOf(100, 60, 'Descrição: Cores.Branco - MDF - 15'),
      ...lineOf(100, 1900, 'Peças: 22'),
      ...lineOf(135, 60, 'Dimensão: 2735 x 1835 x 15'),
    ];

    expect(parsePlanHeader(words)).toEqual({ material: 'MDF Branco 15mm', statedPieces: 22 });
  });

  it('tira o prefixo da marca e os pontos do acabamento', () => {
    const words = [...lineOf(100, 60, 'Descrição: Duratex.Internos.Trama Gianduia - MDF - 15'), ...lineOf(100, 1900, 'Peças: 14')];

    expect(parsePlanHeader(words).material).toBe('MDF Duratex Internos Trama Gianduia 15mm');
  });

  it('descrição sem os traços ("Duratex.Original.Branco Ártico MDF 15") também é lida', () => {
    const words = lineOf(100, 60, 'Descrição: Duratex.Original.Branco Ártico MDF 15');

    expect(parsePlanHeader(words).material).toBe('MDF Duratex Original Branco Ártico 15mm');
  });

  it('não confunde o texto de outra coluna da mesma linha com a descrição', () => {
    const words = [...lineOf(100, 60, 'Descrição: Cores.Branco - MDF - 15'), ...lineOf(100, 1100, 'Material: MDF')];

    expect(parsePlanHeader(words).material).toBe('MDF Branco 15mm');
  });

  it('cabeçalho ilegível devolve tudo nulo', () => {
    expect(parsePlanHeader([word('xx', 10, 10)])).toEqual({ material: null, statedPieces: null });
  });
});

describe('planPageRows', () => {
  it('uma linha por medida e, para a medida não lida, uma linha de quantidade 0 com a página', () => {
    const rows = planPageRows(
      { counts: [{ qty: 4, dims: [900, 370] }], unmatched: [{ widthMm: 321, heightMm: 133 }], totalPieces: 5 },
      'MDF Branco 15mm',
      3,
    );

    expect(rows).toEqual(['4\t900\t370\t\tMDF Branco 15mm', '0\t321\t133\tMEDIDA NÃO LIDA (página 3)\tMDF Branco 15mm']);
  });
});

describe('extractPdfTableText — plano de corte desenhado', () => {
  async function blankPage(): Promise<Buffer> {
    return sharp({ create: { width: 60, height: 80, channels: 3, background: '#ffffff' } }).png().toBuffer();
  }

  function geometry(): PlanPageGeometry {
    return {
      pageWidth: 595,
      pageHeight: 842,
      legendAxis: 'row',
      swatches: [swatch(A, 300), swatch(B, 280)],
      pieces: [piece(A, 900, 370), piece(A, 900, 370), piece(B, 740, 380)],
      glyphs: [],
    };
  }

  async function fakeDeps(overrides: Partial<PdfTableExtractorDeps> = {}): Promise<PdfTableExtractorDeps> {
    const header = (text: string): OcrWord[] =>
      text.split(' ').map((t, i) => ({ text: t, left: 20 + i * 90, top: 40, width: 80, height: 24 }));
    return {
      extractNativePdfWords: vi.fn().mockResolvedValue([{ pageNumber: 1, words: [] }, { pageNumber: 2, words: [] }]),
      reconstructNativeTableRows: vi.fn().mockReturnValue(null),
      nativeTableRowsToText: vi.fn().mockReturnValue(''),
      renderPdfPages: vi.fn().mockResolvedValue([
        { pageNumber: 1, imageBuffer: await blankPage() },
        { pageNumber: 2, imageBuffer: await blankPage() },
      ]),
      detectRotation: vi.fn().mockResolvedValue(0),
      recognizeWords: vi
        .fn()
        .mockResolvedValue([...header('Descrição: Cores.Branco - MDF - 15'), ...header('Peças: 3').map((w) => ({ ...w, left: w.left + 2000 }))]),
      reconstructTableText: vi.fn().mockReturnValue(null),
      rotateImage: vi.fn(),
      extractPlanPageGeometry: vi.fn().mockResolvedValue([geometry(), geometry()]),
      recognizeNumberLine: vi
        .fn()
        .mockResolvedValueOnce('900 x 370')
        .mockResolvedValueOnce('740 x 380')
        .mockResolvedValueOnce('900 x 370')
        .mockResolvedValueOnce('740 x 380'),
      tesseractPath: 'tesseract',
      lang: 'por',
      ...overrides,
    };
  }

  it('lê as peças pela geometria, junta as páginas na mesma medida e põe o total de peças no fim', async () => {
    const recognizeTableText = vi.fn().mockReturnValue(null);
    const deps = await fakeDeps({ reconstructTableText: recognizeTableText });

    const text = await extractPdfTableText(Buffer.from('fake-pdf'), deps);

    expect(text).toBe(
      [
        'Quantidade\tComprimento\tLargura\tFunção\tMaterial',
        '4\t900\t370\t\tMDF Branco 15mm',
        '2\t740\t380\t\tMDF Branco 15mm',
        '',
        'Total de peças: 6',
      ].join('\n'),
    );
    expect(recognizeTableText).not.toHaveBeenCalled();
  });

  it('se a medida da legenda não for lida em metade das linhas, cai no OCR de sempre', async () => {
    const deps = await fakeDeps({
      extractNativePdfWords: vi.fn().mockResolvedValue([{ pageNumber: 1, words: [] }]),
      renderPdfPages: vi.fn().mockResolvedValue([{ pageNumber: 1, imageBuffer: await blankPage() }]),
      extractPlanPageGeometry: vi.fn().mockResolvedValue([geometry()]),
      recognizeNumberLine: vi.fn().mockResolvedValue(''),
      reconstructTableText: vi.fn().mockReturnValue('Item\tDescrição\nA\tPeça 1'),
    });

    const text = await extractPdfTableText(Buffer.from('fake-pdf'), deps);

    expect(text).toBe('Item\tDescrição\nA\tPeça 1');
  });

  it('página sem geometria de plano segue direto para o OCR', async () => {
    const deps = await fakeDeps({
      extractNativePdfWords: vi.fn().mockResolvedValue([{ pageNumber: 1, words: [] }]),
      renderPdfPages: vi.fn().mockResolvedValue([{ pageNumber: 1, imageBuffer: await blankPage() }]),
      extractPlanPageGeometry: vi.fn().mockResolvedValue([null]),
      reconstructTableText: vi.fn().mockReturnValue('Item\tDescrição\nA\tPeça 1'),
    });

    expect(await extractPdfTableText(Buffer.from('fake-pdf'), deps)).toBe('Item\tDescrição\nA\tPeça 1');
  });
});
