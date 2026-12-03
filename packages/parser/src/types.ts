/**
 * types.ts
 * ---------------------------------------------------------------------------
 * Tipos compartilhados do motor de interpretação de medidas. Espelha as
 * formas de objeto usadas pelo parser.js legado (ver `legacy/js/parser.js`),
 * apenas com tipagem explícita — nenhuma regra de negócio vive aqui.
 * ---------------------------------------------------------------------------
 */

/**
 * Os seis tipos de fitamento que `parseFitamentoPhrase` pode devolver (ou
 * `null` quando o texto não menciona fita nenhuma):
 *   'none-explicit' → "não precisa fita" / "sem fita" / "só cortar"
 *   'all'           → "fita tudo" / "fitado os 4 lados"
 *   'maior-um'      → fita em uma borda do lado maior
 *   'maior-dois'    → fita nas duas bordas do lado maior
 *   'menor-um'      → fita em uma borda do lado menor
 *   'menor-dois'    → fita nas duas bordas do lado menor
 *   'maior-um-menor-um' / 'maior-dois-menor-um' / 'maior-um-menor-dois' → combinações ("um lado maior e um menor")
 */
export type FitamentoType =
  | 'none-explicit'
  | 'all'
  | 'maior-um'
  | 'maior-dois'
  | 'menor-um'
  | 'menor-dois'
  | 'maior-um-menor-um'
  | 'maior-dois-menor-um'
  | 'maior-um-menor-dois';

/** Os quatro booleanos finais de fita: C1/C2 (bordas do comprimento) e L1/L2 (bordas da largura). */
export interface FitaState {
  c1: boolean;
  c2: boolean;
  l1: boolean;
  l2: boolean;
}

/** Função que devolve um novo id único por peça (fornecida por quem chama). */
export type NextIdFn = () => string;

/**
 * Material / complemento / função / fita / espessura em vigor no ponto da
 * mensagem em que uma peça aparece. O mesmo objeto também é usado como
 * "contexto" de um item de conferência (ver DiscardedItem) e pode ser
 * mutado retroativamente por analyzeText quando a informação correspondente
 * só é declarada mais abaixo na mensagem.
 */
export interface ParseContext {
  material: string;
  complemento: string;
  funcao: string;
  fitaType: FitamentoType | null;
  thicknessMm: number | null;
}

/**
 * Resultado de extractHeaderInfo: informação lida de uma linha de material
 * ("MDF ..."), antes de virar o contexto corrente.
 */
export interface HeaderInfo {
  material: string;
  fitamento: FitamentoType | null;
  thickness: number | null;
  /** O cabeçalho deu duas espessuras ("3 mm ou 6 mm"): `thickness` é a maior e aqui estão as duas. */
  thicknessOptions?: number[];
  /** Papel das peças que a própria linha do material informa depois do nome ("MDF branco. Fundo.", "MDF Gianduia fundos"). */
  funcao?: string;
}

/**
 * Forma de uma peça ANTES de finalizePiece ser chamada: `fitaType` e
 * `customFita` ainda guardam a intenção declarada (tipo de fitamento ou
 * fita explícita colada a um número), e `fita` (os quatro booleanos finais)
 * ainda não foi calculado. `thicknessMm` pode ainda ser `null` se a
 * espessura só for declarada mais abaixo na mensagem (preenchida
 * retroativamente por analyzeText antes de finalizePiece rodar).
 *
 * `id` é preenchido pelo chamador (`nextId()`) imediatamente após a peça
 * ser construída por buildPieceFromMatch — nunca é lido antes disso.
 *
 * `pendingThreeLados` só existe quando a linha trazia o código "3L" (ver
 * fita-codes.ts): 3 dos 4 lados fitados, mas ambíguo entre "2 lados
 * maiores + 1 menor" e "2 lados menores + 1 maior" — fica `true` até a
 * pergunta correspondente ser respondida na interface, com `customFita`
 * provisoriamente "sem nenhum lado" nesse meio tempo.
 *
 * `fitaUnknown` fica `true` quando a peça chegou ao fim da interpretação
 * SEM nenhuma informação de fita — nem um tipo (`fitaType`) resolvido, nem
 * fita explícita por lado (`customFita`). Diferente de `fitaType ===
 * 'none-explicit'` (que também é o valor usado quando o texto realmente
 * disse "sem fita"/"não precisa" — ver parseFitamentoPhrase), este
 * sinalizador distingue os dois casos: "o usuário decidiu que não tem
 * fita" (não marcado) de "ninguém disse nada sobre fita" (marcado) — só o
 * segundo caso deve disparar a pergunta correspondente na interface. Ver
 * markFitaUnknownIfNeeded em finalize.ts.
 */
export interface RawPiece {
  id: string;
  material: string;
  complemento: string;
  funcao: string;
  qtd: number;
  compr: number;
  larg: number;
  thicknessMm: number | null;
  fitaType: FitamentoType | null;
  customFita: FitaState | null;
  isOverride: boolean;
  note: string;
  pendingThreeLados?: boolean;
  fitaUnknown?: boolean;
  /**
   * Quais medidas foram escritas com ponto decimal de verdade ("44.3") numa
   * linha de texto livre. Quando o usuário diz que as medidas estão em mm,
   * essas (e só essas) são tratadas como cm — ver convertPieceToMm. Ausente
   * em peças vindas de tabela (PDF/planilha), onde o ponto é só formatação.
   * `meters`: a medida está escrita em metros no meio de uma lista em cm
   * ("2.20" = 2,20 m, ver isMeterNotation) — convertPieceToMm usa ×1000 nela.
   */
  cmDecimals?: { compr: boolean; larg: boolean; meters?: { compr: boolean; larg: boolean } };
  /**
   * Suposições que o parser fez nesta peça sem a lista dizer (ex: "um lado"
   * lido como lado maior). A conferência mostra cada uma na coluna Obs., para
   * quem revisa saber onde olhar com mais atenção.
   */
  assumptions?: string[];
}

/**
 * Forma de uma peça DEPOIS de finalizePiece: `fita` contém os quatro
 * booleanos finais (calculados a partir de `customFita` ou `fitaType`), e
 * `material` já inclui a espessura no rótulo (ex: "MDF branco 15mm").
 * `wasInverted` só existe depois de convertPieceToMm, quando a regra do
 * sentido do veio (ver grain-rule.ts) trocou comprimento e largura.
 *
 * `fitaType`, `customFita` e `thicknessMm` continuam presentes no objeto
 * (o parser legado nunca os remove, apenas os mutou nesse ponto) — daí
 * Piece estender RawPiece em vez de substituir seus campos.
 *
 * `suspiciouslySmall` também só existe depois de convertPieceToMm: sinaliza
 * quando compr ou larg (já em mm) ficou abaixo do plausível para uma peça
 * de corte real (ver MIN_PLAUSIBLE_PIECE_MM em finalize.ts) — comum quando
 * uma mensagem mistura unidades (a maioria em cm, uma medida específica em
 * metros) e o fator de conversão escolhido não serve para todas ao mesmo
 * tempo. Não corrige nada sozinho, só marca a peça para revisão manual.
 */
export interface Piece extends RawPiece {
  fita: FitaState;
  wasInverted?: boolean;
  suspiciouslySmall?: boolean;
}

/** Um item que não pôde virar peça e foi para a lista de conferência. */
export interface DiscardedItem {
  text: string;
  suggested: string | null;
  context: ParseContext;
  /** Linha (a partir de 1) do texto colado em que o item está, para o vendedor achar na lista dele. Ausente quando não foi possível localizar. */
  line?: number;
  /** Texto que explica o item (ex: a descrição da peça de uma tabela), mostrado junto da linha em vez de dentro do campo de edição. */
  label?: string;
  /** Texto que o campo de edição traz já preenchido, no lugar de `text` (ex: só as medidas, esperando a quantidade). */
  editText?: string;
}

/** Opções de analyzeText. */
export interface AnalyzeOptions {
  /** O que o terceiro número de "230x25x4" é, quando a lista não deixa claro (ver resolveThreeNumberLines). */
  thirdNumber?: 'quantity' | 'thickness';
}

/** Resultado de analyzeText: peças reconhecidas, itens de conferência e um sinalizador de material mencionado. */
export interface AnalyzeResult {
  pieces: Piece[];
  discarded: DiscardedItem[];
  materialMentioned: boolean;
  /**
   * Total de peças que a própria lista informa ("Total de peças: 116"). A
   * interface compara com a soma das quantidades lidas e avisa se não bater.
   * Ausente quando a lista não informa.
   */
  statedTotal?: number;
  /**
   * A lista tem linhas "A x B x N" em que o terceiro número pode ser espessura
   * ou quantidade. Essas linhas foram para a conferência: quem chama pergunta
   * ao usuário e analisa de novo com AnalyzeOptions.thirdNumber.
   */
  thirdNumberAmbiguous?: boolean;
  /**
   * Fator para converter as medidas em milímetros quando a própria mensagem
   * diz a unidade (ex: "As medidas seguem em milímetros" → 1; "em cm" → 10;
   * "em metros" → 1000). Ausente quando a mensagem não diz — aí a interface
   * pergunta.
   */
  unitFactor?: number;
}
