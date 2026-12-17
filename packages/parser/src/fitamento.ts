/**
 * fitamento.ts
 * ---------------------------------------------------------------------------
 * Interpretação de frases de fitamento e tradução do tipo detectado nas
 * quatro bordas reais da peça. Ver equivalentes no parser.js legado.
 * ---------------------------------------------------------------------------
 */

import { computeFitaFromCounts } from './fita-codes.js';
import type { FitamentoType, FitaState } from './types.js';

/**
 * Junto de cada frase "clássica" ("dois lados maior", "lado menor"...),
 * também reconhece a abreviação comum em anotação rápida: só o número
 * (1 ou 2, por extenso "um"/"dois" ou em algarismo) direto com o
 * adjetivo, sem a palavra "lado(s)" ("1 menor", "2 maior"). Ancorada ao
 * texto inteiro (tolerando pontuação/espaço sobrando nas pontas, comum
 * quando a frase é o resto de uma linha de peça, ex: um "." sobrando de
 * "73x1,20. 2 menor") — evita capturar por engano uma linha inteira não
 * relacionada que só contenha a palavra em algum lugar (ex: "sem
 * puxador").
 */
const JUNK = '[.,;:\\s]*';
const BARE_SEM_RE = new RegExp('^' + JUNK + 'sem' + JUNK + '$');
/** "fitada", "todas fitadas", "tudo fitado": só isso, sem dizer os lados: vale os 4 lados. */
const BARE_FITADA_RE = new RegExp('^' + JUNK + '(?:(?:tod[ao]s?|tudo)\\s+)?fitad[ao]s?' + JUNK + '$');
const DOIS_MAIOR_SHORTHAND_RE = new RegExp(
  '^' + JUNK + '(?:dois?|2)\\s*(?:lados?\\s+)?(?:maior(?:es)?|grandes?)' + JUNK + '$',
);
const DOIS_MENOR_SHORTHAND_RE = new RegExp(
  '^' + JUNK + '(?:dois?|2)\\s*(?:lados?\\s+)?(?:menor(?:es)?|pequen[oa]s?)' + JUNK + '$',
);
const UM_MAIOR_SHORTHAND_RE = new RegExp('^' + JUNK + '1\\s*(?:lados?\\s+)?(?:maior|grande)' + JUNK + '$');
const UM_MENOR_SHORTHAND_RE = new RegExp('^' + JUNK + '1\\s*(?:lados?\\s+)?(?:menor|pequen[oa])' + JUNK + '$');

/**
 * "um lado maior e um menor", "2 lados maior e um menor", "dois lados menor e
 * um maior": quantas bordas de cada par levam fita, na ordem em que vierem.
 */
const COUNT_WORD = '(um|uma|1|dois|duas|2)';
const SIDE_WORD = '(maior(?:es)?|grandes?|menor(?:es)?|pequen[oa]s?)';
const COMBINED_SIDES_RE = new RegExp(
  '\\b' + COUNT_WORD + '\\s+lados?\\s+' + SIDE_WORD + '\\s*(?:e|,|\\+)\\s*(?:' + COUNT_WORD + '\\s+)?(?:lados?\\s+)?' + SIDE_WORD,
);

/**
 * "3lados 2menor 1maior", "fita 3 lados 2 maior 1 menor": a quantidade vem colada à
 * palavra, sem "lado(s)" entre elas. Duas partes, uma de cada tipo.
 */
const COUNTED_PAIR_RE = new RegExp(
  '\\b' + COUNT_WORD + '\\s*(?:lados?\\s+)?' + SIDE_WORD + '\\s*(?:e|,|\\+)?\\s*' + COUNT_WORD + '\\s*(?:lados?\\s+)?' + SIDE_WORD,
);

function countedPairType(lower: string): FitamentoType | null {
  const match = COUNTED_PAIR_RE.exec(lower);
  if (!match) return null;
  const count = (word: string): number => (/^(?:um|uma|1)$/.test(word) ? 1 : 2);
  const isMaior = (word: string): boolean => /^(?:maior|grande)/.test(word);
  if (isMaior(match[2]!) === isMaior(match[4]!)) return null;
  const maior = isMaior(match[2]!) ? count(match[1]!) : count(match[3]!);
  const menor = isMaior(match[2]!) ? count(match[3]!) : count(match[1]!);
  if (maior === 2 && menor === 2) return 'all';
  if (maior === 1 && menor === 1) return 'maior-um-menor-um';
  return maior === 2 ? 'maior-dois-menor-um' : 'maior-um-menor-dois';
}

function combinedSidesType(lower: string): FitamentoType | null {
  const match = COMBINED_SIDES_RE.exec(lower);
  if (!match) return null;
  const count = (word: string): number => (/^(?:um|uma|1)$/.test(word) ? 1 : 2);
  const isMaior = (word: string): boolean => /^(?:maior|grande)/.test(word);
  if (isMaior(match[2]!) === isMaior(match[4]!)) return null; // "maior e maior" não é combinação
  // "um lado maior e menor": sem número na segunda parte, vale uma borda.
  const secondCount = match[3] ?? 'um';
  const maior = isMaior(match[2]!) ? count(match[1]!) : count(secondCount);
  const menor = isMaior(match[2]!) ? count(secondCount) : count(match[1]!);
  if (maior === 2 && menor === 2) return 'all';
  if (maior === 1 && menor === 1) return 'maior-um-menor-um';
  return maior === 2 ? 'maior-dois-menor-um' : 'maior-um-menor-dois';
}

/**
 * Interpreta uma frase sobre fitamento e devolve um dos tipos abaixo,
 * ou null se o texto não menciona fita nenhuma:
 *   'none-explicit' → "não precisa fita" / "sem fita" / "só cortar" / "sem"
 *   'all'           → "fita tudo" / "fitado os 4 lados"
 *   'maior-um'      → fita em uma borda do lado maior (ex: "lado maior", "1 maior")
 *   'maior-dois'    → fita nas duas bordas do lado maior (ex: "dois lados maior", "2 maior")
 *   'menor-um'      → fita em uma borda do lado menor (ex: "lado menor", "1 menor")
 *   'menor-dois'    → fita nas duas bordas do lado menor (ex: "dois lados menor", "2 menor")
 */
export function parseFitamentoPhrase(text: string): FitamentoType | null {
  const lower = text.toLowerCase();
  if (/n[aã]o\s+precisa|sem\s+(?:fita|revestimento)|s[oó]\s+cortar/.test(lower) || BARE_SEM_RE.test(lower)) return 'none-explicit';
  if (/(?:4|quatro)\s*lados?|fita\s*tudo|tudo\s*fita/.test(lower) || BARE_FITADA_RE.test(lower)) return 'all';
  const combined = combinedSidesType(lower) ?? countedPairType(lower);
  if (combined) return combined;
  if (/\b(?:dois?|2)\s+lados?\s+(maior|grande)/.test(lower) || DOIS_MAIOR_SHORTHAND_RE.test(lower)) return 'maior-dois';
  if (/\b(?:dois?|2)\s+lados?\s+(menor|pequen[oa])/.test(lower) || DOIS_MENOR_SHORTHAND_RE.test(lower)) return 'menor-dois';
  if (/lado\s+(maior|grande)|parte\s+(maior|grande)/.test(lower) || UM_MAIOR_SHORTHAND_RE.test(lower)) return 'maior-um';
  if (/lado\s+(menor|pequen[oa])|parte\s+(menor|pequen[oa])/.test(lower) || UM_MENOR_SHORTHAND_RE.test(lower)) return 'menor-um';
  return null;
}

/**
 * Uma parte da fita por medida: "1 lado de 405", "2 lados 450", "Fita 1 lado
 * 163", "e 1 lado de 1480". A palavra "fita" e o "e"/vírgula na frente são
 * levados junto, para sumirem do que sobra da linha.
 */
const FITA_SIDES_PART_RE =
  /(?:\bfit\w*\s+(?:em\s+)?)?(?:(?:\be\b|[,;])\s*)?\b(um|uma|1|dois|duas|2)\s+lados?\s+(?:d[eoa]\s+)?(\d+(?:[.,]\d+)?)(?:\s*(?:cm|mm)\b)?(?![\d.,]\d)/gi;

/**
 * Fita pela medida do lado: "Fita 1 lado 163" numa peça 163 x 55 = uma borda
 * do lado de 163 (o comprimento); "2 lados 55" = as duas bordas da largura;
 * "1 lado de 405 e 1 lado de 1480" = uma borda de cada. Devolve as bordas e o
 * que sobra do texto sem essas frases. Devolve null quando não há frase desse
 * tipo ou alguma medida não bate com o comprimento nem com a largura da peça
 * (nesse caso a pergunta de fita segue para quem conferir). Peça quadrada: a
 * primeira medida vale o comprimento e a segunda, a largura.
 */
export function parseFitaBySideDimension(
  text: string,
  comprimento: number,
  largura: number,
): { fita: FitaState; rest: string } | null {
  const close = (a: number, b: number): boolean => Math.abs(a - b) < 0.05;
  const fita: FitaState = { c1: false, c2: false, l1: false, l2: false };
  let found = 0;
  let valid = true;
  const rest = text.replace(FITA_SIDES_PART_RE, (_all, count: string, measureText: string) => {
    found++;
    const sides = /^(?:um|uma|1)$/i.test(count) ? 1 : 2;
    const measure = Number(measureText.replace(',', '.'));
    if (close(measure, comprimento) && !fita.c1) {
      fita.c1 = true;
      fita.c2 = sides === 2;
    } else if (close(measure, largura) && !fita.l1) {
      fita.l1 = true;
      fita.l2 = sides === 2;
    } else {
      valid = false;
    }
    return ' ';
  });
  if (found === 0 || !valid) return null;
  return { fita, rest: rest.replace(/\(\s*\)/g, ' ').replace(/\s+/g, ' ').trim() };
}

/**
 * Traduz um tipo de fitamento (ver parseFitamentoPhrase) nas quatro bordas
 * reais da peça: C1/C2 (bordas do comprimento) e L1/L2 (bordas da largura).
 * Quando o tipo é "um lado" ou "dois lados", a comparação comprimento x
 * largura decide qual par de bordas recebe a fita.
 */
export function resolveFitaFromType(
  type: FitamentoType | null,
  comprimento: number,
  largura: number,
): FitaState {
  const none: FitaState = { c1: false, c2: false, l1: false, l2: false };
  if (!type || type === 'none-explicit') return none;
  if (type === 'all') return { c1: true, c2: true, l1: true, l2: true };

  const largMaior = largura > comprimento;
  const largMenor = largura < comprimento;

  if (type === 'maior-um')
    return largMaior ? { c1: false, c2: false, l1: true, l2: false } : { c1: true, c2: false, l1: false, l2: false };
  if (type === 'maior-dois')
    return largMaior ? { c1: false, c2: false, l1: true, l2: true } : { c1: true, c2: true, l1: false, l2: false };
  if (type === 'maior-um-menor-um') return computeFitaFromCounts(comprimento, largura, 1, 1);
  if (type === 'maior-dois-menor-um') return computeFitaFromCounts(comprimento, largura, 2, 1);
  if (type === 'maior-um-menor-dois') return computeFitaFromCounts(comprimento, largura, 1, 2);
  if (type === 'menor-um')
    return largMenor ? { c1: false, c2: false, l1: true, l2: false } : { c1: true, c2: false, l1: false, l2: false };
  if (type === 'menor-dois')
    return largMenor ? { c1: false, c2: false, l1: true, l2: true } : { c1: true, c2: true, l1: false, l2: false };
  return none;
}
