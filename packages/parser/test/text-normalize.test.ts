import { describe, expect, it } from 'vitest';
import {
  extractStatedTotal,
  normalizeCardSummary,
  normalizeDiagramBlocks,
  normalizeMaterialIntro,
  normalizeMeterNotation,
  normalizeSpacedGridTable,
  normalizeStrayTimes,
  stripMeasureUnits,
  normalizeThicknessUnitTypos,
  stripWhatsAppFormatting,
  normalizeTypos,
  stripFillers,
  expandPcSeparatedPieces,
  stripGreetingPrefix,
  normalizeLeadingNumberWord,
  stripWhatsAppExportPrefixes,
  normalizeDotAfterQuantity,
  joinSplitQuantityLines,
  mergeMdfThicknessAndColorLines,
  detectStatedUnitFactor,
} from '../src/text-normalize.js';

describe('detectStatedUnitFactor', () => {
  it.each([
    ['As medidas seguem em milímetros', 1],
    ['As medidas seguem em milímetros \n\nMDF 15', 1],
    ['medidas em mm', 1],
    ['Medidas em cm', 10],
    ['as medidas estão em centímetros', 10],
    ['tudo em cm', 10],
    ['As medidas são em metros', 1000],
    ['Bom dia\nMedidas em mm\n2=47/47', 1],
  ])('"%s" → %s', (text, factor) => {
    expect(detectStatedUnitFactor(text)).toBe(factor);
  });

  it.each([
    ['2=47/47'],
    ['Medidas MDF 15mm'],
    ['MDF branco de 15mm'],
    ['2 peças c/ 100x50 em cm'],
    ['Quarto em metros quadrados'],
    [''],
  ])('"%s" → nenhuma unidade informada', (text) => {
    expect(detectStatedUnitFactor(text)).toBeNull();
  });
});

describe('stripWhatsAppExportPrefixes', () => {
  it('remove o prefixo do iPhone e do Android', () => {
    expect(stripWhatsAppExportPrefixes('[15:29, 15/10/2026] Taciana Araujo Madeiras: 8 peça')).toBe('8 peça');
    expect(stripWhatsAppExportPrefixes('15/10/2026 15:29 - Taciana: 15x35')).toBe('15x35');
  });

  it('não mexe em linha sem prefixo, nem em dois-pontos comuns', () => {
    expect(stripWhatsAppExportPrefixes('760x395: 2 peças')).toBe('760x395: 2 peças');
    expect(stripWhatsAppExportPrefixes('Fita de borda:')).toBe('Fita de borda:');
  });
});

describe('joinSplitQuantityLines', () => {
  it('junta quantidade e medida de linhas separadas, aceitando ponto sobrando ("15.x35.")', () => {
    expect(joinSplitQuantityLines(['8 peça', '15.x35.', '4 peca', '160.0x50.0'].join('\n'))).toBe(
      '8=15x35\n4=160.0x50.0',
    );
  });

  it('medida sem quantidade antes recebe a quantidade da linha seguinte', () => {
    expect(joinSplitQuantityLines(['75.0x20', '12 peça'].join('\n'))).toBe('12=75.0x20');
  });

  it('quantidade sem nenhuma medida volta como estava', () => {
    expect(joinSplitQuantityLines(['8 peça', 'Quarto'].join('\n'))).toBe('8 peça\nQuarto');
  });

  it('não altera linhas que já trazem quantidade e medida juntas', () => {
    expect(joinSplitQuantityLines('2=47/47\n2=35x20')).toBe('2=47/47\n2=35x20');
  });

  it('medida sozinha, sem nenhuma quantidade por perto, vira quantidade 1 (evita ler "75" de "75.0x50.0" como quantidade)', () => {
    expect(joinSplitQuantityLines('MDF 6mm\n75.0x50.0')).toBe('MDF 6mm\n1=75.0x50.0');
  });
});

describe('normalizeDotAfterQuantity', () => {
  it('troca o ponto digitado depois da quantidade por espaço', () => {
    expect(normalizeDotAfterQuantity('2.peca 83.0x40.0')).toBe('2 peca 83.0x40.0');
    expect(normalizeDotAfterQuantity('10.peças 50x20')).toBe('10 peças 50x20');
  });

  it('não mexe em decimais nem em outras linhas', () => {
    expect(normalizeDotAfterQuantity('2.5 x 30')).toBe('2.5 x 30');
    expect(normalizeDotAfterQuantity('15.x35.')).toBe('15.x35.');
  });
});

describe('mergeMdfThicknessAndColorLines', () => {
  it('junta "MDF 6" com a cor da linha seguinte', () => {
    expect(mergeMdfThicknessAndColorLines('MDF 6\nBranco')).toBe('MDF Branco 6mm');
  });

  it('sem cor na linha seguinte, só acrescenta a unidade', () => {
    expect(mergeMdfThicknessAndColorLines('MDF 18\n2=47/47')).toBe('MDF 18mm\n2=47/47');
  });

  it('aceita a cor como "Cor X" e mantém o descritor depois da vírgula', () => {
    expect(mergeMdfThicknessAndColorLines('MDF 15, duas face naval \nCor Louro Freijó \n\n2=47/47')).toBe(
      'MDF Louro Freijó duas face naval 15mm\n\n2=47/47',
    );
  });

  it('aceita "Fundo em MDF 6" + "Cor X"', () => {
    expect(mergeMdfThicknessAndColorLines('Fundo em MDF 6 \nCor Louro Freijó')).toBe('MDF Louro Freijó 6mm');
  });
});

describe('stripWhatsAppFormatting', () => {
  it('strips bold markup wrapping the whole line', () => {
    expect(stripWhatsAppFormatting('*MDF branco*')).toBe('MDF branco');
  });

  it('strips italic markup wrapping the whole line', () => {
    expect(stripWhatsAppFormatting('_qualquer coisa_')).toBe('qualquer coisa');
  });

  it('strips strikethrough markup wrapping the whole line', () => {
    expect(stripWhatsAppFormatting('~alguma coisa~')).toBe('alguma coisa');
  });

  it('does NOT strip partial/inline markup that does not wrap the whole line', () => {
    expect(stripWhatsAppFormatting('abc *bold* def')).toBe('abc *bold* def');
  });

  it('does NOT strip markup with mismatched wrapping characters', () => {
    expect(stripWhatsAppFormatting('*bold_')).toBe('*bold_');
  });

  it('leaves a plain line untouched', () => {
    expect(stripWhatsAppFormatting('2=47/47')).toBe('2=47/47');
  });
});

describe('normalizeTypos', () => {
  it('collapses a repeated dot into a single dot', () => {
    expect(normalizeTypos('32..2')).toBe('32.2');
  });

  it('collapses a repeated comma into a single dot', () => {
    expect(normalizeTypos('0,,30')).toBe('0.30');
  });

  it('collapses repeated apostrophes into a single dot', () => {
    expect(normalizeTypos("10''5")).toBe('10.5');
  });

  it('leaves single, correctly-typed decimal separators untouched', () => {
    expect(normalizeTypos('56.5')).toBe('56.5');
    expect(normalizeTypos('56,5')).toBe('56,5');
  });
});

describe('stripFillers', () => {
  it('removes "c/" (abreviação de "com") como palavra solta', () => {
    expect(stripFillers('c/')).toBe('');
    expect(stripFillers('c/ gaveta')).toBe('gaveta');
    expect(stripFillers('abc/def')).toBe('abc/def');
  });

  it('removes the "de" filler word', () => {
    expect(stripFillers('de gaveta')).toBe('gaveta');
  });

  it('removes the "pro" filler word', () => {
    expect(stripFillers('pro fundo')).toBe('fundo');
  });

  it('collapses extra whitespace left behind', () => {
    expect(stripFillers('gaveta   de   cima')).toBe('gaveta cima');
  });

  it('returns empty string for a bare unit of measurement', () => {
    expect(stripFillers('mm')).toBe('');
    expect(stripFillers('cm')).toBe('');
  });

  it('returns empty string for pure punctuation', () => {
    expect(stripFillers('.,;:')).toBe('');
  });

  it('returns empty string when only filler words remain', () => {
    expect(stripFillers('de')).toBe('');
  });
});

describe('expandPcSeparatedPieces', () => {
  it('splits "N pc compr*larg" pieces separated by ". " into one line each (caso real testado)', () => {
    const raw = '1pc96*65. 1pc192*65. 4pc69.5*65';
    expect(expandPcSeparatedPieces(raw)).toBe('1pc96*65\n1pc192*65\n4pc69.5*65');
  });

  it('splits a material header (sem "pc") do resto da lista', () => {
    const raw = 'MDF naval de 18.  1pc96*65. 1pc192*65';
    expect(expandPcSeparatedPieces(raw)).toBe('MDF naval de 18\n1pc96*65\n1pc192*65');
  });

  it('não separa um ponto decimal dentro de uma medida (não vem seguido de espaço)', () => {
    expect(expandPcSeparatedPieces('4pc69.5*65')).toBe('4pc69.5*65');
    // Mesmo um número com mais de um ponto (provável erro de digitação do
    // usuário) não deve ser cortado — só pontos seguidos de espaço+"Npc" são.
    expect(expandPcSeparatedPieces('1pc1.73.03*07')).toBe('1pc1.73.03*07');
  });

  it('não altera um texto sem nenhuma peça no formato "pc"', () => {
    expect(expandPcSeparatedPieces('2=47/47')).toBe('2=47/47');
  });
});

describe('stripGreetingPrefix', () => {
  it.each(['boa tarde', 'boa noite', 'bom dia', 'olá', 'ola', 'oi'])(
    'remove a saudação "%s" do início da linha',
    (greeting) => {
      expect(stripGreetingPrefix(`${greeting} duas laterais de 2050x550`)).toBe('duas laterais de 2050x550');
    },
  );

  it('tolera vírgula ou ponto depois da saudação', () => {
    expect(stripGreetingPrefix('Boa tarde, duas laterais de 2050x550')).toBe('duas laterais de 2050x550');
  });

  it('não mexe numa linha sem saudação', () => {
    expect(stripGreetingPrefix('duas laterais de 2050x550')).toBe('duas laterais de 2050x550');
  });
});

describe('normalizeLeadingNumberWord', () => {
  it.each([
    ['um', 1],
    ['uma', 1],
    ['dois', 2],
    ['duas', 2],
    ['três', 3],
    ['tres', 3],
    ['quatro', 4],
    ['cinco', 5],
    ['dez', 10],
    ['vinte', 20],
  ])('troca "%s" pelo algarismo %i no início da linha', (word, value) => {
    expect(normalizeLeadingNumberWord(`${word} de 530x500`)).toBe(`${value} de 530x500`);
  });

  it('não altera o resto da linha, só a primeira palavra', () => {
    expect(normalizeLeadingNumberWord('duas de 1700x500 base')).toBe('2 de 1700x500 base');
  });

  it('não troca uma palavra-número que não está no início da linha', () => {
    expect(normalizeLeadingNumberWord('base duas de 1700x500')).toBe('base duas de 1700x500');
  });

  it('não altera uma linha que já começa com algarismo', () => {
    expect(normalizeLeadingNumberWord('2 de 1700x500')).toBe('2 de 1700x500');
  });

  it('não altera uma linha sem quantidade por extenso nenhuma', () => {
    expect(normalizeLeadingNumberWord('MDF branco de 15mm')).toBe('MDF branco de 15mm');
  });
});

describe('extractStatedTotal', () => {
  it('soma os totais quando a mensagem junta várias listas (vários PDFs de uma vez)', () => {
    const text = ['Quantidade', '2 x 100', 'Total de peças: 92', '', '1 x 200', 'Total de peças: 8'].join('\n');

    expect(extractStatedTotal(text)).toEqual({ text: ['Quantidade', '2 x 100', '', '1 x 200'].join('\n'), total: 100 });
  });

  it.each([
    ['Total de peças: 116', 116],
    ['Total peças 116', 116],
    ['TOTAL GERAL DE PEÇAS = 58', 58],
    ['Total: 116 peças', 116],
    ['total - 12 pç', 12],
    ['116 peças no total', 116],
  ])('"%s" informa o total %i e sai do texto', (line, total) => {
    expect(extractStatedTotal('MDF branco 15mm\n2=100x50\n' + line)).toEqual({
      text: 'MDF branco 15mm\n2=100x50',
      total,
    });
  });

  it.each(['Total: 116', 'Total R$ 116', '2 peças 100x50', 'Total de peças a cortar depois'])(
    '"%s" não é linha de total',
    (line) => {
      const text = 'MDF branco 15mm\n' + line;
      expect(extractStatedTotal(text)).toEqual({ text, total: null });
    },
  );
});

describe('stripMeasureUnits', () => {
  it('tira o mm colado nas duas medidas ou em uma só e devolve o fator 1', () => {
    expect(stripMeasureUnits('1- 1630mm x 65mm Mdf de 15mm')).toEqual({ text: '1- 1630 x 65 Mdf de 15mm', unitFactor: 1 });
    expect(stripMeasureUnits('1- 1670mm x 135 em titânio')).toEqual({ text: '1- 1670 x 135 em titânio', unitFactor: 1 });
    expect(stripMeasureUnits('2 pç 1200 mm × 600')).toEqual({ text: '2 pç 1200 x 600', unitFactor: 1 });
  });

  it('cm devolve o fator 10', () => {
    expect(stripMeasureUnits('2- 50cm x 30cm')).toEqual({ text: '2- 50 x 30', unitFactor: 10 });
  });

  it('linhas que dizem mm e linhas que dizem cm se contradizem: sem fator', () => {
    expect(stripMeasureUnits('1- 100mm x 50mm\n1- 10cm x 5cm').unitFactor).toBeNull();
  });

  it('mm numa medida e cm na outra: deixa a linha como está', () => {
    expect(stripMeasureUnits('1- 100mm x 50cm')).toEqual({ text: '1- 100mm x 50cm', unitFactor: null });
  });

  it('não mexe em linha sem unidade, em linha que não começa com número nem na espessura (terceira medida)', () => {
    expect(stripMeasureUnits('1- 1000 x 500 x 15mm')).toEqual({ text: '1- 1000 x 500 x 15mm', unitFactor: null });
    expect(stripMeasureUnits('MDF 15mm x 2750')).toEqual({ text: 'MDF 15mm x 2750', unitFactor: null });
    expect(stripMeasureUnits('2 = 100x50')).toEqual({ text: '2 = 100x50', unitFactor: null });
  });
});

describe('normalizeThicknessUnitTypos', () => {
  it('"mlm" e "mmm" depois de um número viram "mm"', () => {
    expect(normalizeThicknessUnitTypos('Gianduia trama 18 mlm')).toBe('Gianduia trama 18mm');
    expect(normalizeThicknessUnitTypos('MDF 15mmm')).toBe('MDF 15mm');
  });

  it('não mexe em "mm" certo nem em palavra que só contém "mlm"', () => {
    expect(normalizeThicknessUnitTypos('MDF 15mm')).toBe('MDF 15mm');
    expect(normalizeThicknessUnitTypos('amlmo')).toBe('amlmo');
  });
});

describe('normalizeMeterNotation', () => {
  it('2.18,5 e 1.50.5 (metros com um ponto de sobra) viram 2,185 e 1,505', () => {
    expect(normalizeMeterNotation('02 pç- 2.18,5 X 45')).toBe('02 pç- 2,185 X 45');
    expect(normalizeMeterNotation('01 pç- 46.4 x 2.18.5 fitar')).toBe('01 pç- 46.4 x 2,185 fitar');
    expect(normalizeMeterNotation('01 pç- 1.50.5 x 1,71')).toBe('01 pç- 1,505 x 1,71');
  });

  it('não mexe em medidas normais', () => {
    for (const text of ['77.1 x 9.7', '8 x 2.20', '2,10', '1.200', '2.18', '12.50.5', '2450 x 44.3']) {
      expect(normalizeMeterNotation(text)).toBe(text);
    }
  });
});

describe('normalizeDiagramBlocks — "N peças / medidas com (A) e (L) / material / fita"', () => {
  const block = [
    '2 peças',
    '66 cm (A) x 31 cm (L)',
    'MDF branco 15 mm',
    'Fitar 1 lado de 66 cm e 1 lado de 31 cm em cada peça',
  ].join('\n');

  it('vira o material e uma linha de peça com a fita pela medida', () => {
    expect(normalizeDiagramBlocks(block)).toBe(['MDF branco 15 mm', '2=66cm x 31cm Fitar 1 lado de 66 cm e 1 lado de 31 cm'].join('\n'));
  });

  it('(L) primeiro: a largura vem antes e o comprimento é a medida (A)', () => {
    expect(normalizeDiagramBlocks('1 peça (fundo)\n50 cm (L) x 66 cm (A)')).toBe('1=66cm x 50cm fundo');
  });

  it('(C) também é o comprimento, e o OCR "em" no lugar de "cm" é lido como cm', () => {
    expect(normalizeDiagramBlocks('3 peças\n47 em (C) x 31 em (L)')).toBe('3=47cm x 31cm');
  });

  it('"apenas" e "em cada peça" saem da frase de fita', () => {
    expect(normalizeDiagramBlocks('3 peças\n47 cm (A) x 31 cm (L)\nFitar apenas 1 lado de 47 cm em cada peça')).toBe(
      '3=47cm x 31cm Fitar 1 lado de 47 cm',
    );
  });

  it('vários blocos separados por linha em branco continuam separados', () => {
    const text = [block, '', '3 peças', '47 cm (A) x 31 cm (L)'].join('\n');

    expect(normalizeDiagramBlocks(text).split('\n')).toEqual([
      'MDF branco 15 mm',
      '2=66cm x 31cm Fitar 1 lado de 66 cm e 1 lado de 31 cm',
      '',
      '3=47cm x 31cm',
    ]);
  });

  it('não mexe em texto que não é desse formato', () => {
    const text = ['2 peças', '66 x 31', 'MDF branco 15mm', '2=100x50', '66 cm (A) x 31 cm (A)'].join('\n');

    expect(normalizeDiagramBlocks(text)).toBe(text);
  });
});

describe('normalizeDiagramBlocks — a frase de fita só leva as partes "N lado(s) de <medida>"', () => {
  it('lixo do OCR depois da frase não vira Função', () => {
    const text = '2 peças\n40 cm (A) x 31 cm (L)\nMDF branco 15 mm\nFitar 1 lado de 40 cm 1 lado de 31 cm em cada peça EM se';

    expect(normalizeDiagramBlocks(text)).toBe(['MDF branco 15 mm', '2=40cm x 31cm Fitar 1 lado de 40 cm e 1 lado de 31 cm'].join('\n'));
  });
});

describe('normalizeCardSummary — cartões "(N un.)" + "Resumo do corte"', () => {
  const text = [
    '(2 un.)',
    'MDF branco 15 mm',
    'Fitar 1 lado de 66 cm',
    '',
    '(3 un.)',
    'MDF branco 15 mm',
    'Fitar 1 lado de 47 cm',
    '',
    '(1 un.)',
    'MDF branco 3 mm ou 6 mm (fundo)',
    '',
    'Resumo do corte:',
    '* 2 peças de 66x 51 cm: fitar 1 lado de 66 cm (lado da altura).',
    '',
    '3 peças de 47 x 51 cm: fitar 1 lado de 47 cm (lado da altura).',
    '1 peça de fundo: 66 x 50 cm, sem fita.',
  ].join('\n');

  it('o material do k-ésimo cartão vai na frente da k-ésima linha do resumo', () => {
    expect(normalizeCardSummary(text).split('\n')).toEqual([
      'MDF branco 15 mm',
      '2 peças de 66x 51 cm: fitar 1 lado de 66 cm.',
      'MDF branco 15 mm',
      '3 peças de 47 x 51 cm: fitar 1 lado de 47 cm.',
      'MDF branco 3 mm ou 6 mm (fundo)',
      '1 peça de fundo: 66 x 50 cm, sem fita.',
    ]);
  });

  it('se a conta de cartões e de linhas do resumo não fecha, não mexe em nada', () => {
    const uneven = text.replace('(1 un.)\nMDF branco 3 mm ou 6 mm (fundo)\n', '');

    expect(normalizeCardSummary(uneven)).toBe(uneven);
  });

  it('sem "Resumo", ou sem cartões, devolve o texto como está', () => {
    expect(normalizeCardSummary('(2 un.)\nMDF branco 15 mm')).toBe('(2 un.)\nMDF branco 15 mm');
    expect(normalizeCardSummary('Resumo do corte:\n2 peças de 66 x 51 cm')).toBe('Resumo do corte:\n2 peças de 66 x 51 cm');
  });
});

describe('normalizeMaterialIntro — material escrito à mão em duas linhas', () => {
  it('tira o "Vê orçamento" da frente do nome do material', () => {
    expect(normalizeMaterialIntro('Vê orçamento branco trama ')).toBe('branco trama');
    expect(normalizeMaterialIntro('ver pedido de cinza jazz')).toBe('cinza jazz');
    expect(normalizeMaterialIntro('Veja o orçamento para freijó trend')).toBe('freijó trend');
  });

  it('"15 mm fitada" vira a espessura e a frase de fita, em linhas separadas', () => {
    expect(normalizeMaterialIntro('15 mm fitada')).toBe('15mm\nfitada');
    expect(normalizeMaterialIntro('Obs peças 18mm todas fitadas ')).toBe('18mm\ntodas fitadas');
    expect(normalizeMaterialIntro('peças de 6 mm tudo fitado.')).toBe('6mm\ntudo fitado');
  });

  it('não mexe em linhas que não são desse formato', () => {
    const text = ['Boa tarde Taciana...', '04 peças 2500×450', 'MDF branco 15 mm', '15 mm', 'Vê orçamento 15 mm fitada'].join('\n');

    expect(normalizeMaterialIntro(text)).toBe(text);
  });
});

describe('normalizeStrayTimes — "x" sobrando antes do "="', () => {
  it('"398×340x=2" vira "398×340=2"', () => {
    expect(normalizeStrayTimes('398×340x=2')).toBe('398×340=2');
    expect(normalizeStrayTimes('398 x 340 x = 2')).toBe('398×340=2');
  });

  it('não mexe nas linhas normais', () => {
    for (const text of ['50×1400=65', '340x796=4', '2=47/47', '1 = 100x50']) {
      expect(normalizeStrayTimes(text)).toBe(text);
    }
  });
});

describe('normalizeSpacedGridTable', () => {
  const TO_TSV = 'Comprimento\tLargura\tQuantidade';

  it('vira tabela com tabulação a grade de print de tela, na ordem do cabeçalho e sem o número de ordem', () => {
    const text = '# Compr. X Largura Quant. Nome\n1 1880 X 880 5\n2 944 X 1380 8\n3 995 XxX 1580 2';
    expect(normalizeSpacedGridTable(text)).toBe(
      [TO_TSV, '1880\t880\t5', '944\t1380\t8', '995\t1580\t2'].join('\n'),
    );
  });

  it('segue a ordem das colunas do cabeçalho (quantidade primeiro) e aceita linhas sem número de ordem', () => {
    expect(normalizeSpacedGridTable('Qtd Comprimento Largura\n2 1700 970\n4 900 100')).toBe(
      ['Quantidade\tComprimento\tLargura', '2\t1700\t970', '4\t900\t100'].join('\n'),
    );
  });

  it('tira o sinal que o OCR cola no número de ordem ("1º", "2º;")', () => {
    expect(normalizeSpacedGridTable('Compr. Largura Quant.\n1º 1880 x 880 5\n2º; 944 X 1380 8')).toBe(
      [TO_TSV, '1880\t880\t5', '944\t1380\t8'].join('\n'),
    );
  });

  it('quantidade mal lida ("o" no lugar do 5) vira 0, para a linha ir à conferência com as medidas', () => {
    const text = 'Compr. Largura Quant.\n1 1880 X 880 o\n2 944 X 1380 8\n3 995 X 1580 2';
    expect(normalizeSpacedGridTable(text)).toBe([TO_TSV, '1880\t880\t0', '944\t1380\t8', '995\t1580\t2'].join('\n'));
  });

  it('medida mal lida não vira tabela: a linha segue como veio', () => {
    const text = 'Compr. Largura Quant.\n1 1880 X 8s0 5\n2 944 X 1380 8';
    expect(normalizeSpacedGridTable(text)).toBe([TO_TSV, '1 1880 X 8s0 5', '944\t1380\t8'].join('\n'));
  });

  it('não mexe em texto comum, em tabela que já tem tabulação nem em cabeçalho sem linhas de números', () => {
    for (const text of [
      '2 pç 800 x 400',
      'Comprimento\tLargura\tQuantidade\n1700\t970\t2',
      '| Compr. | Largura |\n| 1700 | 970 |',
      'Compr. Largura Quant.\nMdf branco 15mm',
      'Comprimento da gaveta 800',
    ]) {
      expect(normalizeSpacedGridTable(text)).toBe(text);
    }
  });
});
