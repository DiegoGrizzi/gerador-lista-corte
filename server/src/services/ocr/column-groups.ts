/**
 * column-groups.ts
 * ---------------------------------------------------------------------------
 * Desenho de lista com os grupos de peças LADO A LADO, cada um com a sua
 * quantidade, medida, material e frase de fita:
 *
 *      2 peças                   3 peças
 *      66 cm (A) x 31 cm (L)     47 cm (A) x 31 cm (L)
 *      MDF branco 15 mm          MDF branco 15 mm
 *
 * ou, em "cartões", com a quantidade entre parênteses ("(2 un.)") e a medida
 * só no desenho (as medidas completas ficam num "Resumo do corte" embaixo).
 *
 * O texto corrido do Tesseract lê isso linha por linha atravessando as
 * colunas ("2 peças 3 peças", "MDF branco 15 mm MDF branco 15 mm") e mistura os
 * grupos. Aqui as palavras ficam com a posição e cada coluna vira um bloco
 * seu: quantidade, medida, material e, por último, a frase de fita que fica
 * em cima do bloco no desenho. Quando uma coluna tem mais de uma chamada de
 * fita (uma por peça desenhada, todas iguais), vale a que o OCR leu melhor.
 * Só entra em ação quando o texto corrido tem duas quantidades na mesma linha:
 * foto de tabela ou de lista comum não muda.
 * ---------------------------------------------------------------------------
 */
import type { OcrWord } from '../pdf/table-reconstruct.js';

const PECAS_RE = /\b\d+\s*pe[çc]as?\b/gi;
const UN_RE = /\(\s*\d+\s*un\.?\s*\)/gi;

/** Duas ou mais quantidades ("N peças" ou "(N un.)") na mesma linha do texto corrido: grupos lado a lado. */
export function hasSideBySideGroups(text: string): boolean {
  return text.split('\n').some((line) => (line.match(PECAS_RE) ?? []).length >= 2 || (line.match(UN_RE) ?? []).length >= 2);
}

/** Verdadeiro se o texto tem cartões "(N un.)": as medidas completas estão no resumo, não nas colunas. */
export function hasUnitCards(text: string): boolean {
  return /^\(\s*\d+\s*un\.?\s*\)$/im.test(text);
}

/** O texto corrido a partir do "Resumo do corte" (sem a legenda da fita de borda), ou null. */
export function summaryFromPlainText(plain: string): string | null {
  const lines = plain.split('\n');
  const start = lines.findIndex((line) => /^\W*resumo\b/i.test(line.trim()));
  if (start < 0) return null;
  return lines
    .slice(start)
    .filter((line) => !/indica[çc][ãa]o\s+da\s+fita/i.test(line))
    .join('\n')
    .trim();
}

interface Line {
  top: number;
  words: OcrWord[];
}

function groupIntoLines(words: OcrWord[]): Line[] {
  const sorted = [...words].sort((a, b) => a.top - b.top || a.left - b.left);
  const lines: Line[] = [];
  for (const word of sorted) {
    const line = lines[lines.length - 1];
    const first = line?.words[0];
    if (line && first && Math.abs(word.top - first.top) <= Math.max(6, first.height * 0.6)) line.words.push(word);
    else lines.push({ top: word.top, words: [word] });
  }
  for (const line of lines) line.words.sort((a, b) => a.left - b.left);
  return lines;
}

const lineText = (words: OcrWord[]): string => words.map((word) => word.text).join(' ');

/** Quantas peças "legíveis" tem o texto de uma chamada de fita: dígitos e palavras de verdade. */
function captionScore(text: string): number {
  return (text.match(/\d/g) ?? []).length * 2 + (text.match(/\b(?:fitar?|lado|de|cm|em|cada|pe[çc]a|e)\b/gi) ?? []).length;
}

/**
 * A chamada de fita de uma coluna. Cada peça desenhada tem a sua chamada, todas
 * iguais, lado a lado: separa pelas palavras "Fitar" e fica com a que o OCR leu melhor.
 */
function captionText(words: OcrWord[], height: number): string {
  const starts = words.filter((word) => /^fit/i.test(word.text)).map((word) => word.left).sort((a, b) => a - b);
  const textOf = (own: OcrWord[]): string => groupIntoLines(own).map((line) => lineText(line.words)).join(' ');
  if (starts.length < 2) return textOf(words);
  const margin = height * 1.5; // o texto de baixo da chamada começa um pouco antes do "Fitar" dela
  const callouts = starts.map((start, index) =>
    words.filter((word) => {
      const wordStart = word.left;
      const after = wordStart >= start - margin;
      const next = starts[index + 1];
      return after && (next == null || wordStart < next - margin);
    }),
  );
  const texts = callouts.map(textOf);
  return texts.reduce((best, text) => (captionScore(text) > captionScore(best) ? text : best), texts[0]!);
}

/**
 * Reescreve o texto de cada coluna na ordem de leitura de um grupo (quantidade,
 * medida, material, fita). Devolve null quando não acha pelo menos dois
 * grupos numa mesma fileira de quantidades.
 */
export function reconstructColumnGroups(words: OcrWord[]): string | null {
  const lines = groupIntoLines(words);

  // Âncoras: a quantidade de cada grupo, "N peças" ou "(N un.)".
  const anchors: Array<{ left: number; top: number; height: number }> = [];
  for (const line of lines) {
    line.words.forEach((word, index) => {
      const next = line.words[index + 1];
      if (!next) return;
      // "Peça 1 Peça 2 ..." (títulos das colunas) não é quantidade: o número vem logo depois de "Peça".
      const previous = line.words[index - 1];
      // (O "peças" da coluna ao lado também vem antes, mas bem longe: só conta se estiver colado.)
      const afterPecaWord =
        !!previous && /^pe[çc]as?$/i.test(previous.text) && word.left - (previous.left + previous.width) < word.height * 1.5;
      const isPecas = /^\d+$/.test(word.text) && /^pe[çc]as?$/i.test(next.text) && !afterPecaWord;
      const isUnits = /^\(\d+$/.test(word.text) && /^un\.?\)$/i.test(next.text);
      if (isPecas || isUnits) anchors.push({ left: word.left, top: word.top, height: Math.max(word.height, next.height) });
    });
  }
  if (anchors.length < 2) return null;
  // A fileira das quantidades é a que tem mais âncoras na mesma altura ("2 peças" soltas do
  // resumo, uma por linha, não formam fileira). Duas fileiras empatadas: não arrisca.
  const rows = anchors
    .map((anchor) => anchors.filter((other) => Math.abs(other.top - anchor.top) <= Math.max(anchor.height, other.height)))
    .sort((a, b) => b.length - a.length);
  const row = rows[0]!;
  if (row.length < 2) return null;
  const tied = rows.find((other) => other.length === row.length && !other.every((anchor) => row.includes(anchor)));
  if (tied) return null; // duas fileiras de grupos
  const rowTop = Math.min(...row.map((anchor) => anchor.top));
  const height = row.reduce((sum, anchor) => sum + anchor.height, 0) / row.length;

  // Faixa do desenho: a frase de fita fica até ~8 linhas acima das quantidades; o material, logo abaixo
  // (e a continuação dele, "ou 6 mm (fundo)", na linha seguinte).
  const bandTop = rowTop - height * 8;
  const lastBodyLine = lines
    .filter(
      (line) =>
        line.top > rowTop &&
        line.top < rowTop + height * 8 &&
        /^(?:mdf|ou)\b/i.test(line.words[0]?.text ?? '') &&
        line.words.length >= 2,
    )
    .pop();
  const bandBottom = (lastBodyLine?.top ?? rowTop + height * 4) + height * 1.3;
  const inBand = lines.filter((line) => line.top >= bandTop && line.top <= bandBottom);

  // Colunas: os vãos largos entre as palavras da fileira da quantidade até o material.
  const spans = words
    .filter((word) => word.top >= rowTop - height * 0.6 && word.top <= bandBottom)
    .map((word) => [word.left, word.left + word.width] as const)
    .sort((a, b) => a[0] - b[0]);
  const boundaries: number[] = [];
  let reach = spans[0]?.[1] ?? 0;
  for (const [start, end] of spans) {
    if (start - reach > height * 3) boundaries.push((reach + start) / 2);
    reach = Math.max(reach, end);
  }
  if (boundaries.length !== row.length - 1) return null;

  const columnOf = (word: OcrWord): number => {
    const center = word.left + word.width / 2;
    return boundaries.filter((boundary) => center > boundary).length;
  };

  const blocks: string[] = [];
  for (let column = 0; column < row.length; column++) {
    const body: string[] = [];
    const captionWords: OcrWord[] = [];
    for (const line of inBand) {
      const own = line.words.filter((word) => columnOf(word) === column);
      if (own.length === 0) continue;
      if (line.top < rowTop - height * 0.6) {
        captionWords.push(...own);
        continue;
      }
      const text = lineText(own);
      // "MDF branco 3 mm" quebrado em duas linhas: "ou 6 mm (fundo)" continua a de cima.
      if (/^ou\b/i.test(text) && body.length > 0) body[body.length - 1] += ' ' + text;
      else body.push(text);
    }
    const caption = captionWords.length > 0 ? captionText(captionWords, height) : '';
    blocks.push([...body, ...(caption ? [caption] : [])].join('\n'));
  }
  return blocks.join('\n\n');
}
