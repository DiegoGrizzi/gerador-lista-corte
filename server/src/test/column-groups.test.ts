import { describe, expect, it } from 'vitest';

import { hasSideBySideGroups, reconstructColumnGroups } from '../services/ocr/column-groups.js';
import type { OcrWord } from '../services/pdf/table-reconstruct.js';

/** Monta palavras com posição: cada item é [x, y, texto]; largura pelo tamanho do texto, altura 24. */
function words(items: Array<[number, number, string]>): OcrWord[] {
  return items.map(([left, top, text]) => ({ text, left, top, width: text.length * 14, height: 24 }));
}

/** Os três grupos do desenho: legenda e medidas soltas por cima, frases de fita em cima de cada grupo. */
const DRAWING = words([
  // medidas do desenho e ruído, acima da faixa das peças
  [140, 32, '31cm'],
  [350, 32, '31cm'],
  [497, 291, '47'],
  [497, 337, 'cm'],
  // frases de fita (acima das quantidades), uma por coluna
  [145, 582, 'Fitar'], [212, 583, '1'], [234, 582, 'lado'], [297, 582, 'de'], [337, 582, '66'], [375, 587, 'cm'],
  [169, 616, 'e'], [194, 612, '1'], [217, 611, 'lado'], [279, 611, 'de'], [319, 611, '31'], [358, 616, 'cm'],
  [194, 643, 'em'], [241, 637, 'cada'], [311, 643, 'peça'],
  [629, 586, 'Fitar'], [692, 591, 'apenas'], [792, 586, '1'], [814, 586, 'lado'], [874, 586, 'de'], [912, 586, '47'], [950, 591, 'cm'],
  [721, 619, 'em'], [767, 614, 'cada'], [835, 619, 'peça'],
  // quantidades
  [212, 715, '2'], [247, 723, 'peças'],
  [739, 715, '3'], [773, 722, 'peças'],
  [1208, 716, '1'], [1239, 723, 'peça'], [1335, 715, '(fundo)'],
  // medidas
  [126, 767, '66'], [174, 774, 'cm'], [230, 767, '(A)'], [280, 774, 'x'], [306, 767, '31'], [352, 774, 'cm'], [408, 767, '(L)'],
  [655, 767, '47'], [701, 773, 'cm'], [755, 766, '(A)'], [805, 774, 'x'], [830, 767, '31'], [875, 773, 'cm'], [929, 766, '(L)'],
  [1185, 770, '50'], [1229, 777, 'cm'], [1281, 770, '(L)'], [1325, 777, 'x'], [1349, 770, '66'], [1394, 777, 'cm'], [1446, 770, '(A)'],
  // material
  [145, 813, 'MDF'], [221, 813, 'branco'], [332, 813, '15'], [377, 819, 'mm'],
  [673, 813, 'MDF'], [747, 813, 'branco'], [857, 813, '15'], [901, 819, 'mm'],
  [1142, 818, 'MDF'], [1214, 818, 'branco'], [1318, 818, '3'], [1344, 824, 'mm'], [1404, 824, 'ou'], [1448, 818, '6'], [1475, 824, 'mm'],
  // legenda lá embaixo, fora da faixa
  [213, 936, 'Indicação'], [353, 936, 'da'], [395, 935, 'fita'], [449, 936, 'de'], [494, 936, 'borda'],
]);

describe('hasSideBySideGroups', () => {
  it('duas quantidades "N peças" na mesma linha do texto corrido são grupos lado a lado', () => {
    expect(hasSideBySideGroups('Fitar 1 lado\n2 peças 3 peças\n66 cm (A) x 31 cm (L)')).toBe(true);
  });

  it('uma quantidade por linha, ou uma lista comum, não conta', () => {
    expect(hasSideBySideGroups('2 peças\n3 peças\n1 peça')).toBe(false);
    expect(hasSideBySideGroups('MDF branco 15mm\n2=100x50\n3=80x40')).toBe(false);
  });
});

describe('reconstructColumnGroups', () => {
  it('cada coluna vira um bloco: quantidade, medida, material e, por último, a frase de fita', () => {
    expect(reconstructColumnGroups(DRAWING)).toBe(
      [
        ['2 peças', '66 cm (A) x 31 cm (L)', 'MDF branco 15 mm', 'Fitar 1 lado de 66 cm e 1 lado de 31 cm em cada peça'],
        ['3 peças', '47 cm (A) x 31 cm (L)', 'MDF branco 15 mm', 'Fitar apenas 1 lado de 47 cm em cada peça'],
        ['1 peça (fundo)', '50 cm (L) x 66 cm (A)', 'MDF branco 3 mm ou 6 mm'],
      ]
        .map((block) => block.join('\n'))
        .join('\n\n'),
    );
  });

  it('deixa de fora as medidas soltas do desenho e a legenda de baixo', () => {
    const text = reconstructColumnGroups(DRAWING) ?? '';

    expect(text).not.toContain('31cm');
    expect(text).not.toContain('Indicação');
  });

  it('com uma só quantidade (lista comum) devolve null', () => {
    expect(reconstructColumnGroups(words([[10, 10, '2'], [40, 10, 'peças'], [10, 50, '66'], [50, 50, 'x'], [70, 50, '31']]))).toBeNull();
  });

  it('quantidades em fileiras diferentes: não arrisca e devolve null', () => {
    const rows = words([
      [100, 100, '2'], [140, 100, 'peças'], [600, 100, '3'], [640, 100, 'peças'],
      [100, 700, '1'], [140, 700, 'peça'], [600, 700, '4'], [640, 700, 'peças'],
    ]);

    expect(reconstructColumnGroups(rows)).toBeNull();
  });
});
