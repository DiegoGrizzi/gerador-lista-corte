/**
 * cut-list-table.ts
 * ---------------------------------------------------------------------------
 * Lê o "Plano de corte para a loja" de um projeto de móvel (PDF com texto de
 * verdade), em tabelas com um título de material em cima:
 *
 *   MDF branco 15 mm
 *   Cód.  Peça               Qtd  Medida (mm)  Fita de borda branca    Obs.
 *   M1    Lateral do móvel   2    770 × 394    1 lado de 770 (frente)  Furação pág. 4
 *
 * A fita vem escrita com o tamanho do lado ("2 lados de 394", "4 lados",
 * "sem fita"). O resto do projeto (vistas, furação) não é peça de corte.
 * ---------------------------------------------------------------------------
 */
import type { OcrWord } from './table-reconstruct.js';

export interface CutListTablePage {
  /** Linhas "Função, Quantidade, Comprimento, Largura, Material, Fita C1, C2, L1, L2" (✓ nos lados fitados). */
  rows: string[];
}

const NUM = '\\d+(?:[.,]\\d+)?';
const DIMENSION_RE = new RegExp(`^(${NUM})\\s*[×x]\\s*(${NUM})$`, 'i');
const MATERIAL_TITLE_RE = new RegExp(`^(MDF|MDP|HDF|compensado)\\b(.*?)(${NUM})\\s*mm\\b(.*)$`, 'i');

const sameLine = (a: OcrWord, b: OcrWord): boolean => Math.abs(a.top - b.top) < Math.max(2.5, a.height * 0.5);
const join = (words: OcrWord[]): string => words.map((w) => w.text).join(' ').trim();

/** Linhas de texto da página, de cima para baixo, cada uma com as palavras da esquerda para a direita. */
function textLines(words: OcrWord[]): OcrWord[][] {
  const sorted = [...words].sort((a, b) => a.top - b.top || a.left - b.left);
  const lines: OcrWord[][] = [];
  for (const word of sorted) {
    const line = lines[lines.length - 1];
    if (line && sameLine(line[0]!, word)) line.push(word);
    else lines.push([word]);
  }
  return lines.map((line) => line.sort((a, b) => a.left - b.left));
}

/** "MDF branco 15 mm" e "MDF 6 mm (branco)" -> "MDF Branco 15mm" e "MDF Branco 6mm". */
export function materialFromTitle(title: string): string | null {
  const match = MATERIAL_TITLE_RE.exec(title);
  if (!match) return null;
  const color = `${match[2]} ${match[4]}`.replace(/[()]/g, ' ').trim().replace(/\s+/g, ' ');
  const capitalized = color.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
  return [match[1]!.toUpperCase(), capitalized, `${match[3]}mm`].filter(Boolean).join(' ');
}

/**
 * Lados fitados (C1, C2, L1, L2) pelo texto da coluna de fita. Devolve null se o texto não for
 * entendido ou não bater com as medidas da peça: a linha então vai para a conferência.
 */
export function fitaFromSides(text: string, length: number, width: number): [boolean, boolean, boolean, boolean] | null {
  const clean = text.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean === '' || clean === '-' || clean === '—' || clean === 'sem fita') return [false, false, false, false];
  if (/^(4|quatro) lados$/.test(clean)) return [true, true, true, true];

  let onLength = 0;
  let onWidth = 0;
  for (const part of clean.split('+')) {
    const match = new RegExp(`^\\s*([12]) lados? de (${NUM})\\s*$`).exec(part);
    if (!match) return null;
    const count = Number(match[1]);
    const side = Number(match[2]!.replace(',', '.'));
    // Peça quadrada: o primeiro grupo citado vai no comprimento, o seguinte na largura.
    if (side === length && (side !== width || onLength === 0)) onLength += count;
    else if (side === width) onWidth += count;
    else return null;
  }
  if (onLength > 2 || onWidth > 2) return null;
  return [onLength >= 1, onLength >= 2, onWidth >= 1, onWidth >= 2];
}

interface Columns {
  name: number;
  qty: number;
  dim: number;
  fita: number;
  end: number;
}

/** Cabeçalho "Cód. Peça Qtd Medida (mm) Fita ... Obs.": devolve onde começa cada coluna. */
function headerColumns(line: OcrWord[]): Columns | null {
  const find = (pattern: RegExp): OcrWord | undefined => line.find((w) => pattern.test(w.text));
  const name = find(/^Peça$/);
  const qty = find(/^Qtd\.?$/);
  const dim = find(/^Medida$/);
  const fita = find(/^Fita$/);
  if (!name || !qty || !dim || !fita || !find(/^\(mm\)$/)) return null;
  const notes = find(/^Obs\.?$/);
  const margin = 4;
  return {
    name: name.left - margin,
    qty: qty.left - margin,
    dim: dim.left - margin,
    fita: fita.left - margin,
    end: notes ? notes.left - margin : Infinity,
  };
}

interface Row {
  code: string;
  name: string;
  qty: string;
  dim: string;
  fita: string;
  material: string;
}

function toTsv(row: Row): string {
  const dimension = DIMENSION_RE.exec(row.dim)!;
  const length = dimension[1]!.replace(',', '.');
  const width = dimension[2]!.replace(',', '.');
  const name = [row.code, row.name].filter(Boolean).join(' ');
  const fita = fitaFromSides(row.fita, Number(length), Number(width));
  const qty = /^\d+$/.test(row.qty) ? row.qty : null;
  if (!qty || !fita) {
    const problem = qty ? `FITA NÃO LIDA ("${row.fita}")` : 'QUANTIDADE NÃO LIDA';
    return [`${problem} ${name} ${qty ?? ''}`.trim(), '0', length, width, row.material, '', '', '', ''].join('\t');
  }
  return [name, qty, length, width, row.material, ...fita.map((on) => (on ? '✓' : ''))].join('\t');
}

/** Lê as tabelas de corte da página. Devolve null se ela não tiver nenhuma. */
export function readCutListTablePage(words: OcrWord[]): CutListTablePage | null {
  const rows: Row[] = [];
  let title: string | null = null;
  let columns: Columns | null = null;
  let lastRow: { row: Row; top: number; height: number } | null = null;

  for (const line of textLines(words)) {
    const material = materialFromTitle(join(line));
    if (material) {
      title = material;
      columns = null;
      continue;
    }
    const header = headerColumns(line);
    if (header) {
      columns = header;
      lastRow = null;
      continue;
    }
    if (!columns) continue;

    const between = (from: number, to: number): string => join(line.filter((w) => w.left >= from && w.left < to));
    const dim = between(columns.dim, columns.fita);
    const fita = between(columns.fita, columns.end);
    if (DIMENSION_RE.test(dim)) {
      const row: Row = {
        code: between(0, columns.name),
        name: between(columns.name, columns.qty),
        qty: between(columns.qty, columns.dim),
        dim,
        fita,
        material: title ?? '',
      };
      rows.push(row);
      lastRow = { row, top: line[0]!.top, height: line[0]!.height };
    } else if (lastRow && fita.startsWith('+') && line[0]!.top - lastRow.top < lastRow.height * 2.5) {
      // Célula de fita que quebrou de linha: "... + 2 lados de 394".
      lastRow.row.fita += ` ${fita}`;
    }
  }
  return rows.length > 0 ? { rows: rows.map(toTsv) } : null;
}
