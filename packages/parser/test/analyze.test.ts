import { describe, expect, it } from 'vitest';
import { analyzeText } from '../src/analyze.js';
import { extractAboveDeclaration } from '../src/header.js';
import { ASSUMED_NO_FITA_NOTE, convertPieceToMm } from '../src/finalize.js';
import {
  HEADER_THEN_PIECES,
  MATERIAL_DECLARED_AFTER_PIECES,
  TYPO_LINE,
  UNPARSEABLE_LINE,
  MULTI_PIECE_ALL_VALID,
  MULTI_PIECE_NOT_ALL_VALID,
  DIMENSION_FIRST_LIST,
  PC_ASTERISK_LIST,
  REALISTIC_MESSAGE,
  NAVAL_BR_FITA_CODES,
  CINZA_JAZZ_SHORTHAND_FITA,
  ASTERISK_MULTI_HEADER_MESSAGE,
  SPELLED_OUT_QUANTITY_MESSAGE,
  MARKDOWN_TABLE_LIST,
  MARKDOWN_TABLE_LIST_WITH_UNIT_HEADER,
  MARKDOWN_TABLE_LIST_WITH_FITA_COLUMNS,
  TSV_TABLE_LIST,
  PDF_TABLE_WITH_OBSERVACAO,
  PDF_TABLE_WITH_COMBINED_DIMENSAO,
  MULTIPLICATION_SIGN_MESSAGE,
  TSV_TABLE_WITH_REPEATED_HEADER,
  DIMENSION_FIRST_PARENS_MESSAGE,
  QUANTITY_PARENS_FIRST_MESSAGE,
  PECAS_DASH_WITH_FITA_SECTION_MESSAGE,
  DIMENSION_FIRST_EQUALS_MESSAGE,
  WHATSAPP_EXPORT_SPLIT_LINES_MESSAGE,
  WHATSAPP_EXPORT_IRREGULAR_MESSAGE,
  WHATSAPP_EXPORT_SHUFFLED_MESSAGE,
  PECAS_COM_SINAIS_FITA_MESSAGE,
  BEIGE_HANDWRITTEN_MESSAGE,
  BEIGE_DECIMALS_ARE_CM_MESSAGE,
  MDF_POR_LINHA_COM_FERRAGEM_MESSAGE,
  NAVAL_COMPR_LARG_ESPESSURA_MESSAGE,
  PECAS_ACIMA_MATERIAL_POR_BLOCO_MESSAGE,
  CORTAR_DOIS_PONTOS_MESSAGE,
  MEDIDA_X_MEDIDA_TRACO_QTD_MESSAGE,
  QTD_NA_FRENTE_IRREGULAR_MESSAGE,
} from './fixtures/sample-messages.js';

function makeNextId() {
  let id = 0;
  return () => String(++id);
}

describe('analyzeText — material header propagates to pieces', () => {
  it('propagates material, fitamento and thickness from a header line to every following piece', () => {
    const result = analyzeText(HEADER_THEN_PIECES, makeNextId());

    expect(result.materialMentioned).toBe(true);
    expect(result.pieces).toHaveLength(2);
    for (const piece of result.pieces) {
      expect(piece.material).toBe('MDF titânio 15mm');
      expect(piece.thicknessMm).toBe(15);
      expect(piece.fitaType).toBe('maior-um');
      expect(piece.complemento).toBe('Quarto casal');
    }
    // 47/47 is square, so largura is not strictly greater: falls to the compr side (c1).
    expect(result.pieces[0]!.fita).toEqual({ c1: true, c2: false, l1: false, l2: false });
    // 50/60: largura (60) > comprimento (50) -> fita goes on l1.
    expect(result.pieces[1]!.fita).toEqual({ c1: false, c2: false, l1: true, l2: false });
  });
});

describe('analyzeText — retroactive backfill', () => {
  it('backfills material declared after pieces onto pieces read earlier', () => {
    const result = analyzeText(MATERIAL_DECLARED_AFTER_PIECES, makeNextId());

    expect(result.materialMentioned).toBe(true);
    expect(result.pieces).toHaveLength(2);
    // A espessura declarada junto com o material, depois das peças ("MDF
    // branco de 15mm"), também vale para as peças já lidas: antes ela se
    // perdia (o motor legado só preenchia o material) e a peça ficava sem
    // espessura, com o material sem o "Nmm".
    expect(result.pieces[0]!.material).toBe('MDF branco 15mm');
    expect(result.pieces[0]!.thicknessMm).toBe(15);
    expect(result.pieces[1]!.material).toBe('MDF branco 15mm');
    expect(result.pieces[1]!.thicknessMm).toBe(15);
  });
});

describe('analyzeText — typo recovery suggestion', () => {
  it('discards a piece-like line with a typo and suggests the normalized correction', () => {
    const result = analyzeText(TYPO_LINE, makeNextId());

    expect(result.pieces).toHaveLength(0);
    expect(result.discarded).toHaveLength(1);
    expect(result.discarded[0]!.text).toBe(TYPO_LINE);
    expect(result.discarded[0]!.suggested).toBe('2=50/32.2');
  });
});

describe('analyzeText — unparseable, non-piece-like line', () => {
  it('silently drops a line that is neither a piece nor a recognized header', () => {
    const result = analyzeText(UNPARSEABLE_LINE, makeNextId());

    expect(result.pieces).toHaveLength(0);
    expect(result.discarded).toHaveLength(0);
  });
});

describe('analyzeText — multi-segment lines', () => {
  it('splits a comma-separated line into multiple pieces when ALL segments are valid', () => {
    const result = analyzeText(MULTI_PIECE_ALL_VALID, makeNextId());

    expect(result.discarded).toHaveLength(0);
    expect(result.pieces).toHaveLength(2);
    expect(result.pieces[0]).toMatchObject({ qtd: 2, compr: 47, larg: 47 });
    expect(result.pieces[1]).toMatchObject({ qtd: 3, compr: 50, larg: 60 });
  });

  it('discards the whole line when NOT all segments are valid', () => {
    const result = analyzeText(MULTI_PIECE_NOT_ALL_VALID, makeNextId());

    expect(result.pieces).toHaveLength(0);
    expect(result.discarded).toHaveLength(1);
    expect(result.discarded[0]!.text).toBe(MULTI_PIECE_NOT_ALL_VALID);
  });
});

describe('analyzeText — "comprimento x largura: quantidade" format (real user list)', () => {
  it('reads quantity from after the colon instead of defaulting every line to 1', () => {
    const result = analyzeText(DIMENSION_FIRST_LIST, makeNextId());

    expect(result.discarded).toHaveLength(0);
    expect(result.pieces).toHaveLength(13);
    expect(result.pieces.map((p) => ({ qtd: p.qtd, compr: p.compr, larg: p.larg }))).toEqual([
      { qtd: 2, compr: 760, larg: 395 },
      { qtd: 2, compr: 245, larg: 453 },
      { qtd: 1, compr: 975, larg: 375 },
      { qtd: 1, compr: 210, larg: 356 },
      { qtd: 1, compr: 502, larg: 356 },
      { qtd: 1, compr: 800, larg: 271 },
      { qtd: 1, compr: 800, larg: 265 },
      { qtd: 4, compr: 690, larg: 400 },
      { qtd: 1, compr: 765, larg: 350 },
      { qtd: 1, compr: 185, larg: 690 },
      { qtd: 2, compr: 496, larg: 690 },
      { qtd: 1, compr: 465, larg: 650 }, // "465x650: peça" — sem número, quantidade implícita 1.
      { qtd: 2, compr: 765, larg: 585 }, // "2 pecas" sem cedilha.
    ]);
    // Nenhuma peça carrega o texto ": N peças" sobrando no campo função.
    for (const piece of result.pieces) {
      expect(piece.funcao).toBe('');
    }
  });
});

describe('analyzeText — tabela em formato Markdown (real user list)', () => {
  it('lê Quantidade/Comprimento/Largura pelo cabeçalho e usa a coluna "Peça" como Função', () => {
    const result = analyzeText(MARKDOWN_TABLE_LIST, makeNextId());

    expect(result.discarded).toHaveLength(0);
    expect(result.pieces).toHaveLength(21);
    expect(result.pieces[0]).toMatchObject({ qtd: 4, compr: 1700, larg: 100, funcao: 'Pilares verticais' });
    expect(result.pieces[1]).toMatchObject({ qtd: 4, compr: 1900, larg: 200, funcao: 'Laterais das camas' });
    expect(result.pieces.at(-1)).toMatchObject({ qtd: 1, compr: 1900, larg: 850, funcao: 'Fundo/base do bicama' });
    // Nenhum material foi declarado na mensagem - fica pendente do modal.
    expect(result.materialMentioned).toBe(false);
    for (const piece of result.pieces) {
      expect(piece.material).toBe('');
    }
  });

  it('reconhece o cabeçalho mesmo com unidade entre parênteses ("Comprimento (mm)")', () => {
    const result = analyzeText(MARKDOWN_TABLE_LIST_WITH_UNIT_HEADER, makeNextId());

    expect(result.discarded).toHaveLength(0);
    expect(result.pieces).toHaveLength(3);
    expect(result.pieces.map((p) => ({ qtd: p.qtd, compr: p.compr, larg: p.larg, funcao: p.funcao }))).toEqual([
      { qtd: 2, compr: 1700, larg: 970, funcao: 'Laterais estruturais' },
      { qtd: 2, compr: 1990, larg: 250, funcao: 'Frente/fundo da cama superior' },
      { qtd: 1, compr: 1990, larg: 900, funcao: 'Base do bicama' },
    ]);
  });

  it('lê "Quant." (com ponto) e as colunas Fita C1/C2/L1/L2 (✓/-) como a fita explícita de cada linha', () => {
    const result = analyzeText(MARKDOWN_TABLE_LIST_WITH_FITA_COLUMNS, makeNextId());

    expect(result.discarded).toHaveLength(0);
    expect(result.pieces).toHaveLength(3);
    expect(result.pieces.map((p) => ({ qtd: p.qtd, fita: p.fita }))).toEqual([
      { qtd: 2, fita: { c1: true, c2: true, l1: true, l2: true } },
      { qtd: 4, fita: { c1: false, c2: false, l1: false, l2: false } },
      { qtd: 2, fita: { c1: true, c2: true, l1: false, l2: false } },
    ]);
  });
});

describe('analyzeText — lista de peças do orçamento do CorteCloud (PDF lido pela imagem)', () => {
  const BUDGET_TABLE = [
    'Função\tQuantidade\tComprimento\tLargura\tMaterial\tFita C1\tFita C2\tFita L1\tFita L2',
    'Frente gaveta\t4\t97.5\t792.0\tMdf 15 Mm Cumaru 2f Arauco\t\t\t✓\t✓',
    'Fundo\t2\t1485.0\t785.0\tMdf 3 Mm Branco Texturizado 1f Multimarcas\t\t\t\t',
    'Porta direita\t2\t1494.0\t395.5\tMdf 15 Mm Cumaru 2f Arauco\t✓\t✓\t✓\t✓',
  ].join('\n');

  it('lê quantidade, medidas com uma casa decimal, material e a fita de cada lado', () => {
    const result = analyzeText(BUDGET_TABLE, makeNextId());

    expect(result.discarded).toHaveLength(0);
    expect(result.pieces).toHaveLength(3);
    expect(result.pieces.map((p) => ({ funcao: p.funcao, qtd: p.qtd, compr: p.compr, larg: p.larg, fita: p.fita }))).toEqual([
      { funcao: 'Frente gaveta', qtd: 4, compr: 97.5, larg: 792, fita: { c1: false, c2: false, l1: true, l2: true } },
      { funcao: 'Fundo', qtd: 2, compr: 1485, larg: 785, fita: { c1: false, c2: false, l1: false, l2: false } },
      { funcao: 'Porta direita', qtd: 2, compr: 1494, larg: 395.5, fita: { c1: true, c2: true, l1: true, l2: true } },
    ]);
    expect(result.pieces.map((p) => p.thicknessMm)).toEqual([15, 3, 15]);
  });
});

describe('analyzeText — print de tela de tabela com colunas # / Compr. / X / Largura / Quant. (real user image)', () => {
  it('lê o texto do OCR do print: o cabeçalho dá a ordem e o X entre as medidas é ignorado', () => {
    const ocr = 'É Compr. Largura Quant. t? Nome\n1 1880 XxX 880 5\n2 944 X 1380 8\n3 995 XxX 1580 2\n';
    const result = analyzeText(ocr, makeNextId());

    expect(result.discarded).toHaveLength(0);
    expect(result.pieces.map((p) => ({ qtd: p.qtd, compr: p.compr, larg: p.larg }))).toEqual([
      { qtd: 5, compr: 1880, larg: 880 },
      { qtd: 8, compr: 944, larg: 1380 },
      { qtd: 2, compr: 995, larg: 1580 },
    ]);
  });

  it('quantidade lida errado vai para a conferência com as medidas e as outras linhas seguem', () => {
    const ocr = 'Compr. Largura Quant.\n1 1880 X 880 o\n2 944 X 1380 8\n3 995 X 1580 2';
    const result = analyzeText(ocr, makeNextId());

    expect(result.pieces.map((p) => ({ qtd: p.qtd, compr: p.compr, larg: p.larg }))).toEqual([
      { qtd: 8, compr: 944, larg: 1380 },
      { qtd: 2, compr: 995, larg: 1580 },
    ]);
    expect(result.discarded).toHaveLength(1);
  });
});

describe('analyzeText — tabela colada de planilha (TSV, delimitada por tabulação, real user list)', () => {
  it('lê Quantidade/Comprimento/Largura/Função/Fita/Material pelo cabeçalho, sem linha separadora', () => {
    const result = analyzeText(TSV_TABLE_LIST, makeNextId());

    expect(result.discarded).toHaveLength(0);
    expect(result.pieces).toHaveLength(3);
    expect(
      result.pieces.map((p) => ({ qtd: p.qtd, compr: p.compr, larg: p.larg, funcao: p.funcao, material: p.material, fita: p.fita })),
    ).toEqual([
      { qtd: 2, compr: 1700, larg: 970, funcao: 'LAT', material: 'MDF 25mm', fita: { c1: true, c2: true, l1: true, l2: true } },
      { qtd: 4, compr: 900, larg: 100, funcao: 'TRAV', material: 'MDF 25mm', fita: { c1: false, c2: false, l1: false, l2: false } },
      { qtd: 2, compr: 860, larg: 120, funcao: 'LAT', material: 'MDF 25mm', fita: { c1: true, c2: true, l1: false, l2: false } },
    ]);
    // Material vem da própria linha da tabela (coluna Material), não de um
    // cabeçalho de bloco — mas como TODAS as peças já têm material de
    // verdade, não há motivo pra perguntar (ver comentário em analyze.ts
    // sobre materialMentioned recalculado no fim de analyzeText).
    expect(result.materialMentioned).toBe(true);
  });
});

describe('analyzeText — tabela extraída de PDF via OCR, com "Observação" (real user data)', () => {
  it('lê Largura/Altura (Altura = comprimento) e usa Observação como Complemento', () => {
    const result = analyzeText(PDF_TABLE_WITH_OBSERVACAO, makeNextId());

    expect(result.discarded).toHaveLength(0);
    expect(result.pieces).toHaveLength(3);
    expect(
      result.pieces.map((p) => ({ qtd: p.qtd, compr: p.compr, larg: p.larg, funcao: p.funcao, complemento: p.complemento })),
    ).toEqual([
      { qtd: 1, compr: 302, larg: 1452, funcao: 'Painel @B14 @T14 @L14 @R14', complemento: 'SALA' },
      { qtd: 1, compr: 302, larg: 223.5, funcao: 'Lateral Esquerda @B14 @T14 @L14 @R14', complemento: 'SALA' },
      { qtd: 1, compr: 301, larg: 207, funcao: 'Divisoria @B14 @R14', complemento: 'SALA' },
    ]);
  });
});

describe('analyzeText — tabela extraída de PDF via OCR, sem quantidade e com Dimensão combinada (real user data)', () => {
  it('lê "compr x larg x espessura" de uma célula só e assume 1 peça por linha (sem coluna de quantidade)', () => {
    const result = analyzeText(PDF_TABLE_WITH_COMBINED_DIMENSAO, makeNextId());

    expect(result.discarded).toHaveLength(0);
    expect(result.pieces).toHaveLength(3);
    expect(
      result.pieces.map((p) => ({ qtd: p.qtd, compr: p.compr, larg: p.larg, thicknessMm: p.thicknessMm, funcao: p.funcao })),
    ).toEqual([
      { qtd: 1, compr: 250, larg: 435, thicknessMm: 15, funcao: 'Base 15' },
      { qtd: 1, compr: 250, larg: 435, thicknessMm: 15, funcao: 'Prateleira Linear (Fixa)' },
      { qtd: 1, compr: 1700, larg: 70, thicknessMm: 15, funcao: 'Base 15' },
    ]);
  });
});

describe('analyzeText — "quantidade+pc+comprimento*largura" format, tudo numa linha (real user list)', () => {
  it('expande a lista inteira e propaga o material/espessura do cabeçalho na mesma linha', () => {
    const result = analyzeText(PC_ASTERISK_LIST, makeNextId());

    // 24 peças na lista, 1 malformada ("8pc+13+43", separador errado) -> 23 reconhecidas.
    expect(result.pieces).toHaveLength(23);
    expect(result.materialMentioned).toBe(true);
    for (const piece of result.pieces) {
      expect(piece.material).toBe('MDF naval 18mm');
    }

    expect(result.pieces[0]).toMatchObject({ qtd: 1, compr: 96, larg: 65 });
    expect(result.pieces[1]).toMatchObject({ qtd: 1, compr: 192, larg: 65 });
    expect(result.pieces[2]).toMatchObject({ qtd: 4, compr: 69.5, larg: 65 });
    // Última peça da lista, depois da malformada — confirma que o resto
    // continua sendo processado normalmente após o item descartado.
    expect(result.pieces[22]).toMatchObject({ qtd: 1, compr: 53, larg: 57 });

    // A peça sem o comprimento vai para a conferência, não quebra o resto.
    expect(result.discarded).toHaveLength(1);
    expect(result.discarded[0]!.text).toContain('13+43');
  });
});

describe('analyzeText — full realistic message', () => {
  it('interprets material, complemento, funcao and separator/label lines together', () => {
    const result = analyzeText(REALISTIC_MESSAGE, makeNextId());

    expect(result.materialMentioned).toBe(true);
    expect(result.pieces).toHaveLength(2);
    for (const piece of result.pieces) {
      expect(piece.material).toBe('MDF branco 15mm');
      expect(piece.complemento).toBe('Cozinha');
      expect(piece.funcao).toBe('Gaveta');
      expect(piece.fita).toEqual({ c1: true, c2: true, l1: true, l2: true });
    }
    // The separator line and the "Ferragens" label both go to conferência.
    expect(result.discarded).toHaveLength(2);
    expect(result.discarded.map((d) => d.text)).toEqual(['----------x-------------', 'Ferragens']);
  });
});

describe('analyzeText — "quantidade X compr X larg" com códigos de fita por peça (real user list)', () => {
  it('reconhece o cabeçalho sem "MDF", as 12 peças e nenhuma vai para conferência', () => {
    const result = analyzeText(NAVAL_BR_FITA_CODES, makeNextId());

    expect(result.discarded).toHaveLength(0);
    expect(result.materialMentioned).toBe(true);
    expect(result.pieces).toHaveLength(12);
    for (const piece of result.pieces) {
      expect(piece.material).toBe('NAVAL BR 15mm');
      // O "X" repetido entre quantidade e comprimento não deve sobrar como função.
      expect(piece.funcao).toBe('');
    }
  });

  it('"1M" e "1m" na mesma linha combinam fita no lado maior e no menor', () => {
    const result = analyzeText(NAVAL_BR_FITA_CODES, makeNextId());
    const piece = result.pieces[0]!; // 3 X 0,80 X 0,505  1M  1m
    expect(piece).toMatchObject({ qtd: 3, compr: 0.8, larg: 0.505 });
    // comprimento (0,80) > largura (0,505) -> par maior é C.
    expect(piece.fita).toEqual({ c1: true, c2: false, l1: true, l2: false });
  });

  it('"1M" sozinho marca só o lado maior', () => {
    const result = analyzeText(NAVAL_BR_FITA_CODES, makeNextId());
    const piece = result.pieces[1]!; // 1 X 1,46 X 0,505  1M
    expect(piece.fita).toEqual({ c1: true, c2: false, l1: false, l2: false });
  });

  it('"3L" fica pendente (ambíguo) em vez de decidir uma fita sozinho', () => {
    const result = analyzeText(NAVAL_BR_FITA_CODES, makeNextId());
    const threeLadosPieces = result.pieces.filter((p) => p.pendingThreeLados);
    // 5 linhas usam "3L" no fixture.
    expect(threeLadosPieces).toHaveLength(5);
    for (const piece of threeLadosPieces) {
      expect(piece.fita).toEqual({ c1: false, c2: false, l1: false, l2: false });
    }
  });
});

describe('analyzeText — cabeçalho genérico sem "MDF" e fitamento em abreviação curta (real user list)', () => {
  it('lê a cor/espessura do cabeçalho mesmo sem "MDF" nem palavra de quantidade', () => {
    const result = analyzeText(CINZA_JAZZ_SHORTHAND_FITA, makeNextId());

    expect(result.discarded).toHaveLength(0);
    expect(result.materialMentioned).toBe(true);
    expect(result.pieces).toHaveLength(10);
    for (const piece of result.pieces) {
      expect(piece.material).toBe('cinza jazz 18mm');
      // O "1-"/"2-" da quantidade não deve sobrar como função.
      expect(piece.funcao).toBe('');
    }
  });

  it('"sem" sozinho (sem a palavra "fita") é entendido como none-explicit, não como função', () => {
    const result = analyzeText(CINZA_JAZZ_SHORTHAND_FITA, makeNextId());
    const piece = result.pieces[0]!; // 1-137x137 sem
    expect(piece.funcao).toBe('');
    expect(piece.fita).toEqual({ c1: false, c2: false, l1: false, l2: false });
  });

  it('"1 menor"/"2 menor" e "1 maior"/"2 maior" (sem a palavra "lado") aplicam a fita certa, não a função', () => {
    const result = analyzeText(CINZA_JAZZ_SHORTHAND_FITA, makeNextId());

    // 2-73x90 1 menor -> comprimento (73) é o lado menor -> C1.
    expect(result.pieces[1]).toMatchObject({ funcao: '', fita: { c1: true, c2: false, l1: false, l2: false } });
    // 2-73x78 2 menor -> comprimento (73) é o lado menor -> C1+C2.
    expect(result.pieces[3]).toMatchObject({ funcao: '', fita: { c1: true, c2: true, l1: false, l2: false } });
    // 1- 73x90 2 menor -> mesma peça de novo, mesma regra.
    expect(result.pieces[7]).toMatchObject({ funcao: '', fita: { c1: true, c2: true, l1: false, l2: false } });
  });

  it('"4 lados" continua funcionando (fita nos 4 lados)', () => {
    const result = analyzeText(CINZA_JAZZ_SHORTHAND_FITA, makeNextId());
    expect(result.pieces[2]!.fita).toEqual({ c1: true, c2: true, l1: true, l2: true }); // 1-168x78 4 lados
    expect(result.pieces[8]!.fita).toEqual({ c1: true, c2: true, l1: true, l2: true }); // 6- 72,5x42,8 4 lados
  });

  it('tolera o "." sobrando entre a medida e a fita ("73x1,20. 2 menor")', () => {
    const result = analyzeText(CINZA_JAZZ_SHORTHAND_FITA, makeNextId());
    const piece = result.pieces[5]!; // 2-73x1,20. 2 menor
    expect(piece.funcao).toBe('');
    // largura (1,20) é o lado menor aqui -> L1+L2.
    expect(piece.fita).toEqual({ c1: false, c2: false, l1: true, l2: true });
  });

  it('linhas sem nenhuma anotação de fita ficam sem fita (default), sem quebrar nada', () => {
    const result = analyzeText(CINZA_JAZZ_SHORTHAND_FITA, makeNextId());
    expect(result.pieces[6]!.fita).toEqual({ c1: false, c2: false, l1: false, l2: false }); // 1- 196,3x20
    expect(result.pieces[9]!.fita).toEqual({ c1: false, c2: false, l1: false, l2: false }); // 4- 46,3x72,5
  });
});

describe('analyzeText — separador "*" e três estilos de cabeçalho de material na mesma mensagem (real user list)', () => {
  it('reconhece as 22 peças (nenhuma vai para conferência, só a seção "Ferragens")', () => {
    const result = analyzeText(ASTERISK_MULTI_HEADER_MESSAGE, makeNextId());

    expect(result.pieces).toHaveLength(22);
    expect(result.materialMentioned).toBe(true);
    // As linhas de ferragem (sem duas medidas reconhecíveis) somem em
    // silêncio hoje — só o rótulo "Ferragens" em si vai pra conferência.
    expect(result.discarded.map((d) => d.text)).toEqual(['Ferragens']);
  });

  it('"Branco 18 comum" — cor + espessura sem "mm", com palavra de acabamento no final', () => {
    const result = analyzeText(ASTERISK_MULTI_HEADER_MESSAGE, makeNextId());
    for (const piece of result.pieces.slice(0, 9)) {
      expect(piece).toMatchObject({ material: 'Branco 18mm', funcao: '' });
    }
    expect(result.pieces[0]).toMatchObject({ qtd: 3, compr: 624, larg: 480 });
  });

  it('"2"850*515" — troca de propósito de "*" por aspas simples continua lendo certo', () => {
    const result = analyzeText(ASTERISK_MULTI_HEADER_MESSAGE, makeNextId());
    expect(result.pieces[4]).toMatchObject({ qtd: 2, compr: 850, larg: 515 });
  });

  it('"MDF branco 15mm comum" — espessura colada sem "de" na frente continua sendo lida', () => {
    const result = analyzeText(ASTERISK_MULTI_HEADER_MESSAGE, makeNextId());
    for (const piece of result.pieces.slice(9, 16)) {
      expect(piece).toMatchObject({ material: 'MDF branco comum 15mm', thicknessMm: 15 });
    }
  });

  it('"Freijó Trend" + "18mm" em duas linhas separadas vira um cabeçalho só', () => {
    const result = analyzeText(ASTERISK_MULTI_HEADER_MESSAGE, makeNextId());
    for (const piece of result.pieces.slice(16, 22)) {
      expect(piece).toMatchObject({ material: 'Freijó Trend 18mm', thicknessMm: 18 });
    }
  });
});

describe('analyzeText — quantidade por extenso, saudação colada e espessura declarada depois em "ml" (real user list)', () => {
  it('reconhece as 14 peças, todas sem material (nunca foi declarado nesta mensagem)', () => {
    const result = analyzeText(SPELLED_OUT_QUANTITY_MESSAGE, makeNextId());

    expect(result.pieces).toHaveLength(14);
    expect(result.discarded).toHaveLength(0);
    expect(result.materialMentioned).toBe(false);
  });

  it('"boa tarde duas lateral de 2050x550" — remove a saudação e lê "duas" como quantidade 2', () => {
    const result = analyzeText(SPELLED_OUT_QUANTITY_MESSAGE, makeNextId());
    expect(result.pieces[0]).toMatchObject({ qtd: 2, compr: 2050, larg: 550, funcao: 'lateral' });
  });

  it.each([
    [1, { qtd: 1, compr: 196.5, larg: 550, funcao: 'lateral' }], // uma de 196.5x550 lateral
    [7, { qtd: 5, compr: 530, larg: 500, funcao: '' }], // cinco de 530x500
    [8, { qtd: 5, compr: 57.5, larg: 500, funcao: '' }], // cinco 57.5x500 (sem "de")
    [11, { qtd: 4, compr: 450, larg: 13, funcao: '' }], // quatro de 450x13
  ])('lê a quantidade por extenso corretamente na peça %i', (index, expected) => {
    const result = analyzeText(SPELLED_OUT_QUANTITY_MESSAGE, makeNextId());
    expect(result.pieces[index]).toMatchObject(expected);
  });

  it('"esses são de 15 ml" retroage a espessura 15mm pra todas as 13 peças já lidas', () => {
    const result = analyzeText(SPELLED_OUT_QUANTITY_MESSAGE, makeNextId());
    for (const piece of result.pieces.slice(0, 13)) {
      expect(piece.thicknessMm).toBe(15);
    }
  });

  it('"uma de 1730x2000 fundo de 6ml" sobrescreve a espessura do bloco só nessa peça', () => {
    const result = analyzeText(SPELLED_OUT_QUANTITY_MESSAGE, makeNextId());
    const last = result.pieces[13]!;
    expect(last).toMatchObject({ qtd: 1, compr: 1730, larg: 2000, funcao: 'fundo', thicknessMm: 6 });
  });
});

describe('analyzeText — "×" (sinal de multiplicação de verdade) como separador de medidas (real user list)', () => {
  it('reconhece as 4 peças em vez de mandar tudo pra conferência', () => {
    const result = analyzeText(MULTIPLICATION_SIGN_MESSAGE, makeNextId());
    expect(result.pieces).toMatchObject([
      { qtd: 4, compr: 0.55, larg: 2.45 },
      { qtd: 2, compr: 0.55, larg: 1.47 },
      { qtd: 10, compr: 0.55, larg: 0.67 },
      { qtd: 2, compr: 0.71, larg: 2.4 },
    ]);
  });
});

describe('analyzeText — tabela TSV com o cabeçalho repetido no meio da mensagem (real PDF de várias páginas)', () => {
  it('reabre a tabela na segunda ocorrência do cabeçalho, em vez de perder as peças depois dela', () => {
    const result = analyzeText(TSV_TABLE_WITH_REPEATED_HEADER, makeNextId());

    expect(result.discarded).toEqual([]);
    expect(result.pieces).toMatchObject([
      { funcao: 'Lateral direita', qtd: 1, compr: 2200, larg: 550, material: 'Branco 15mm' },
      { funcao: 'Lateral esquerda', qtd: 1, compr: 2200, larg: 550, material: 'Branco 15mm' },
      { funcao: 'Prateleira', qtd: 4, compr: 950, larg: 300, material: 'Branco 15mm' },
      { funcao: 'Rodapé', qtd: 1, compr: 1385, larg: 80, material: 'Branco 15mm' },
    ]);
    expect(result.pieces[2]!.fita).toEqual({ c1: true, c2: true, l1: false, l2: false });
    // Caso real reportado: o sistema perguntava "não encontrei material"
    // mesmo com TODAS as peças já vindo com material da própria coluna da
    // tabela (Chapa) — materialMentioned só ficava true quando o material
    // vinha de um cabeçalho de texto livre (ex: "MDF ..."), nunca de
    // tabela. Corrigido: com toda peça já tendo material de verdade, não
    // há nada a perguntar.
    expect(result.materialMentioned).toBe(true);
  });

  it('materialMentioned continua false se SÓ ALGUMAS peças têm material (a pergunta ainda vale a pena)', () => {
    const mixedMaterialTable = [
      'Peça\tQtde\tChapa\tComprimento\tLargura',
      'Lateral\t1\tBranco 15mm\t2200.0\t550.0',
      'Rodapé\t1\t\t1385.0\t80.0',
    ].join('\n');

    const result = analyzeText(mixedMaterialTable, makeNextId());

    expect(result.pieces).toHaveLength(2);
    expect(result.materialMentioned).toBe(false);
  });
});

describe('analyzeText — fitaUnknown (nenhuma informação de fita em lugar nenhum da mensagem)', () => {
  it('marca fitaUnknown quando nada é dito sobre fita em toda a mensagem', () => {
    const result = analyzeText('MDF branco 15mm\n2=50/60\n3=70/80', makeNextId());

    expect(result.pieces).toHaveLength(2);
    expect(result.pieces[0]!.fitaUnknown).toBe(true);
    expect(result.pieces[1]!.fitaUnknown).toBe(true);
    // fitaType ainda cai pro default de sempre, e a fita final fica sem
    // nenhum lado marcado - fitaUnknown é só o sinal extra pra interface
    // saber que isso não foi uma decisão explícita do usuário.
    expect(result.pieces[0]!.fitaType).toBe('none-explicit');
    expect(result.pieces[0]!.fita).toEqual({ c1: false, c2: false, l1: false, l2: false });
  });

  it('NÃO marca fitaUnknown quando o usuário disse explicitamente "sem fita"', () => {
    const result = analyzeText('MDF branco 15mm\n2=50/60 sem fita', makeNextId());

    expect(result.pieces[0]!.fitaType).toBe('none-explicit');
    expect(result.pieces[0]!.fitaUnknown).toBeUndefined();
  });

  it('NÃO marca fitaUnknown quando um padrão de bloco resolve o fitamento ("fitado os 4 lados")', () => {
    const result = analyzeText('MDF branco 15mm fitado os 4 lados\n2=50/60', makeNextId());

    expect(result.pieces[0]!.fitaType).toBe('all');
    expect(result.pieces[0]!.fitaUnknown).toBeUndefined();
  });

  it('NÃO marca fitaUnknown quando a peça vem de uma tabela com fita explícita por lado (customFita)', () => {
    const result = analyzeText(TSV_TABLE_LIST, makeNextId());

    expect(result.pieces.every((p) => !p.fitaUnknown)).toBe(true);
  });
});

describe('analyzeText — "comprimento x largura (quantidade)" — parênteses em vez de dois-pontos (real user list)', () => {
  it('reconhece as 15 peças, com "x"/"×" e decimal com vírgula misturados, espaço antes do parêntese opcional', () => {
    const result = analyzeText(DIMENSION_FIRST_PARENS_MESSAGE, makeNextId());

    expect(result.discarded).toEqual([]);
    expect(result.pieces.map((p) => ({ qtd: p.qtd, compr: p.compr, larg: p.larg }))).toEqual([
      { qtd: 1, compr: 35, larg: 20 },
      { qtd: 2, compr: 13, larg: 45 },
      { qtd: 1, compr: 16, larg: 10 },
      { qtd: 5, compr: 73, larg: 3.5 },
      { qtd: 1, compr: 13, larg: 92.5 },
      { qtd: 2, compr: 12, larg: 19 },
      { qtd: 1, compr: 12, larg: 15 },
      { qtd: 1, compr: 9.5, larg: 15 },
      { qtd: 1, compr: 15, larg: 17 },
      { qtd: 2, compr: 19, larg: 21 },
      { qtd: 1, compr: 11, larg: 11 },
      { qtd: 2, compr: 11, larg: 19 },
      { qtd: 2, compr: 27, larg: 10 },
      { qtd: 2, compr: 19, larg: 10 },
      { qtd: 1, compr: 19, larg: 25 },
    ]);
  });
});

describe('analyzeText — "(quantidade)comprimentoxlargura" — parênteses no início, sem espaço (real user list)', () => {
  it('reconhece as 28 peças, com espessura e material retroativos declarados em dois blocos separados', () => {
    const result = analyzeText(QUANTITY_PARENS_FIRST_MESSAGE, makeNextId());

    expect(result.discarded).toEqual([]);
    expect(result.materialMentioned).toBe(true);
    expect(result.pieces).toHaveLength(28);

    // As 26 primeiras peças: espessura e material vêm de "Todas essas
    // pesas de 15mm. Branca ok" — retroativo, DEPOIS delas na mensagem.
    const first26 = result.pieces.slice(0, 26);
    for (const piece of first26) {
      expect(piece.thicknessMm).toBe(15);
      expect(piece.material).toBe('Branca 15mm');
    }
    expect(first26[0]).toMatchObject({ qtd: 1, compr: 120.8, larg: 7 });
    expect(first26[25]).toMatchObject({ qtd: 8, compr: 40, larg: 12 });

    // As 2 últimas: só a espessura muda ("Essas agora são de 6mm") — o
    // material continua "Branca", herdado do bloco anterior.
    const last2 = result.pieces.slice(26);
    for (const piece of last2) {
      expect(piece.thicknessMm).toBe(6);
      expect(piece.material).toBe('Branca 6mm');
    }
    expect(last2[0]).toMatchObject({ qtd: 1, compr: 126, larg: 76 });
    expect(last2[1]).toMatchObject({ qtd: 8, compr: 42, larg: 42 });
  });
});

describe('analyzeText — "N peças — C × L mm" + seção "Fita de borda:" por medida (real user list)', () => {
  const sides = (p: { fita: { c1: boolean; c2: boolean; l1: boolean; l2: boolean } }) =>
    [p.fita.c1, p.fita.c2, p.fita.l1, p.fita.l2].filter(Boolean).length;

  it('lê as 10 peças e NÃO cria peça nova a partir das linhas de fita', () => {
    const result = analyzeText(PECAS_DASH_WITH_FITA_SECTION_MESSAGE, makeNextId());

    expect(result.discarded).toEqual([]);
    expect(result.pieces.map((p) => `${p.qtd}x${p.compr}x${p.larg}`)).toEqual([
      '4x1200x700',
      '8x735x700',
      '4x1170x300',
      '8x500x260',
      '4x500x370',
      '4x370x260',
      '8x395x120',
      '16x450x100',
      '16x315x100',
      '8x450x345',
    ]);
  });

  it('"nos 4 lados" fita os 4 lados da peça de mesma medida', () => {
    const result = analyzeText(PECAS_DASH_WITH_FITA_SECTION_MESSAGE, makeNextId());
    expect(result.pieces[0]!.fita).toEqual({ c1: true, c2: true, l1: true, l2: true });
    expect(result.pieces[6]!.fita).toEqual({ c1: true, c2: true, l1: true, l2: true });
  });

  it('uma linha com duas medidas ("450 × 100 e 315 × 100") aplica a fita às duas peças', () => {
    const result = analyzeText(PECAS_DASH_WITH_FITA_SECTION_MESSAGE, makeNextId());
    expect(sides(result.pieces[7]!)).toBe(1);
    expect(sides(result.pieces[8]!)).toBe(1);
  });

  it('posições por nome: 1 borda = 1 lado maior; 3 bordas = 1 maior + 2 menores', () => {
    const result = analyzeText(PECAS_DASH_WITH_FITA_SECTION_MESSAGE, makeNextId());
    // 500 × 260 "borda frontal": comprimento (maior) com 1 lado.
    expect(result.pieces[3]!.fita).toEqual({ c1: true, c2: false, l1: false, l2: false });
    // 1170 × 300 "borda superior e laterais": 1 lado maior (C) + os 2 menores (L).
    expect(result.pieces[2]!.fita).toEqual({ c1: true, c2: false, l1: true, l2: true });
  });

  it('peças que não aparecem na seção de fita ficam sem fita, sem perguntar', () => {
    const result = analyzeText(PECAS_DASH_WITH_FITA_SECTION_MESSAGE, makeNextId());
    for (const index of [4, 5, 9]) {
      expect(result.pieces[index]!.fita).toEqual({ c1: false, c2: false, l1: false, l2: false });
      expect(result.pieces[index]!.fitaUnknown).toBeUndefined();
    }
  });

  it('linha de fita cujas medidas não existem na lista vai para a conferência', () => {
    const result = analyzeText(['2 peças — 100 × 50 mm', '999 × 888: nos 4 lados'].join('\n'), makeNextId());
    expect(result.pieces).toHaveLength(1);
    expect(result.discarded.map((d) => d.text)).toEqual(['999 × 888: nos 4 lados']);
  });

  it('a seção de fita pode vir ANTES das peças', () => {
    const result = analyzeText(['100 × 50: nos 4 lados', '2 peças — 100 × 50 mm'].join('\n'), makeNextId());
    expect(result.pieces).toHaveLength(1);
    expect(result.pieces[0]!.fita).toEqual({ c1: true, c2: true, l1: true, l2: true });
  });

  it('aceita a medida em ordem trocada (50 × 100 casa com a peça 100 × 50)', () => {
    const result = analyzeText(['2 peças — 100 × 50 mm', '50 × 100: nos 4 lados'].join('\n'), makeNextId());
    expect(result.discarded).toEqual([]);
    expect(result.pieces[0]!.fita).toEqual({ c1: true, c2: true, l1: true, l2: true });
  });
});

describe('analyzeText — "comprimento x largura=quantidade" (real user list)', () => {
  it('lê quantidade depois do "=", incluindo decimal (66.6x273=2), e aplica o material declarado no fim a todas', () => {
    const result = analyzeText(DIMENSION_FIRST_EQUALS_MESSAGE, makeNextId());

    expect(result.discarded).toEqual([]);
    expect(result.materialMentioned).toBe(true);
    expect(result.pieces.map((p) => ({ qtd: p.qtd, compr: p.compr, larg: p.larg, funcao: p.funcao }))).toEqual([
      { qtd: 8, compr: 240, larg: 35, funcao: '' },
      { qtd: 2, compr: 183, larg: 29.5, funcao: '' },
      { qtd: 1, compr: 273, larg: 40, funcao: '' },
      { qtd: 2, compr: 273, larg: 70.2, funcao: '' },
      { qtd: 6, compr: 183, larg: 35, funcao: '' },
      { qtd: 2, compr: 115, larg: 273, funcao: '' },
      { qtd: 2, compr: 66.6, larg: 273, funcao: '' },
      { qtd: 3, compr: 273, larg: 60, funcao: '' },
      { qtd: 2, compr: 273, larg: 65, funcao: '' },
    ]);
    for (const piece of result.pieces) expect(piece.material).toBe('Mdf beige naval');
  });
});

describe('analyzeText — conversa do WhatsApp copiada, quantidade e medida em linhas separadas (real user list)', () => {
  it('lê as 12 peças, com a quantidade antes da medida (e uma depois), ignorando o prefixo de cada mensagem', () => {
    const result = analyzeText(WHATSAPP_EXPORT_SPLIT_LINES_MESSAGE, makeNextId());

    expect(result.discarded).toEqual([]);
    expect(result.materialMentioned).toBe(true);
    expect(result.pieces.map((p) => `${p.qtd}x${p.compr}x${p.larg} ${p.material}`)).toEqual([
      '8x15x35 MDF branco 15mm',
      '8x15x40 MDF branco 15mm',
      '4x16x50 MDF branco 15mm',
      '4x160x50 MDF branco 15mm',
      '12x75x20 MDF branco 15mm',
      '4x260x50 MDF branco 15mm',
      '12x50x20 MDF branco 15mm',
      '6x76x22 MDF branco 15mm',
      '8x75x48 MDF branco 15mm',
      '1x83x40 MDF Branco 6mm',
      '2x85x260 MDF Branco 6mm',
      '6x75x50 MDF Branco 6mm',
    ]);
  });

  it('lê "2.peca 83.0x40.0" na mesma linha e uma medida sem quantidade depois de "MDF 6" (quantidade 1)', () => {
    const result = analyzeText(WHATSAPP_EXPORT_IRREGULAR_MESSAGE, makeNextId());

    expect(result.discarded).toEqual([]);
    expect(result.pieces).toHaveLength(12);
    expect(result.pieces[1]).toMatchObject({ qtd: 2, compr: 83, larg: 40, funcao: '' });
    expect(result.pieces[11]).toMatchObject({ qtd: 1, compr: 75, larg: 50, material: 'MDF 6mm' });
    expect(result.pieces.slice(0, 11).every((p) => p.material === 'MDF branco 15mm')).toBe(true);
  });

  it('peça de MDF de 6mm fica sem fita e nunca é "fita desconhecida"; as de 15mm sem nenhuma informação de fita são', () => {
    const result = analyzeText(WHATSAPP_EXPORT_IRREGULAR_MESSAGE, makeNextId());
    const thin = result.pieces[11]!;

    expect(thin.thicknessMm).toBe(6);
    expect(thin.fita).toEqual({ c1: false, c2: false, l1: false, l2: false });
    expect(thin.fitaUnknown).toBeUndefined();
    // O cabeçalho "MDF 6" não pode apagar o fato de que nada foi dito sobre a fita das de 15mm.
    expect(result.pieces.slice(0, 11).every((p) => p.fitaUnknown === true)).toBe(true);
  });

  it('"MDF 6" sem cor depois vira material "MDF 6mm" (reconhecido, sem cor) só para as peças que vêm abaixo dele', () => {
    const result = analyzeText(
      ['MDF branco d 15', '8 peça', '15x35', 'MDF 6', '1 peça', '83x40', '2 peça', '85x260'].join('\n'),
      makeNextId(),
    );

    expect(result.discarded).toEqual([]);
    expect(result.materialMentioned).toBe(true);
    expect(result.pieces.map((p) => `${p.qtd}x${p.compr}x${p.larg} ${p.material}`)).toEqual([
      '8x15x35 MDF branco 15mm',
      '1x83x40 MDF 6mm',
      '2x85x260 MDF 6mm',
    ]);
  });
});

describe('analyzeText — lista embaralhada do WhatsApp, sem nenhuma informação de fita (real user list)', () => {
  it('as peças de 15mm ficam "fita desconhecida" (a pergunta aparece) mesmo com outro cabeçalho de material depois; as de 6mm não', () => {
    const result = analyzeText(WHATSAPP_EXPORT_SHUFFLED_MESSAGE, makeNextId());

    expect(result.discarded).toEqual([]);
    const thick = result.pieces.filter((p) => p.thicknessMm === 15);
    const thin = result.pieces.filter((p) => p.thicknessMm === 6);
    expect(thick.length).toBeGreaterThan(0);
    expect(thin.length).toBeGreaterThan(0);
    expect(thick.every((p) => p.fitaUnknown === true)).toBe(true);
    expect(thin.every((p) => p.fitaUnknown === undefined)).toBe(true);
  });

  it('um cabeçalho de material que traz fita própria NÃO deixa as peças anteriores "desconhecidas" (comportamento anterior)', () => {
    const result = analyzeText('2=47/47\nMDF branco 15mm fitado os 4 lados', makeNextId());
    expect(result.pieces[0]!.fitaUnknown).toBeUndefined();
  });
});

describe('analyzeText — "N peças c/ CxL" com sinais de fita "+"/"-" no fim da linha (real user list)', () => {
  const sides = (p: { fita: { c1: boolean; c2: boolean; l1: boolean; l2: boolean } }) =>
    (['c1', 'c2', 'l1', 'l2'] as const).filter((k) => p.fita[k]).join('+') || '-';

  it('lê as 12 peças, ignora o "c/" (não vira Função) e junta material, descritor e cor das duas linhas', () => {
    const result = analyzeText(PECAS_COM_SINAIS_FITA_MESSAGE, makeNextId());

    expect(result.discarded).toEqual([]);
    expect(result.materialMentioned).toBe(true);
    expect(result.pieces).toHaveLength(12);
    expect(result.pieces.every((p) => p.funcao === '')).toBe(true);
    expect(result.pieces.slice(0, 10).every((p) => p.material === 'MDF Louro Freijó duas face naval 15mm')).toBe(true);
    expect(result.pieces.slice(10).every((p) => p.material === 'MDF Louro Freijó 6mm')).toBe(true);
  });

  it('"+" = 1 lado maior, "++--" = os 4 lados; o lado maior depende de comprimento x largura', () => {
    const result = analyzeText(PECAS_COM_SINAIS_FITA_MESSAGE, makeNextId());
    const bySize = (compr: number, larg: number, qtd: number) =>
      result.pieces.find((p) => p.compr === compr && p.larg === larg && p.qtd === qtd)!;

    expect(sides(bySize(75, 1800, 2))).toBe('l1'); // largura é o lado maior
    expect(sides(bySize(240, 100, 2))).toBe('c1'); // comprimento é o lado maior
    expect(sides(bySize(320, 80, 6))).toBe('c1');
    expect(sides(bySize(446, 970, 4))).toBe('c1+c2+l1+l2');
  });

  it('peça sem sinal fica sem fita e NÃO vira "fita desconhecida" (quem escreve assim só marca as que levam fita)', () => {
    const result = analyzeText(PECAS_COM_SINAIS_FITA_MESSAGE, makeNextId());
    const unsigned = result.pieces.find((p) => p.compr === 80 && p.larg === 1770 && p.qtd === 2)!;

    expect(sides(unsigned)).toBe('-');
    expect(result.pieces.some((p) => p.fitaUnknown)).toBe(false);
  });

  it('as peças de MDF 6 ficam sem fita', () => {
    const result = analyzeText(PECAS_COM_SINAIS_FITA_MESSAGE, makeNextId());
    expect(result.pieces.slice(10).map(sides)).toEqual(['-', '-']);
  });

  it('"+--" = 1 lado maior e 2 menores', () => {
    const result = analyzeText('MDF branco 15mm\n1 peça c/ 100x50 +--', makeNextId());
    expect(sides(result.pieces[0]!)).toBe('c1+l1+l2');
  });

  it('sem sinais, uma peça sem nenhuma informação de fita continua "fita desconhecida" (a pergunta continua valendo)', () => {
    const result = analyzeText('MDF branco 15mm\n1 peça c/ 100x50', makeNextId());
    expect(result.pieces[0]!.fitaUnknown).toBe(true);
  });

  it('"As medidas seguem em milímetros" na mensagem devolve unitFactor 1 (a interface não pergunta a unidade)', () => {
    expect(analyzeText(PECAS_COM_SINAIS_FITA_MESSAGE, makeNextId()).unitFactor).toBe(1);
  });

  it('sem frase de unidade, unitFactor não existe no resultado', () => {
    const result = analyzeText('MDF branco 15mm\n1 peça c/ 100x50', makeNextId());
    expect('unitFactor' in result).toBe(false);
  });
});

describe('analyzeText — lista escrita à mão com fita entre parênteses, rótulos de seção e material fino (real user list)', () => {
  const sides = (p: { fita: { c1: boolean; c2: boolean; l1: boolean; l2: boolean } }) =>
    (['c1', 'c2', 'l1', 'l2'] as const).filter((k) => p.fita[k]).join('+') || '-';
  const find = (pieces: ReturnType<typeof analyzeText>['pieces'], compr: number, larg: number) =>
    pieces.find((p) => p.compr === compr && p.larg === larg)!;

  it('lê as 23 peças sem mandar nada para a conferência', () => {
    const result = analyzeText(BEIGE_HANDWRITTEN_MESSAGE, makeNextId());
    expect(result.discarded).toEqual([]);
    expect(result.pieces).toHaveLength(23);
  });

  it('a descrição da linha vira a Função (não o rótulo "Tamponamento") e a nota de fita sai de dentro dela', () => {
    const { pieces } = analyzeText(BEIGE_HANDWRITTEN_MESSAGE, makeNextId());
    expect(find(pieces, 2600, 55.5).funcao).toBe('lateral roupeiro');
    expect(find(pieces, 450, 55.5).funcao).toBe('Teto criado');
    expect(find(pieces, 1910, 53.5).funcao).toBe('Piso do armário aéreo');
    expect(find(pieces, 1460, 300).funcao).toBe('piso / teto');
    expect(pieces.some((p) => /fitado/i.test(p.funcao))).toBe(false);
  });

  it('"(Fitado 2 lados maior)", "(Fitado 1 lado menor)" e parênteses sem fechar são lidos', () => {
    const { pieces } = analyzeText(BEIGE_HANDWRITTEN_MESSAGE, makeNextId());
    expect(sides(find(pieces, 1910, 53.5))).toBe('c1+c2'); // comprimento é o lado maior
    expect(sides(find(pieces, 270, 300))).toBe('c1'); // comprimento é o lado menor
    expect(sides(find(pieces, 2500, 100))).toBe('c1');
    expect(sides(find(pieces, 450, 300))).toBe('c1+c2+l1+l2'); // "(Fitado 4 lados" sem fechar
  });

  it('"(Fitado um lado" (sem dizer maior ou menor) vale 1 lado maior, sem perguntar de novo', () => {
    const { pieces } = analyzeText(BEIGE_HANDWRITTEN_MESSAGE, makeNextId());
    const piece = find(pieces, 270, 270);
    expect(sides(piece)).toBe('c1');
    expect(piece.fitaUnknown).toBeUndefined();
    expect(piece.funcao).toBe('Nichos');
    // com maior/menor dito, continua valendo o que foi dito
    expect(sides(find(pieces, 270, 300))).toBe('c1');
  });

  it('"Branco 6mm comum" é um material; os fundos "6mm" ficam nele, sem fita', () => {
    const { pieces } = analyzeText(BEIGE_HANDWRITTEN_MESSAGE, makeNextId());
    for (const p of [find(pieces, 245, 450), find(pieces, 245, 68.9), find(pieces, 245, 89.4)]) {
      expect(p.material).toBe('Branco comum 6mm');
      expect(p.funcao).toBe('fundo');
      expect(p.thicknessMm).toBe(6);
      expect(sides(p)).toBe('-');
      expect(p.fitaUnknown).toBeUndefined();
    }
  });

  it('depois do bloco fino, "Nichos:" volta ao material anterior (beige 15mm)', () => {
    const { pieces } = analyzeText(BEIGE_HANDWRITTEN_MESSAGE, makeNextId());
    for (const p of pieces.slice(9)) {
      expect(p.material).toBe('MDF beige matt 15mm');
      expect(p.thicknessMm).toBe(15);
    }
  });

  it('"Portas: (todas fitado 4 lados )" vale só para as peças DEPOIS dele, não para as que estavam sem fita antes', () => {
    const { pieces } = analyzeText(BEIGE_HANDWRITTEN_MESSAGE, makeNextId());
    expect(pieces.slice(-6).every((p) => sides(p) === 'c1+c2+l1+l2')).toBe(true);
    // peças de antes, sem nada dito sobre fita: ficam sem fita (a nota "Portas" não retroage)
    expect(sides(find(pieces, 1429, 270))).toBe('-');
    expect(sides(find(pieces, 470, 419))).toBe('-');
  });

  it('a lista informa a fita peça a peça: nenhuma peça fica "fita desconhecida" (não pergunta "vai ter fita?")', () => {
    const { pieces } = analyzeText(BEIGE_HANDWRITTEN_MESSAGE, makeNextId());
    expect(pieces.some((p) => p.fitaUnknown)).toBe(false);
  });

  it('sem NENHUMA fita dita na lista, a pergunta continua valendo para peças de 15mm', () => {
    const { pieces } = analyzeText('MDF beige matt 15mm\n1 = 100x50 lateral\n1 = 200x50 fundo', makeNextId());
    expect(pieces.every((p) => p.fitaUnknown === true)).toBe(true);
  });

  it('uma só peça com fita na própria linha já basta: as outras sem nada ficam sem fita', () => {
    const { pieces } = analyzeText('MDF beige matt 15mm\n1 = 100x50 lateral (Fitado 4 lados)\n1 = 200x50 fundo', makeNextId());
    expect(sides(pieces[0]!)).toBe('c1+c2+l1+l2');
    expect(sides(pieces[1]!)).toBe('-');
    expect(pieces[1]!.fitaUnknown).toBeUndefined();
  });

  it('rótulo de seção sem peças fora do esperado não vira Função: "Obs:" e "Fita de borda:" continuam ignorados', () => {
    const result = analyzeText('MDF branco 15mm\nObs:\nFita de borda:\n1 = 100x50', makeNextId());
    expect(result.pieces[0]!.funcao).toBe('');
  });
});

describe('analyzeText + convertPieceToMm — em mm, medida com ponto decimal é cm (real user list)', () => {
  const converted = () => {
    const { pieces } = analyzeText(BEIGE_DECIMALS_ARE_CM_MESSAGE, makeNextId());
    pieces.forEach((p) => convertPieceToMm(p, 1)); // "Sim, já em mm"
    return pieces;
  };
  const find = (pieces: ReturnType<typeof converted>, compr: number, larg: number) =>
    pieces.find((p) => p.compr === compr && p.larg === larg);

  it('2450 x 44.3 vira 2450 x 443 e 55.5 vira 555 (só as medidas com ponto)', () => {
    const pieces = converted();
    expect(find(pieces, 2450, 443)).toBeDefined(); // porta
    expect(find(pieces, 2600, 555)).toBeDefined(); // lateral roupeiro
    expect(find(pieces, 450, 555)).toBeDefined(); // teto criado (compr 450 inteiro, larg 55.5 → 555)
    expect(find(pieces, 1910, 535)).toBeDefined(); // piso do armário aéreo (53.5 → 535)
    expect(find(pieces, 2450, 689)).toBeDefined(); // fundo 68.9 → 689
    expect(find(pieces, 2450, 894)).toBeDefined(); // fundo 89.4 → 894
  });

  it('medidas inteiras continuam em mm (2450 x 450, 1460 x 300, 255 x 428...)', () => {
    const pieces = converted();
    expect(find(pieces, 2450, 450)).toBeDefined();
    expect(find(pieces, 1460, 300)).toBeDefined();
    expect(find(pieces, 255, 428)).toBeDefined();
    expect(find(pieces, 1429, 270)).toBeDefined();
  });

  it('nenhuma peça fica com decimal depois de converter (a lista toda usa ponto só para cm)', () => {
    const pieces = converted();
    expect(pieces.every((p) => Number.isInteger(p.compr) && Number.isInteger(p.larg))).toBe(true);
  });

  it('"fundo 6mm" dentro de outra seção usa o material de 6mm já declarado ("Branco comum 6mm"), sem fita', () => {
    const { pieces } = analyzeText(BEIGE_DECIMALS_ARE_CM_MESSAGE, makeNextId());
    for (const [compr, larg] of [
      [1429, 270],
      [470, 419],
    ] as const) {
      const piece = pieces.find((p) => p.compr === compr && p.larg === larg)!;
      expect(piece.material).toBe('Branco comum 6mm');
      expect(piece.thicknessMm).toBe(6);
      expect(piece.fita).toEqual({ c1: false, c2: false, l1: false, l2: false });
    }
  });

  it('sem material declarado com aquela espessura, a peça só leva a espessura citada', () => {
    const { pieces } = analyzeText('MDF beige matt 15mm\n1 = 100x50 fundo 6mm', makeNextId());
    expect(pieces[0]).toMatchObject({ thicknessMm: 6, material: 'MDF beige matt 6mm' });
  });

  it('a regra do ponto não vale quando o usuário responde cm (a conversão normal x10 já cobre tudo)', () => {
    const { pieces } = analyzeText('MDF branco 15mm\n1 = 245x44.3 teste', makeNextId());
    pieces.forEach((p) => convertPieceToMm(p, 10));
    expect(pieces[0]).toMatchObject({ compr: 2450, larg: 443 });
  });
});

describe('analyzeText — suposições anotadas na peça (Piece.assumptions)', () => {
  it('"(Fitado um lado)" sem maior/menor: anota que foi lido como 1 lado maior', () => {
    const { pieces } = analyzeText('MDF branco 15mm\n1 = 100x50 (Fitado um lado)', makeNextId());
    expect(pieces[0]!.assumptions).toEqual(['"um lado" lido como 1 lado maior']);
  });

  it('lista que informa fita só em algumas peças: as outras ficam sem fita e anotam a suposição', () => {
    const { pieces } = analyzeText('MDF branco 15mm\n1 = 100x50 (Fitado 4 lados)\n1 = 80x40', makeNextId());
    expect(pieces[0]!.assumptions).toBeUndefined();
    expect(pieces[1]!.assumptions).toEqual([ASSUMED_NO_FITA_NOTE]);
  });

  it('peça fina (6mm) não leva fita, então não anota "sem fita por suposição"', () => {
    const { pieces } = analyzeText(
      'MDF branco 15mm\n1 = 100x50 (Fitado 4 lados)\nMDF branco 6mm\n1 = 80x40',
      makeNextId(),
    );
    expect(pieces[1]!.thicknessMm).toBe(6);
    expect(pieces[1]!.assumptions).toBeUndefined();
  });

  it('em mm, ponto decimal tratado como cm: a conversão anota de quanto para quanto', () => {
    const { pieces } = analyzeText('MDF branco 15mm\n2450x44.3=2', makeNextId());
    pieces.forEach((p) => convertPieceToMm(p, 1));
    expect(pieces[0]!.assumptions).toEqual(['ponto decimal tratado como cm (44.3 → 443 mm)']);
  });

  it('sem nenhuma suposição, a peça não tem a chave assumptions', () => {
    const { pieces } = analyzeText('MDF branco 15mm\n1 = 100x50', makeNextId());
    expect('assumptions' in pieces[0]!).toBe(false);
  });
});

describe('analyzeText — total de peças informado pela lista (statedTotal)', () => {
  it('devolve statedTotal e a linha do total não vai para a conferência', () => {
    const result = analyzeText('MDF branco 15mm\n2 = 100x50\n3 = 80x40\nTotal de peças: 5', makeNextId());
    expect(result.statedTotal).toBe(5);
    expect(result.pieces.reduce((sum, p) => sum + p.qtd, 0)).toBe(5);
    expect(result.discarded).toHaveLength(0);
  });

  it('sem linha de total, a chave statedTotal não existe', () => {
    expect('statedTotal' in analyzeText('MDF branco 15mm\n2 = 100x50', makeNextId())).toBe(false);
  });
});

describe('analyzeText — MDF em cada linha, "mm" nas medidas, "revestimento" e ferragens', () => {
  const result = analyzeText(MDF_POR_LINHA_COM_FERRAGEM_MESSAGE, makeNextId());
  const summary = result.pieces.map((p) => [p.qtd, p.compr, p.larg, p.material, p.fitaType, p.funcao]);

  it('lê as 7 peças, cada uma com o MDF e a espessura da própria linha', () => {
    expect(summary).toEqual([
      [1, 1630, 65, 'MDF titânio trama 15mm', 'none-explicit', ''],
      [1, 680, 705, 'MDF titânio trama 15mm', 'all', ''],
      [1, 580, 725, 'MDF branco 15mm', 'all', ''],
      [1, 1670, 135, 'MDF titânio trama comum 15mm', 'all', ''],
      [2, 370, 110, 'MDF branco comum 15mm', 'maior-um', ''],
      [1, 1415, 395, 'MDF branco comum 6mm', 'none-explicit', ''],
      [2, 400, 100, 'MDF branco comum 15mm', 'all', ''],
    ]);
  });

  it('"mm" colado nas medidas diz a unidade: a lista é lida como mm sem perguntar', () => {
    expect(result.unitFactor).toBe(1);
  });

  it('ferragem com quantidade e sem medidas é ignorada e não vira cabeçalho nem Função das peças seguintes', () => {
    expect(result.discarded).toHaveLength(0);
    expect(result.pieces.every((p) => p.funcao === '')).toBe(true);
    expect(result.pieces.some((p) => /rod[ií]zio|piston|kit/i.test(p.material))).toBe(false);
  });

  it('peça sem frase de fita numa lista que traz fita nas outras fica sem fita, anotando a suposição', () => {
    expect(result.pieces[0]!.assumptions).toEqual([ASSUMED_NO_FITA_NOTE]);
  });

  it('cm nas medidas ("50cm x 30cm") vira fator 10', () => {
    const cm = analyzeText('MDF branco 15mm\n2- 50cm x 30cm', makeNextId());
    expect(cm.unitFactor).toBe(10);
    expect([cm.pieces[0]!.compr, cm.pieces[0]!.larg]).toEqual([50, 30]);
  });

  it('a frase "medidas em cm" vale mais que o "mm" das medidas', () => {
    const said = analyzeText('Medidas em cm\nMDF branco 15mm\n2- 50mm x 30mm', makeNextId());
    expect(said.unitFactor).toBe(10);
  });
});

describe('analyzeText — "comprimento X largura X espessura = quantidade" com seções "Nome. Material"', () => {
  const result = analyzeText(NAVAL_COMPR_LARG_ESPESSURA_MESSAGE, makeNextId());
  const summary = result.pieces.map((p) => [p.qtd, p.compr, p.larg, p.thicknessMm, p.material, p.funcao]);

  it('lê quantidade depois do "=", espessura da própria linha, material e Função da seção', () => {
    expect(summary).toEqual([
      [8, 550, 660, 15, 'Naval 15mm', 'Laterias'],
      [1, 550, 470, 15, 'Naval 15mm', 'Base'],
      [1, 550, 870, 25, 'Naval 25mm', 'Base'],
      [1, 470, 100, 15, 'Naval 15mm', 'Régua'],
      [6, 320, 720, 15, 'Naval 15mm', 'Régua'],
      [3, 490, 715, 18, 'Naval 18mm', 'Portas'],
      [1, 425, 895, 18, 'Naval 18mm', 'Porta'],
      [2, 380, 720, 25, 'Naval 25mm', 'Laterias'],
      [2, 345, 2001, 18, 'Naval 18mm', 'Portas'],
      [2, 670, 320, 15, 'Naval 15mm', 'Portas'],
    ]);
  });

  it('não joga nada na conferência e sabe que o material foi citado', () => {
    expect(result.discarded).toHaveLength(0);
    expect(result.materialMentioned).toBe(true);
  });

  it('o formato antigo "3 X 0,80 X 0,505" (quantidade primeiro) continua lendo a quantidade na frente', () => {
    const old = analyzeText('MDF branco 15mm\n3 X 0,80 X 0,505', makeNextId());
    expect([old.pieces[0]!.qtd, old.pieces[0]!.compr, old.pieces[0]!.larg]).toEqual([3, 0.8, 0.505]);
  });
});

describe('analyzeText — "Essas peças acima <material>" declara o material de cada bloco', () => {
  const result = analyzeText(PECAS_ACIMA_MATERIAL_POR_BLOCO_MESSAGE, makeNextId());

  it('cada declaração vale só para as peças desde a anterior, com a espessura escrita junto', () => {
    expect(result.pieces.map((p) => [p.qtd, p.compr, p.larg, p.material])).toEqual([
      [1, 42, 43, 'MDF branco 15mm'],
      [2, 42, 8, 'MDF branco 15mm'],
      [2, 43, 67, 'MDF branco 15mm'],
      [1, 79, 56.5, 'MDF branco 15mm'],
      [2, 56.5, 67, 'MDF branco 15mm'],
      [8, 255, 51.5, 'MDF branco 15mm'],
      [12, 147, 51.5, 'MDF branco 15mm'],
      [4, 150, 255, 'MDF 6mm'],
      [1, 42.5, 67, 'MDF 6mm'],
    ]);
    expect(result.pieces.map((p) => p.thicknessMm)).toEqual([15, 15, 15, 15, 15, 15, 15, 6, 6]);
  });

  it('o comentário solto ("o MDF mais em conta") não vai para o nome do material', () => {
    expect(result.pieces.some((p) => /conta|pe[çc]as/i.test(p.material))).toBe(false);
    expect(result.materialMentioned).toBe(true);
    expect(result.discarded).toHaveLength(0);
  });

  it('o material da primeira declaração não vaza para as peças do bloco seguinte', () => {
    expect(result.pieces[7]!.material).toBe('MDF 6mm');
  });

  it('frase "peças acima" que não fala de material ("as medidas acima estão em cm") não muda nada', () => {
    const r = analyzeText('MDF branco 15mm\n2=100x50\nAs medidas acima estão em cm', makeNextId());
    expect(r.pieces[0]!.material).toBe('MDF branco 15mm');
  });
});

describe('extractAboveDeclaration', () => {
  it.each([
    ['MDF branco de 15 mm o MDF mais em conta', { material: 'MDF branco', thickness: 15 }],
    ['MDF de 6mm', { material: 'MDF', thickness: 6 }],
    ['MDF de 15mm titânio trama', { material: 'MDF titânio trama', thickness: 15 }],
    ['MDF branco 15mm', { material: 'MDF branco', thickness: 15 }],
    ['MDF branco o mais barato', { material: 'MDF branco', thickness: null }],
  ])('%s', (rest, expected) => {
    expect(extractAboveDeclaration(rest)).toEqual(expected);
  });

  it('texto que não parece material (sem "mdf" e sem espessura) devolve null', () => {
    expect(extractAboveDeclaration('estão em cm')).toBeNull();
  });
});

describe('analyzeText — "cortar: C x L = quantidade" sob "NN - MDF Nmm cor"', () => {
  const result = analyzeText(CORTAR_DOIS_PONTOS_MESSAGE, makeNextId());

  it('ignora o "cortar:" e lê a quantidade com zero à esquerda', () => {
    expect(result.pieces.map((p) => [p.qtd, p.compr, p.larg, p.material, p.thicknessMm])).toEqual([
      [6, 2750, 610, 'MDF cinza fóssil 15mm', 15],
      [1, 2750, 600, 'MDF cinza fóssil 6mm', 6],
    ]);
    expect(result.discarded).toHaveLength(0);
  });

  it('"medidas = quantidade" com espaços em volta do "x" (sem "cortar:") também é lida', () => {
    const r = analyzeText('MDF branco 15mm\n2750 x 610 = 06\n240 X 35 = 8', makeNextId());
    expect(r.pieces.map((p) => [p.qtd, p.compr, p.larg])).toEqual([
      [6, 2750, 610],
      [8, 240, 35],
    ]);
    expect(r.discarded).toHaveLength(0);
  });

  it('"Cortar:" com maiúscula e "corte:" também são só enfeite', () => {
    const r = analyzeText('MDF branco 15mm\nCortar: 100 x 50 = 2\ncorte: 80 x 40 = 1', makeNextId());
    expect(r.pieces.map((p) => [p.qtd, p.compr, p.larg])).toEqual([
      [2, 100, 50],
      [1, 80, 40],
    ]);
  });
});

describe('analyzeText — "medida x medida - quantidade" (230x25-4)', () => {
  it('lê a quantidade depois do traço, com decimal em ponto ou vírgula', () => {
    const r = analyzeText(MEDIDA_X_MEDIDA_TRACO_QTD_MESSAGE, makeNextId());
    expect(r.pieces.map((p) => [p.qtd, p.compr, p.larg])).toEqual([
      [4, 230, 25],
      [6, 107, 25],
      [1, 46, 25],
      [2, 46, 54.6],
      [2, 44.3, 25],
      [2, 135.5, 50],
      [1, 87.3, 50],
      [2, 43.5, 32],
    ]);
    expect(r.discarded).toHaveLength(0);
    expect(r.thirdNumberAmbiguous).toBeUndefined();
  });

  it('o "-" no fim da linha, sem número, continua sendo o sinal de fita', () => {
    const r = analyzeText('MDF branco 15mm\n2 = 100x50 -', makeNextId());
    expect(r.pieces[0]!.qtd).toBe(2);
  });
});

describe('analyzeText — "medida x medida x N": N é quantidade ou espessura?', () => {
  const qty = ['230x25x4', '107x25x6', '46x25x1', '46x54.6x2'].join('\n');

  it('algum terceiro número que não é espessura de chapa (1, 2, 4...) decide: é quantidade', () => {
    const r = analyzeText(qty, makeNextId());
    expect(r.pieces.map((p) => [p.qtd, p.compr, p.larg])).toEqual([
      [4, 230, 25],
      [6, 107, 25],
      [1, 46, 25],
      [2, 46, 54.6],
    ]);
    expect(r.thirdNumberAmbiguous).toBeUndefined();
  });

  it('com espaços ("230 x 25 x 4") e primeiro número 100 ou mais, também é medida primeiro', () => {
    const r = analyzeText('230 x 25 x 4\n107 x 25 x 6', makeNextId());
    expect(r.pieces.map((p) => [p.qtd, p.compr, p.larg])).toEqual([
      [4, 230, 25],
      [6, 107, 25],
    ]);
  });

  it('o formato antigo "quantidade X comprimento X largura" (espaços e quantidade pequena) segue igual', () => {
    const r = analyzeText('MDF branco 15mm\n2 x 800 x 500\n3 X 0,80 X 0,505', makeNextId());
    expect(r.pieces.map((p) => [p.qtd, p.compr, p.larg])).toEqual([
      [2, 800, 500],
      [3, 0.8, 0.505],
    ]);
  });

  it('todos os terceiros números poderiam ser espessura: ambíguo, vai para a conferência e avisa', () => {
    const r = analyzeText('230x25x15\n107x25x18', makeNextId());
    expect(r.thirdNumberAmbiguous).toBe(true);
    expect(r.pieces).toHaveLength(0);
    expect(r.discarded.map((d) => d.text)).toEqual(['230x25x15', '107x25x18']);
  });

  it('respondido "quantidade", lê o terceiro número como quantidade', () => {
    const r = analyzeText('230x25x15\n107x25x18', makeNextId(), { thirdNumber: 'quantity' });
    expect(r.pieces.map((p) => [p.qtd, p.compr, p.larg])).toEqual([
      [15, 230, 25],
      [18, 107, 25],
    ]);
    expect(r.thirdNumberAmbiguous).toBeUndefined();
  });

  it('respondido "espessura", lê o terceiro número como espessura e a quantidade é 1', () => {
    const r = analyzeText('230x25x15\n107x25x18', makeNextId(), { thirdNumber: 'thickness' });
    expect(r.pieces.map((p) => [p.qtd, p.compr, p.larg, p.thicknessMm])).toEqual([
      [1, 230, 25, 15],
      [1, 107, 25, 18],
    ]);
  });
});

describe('analyzeText — quantidade na frente com espaçamento irregular e "mlm"', () => {
  const result = analyzeText(QTD_NA_FRENTE_IRREGULAR_MESSAGE, makeNextId());

  it('"15 x 140x60", "6 x76x58", "3x76x58" e "2x80x58" têm a quantidade na frente', () => {
    expect(result.pieces.map((p) => [p.qtd, p.compr, p.larg])).toEqual([
      [15, 140, 60],
      [6, 76, 58],
      [3, 76, 58],
      [2, 80, 58],
    ]);
    expect(result.pieces.every((p) => p.funcao === '')).toBe(true);
    expect(result.thirdNumberAmbiguous).toBeUndefined();
  });

  it('"Gianduia trama 18 mlm" depois das peças vale como material e espessura delas', () => {
    expect(result.pieces.map((p) => [p.material, p.thicknessMm])).toEqual([
      ['Gianduia trama 18mm', 18],
      ['Gianduia trama 18mm', 18],
      ['Gianduia trama 18mm', 18],
      ['Gianduia trama 18mm', 18],
    ]);
    expect(result.materialMentioned).toBe(true);
  });

  it('a lista de quantidade no fim ("230x25x4": primeiros grandes, terceiros pequenos) segue sendo quantidade no fim', () => {
    const r = analyzeText('230x25x4\n107x25x6\n46x25x1', makeNextId());
    expect(r.pieces.map((p) => [p.qtd, p.compr, p.larg])).toEqual([
      [4, 230, 25],
      [6, 107, 25],
      [1, 46, 25],
    ]);
  });
});

describe('analyzeText — "Fita 1 lado 163": a medida diz qual lado leva a fita', () => {
  const text = [
    'MDF branco de 15 mm',
    '02 peça 163 x 55.   Fita 1 lado 163.',
    '03 peças. 50 x 55.  Fita 1 lado  50.',
    '02 peças 219,5 x 55.   Fitar 4 lados',
    '01 peça 230 x 48.          Fitar 1 lado 230.',
    '02 peças 80 x 45',
  ].join('\n');

  it('põe a fita no lado da medida e não vira Função', () => {
    const { pieces } = analyzeText(text, makeNextId());

    expect(pieces.map((p) => [p.qtd, p.compr, p.larg, p.fita, p.funcao])).toEqual([
      [2, 163, 55, { c1: true, c2: false, l1: false, l2: false }, ''],
      [3, 50, 55, { c1: true, c2: false, l1: false, l2: false }, ''],
      [2, 219.5, 55, { c1: true, c2: true, l1: true, l2: true }, ''],
      [1, 230, 48, { c1: true, c2: false, l1: false, l2: false }, ''],
      [2, 80, 45, { c1: false, c2: false, l1: false, l2: false }, ''],
    ]);
  });

  it('a medida na largura leva a fita para o lado da largura', () => {
    const { pieces } = analyzeText('MDF branco 15mm\n02 peça 55 x 163. Fita 1 lado 163', makeNextId());

    expect(pieces[0]!.fita).toEqual({ c1: false, c2: false, l1: true, l2: false });
  });
});

describe('analyzeText — "Móvel 02 Gianduia de 15 mm": o móvel é o Complemento e o resto é o material', () => {
  const text = [
    'MDF Nogueira asti de 15 mm.',
    '02 peças 200 x 65.',
    'Móvel 02 Gianduia de 15 mm',
    '02 peças 239 x 23',
    'Móvel 01gianduia de 15 mm',
    '02 peças 171 x 43',
    'Móvel superior',
    '04 peças 150 x 36',
  ].join('\n');

  it('separa o número do móvel (Complemento) do nome do material, com MDF como no resto da lista', () => {
    const { pieces } = analyzeText(text, makeNextId());

    expect(pieces.map((p) => [p.material, p.thicknessMm, p.complemento])).toEqual([
      ['MDF Nogueira asti 15mm', 15, ''],
      ['MDF Gianduia 15mm', 15, 'Móvel 02'],
      ['MDF gianduia 15mm', 15, 'Móvel 01'],
      ['MDF gianduia 15mm', 15, 'Móvel superior'],
    ]);
  });

  it('sem MDF em lugar nenhum da lista, o material fica só com o nome', () => {
    const { pieces } = analyzeText(['Móvel 02 Gianduia de 15 mm', '02 peças 239 x 23'].join('\n'), makeNextId());

    expect(pieces[0]!.material).toBe('Gianduia 15mm');
    expect(pieces[0]!.complemento).toBe('Móvel 02');
  });
});

describe('analyzeText — nome do material sem o ponto nem o papel das peças', () => {
  it('"MDF de 06 mm branco. Fundo." é MDF branco 6mm, com Função Fundo', () => {
    const text = ['MDF de 06 mm branco. Fundo.', '01 peça 179 x 52,5', '01 peça 163 x 45.'].join('\n');

    const { pieces } = analyzeText(text, makeNextId());

    expect(pieces.map((p) => [p.material, p.thicknessMm, p.funcao])).toEqual([
      ['MDF branco 6mm', 6, 'Fundo'],
      ['MDF branco 6mm', 6, 'Fundo'],
    ]);
  });

  it('"MDF Gianduia de 06 mm fundos." é MDF Gianduia 6mm, com Função Fundos', () => {
    const text = ['MDF Gianduia de 06 mm fundos.', '01 peça 171 x 67.'].join('\n');

    const { pieces } = analyzeText(text, makeNextId());

    expect([pieces[0]!.material, pieces[0]!.funcao]).toEqual(['MDF Gianduia 6mm', 'Fundos']);
  });

  it('tira só o ponto do fim: "MDF de 06 nogueira asti." é MDF nogueira asti', () => {
    const { pieces } = analyzeText(['MDF de 06 nogueira asti.', '02 peças 240 x 115'].join('\n'), makeNextId());

    expect(pieces[0]!.material).toBe('MDF nogueira asti 6mm');
  });
});

describe('analyzeText — "2 x 405 x 1480<tab>1 lado de 405 e 1 lado de 1480": fita pela medida, em duas partes', () => {
  const text = [
    '2 x 405 x 1480\t1 lado de 405 e 1 lado de 1480',
    '1 x 450 x 2680\t2 lados de 450 e 2 lados de 2680',
    '1 x 416 x 2610\t2 lados de 416 e 1 lado de 2610',
    '1 x 170 x 2610\tSem fita',
    '3 x 170 x 400\t1 lado de 170',
    '1 x 55 x 1610\t1 lado de 1610',
  ].join('\n');

  it('lê a fita de cada lado pela medida, sem confundir o "de 405" com espessura', () => {
    const { pieces } = analyzeText(text, makeNextId());

    expect(pieces.map((p) => [p.qtd, p.compr, p.larg, p.thicknessMm, p.funcao, p.fita])).toEqual([
      [2, 405, 1480, null, '', { c1: true, c2: false, l1: true, l2: false }],
      [1, 450, 2680, null, '', { c1: true, c2: true, l1: true, l2: true }],
      [1, 416, 2610, null, '', { c1: true, c2: true, l1: true, l2: false }],
      [1, 170, 2610, null, '', { c1: false, c2: false, l1: false, l2: false }],
      [3, 170, 400, null, '', { c1: true, c2: false, l1: false, l2: false }],
      [1, 55, 1610, null, '', { c1: false, c2: false, l1: true, l2: false }],
    ]);
  });
});

describe('analyzeText — lista em cm com medidas em metros e "FILAMENTO" no cabeçalho (plano de corte de Word)', () => {
  const text = [
    'PLANO DE CORTE FRAPÊ DE 15MM FILAMENTO ABS',
    '02 PÇ- 77.1 X 9.7 fitar 4 lados',
    '03 pç- 8 x 2.20 fitar um lado maior e um menor',
    '02 pç - 13 x 2.18 2 lados maior e um menor',
    '02 pç- 105 x 1.71 fitar um lado maior',
    '01 pç- 1.50.5 x 1,71 fitar 2 lados menor',
    'FRAPÊ DE 18MM FILAMENTO ABS',
    '02 PÇ- 2.18,5 X 45 fitar um lado maior e um menor',
    'FRAPÊ DE 15MM FILAMENTO FITA 0,45',
    '10 pç- 45 x 13 fitar 2 lados maior e um menor',
  ].join('\n');

  it('o cabeçalho dá o material e a espessura, sem o "filamento" no nome', () => {
    const { pieces, discarded } = analyzeText(text, makeNextId());

    expect(discarded).toEqual([]);
    expect(pieces.map((p) => [p.material, p.thicknessMm])).toEqual([
      ['FRAPÊ 15mm', 15],
      ['FRAPÊ 15mm', 15],
      ['FRAPÊ 15mm', 15],
      ['FRAPÊ 15mm', 15],
      ['FRAPÊ 15mm', 15],
      ['FRAPÊ 18mm', 18],
      ['FRAPÊ 15mm', 15],
    ]);
  });

  it('em cm: "2.20", "2.18,5" e "1.50.5" são metros; "77.1" continua cm; a fita acompanha o lado maior', () => {
    const { pieces } = analyzeText(text, makeNextId());
    pieces.forEach((piece) => convertPieceToMm(piece, 10));

    expect(pieces.map((p) => [p.qtd, p.compr, p.larg, p.fita])).toEqual([
      [2, 771, 97, { c1: true, c2: true, l1: true, l2: true }],
      [3, 2200, 80, { c1: true, c2: false, l1: true, l2: false }],
      [2, 2180, 130, { c1: true, c2: true, l1: true, l2: false }],
      [2, 1050, 1710, { c1: false, c2: false, l1: true, l2: false }],
      [1, 1505, 1710, { c1: true, c2: true, l1: false, l2: false }],
      [2, 2185, 450, { c1: true, c2: false, l1: true, l2: false }],
      [10, 450, 130, { c1: true, c2: true, l1: true, l2: false }],
    ]);
    expect(pieces[1]!.assumptions).toContain('medida em metros no meio de uma lista em cm (2.2 → 2200 mm)');
  });

  it('em mm, a medida "2.20" não vira metros (continua a regra do ponto decimal = cm)', () => {
    const { pieces } = analyzeText('FRAPÊ DE 15MM FILAMENTO ABS\n03 pç- 80 x 2.20 fitar um lado maior', makeNextId());
    convertPieceToMm(pieces[0]!, 1);

    expect([pieces[0]!.compr, pieces[0]!.larg]).toEqual([80, 22]);
  });
});

describe('analyzeText — lista em blocos (desenho): "N peças", medidas (A) x (L), material e fita pela medida', () => {
  const text = [
    '2 peças',
    '66 cm (A) x 31 cm (L)',
    'MDF branco 15 mm',
    'Fitar 1 lado de 66 cm e 1 lado de 31 cm em cada peça',
    '',
    '3 peças',
    '47 cm (A) x 31 em (L)',
    'MDF branco 15 mm',
    'Fitar apenas 1 lado de 47 cm em cada peça',
    '',
    '1 peça (fundo)',
    '50 cm (L) x 66 cm (A)',
    'MDF branco 3 mm ou 6 mm',
  ].join('\n');

  it('lê quantidade, medida, material e fita de cada bloco, em cm', () => {
    const result = analyzeText(text, makeNextId());
    result.pieces.forEach((piece) => convertPieceToMm(piece, result.unitFactor ?? 1));

    expect(result.unitFactor).toBe(10);
    expect(result.discarded).toEqual([]);
    expect(result.pieces.map((p) => [p.qtd, p.compr, p.larg, p.material, p.funcao, p.fita])).toEqual([
      [2, 660, 310, 'MDF branco 15mm', '', { c1: true, c2: false, l1: true, l2: false }],
      [3, 470, 310, 'MDF branco 15mm', '', { c1: true, c2: false, l1: false, l2: false }],
      [1, 660, 500, 'MDF branco 6mm', 'fundo', { c1: false, c2: false, l1: false, l2: false }],
    ]);
  });

  it('"3 mm ou 6 mm": usa 6 mm e avisa na conferência', () => {
    const { pieces } = analyzeText(text, makeNextId());

    expect(pieces[2]!.assumptions).toContain('espessura: a lista diz 3 mm ou 6 mm; usei 6 mm');
    expect(pieces[0]!.assumptions ?? []).not.toContain('espessura: a lista diz 3 mm ou 6 mm; usei 6 mm');
  });
});

describe('analyzeText — desenho em cartões com "Resumo do corte"', () => {
  const text = [
    '(2 un.)',
    'MDF branco 15 mm',
    'Fitar 1 lado de 66 cm',
    '',
    '(3 un.)',
    'MDF branco 15 mm',
    'Fitar 1 lado de 47 cm',
    '',
    '(2 un.)',
    'MDF branco 3 mm ou 6 mm (fundo)',
    'Fitar 1 lado de 40 cm',
    '',
    '(1 un.)',
    'MDF branco 3 mm ou 6 mm (fundo)',
    '',
    'Resumo do corte:',
    '* 2 peças de 66x 51 cm: fitar 1 lado de 66 cm (lado da altura).',
    '',
    '3 peças de 47 x 51 cm: fitar 1 lado de 47 cm (lado da altura).',
    '2 peças de 11 x 40 cm: fitar 1 lado de 40 cm.',
    '1 peça de fundo: 66 x 50 cm, sem fita.',
  ].join('\n');

  it('medidas e fita do resumo, material do cartão de cada grupo, e "Resumo do corte" não vira Função', () => {
    const result = analyzeText(text, makeNextId());
    result.pieces.forEach((piece) => convertPieceToMm(piece, result.unitFactor ?? 1));

    expect(result.discarded).toEqual([]);
    expect(result.pieces.map((p) => [p.qtd, p.compr, p.larg, p.material, p.funcao, p.fita])).toEqual([
      [2, 660, 510, 'MDF branco 15mm', '', { c1: true, c2: false, l1: false, l2: false }],
      [3, 470, 510, 'MDF branco 15mm', '', { c1: true, c2: false, l1: false, l2: false }],
      [2, 110, 400, 'MDF branco 6mm', 'Fundo', { c1: false, c2: false, l1: false, l2: false }],
      [1, 660, 500, 'MDF branco 6mm', 'fundo', { c1: false, c2: false, l1: false, l2: false }],
    ]);
  });

  it('fita pedida em peça de 6 mm: some, e a conferência avisa', () => {
    const { pieces } = analyzeText(text, makeNextId());

    expect(pieces[2]!.assumptions).toContain('fita pedida, mas peça de 6mm não leva fita');
    expect(pieces[3]!.assumptions ?? []).not.toContain('fita pedida, mas peça de 6mm não leva fita');
  });
});

describe('analyzeText — duas peças desenhadas com a chamada de fita repetida', () => {
  it('lê a fita das duas medidas mesmo com lixo do OCR depois da frase', () => {
    const text = [
      '2 peças',
      '40 cm (A) x 31 em (L)',
      'MDF branco 15 mm',
      'Fitar 1 lado de 40 cm 1 lado de 31 cm em cada peça EM se',
    ].join('\n');

    const { pieces } = analyzeText(text, makeNextId());
    pieces.forEach((piece) => convertPieceToMm(piece, 10));

    expect(pieces.map((p) => [p.qtd, p.compr, p.larg, p.material, p.funcao, p.fita])).toEqual([
      [2, 400, 310, 'MDF branco 15mm', '', { c1: true, c2: false, l1: true, l2: false }],
    ]);
  });
});

describe('analyzeText — observação de fita sem pontuação sobrando na frente', () => {
  it('"1 peça de fundo: 66 x 50 cm, sem fita." guarda "sem fita." e não ", sem fita."', () => {
    const { pieces } = analyzeText('MDF branco 15mm\n1 peça de fundo: 66 x 50 cm, sem fita.', makeNextId());

    expect(pieces[0]!.note).toBe('sem fita.');
  });
});

describe('analyzeText — "Vê orçamento branco trama / 15 mm fitada" e "Obs peças 18mm todas fitadas"', () => {
  const text = [
    'Boa tarde Taciana...',
    'Vê orçamento branco trama ',
    '15 mm fitada',
    '04 peças 2500×450',
    '02 peças 470×450',
    '04 peças 50×1000',
    ' ',
    'Obs peças 18mm todas fitadas ',
    '02 peças 550×2500',
    '02 peça 1070×420',
    '01 370×850',
  ].join('\n');

  it('o material é "branco trama", com a espessura de cada bloco', () => {
    const { pieces, discarded, materialMentioned } = analyzeText(text, makeNextId());

    expect(materialMentioned).toBe(true);
    expect(discarded).toEqual([]);
    expect(pieces.map((p) => [p.qtd, p.compr, p.larg, p.material])).toEqual([
      [4, 2500, 450, 'branco trama 15mm'],
      [2, 470, 450, 'branco trama 15mm'],
      [4, 50, 1000, 'branco trama 15mm'],
      [2, 550, 2500, 'branco trama 18mm'],
      [2, 1070, 420, 'branco trama 18mm'],
      [1, 370, 850, 'branco trama 18mm'],
    ]);
  });

  it('"fitada" e "todas fitadas" são fita nos 4 lados, sem a pergunta de fita', () => {
    const { pieces } = analyzeText(text, makeNextId());

    expect(pieces.every((p) => p.fita.c1 && p.fita.c2 && p.fita.l1 && p.fita.l2)).toBe(true);
    expect(pieces.some((p) => p.fitaUnknown)).toBe(false);
  });
});

describe('analyzeText — seções "Fita os quatro lados" / "um lado maior e menor" / "Sem Fita" (lista real)', () => {
  const text = [
    'Mdf teka soho de 15mm ',
    'Fita os quatro lados ',
    '50×1400=65',
    '1400×1370=3',
    '',
    'Fita um lado maior e menor ',
    '',
    '380x635=4',
    '3801800=1',
    '',
    'Fita um lado maior ',
    '360x2020=2',
    '398×340x=2',
    '',
    'Sem Fita ',
    '370×568=2',
    '',
    'Mdf branco de 25mm ',
    'Fita os quatro lados ',
    '900×650=4',
  ].join('\n');

  it('cada seção leva a fita da frase que vem antes dela, sem pergunta de fita', () => {
    const { pieces } = analyzeText(text, makeNextId());

    expect(pieces.some((p) => p.fitaUnknown)).toBe(false);
    expect(pieces.map((p) => [p.qtd, p.compr, p.larg, p.material, p.fita])).toEqual([
      [65, 50, 1400, 'Mdf teka soho 15mm', { c1: true, c2: true, l1: true, l2: true }],
      [3, 1400, 1370, 'Mdf teka soho 15mm', { c1: true, c2: true, l1: true, l2: true }],
      [4, 380, 635, 'Mdf teka soho 15mm', { c1: true, c2: false, l1: true, l2: false }],
      [2, 360, 2020, 'Mdf teka soho 15mm', { c1: false, c2: false, l1: true, l2: false }],
      [2, 398, 340, 'Mdf teka soho 15mm', { c1: true, c2: false, l1: false, l2: false }],
      [2, 370, 568, 'Mdf teka soho 15mm', { c1: false, c2: false, l1: false, l2: false }],
      [4, 900, 650, 'Mdf branco 25mm', { c1: true, c2: true, l1: true, l2: true }],
    ]);
  });

  it('a medida sem "x" (3801800=1) vai para a conferência em vez de sumir', () => {
    const { discarded } = analyzeText(text, makeNextId());

    expect(discarded.map((d) => d.text)).toEqual(['3801800=1']);
  });

  it('o "x" sobrando em 398×340x=2 não perde a quantidade', () => {
    const { pieces } = analyzeText('Mdf teka 15mm\nFita um lado maior\n398×340x=2', makeNextId());

    expect(pieces[0]!.qtd).toBe(2);
  });
});

describe('analyzeText — "qtd--medida x medida" com ponto sobrando e material em linha solta (lista real)', () => {
  const LISTA = [
    'branco',
    '2--45.5. x 37-- fita 4 lado',
    '4--45.5 x 65..',
    '8--8. x 40',
    '1--46. x 77',
    '',
    'Riviera',
    '4--16 x 39.5',
    '1--3.5 x 67',
  ].join('\n');

  it('lê a medida seguida de ponto ("45.5. x 37", "8. x 40") em vez de perder a linha em silêncio', () => {
    const result = analyzeText(LISTA, makeNextId());

    expect(result.discarded).toEqual([]);
    expect(result.pieces.map((p) => [p.qtd, p.compr, p.larg])).toEqual([
      [2, 45.5, 37],
      [4, 45.5, 65],
      [8, 8, 40],
      [1, 46, 77],
      [4, 16, 39.5],
      [1, 3.5, 67],
    ]);
  });

  it('nome solto antes de cada bloco ("branco", "Riviera") vale como material das peças de baixo', () => {
    const result = analyzeText(LISTA, makeNextId());

    expect(result.materialMentioned).toBe(true);
    expect(result.pieces.map((p) => p.material)).toEqual([
      'branco', 'branco', 'branco', 'branco', 'Riviera', 'Riviera',
    ]);
  });

  it('a fita escrita numa linha vale só para a peça dela', () => {
    const result = analyzeText(LISTA, makeNextId());

    expect(result.pieces[0]!.fita).toEqual({ c1: true, c2: true, l1: true, l2: true });
    expect(result.pieces[1]!.fita).toEqual({ c1: false, c2: false, l1: false, l2: false });
  });

  it('um título solto no topo, com um só bloco, continua sem virar material', () => {
    const result = analyzeText(['Plano de corte', '2--45 x 37'].join('\n'), makeNextId());

    expect(result.pieces).toHaveLength(1);
    expect(result.pieces[0]!.material).toBe('');
  });
});

describe('analyzeText — cabeçalho "COMPENSADO 15mm NAVAL" (foto real)', () => {
  const LISTA = [
    'COMPENSADO 15mm NAVAL',
    '2 -870X450 LATERAIS',
    '4 -170x140 - REFORÇO FONE',
    '2- 178X205 SUPERIOR MEDIO',
    '1 - 365x370 - DIV INTERNAS ENT CORNE',
    '1- 130X336 - St300',
    '1- 370X405- FUNDO AMP',
    '2- 55X405 DIV MESA',
  ].join('\n');

  it('tira material e espessura do cabeçalho, com a espessura no meio do texto', () => {
    const result = analyzeText(LISTA, makeNextId());

    expect(result.discarded).toEqual([]);
    expect(result.materialMentioned).toBe(true);
    expect(result.pieces).toHaveLength(7);
    for (const piece of result.pieces) {
      expect(piece.material).toBe('COMPENSADO NAVAL 15mm');
      expect(piece.thicknessMm).toBe(15);
    }
  });

  it('mantém o nome de cada peça como Função e as medidas como estão', () => {
    const result = analyzeText(LISTA, makeNextId());

    expect(result.pieces.map((p) => [p.qtd, p.compr, p.larg, p.funcao])).toEqual([
      [2, 870, 450, 'LATERAIS'],
      [4, 170, 140, 'REFORÇO FONE'],
      [2, 178, 205, 'SUPERIOR MEDIO'],
      [1, 365, 370, 'DIV INTERNAS ENT CORNE'],
      [1, 130, 336, 'St300'],
      [1, 370, 405, 'FUNDO AMP'],
      [2, 55, 405, 'DIV MESA'],
    ]);
  });

  it('aceita o acabamento antes da espessura e a cor depois ("Compensado 18 mm branco")', () => {
    const result = analyzeText(['compensado 18 mm branco', '2 -870X450 LATERAIS'].join('\n'), makeNextId());

    expect(result.pieces[0]!.material).toBe('compensado branco 18mm');
    expect(result.pieces[0]!.thicknessMm).toBe(18);
  });
});

describe('analyzeText — "veio no maior/menor" e fita "3lados 2menor 1maior" (lista real)', () => {
  const LISTA = [
    '2 peças 553x606x18mm veio no menor 🟤 fita 3lados 2menor 1maior',
    '4pecas 713x582x18mm veio no maior 🟤 fita 3lados 2maior 1 menor',
    '4 peças 206x746x18mm veios no menor 🟤 fita 3lados 2menor 1maior',
    '1 peças 653x480x18mm veios no maior 🟤 fita 3 lados 2 maior 1 menor',
    '8pecas 486x586x6mm 🟤 veios no menor',
    '8 peças 1656x586x6mm 🟤 veios no maior',
  ].join('\n\n');

  it('lê quantidade, medidas e espessura, sem sobrar texto de veio nem emoji na Função', () => {
    const result = analyzeText(LISTA, makeNextId());

    expect(result.discarded).toEqual([]);
    expect(result.pieces.map((p) => [p.qtd, p.compr, p.larg, p.thicknessMm, p.funcao])).toEqual([
      [2, 553, 606, 18, ''],
      [4, 713, 582, 18, ''],
      [4, 206, 746, 18, ''],
      [1, 653, 480, 18, ''],
      [8, 486, 586, 6, ''],
      [8, 1656, 586, 6, ''],
    ]);
  });

  it('"3lados 2menor 1maior" fita as duas bordas menores e uma maior, seguindo a medida real', () => {
    const [a, b, c, d] = analyzeText(LISTA, makeNextId()).pieces;

    // 553 x 606: o lado menor é o comprimento (c1, c2); o maior, a largura (l1).
    expect(a!.fita).toEqual({ c1: true, c2: true, l1: true, l2: false });
    // 713 x 582: o lado maior é o comprimento (c1, c2); o menor, a largura (l1).
    expect(b!.fita).toEqual({ c1: true, c2: true, l1: true, l2: false });
    // 206 x 746: o menor é o comprimento (c1, c2); o maior, a largura (l1).
    expect(c!.fita).toEqual({ c1: true, c2: true, l1: true, l2: false });
    expect(d!.fita).toEqual({ c1: true, c2: true, l1: true, l2: false });
  });

  it('"veio no maior" põe a medida maior primeiro e "veio no menor", a menor primeiro', () => {
    const result = analyzeText(
      ['3 peças 400x800x18mm veio no maior', '3 peças 800x400x18mm veio no menor', '3 peças 800x400x18mm veio no maior'].join('\n'),
      makeNextId(),
    );

    expect(result.pieces.map((p) => [p.compr, p.larg])).toEqual([
      [800, 400],
      [400, 800],
      [800, 400],
    ]);
    expect(result.pieces[0]!.assumptions).toContain('veio no maior: medida maior primeiro (ordem trocada)');
    expect(result.pieces[2]!.assumptions ?? []).not.toContain('veio no maior: medida maior primeiro (ordem trocada)');
  });

  it('a fita acompanha a medida quando a ordem é trocada pelo veio', () => {
    const [piece] = analyzeText('2 peças 400x800x18mm veio no maior fita 1 lado maior', makeNextId()).pieces;

    expect(piece!.compr).toBe(800);
    expect(piece!.fita).toEqual({ c1: true, c2: false, l1: false, l2: false });
  });
});

describe('analyzeText: "(x2)" na frente e uma letra por lado fitado ("Fita 3 M,M,m")', () => {
  const LISTA = [
    'Vou mandar 2 Planos de corte:',
    '',
    '1º Rafael:',
    '',
    'Preto Naval fosco 15mm 2f',
    '',
    '(x2) 210,5 x 36 Fita 3 M,M,m',
    '(x6) 49,6 x 37,5 Fita 4 M,M,m,m',
    '',
    'Jalapão 15mm 2f',
    '',
    '(x5) 156 x 34 Fita 1 M',
  ].join('\n');

  it('lê quantidade, medida, material com as faces e a fita de cada peça', () => {
    const result = analyzeText(LISTA, makeNextId());

    expect(result.discarded).toEqual([]);
    expect(result.pieces.map((p) => [p.qtd, p.compr, p.larg, p.material])).toEqual([
      [2, 210.5, 36, 'Preto Naval fosco 2f 15mm'],
      [6, 49.6, 37.5, 'Preto Naval fosco 2f 15mm'],
      [5, 156, 34, 'Jalapão 2f 15mm'],
    ]);
    expect(result.pieces.map((p) => p.fita)).toEqual([
      { c1: true, c2: true, l1: true, l2: false },
      { c1: true, c2: true, l1: true, l2: true },
      { c1: true, c2: false, l1: false, l2: false },
    ]);
  });

  it('"m" minúsculo é o lado menor, mesmo quando a largura é a medida maior', () => {
    const [a, b] = analyzeText('(2x) 30 x 90 Fita 1 m\n(x1) 30 x 90 fita 2 M', makeNextId()).pieces;

    expect(a!.qtd).toBe(2);
    expect(a!.fita).toEqual({ c1: true, c2: false, l1: false, l2: false });
    expect(b!.fita).toEqual({ c1: false, c2: false, l1: true, l2: true });
  });

  it('a legenda "M = lado maior" não vira peça nem fita das outras', () => {
    const result = analyzeText('M = lado maior\nm = lado menor\n(x6) = quantidade\n2 pç 80 x 40', makeNextId());

    expect(result.discarded).toEqual([]);
    expect(result.pieces).toHaveLength(1);
    expect(result.pieces[0]!.fita).toEqual({ c1: false, c2: false, l1: false, l2: false });
    expect(result.pieces[0]!.fitaUnknown).toBe(true);
  });
});
