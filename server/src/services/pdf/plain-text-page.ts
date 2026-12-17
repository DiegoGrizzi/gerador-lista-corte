/**
 * plain-text-page.ts
 * ---------------------------------------------------------------------------
 * PDF que é um documento de texto corrido (um Word exportado, por exemplo):
 * a lista de peças é um monte de linhas como
 *
 *   02 PÇ- 77.1 X 9.7  fitar 4 lados
 *   FRAPÊ DE 18MM FILAMENTO ABS
 *
 * sem colunas nem tabela. O texto do PDF é de verdade (sem OCR), então basta
 * devolver cada linha como está: o leitor de listas colhe peças, material e
 * fita dessas linhas do mesmo jeito que lê uma mensagem colada.
 * ---------------------------------------------------------------------------
 */
import type { OcrWord } from './table-reconstruct.js';

/** Uma medida "77.1 x 9.7" no meio da linha: dois números separados por x. */
const MEASURE_RE = /\d[\d.,]*\s*[x×]\s*\d/i;

/** Linhas que precisam parecer peça para a página contar como lista. */
const MIN_PIECE_LINES = 2;

/** Junta as palavras da mesma altura em linhas, de cima para baixo e da esquerda para a direita. */
export function plainTextLines(words: OcrWord[]): string[] {
  const sorted = [...words].sort((a, b) => a.top - b.top || a.left - b.left);
  const rows: OcrWord[][] = [];
  for (const word of sorted) {
    const row = rows[rows.length - 1];
    const first = row?.[0];
    if (row && first && Math.abs(word.top - first.top) <= Math.max(2, first.height * 0.6)) row.push(word);
    else rows.push([word]);
  }
  return rows
    .map((row) => row.sort((a, b) => a.left - b.left).map((word) => word.text).join(' ').trim())
    .filter((line) => line !== '');
}

/** Verdadeiro se as linhas têm pelo menos duas peças escritas como "medida x medida". */
export function looksLikePieceList(lines: string[]): boolean {
  return lines.filter((line) => MEASURE_RE.test(line)).length >= MIN_PIECE_LINES;
}
