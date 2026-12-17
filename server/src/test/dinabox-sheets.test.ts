import { describe, expect, it } from 'vitest';

import { dinaboxMaterial, readDinaboxPage } from '../services/pdf/dinabox-sheets.js';
import type { OcrWord } from '../services/pdf/table-reconstruct.js';

const word = (text: string, left: number, top: number): OcrWord => ({ text, left, top, width: text.length * 5, height: 8 });

/** Linha da tabela: C Q E (colunas 11, 24, 33), nome (41), A (107), L (131), F (157). */
function row(top: number, code: string, qty: string, name: string[], a: string, l: string): OcrWord[] {
  return [word(code, 12, top), word(qty, 24, top), word('1', 33, top), ...name.map((t, i) => word(t, 41 + i * 24, top)), word(a, 107, top), word(l, 131, top), word('A', 156, top)];
}

function page(extra: OcrWord[], overrides: { material?: string; thickness?: string; total?: string } = {}): OcrWord[] {
  const text = `Informações do Material Nome : ${overrides.material ?? 'Gianduia'} Segue o veio : Não Espessura : ${overrides.thickness ?? '15.5'} mm Total de peças : ${overrides.total ?? '4'} Lista de Peças`;
  const head = text.split(' ').map((t, i) => word(t, 16 + (i % 20) * 6, 40 + Math.floor(i / 20) * 12));
  return [
    ...head,
    word('C', 11, 147),
    word('Q', 22, 147),
    word('E', 32, 147),
    word('Nome', 41, 147),
    word('A', 107, 147),
    word('L', 131, 147),
    word('F', 157, 147),
    ...extra,
    // desenho à direita: não entra
    word('A:85.00', 400, 159),
    word('Projetos', 173, 780),
    word('13:20:25', 73, 813),
  ];
}

describe('readDinaboxPage', () => {
  it('lê quantidade, altura e largura de cada linha, com o material e a espessura do cabeçalho', () => {
    const words = page([
      ...row(159, '1', '1', ['Base'], '719.00', '400.00'),
      ...row(180, '2', '2', ['Tamponamento'], '1680.00', '350.00'),
      // nome em duas linhas
      ...row(195, '3', '1', ['Direita', '-', 'Sem'], '946.00', '622.00'),
      word('puxador', 41, 204),
      word('Reta', 75, 204),
      ...row(216, '4', '1', ['Topo'], '769.00', '480.00'),
    ]);
    expect(readDinaboxPage(words)).toEqual({
      material: 'Gianduia 15mm',
      table: [
        { code: 1, qty: 1, name: 'Base', length: '719.00', width: '400.00' },
        { code: 2, qty: 2, name: 'Tamponamento', length: '1680.00', width: '350.00' },
        { code: 3, qty: 1, name: 'Direita - Sem puxador Reta', length: '946.00', width: '622.00' },
        { code: 4, qty: 1, name: 'Topo', length: '769.00', width: '480.00' },
      ],
      rows: [
        '1\t719.00\t400.00\tBase\tGianduia 15mm',
        '2\t1680.00\t350.00\tTamponamento\tGianduia 15mm',
        '1\t946.00\t622.00\tDireita - Sem puxador Reta\tGianduia 15mm',
        '1\t769.00\t480.00\tTopo\tGianduia 15mm',
      ],
      statedPieces: 4,
      countedPieces: 5,
    });
  });

  it('a data do rodapé não vira parte do nome da última peça', () => {
    const result = readDinaboxPage(page(row(159, '1', '1', ['Rodapé'], '769.00', '85.00')));
    expect(result?.rows).toEqual(['1\t769.00\t85.00\tRodapé\tGianduia 15mm']);
  });

  it('devolve null para uma página que não é do DinaBox', () => {
    expect(readDinaboxPage([word('Lista', 10, 10), word('de', 40, 10), word('Peças', 60, 10)])).toBeNull();
  });
});

describe('dinaboxMaterial', () => {
  it.each([
    ['Gianduia', '15.5', 'Gianduia 15mm'],
    ['Branco', '18.5', 'Branco 18mm'],
    ['Branco', '6', 'Branco 6mm'],
    ['Branco', undefined, 'Branco'],
  ])('%s %s -> %s', (name, thickness, expected) => {
    expect(dinaboxMaterial(name, thickness)).toBe(expected);
  });
});
