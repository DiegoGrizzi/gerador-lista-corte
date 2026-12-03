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
 * O texto corrido do Tesseract lê isso linha por linha atravessando as
 * colunas ("2 peças 3 peças", "MDF branco 15 mm MDF branco 15 mm") e mistura os
 * grupos. Aqui as palavras ficam com a posição e cada coluna vira um bloco
 * seu: quantidade, medida, material e, por último, a frase de fita que fica
 * em cima do bloco no desenho. Só entra em ação quando o texto corrido tem duas
 * quantidades ("N peças") na mesma linha: foto de tabela ou de lista comum não
 * muda.
 * ---------------------------------------------------------------------------
 */
import type { OcrWord } from '../pdf/table-reconstruct.js';

/** Duas ou mais quantidades "N peças" na mesma linha do texto corrido: grupos lado a lado. */
export function hasSideBySideGroups(text: string): boolean {
  return text.split('\n').some((line) => (line.match(/\b\d+\s*pe[çc]as?\b/gi) ?? []).length >= 2);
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

/**
 * Reescreve o texto de cada coluna na ordem de leitura de um grupo (quantidade,
 * medida, material, fita). Devolve null quando não acha pelo menos dois
 * grupos numa mesma fileira de quantidades.
 */
export function reconstructColumnGroups(words: OcrWord[]): string | null {
  const lines = groupIntoLines(words);

  // Âncoras: o "N" de cada "N peças".
  const anchors: Array<{ left: number; top: number; height: number }> = [];
  for (const line of lines) {
    line.words.forEach((word, index) => {
      const next = line.words[index + 1];
      if (/^\d+$/.test(word.text) && next && /^pe[çc]as?$/i.test(next.text)) {
        anchors.push({ left: word.left, top: word.top, height: Math.max(word.height, next.height) });
      }
    });
  }
  if (anchors.length < 2) return null;
  const rowTop = Math.min(...anchors.map((anchor) => anchor.top));
  const height = anchors.reduce((sum, anchor) => sum + anchor.height, 0) / anchors.length;
  const row = anchors.filter((anchor) => Math.abs(anchor.top - rowTop) <= height);
  if (row.length < 2 || row.length !== anchors.length) return null; // só uma fileira de grupos

  // Faixa do desenho: a frase de fita fica até ~8 linhas acima das quantidades; o material, logo abaixo.
  const bandTop = rowTop - height * 8;
  const materialLine = lines
    .filter((line) => line.top > rowTop && line.top < rowTop + height * 8 && /^mdf\b/i.test(line.words[0]?.text ?? ''))
    .pop();
  const bandBottom = (materialLine?.top ?? rowTop + height * 4) + height * 1.8;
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
    const caption: string[] = [];
    for (const line of inBand) {
      const own = line.words.filter((word) => columnOf(word) === column);
      if (own.length === 0) continue;
      (line.top < rowTop - height * 0.6 ? caption : body).push(lineText(own));
    }
    blocks.push([...body, ...(caption.length > 0 ? [caption.join(' ')] : [])].join('\n'));
  }
  return blocks.join('\n\n');
}
