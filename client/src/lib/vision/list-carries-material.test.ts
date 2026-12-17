import { describe, expect, it } from 'vitest';

import { listCarriesMaterial } from './list-carries-material.js';

const DRAWING_TEXT = [
  '2 peças',
  '66 cm (A) x 31 cm (L)',
  'MDF branco 15 mm',
  'Fitar 1 lado de 66 cm e 1 lado de 31 cm em cada peça',
  '',
  '1 peça (fundo)',
  '50 cm (L) x 66 cm (A)',
  'MDF branco 3 mm ou 6 mm',
].join('\n');

describe('listCarriesMaterial', () => {
  it('lista em blocos com o material de cada grupo: não precisa perguntar', () => {
    expect(listCarriesMaterial(DRAWING_TEXT)).toBe(true);
  });

  it('lista comum com o material no cabeçalho também', () => {
    expect(listCarriesMaterial('MDF branco 15mm\n2=100x50\n3=80x40')).toBe(true);
  });

  it('peças sem nenhum material: precisa perguntar', () => {
    expect(listCarriesMaterial('2=100x50\n3=80x40')).toBe(false);
  });

  it('só a espessura, sem nome de material: precisa perguntar', () => {
    expect(listCarriesMaterial('15mm\n2=100x50')).toBe(false);
  });

  it('texto sem nenhuma peça: precisa perguntar', () => {
    expect(listCarriesMaterial('Indicação da fita de borda\nMDF branco 15 mm')).toBe(false);
  });
});
