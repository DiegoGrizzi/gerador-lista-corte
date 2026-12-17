import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { dinaboxRowsWithFita, readDinaboxShapes, type DinaboxTableRow } from '../services/pdf/dinabox-fita.js';

interface Drawn {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Lados com a linha azul de fita. */
  sides: Array<'top' | 'bottom' | 'left' | 'right'>;
  /** Lados com a linha verde de usinagem: o CorteCloud não aceita, então nunca vira fita. */
  machining?: Array<'top' | 'bottom' | 'left' | 'right'>;
}

/** Desenho da chapa como o DinaBox faz: peça azul clara com borda cinza; fita = linha azul forte por dentro. */
async function sheet(pieces: Drawn[]): Promise<Buffer> {
  const body = pieces
    .map((p) => {
      const line = (x1: number, y1: number, x2: number, y2: number): string =>
        `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#0000fe" stroke-width="3"/>`;
      const inset = 12;
      return [
        `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" fill="#cdecf9" stroke="#888888" stroke-width="2"/>`,
        // Linha cinza pontilhada de um lado sem fita: não conta.
        `<line x1="${p.x + 4}" y1="${p.y + p.h - inset}" x2="${p.x + p.w - 4}" y2="${p.y + p.h - inset}" stroke="#bbbbbb" stroke-dasharray="3 5"/>`,
        p.sides.includes('top') ? line(p.x + inset, p.y + inset, p.x + p.w - inset, p.y + inset) : '',
        p.sides.includes('bottom') ? line(p.x + inset, p.y + p.h - inset, p.x + p.w - inset, p.y + p.h - inset) : '',
        p.sides.includes('left') ? line(p.x + inset, p.y + inset, p.x + inset, p.y + p.h - inset) : '',
        p.sides.includes('right') ? line(p.x + p.w - inset, p.y + inset, p.x + p.w - inset, p.y + p.h - inset) : '',
        ...(['top', 'bottom', 'left', 'right'] as const)
          .filter((side) => p.machining?.includes(side))
          .map((side) => {
            const [x1, y1, x2, y2] =
              side === 'top'
                ? [p.x + inset, p.y + inset, p.x + p.w - inset, p.y + inset]
                : side === 'bottom'
                  ? [p.x + inset, p.y + p.h - inset, p.x + p.w - inset, p.y + p.h - inset]
                  : side === 'left'
                    ? [p.x + inset, p.y + inset, p.x + inset, p.y + p.h - inset]
                    : [p.x + p.w - inset, p.y + inset, p.x + p.w - inset, p.y + p.h - inset];
            return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#00a000" stroke-width="3"/>`;
          }),
      ].join('');
    })
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="700"><rect width="900" height="700" fill="white"/>${body}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

const row = (code: number, qty: number, name: string, length: string, width: string): DinaboxTableRow => ({ code, qty, name, length, width });

describe('readDinaboxShapes', () => {
  it('acha as peças e os lados com a linha azul, ignorando o pontilhado cinza', async () => {
    const image = await sheet([
      { x: 20, y: 20, w: 300, h: 200, sides: ['top', 'left'] },
      { x: 340, y: 20, w: 200, h: 300, sides: [] },
    ]);
    const shapes = await readDinaboxShapes(image);
    expect(shapes).toHaveLength(2);
    const wide = shapes.find((s) => s.width > s.height)!;
    expect(wide.edges).toEqual({ top: true, bottom: false, left: true, right: false });
    const tall = shapes.find((s) => s.height > s.width)!;
    expect(tall.edges).toEqual({ top: false, bottom: false, left: false, right: false });
  });

  it('a linha verde (usinagem) não vira fita, nem sozinha nem ao lado de um lado com fita azul', async () => {
    const image = await sheet([
      { x: 20, y: 20, w: 300, h: 200, sides: ['top'], machining: ['bottom', 'left'] },
      { x: 340, y: 20, w: 200, h: 300, sides: [], machining: ['top', 'bottom', 'left', 'right'] },
    ]);
    const shapes = await readDinaboxShapes(image);
    expect(shapes).toHaveLength(2);
    const wide = shapes.find((s) => s.width > s.height)!;
    expect(wide.edges).toEqual({ top: true, bottom: false, left: false, right: false });
    const tall = shapes.find((s) => s.height > s.width)!;
    expect(tall.edges).toEqual({ top: false, bottom: false, left: false, right: false });
  });
});

describe('dinaboxRowsWithFita', () => {
  // Escala de 0,5 px por mm.
  const table = [row(1, 1, 'Base', '600', '400'), row(2, 1, 'Lateral', '800', '300')];

  it('casa cada peça com a linha pela medida; lado maior do desenho é o comprimento (A) quando a peça está em pé ou deitada', async () => {
    const image = await sheet([
      // Base 600x400 deitada: em cima e embaixo = comprimento, à esquerda = largura.
      { x: 20, y: 20, w: 300, h: 200, sides: ['top', 'bottom', 'left'] },
      // Lateral 800x300 em pé (400 de altura no desenho = 800 mm): esquerda e direita = comprimento.
      { x: 400, y: 20, w: 150, h: 400, sides: ['left', 'right', 'top'] },
    ]);
    const rows = await dinaboxRowsWithFita(table, 'Gianduia 15mm', image);
    expect(rows).toEqual([
      '1\t600\t400\tBase\tGianduia 15mm\t✓\t✓\t✓\t',
      '1\t800\t300\tLateral\tGianduia 15mm\t✓\t✓\t✓\t',
    ]);
  });

  it('duas linhas com a mesma medida: a etiqueta lida decide qual é qual', async () => {
    const same = [row(7, 1, 'Base', '600', '400'), row(8, 1, 'Topo', '600', '400')];
    const image = await sheet([
      { x: 20, y: 20, w: 300, h: 200, sides: ['top'] },
      { x: 340, y: 20, w: 300, h: 200, sides: ['top', 'bottom', 'left', 'right'] },
    ]);
    // Etiquetas lidas na ordem em que as peças são pedidas: a primeira é a 8, a segunda a 7.
    const codes = [8, 7];
    const rows = await dinaboxRowsWithFita(same, 'M', image, async () => codes.shift() ?? null);
    expect(rows).toEqual(['1\t600\t400\tBase\tM\t✓\t✓\t✓\t✓', '1\t600\t400\tTopo\tM\t✓\t\t\t']);
  });

  it('sem como distinguir duas linhas iguais, não inventa: devolve null', async () => {
    const same = [row(7, 1, 'Base', '600', '400'), row(8, 1, 'Topo', '600', '400')];
    const image = await sheet([
      { x: 20, y: 20, w: 300, h: 200, sides: ['top'] },
      { x: 340, y: 20, w: 300, h: 200, sides: [] },
    ]);
    expect(await dinaboxRowsWithFita(same, 'M', image)).toBeNull();
  });

  it('devolve null se o número de peças do desenho não bate com a tabela', async () => {
    const image = await sheet([{ x: 20, y: 20, w: 300, h: 200, sides: ['top'] }]);
    expect(await dinaboxRowsWithFita(table, 'M', image)).toBeNull();
  });

  it('peças iguais com fita diferente viram linhas separadas', async () => {
    const image = await sheet([
      { x: 20, y: 20, w: 300, h: 200, sides: ['top'] },
      { x: 340, y: 20, w: 300, h: 200, sides: [] },
    ]);
    const rows = await dinaboxRowsWithFita([row(1, 2, 'Base', '600', '400')], 'M', image);
    expect(rows?.sort()).toEqual(['1\t600\t400\tBase\tM\t\t\t\t', '1\t600\t400\tBase\tM\t✓\t\t\t']);
  });
});
