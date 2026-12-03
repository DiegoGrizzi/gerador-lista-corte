import { describe, expect, it } from 'vitest';

import { hasSideBySideGroups, hasUnitCards, reconstructColumnGroups, summaryFromPlainText } from '../services/ocr/column-groups.js';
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

describe('reconstructColumnGroups — duas chamadas de fita na mesma coluna (uma por peça desenhada)', () => {
  /** Duas peças desenhadas na coluna da esquerda, cada uma com a sua chamada; a segunda foi lida com lixo. */
  const TWO_CALLOUTS = words([
    // chamada 1 (bem lida) e chamada 2 (lixo do OCR), lado a lado, em cima da quantidade
    [85, 619, 'Fitar'], [145, 619, '1'], [164, 619, 'lado'], [220, 619, 'de'],
    [99, 646, '75,5'], [157, 650, 'cm'], [198, 650, 'em'],
    [107, 672, 'cada'], [171, 677, 'peça'],
    [337, 618, 'Fitar'], [397, 619, '1'], [416, 619, 'lado'], [472, 619, 'de'],
    [351, 646, 'Ss'], [388, 646, 'Sfertem'], [359, 661, 'cala'], [423, 677, 'peça'],
    // segunda coluna, para haver fileira de quantidades
    [739, 715, '3'], [773, 722, 'peças'],
    [212, 715, '2'], [247, 723, 'peças'],
    [126, 767, '66'], [174, 774, 'cm'], [230, 767, '(A)'], [280, 774, 'x'], [306, 767, '31'], [352, 774, 'cm'], [408, 767, '(L)'],
    [655, 767, '47'], [701, 773, 'cm'], [755, 766, '(A)'], [805, 774, 'x'], [830, 767, '31'], [875, 773, 'cm'], [929, 766, '(L)'],
    [145, 813, 'MDF'], [221, 813, 'branco'], [332, 813, '15'], [377, 819, 'mm'],
    [673, 813, 'MDF'], [747, 813, 'branco'], [857, 813, '15'], [901, 819, 'mm'],
  ]);

  it('fica com a chamada que o OCR leu melhor, sem misturar as duas', () => {
    const text = reconstructColumnGroups(TWO_CALLOUTS) ?? '';

    expect(text.split('\n\n')[0]).toBe(
      ['2 peças', '66 cm (A) x 31 cm (L)', 'MDF branco 15 mm', 'Fitar 1 lado de 75,5 cm em cada peça'].join('\n'),
    );
    expect(text).not.toContain('Sfertem');
  });
});

describe('reconstructColumnGroups — cartões "(N un.)" e títulos "Peça 1 Peça 2"', () => {
  const CARDS = words([
    // títulos das colunas: "Peça 1", "Peça 2" não são quantidades
    [200, 84, 'Peça'], [250, 84, '1'], [560, 84, 'Peça'], [610, 84, '2'], [900, 84, 'Peça'], [950, 84, '3'],
    // chamadas de fita
    [118, 594, 'Fitar'], [186, 595, '1'], [209, 594, 'lado'], [272, 594, 'de'], [170, 627, '66'], [211, 632, 'cm'],
    [494, 595, 'Fitar'], [561, 596, '1'], [584, 595, 'lado'], [647, 595, 'de'], [545, 627, '47'], [586, 632, 'cm'],
    // quantidades
    [167, 673, '(2'], [203, 673, 'un.)'],
    [543, 672, '(3'], [578, 672, 'un.)'],
    [1000, 670, '(1'], [1034, 670, 'un.)'],
    // material, o da última coluna quebrado em duas linhas
    [92, 712, 'MDF'], [155, 711, 'branco'], [247, 712, '15'], [284, 717, 'mm'],
    [473, 710, 'MDF'], [535, 709, 'branco'], [625, 710, '15'], [662, 714, 'mm'],
    [900, 706, 'MDF'], [963, 705, 'branco'], [1050, 706, '3'], [1075, 711, 'mm'],
    [920, 742, 'ou'], [958, 738, '6'], [981, 742, 'mm'], [1030, 736, '(fundo)'],
    // resumo, fora da faixa
    [60, 830, 'Resumo'], [160, 830, 'do'], [200, 830, 'corte:'],
    [60, 870, '2'], [90, 870, 'peças'], [150, 870, 'de'],
  ]);

  it('lê os cartões: quantidade, material (com a continuação "ou 6 mm") e fita', () => {
    expect(reconstructColumnGroups(CARDS)).toBe(
      [
        ['(2 un.)', 'MDF branco 15 mm', 'Fitar 1 lado de 66 cm'],
        ['(3 un.)', 'MDF branco 15 mm', 'Fitar 1 lado de 47 cm'],
        ['(1 un.)', 'MDF branco 3 mm ou 6 mm (fundo)'],
      ]
        .map((block) => block.join('\n'))
        .join('\n\n'),
    );
  });

  it('o resumo do texto corrido vem depois das colunas, sem a legenda da fita de borda', () => {
    const plain = ['Peça 1', '(2 un.) (1 un.)', 'Resumo do corte:', '* 2 peças de 66x 51 cm: fitar 1 lado de 66 cm.', 'ES Indicação da fita de borda', '1 peça de fundo: 66 x 50 cm'].join('\n');

    expect(summaryFromPlainText(plain)).toBe(['Resumo do corte:', '* 2 peças de 66x 51 cm: fitar 1 lado de 66 cm.', '1 peça de fundo: 66 x 50 cm'].join('\n'));
    expect(summaryFromPlainText('sem resumo aqui')).toBeNull();
  });

  it('hasUnitCards e hasSideBySideGroups reconhecem os cartões', () => {
    expect(hasUnitCards('(2 un.)\nMDF branco 15 mm')).toBe(true);
    expect(hasUnitCards('2 peças\n66 cm (A) x 31 cm (L)')).toBe(false);
    expect(hasSideBySideGroups('(2 un.) (3 un.)')).toBe(true);
  });
});
