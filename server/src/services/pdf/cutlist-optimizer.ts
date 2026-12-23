/**
 * cutlist-optimizer.ts
 * ---------------------------------------------------------------------------
 * Relatório do CutList Optimizer. O PDF é uma imagem (o único texto é o "1/3"
 * do rodapé), então tudo vem do OCR.
 *
 * A página 1 tem no topo a lista pedida ("Painéis 1370×480 Meio x1 \ ...") e as
 * chapas ("Stock 2740×1830 Branco 15 mm x3"). É dela que saem quantidade, nome e
 * a ordem comprimento × largura. Cada página é uma chapa, com o nome dela em cima
 * do desenho e uma tabela "Painel | Nome | Qtd": servem para saber de que chapa
 * (material) cada peça é, quando há mais de uma. A quantidade dessas tabelas o
 * OCR lê mal ("2" vira "a") e não é usada. O relatório não diz nada sobre fita.
 * ---------------------------------------------------------------------------
 */
import type { OcrWord } from './table-reconstruct.js';

export const CUTLIST_OPTIMIZER_HEADER = 'Função\tQuantidade\tComprimento\tLargura\tMaterial';

interface Entry {
  length: number;
  width: number;
  name: string;
  /** null: o OCR não leu o "x2". */
  qty: number | null;
}

interface Sheet {
  /** Nomes de chapa escritos na página (para casar com a lista de chapas da página 1). */
  labels: string[];
  /** Linhas da tabela "Painel | Nome | Qtd" da chapa. */
  rows: { length: number; width: number; name: string }[];
}

export interface CutlistState {
  panels: Entry[];
  stocks: string[];
  sheets: Sheet[];
}

export function newCutlistState(): CutlistState {
  return { panels: [], stocks: [], sheets: [] };
}

const DIMENSION_TOKEN_RE = /^(\d{2,5})[x×](\d{2,5})$/i;
/** "x2", e também "2x2" quando o OCR cola o fim do nome ("Lateral 2") no "x2". */
const QTY_TOKEN_RE = /^(.*?)[x×](\d{1,4})$/i;

const normalize = (text: string): string => text.toLowerCase().replace(/[^a-z0-9à-ú]/g, '');

/** Agrupa as palavras em linhas, de cima para baixo, cada linha da esquerda para a direita. */
function toLines(words: OcrWord[]): OcrWord[][] {
  const lines: { center: number; words: OcrWord[] }[] = [];
  for (const word of [...words].sort((a, b) => a.top - b.top)) {
    const center = word.top + word.height / 2;
    const line = lines.find((l) => Math.abs(l.center - center) < Math.max(8, word.height * 0.6));
    if (line) line.words.push(word);
    else lines.push({ center, words: [word] });
  }
  return lines.sort((a, b) => a.center - b.center).map((l) => l.words.sort((a, b) => a.left - b.left));
}

/** "1370x480 Meio x1 \ 1680x550 Base x2 ...": cada item começa na medida e vai até a próxima. */
function parseEntries(tokens: string[]): Entry[] {
  const entries: Entry[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const dimension = DIMENSION_TOKEN_RE.exec(tokens[i]!);
    if (!dimension) continue;
    let end = i + 1;
    while (end < tokens.length && !DIMENSION_TOKEN_RE.test(tokens[end]!)) end++;
    const segment = tokens.slice(i + 1, end);
    let qtyIndex = -1;
    for (let j = segment.length - 1; j >= 0; j--) {
      if (QTY_TOKEN_RE.test(segment[j]!)) {
        qtyIndex = j;
        break;
      }
    }
    // Depois da quantidade só sobra a barra "\" que separa os itens, lida como "1", "Y", "+".
    const qtyMatch = qtyIndex >= 0 ? QTY_TOKEN_RE.exec(segment[qtyIndex]!)! : null;
    const nameTokens = qtyMatch ? [...segment.slice(0, qtyIndex), qtyMatch[1]!] : segment;
    entries.push({
      length: Number(dimension[1]),
      width: Number(dimension[2]),
      name: nameTokens.join(' ').replace(/\s+/g, ' ').trim(),
      qty: qtyMatch ? Number(qtyMatch[2]) : null,
    });
  }
  return entries;
}

/**
 * Lê uma página do relatório e guarda o que achou em `state`. Devolve false se a
 * página não for do CutList Optimizer (ou se nada dela pôde ser lido).
 */
export function readCutlistOptimizerPage(words: OcrWord[], state: CutlistState): boolean {
  if (!words.some((w) => w.text === 'CutList') || !words.some((w) => w.text === 'Optimizer')) return false;
  const pageRight = Math.max(...words.map((w) => w.left + w.width));
  const lines = toLines(words);

  // Cabeçalho da página 1: rótulos "Painéis" e "Stock" na coluna da direita.
  const headerLabel = words.find((w) => /^(Painéis|Paineis|Panels)$/.test(w.text) && w.left > pageRight * 0.3);
  const stockLabel = headerLabel
    ? words.find((w) => w.text === 'Stock' && w.top > headerLabel.top && Math.abs(w.left - headerLabel.left) < 40)
    : undefined;
  let headerBottom = 0;
  let panels: Entry[] = [];
  if (headerLabel && stockLabel) {
    headerBottom = stockLabel.top + stockLabel.height * 2;
    const inHeader = (w: OcrWord): boolean => w.left > headerLabel.left + headerLabel.width;
    const region = (from: number, to: number): string[] =>
      lines.flatMap((line) =>
        line.filter((w) => inHeader(w) && w.top + w.height / 2 >= from && w.top + w.height / 2 < to).map((w) => w.text),
      );
    panels = parseEntries(region(headerLabel.top - 5, stockLabel.top - 5));
    const stocks = parseEntries(region(stockLabel.top - 5, headerBottom));
    state.stocks.push(...stocks.map((s) => s.name).filter(Boolean));
    state.panels.push(...panels);
  }

  // Tabela "Painel | Nome | Qtd" da chapa, na coluna da esquerda, até a tabela de cortes.
  const sheet: Sheet = { labels: [], rows: [] };
  const tableAt = lines.findIndex((l) => l[0]?.text === 'Painel' && l.some((w) => w.text === 'Nome'));
  if (tableAt >= 0) {
    const head = lines[tableAt]!;
    const nameAt = head.findIndex((w) => w.text === 'Nome');
    const qtyLeft = head[nameAt + 1]?.left ?? pageRight * 0.22;
    for (const line of lines.slice(tableAt + 1)) {
      const left = line.filter((w) => w.left < pageRight * 0.3);
      if (left.some((w) => w.text === 'Corte')) break;
      const dimension = DIMENSION_TOKEN_RE.exec(left[0]?.text ?? '');
      if (!dimension) continue;
      const name = left
        .slice(1)
        .filter((w) => w.left < qtyLeft - 15)
        .map((w) => w.text)
        .join(' ');
      sheet.rows.push({ length: Number(dimension[1]), width: Number(dimension[2]), name });
    }
  }
  for (const line of lines) {
    const label = line.filter((w) => w.left > pageRight * 0.6 && w.top > headerBottom);
    if (label.length > 0) sheet.labels.push(normalize(label.map((w) => w.text).join('')));
  }
  if (sheet.rows.length === 0 && panels.length === 0) return false;
  state.sheets.push(sheet);
  return true;
}

/** Chapa de uma peça: a das páginas cuja tabela traz a medida dela. "" quando não dá para saber. */
function materialOf(entry: Entry, state: CutlistState): string {
  if (state.stocks.length === 1) return state.stocks[0]!;
  const sameSize = (row: { length: number; width: number }): boolean =>
    (row.length === entry.length && row.width === entry.width) ||
    (row.length === entry.width && row.width === entry.length);
  const materialsWhere = (matches: (row: Sheet['rows'][number]) => boolean): Set<string> =>
    new Set(
      state.sheets
        .filter((sheet) => sheet.rows.some(matches))
        .flatMap((sheet) => state.stocks.filter((stock) => sheet.labels.includes(normalize(stock)))),
    );
  let found = materialsWhere(sameSize);
  // Mesma medida em chapas diferentes: o nome desempata.
  if (found.size > 1) found = materialsWhere((row) => sameSize(row) && normalize(row.name) === normalize(entry.name));
  return found.size === 1 ? [...found][0]! : '';
}

/** As linhas da tabela do relatório, na ordem da lista da página 1. */
export function cutlistOptimizerRows(state: CutlistState): string[] {
  return state.panels.map((entry, index) => {
    const material = materialOf(entry, state).replace(/(\d)\s+mm\b/i, '$1mm');
    const name =
      entry.qty == null ? `QUANTIDADE NÃO LIDA (página 1, linha ${index + 1}): ${entry.name}` : entry.name;
    return [name, entry.qty ?? 0, entry.length, entry.width, material].join('\t');
  });
}
