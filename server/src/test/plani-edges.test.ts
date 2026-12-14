import { describe, expect, it } from 'vitest';

import { edgesOfBox, type Segment } from '../services/pdf/plani-edges.js';

/** Risquinhos de 4 pt com 4 de vão, como o Plani desenha o tracejado. */
function dashesH(y: number, x0: number, x1: number): Segment[] {
  const out: Segment[] = [];
  for (let x = x0; x + 4 <= x1; x += 8) out.push({ x0: x, y0: y, x1: x + 4, y1: y });
  return out;
}
function dashesV(x: number, y0: number, y1: number): Segment[] {
  const out: Segment[] = [];
  for (let y = y0; y + 4 <= y1; y += 8) out.push({ x0: x, y0: y, x1: x, y1: y + 4 });
  return out;
}

describe('edgesOfBox', () => {
  const box = { left: 100, top: 100, width: 200, height: 100 };

  it('marca os lados com tracejado 1,5 pt por dentro da borda', () => {
    const segments = [...dashesH(101.5, 101.5, 298.5), ...dashesV(101.5, 101.5, 198.5)];
    expect(edgesOfBox(box, segments)).toEqual({ top: true, bottom: false, left: true, right: false });
  });

  it('o tracejado da peça vizinha não conta', () => {
    // Peça ao lado, que começa em 301,4: o tracejado dela fica a 1,5 pt de lá.
    const segments = dashesV(302.9, 101.5, 198.5);
    expect(edgesOfBox(box, segments)).toEqual({ top: false, bottom: false, left: false, right: false });
  });

  it('uma linha de legenda ou outra fora da faixa de dentro da borda não conta', () => {
    expect(edgesOfBox(box, dashesH(150, 101, 299))).toEqual({ top: false, bottom: false, left: false, right: false });
  });

  it('um risquinho só, num lado comprido, não basta', () => {
    expect(edgesOfBox(box, [{ x0: 150, y0: 198.5, x1: 154, y1: 198.5 }]).bottom).toBe(false);
  });
});
