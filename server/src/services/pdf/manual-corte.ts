/**
 * manual-corte.ts
 * ---------------------------------------------------------------------------
 * Lê o "plano de corte" de um manual técnico de móvel (PDF com texto de verdade, feito
 * à mão ou por um gerador de documentos), em tabelas assim:
 *
 *   Cód.  Qtd.  Nome da Peça           Medidas (cm)   Posição e Fitagem
 *   A1    1     Lateral Externa        220,0 × 30,0   Fecha a extremidade esquerda; fitar frente e base
 *               Esquerda
 *
 * O texto de uma célula quebra em várias linhas, então cada linha da tabela vai do código
 * (A1, B10, C3...) até o código seguinte. Só entram as tabelas com a coluna "Medidas": as de
 * ferragem ("Dimensão / Especificação") não são peças de corte.
 *
 * A fita vem escrita na última coluna: "fitar frente" é o lado maior, "fitar base" é o lado
 * menor, "fitar 4 lados" são os quatro. A cor e a espessura do material vêm do título da
 * seção ("PEÇAS AMADEIRADAS (MDF 15 MM)"), do "(15 mm)" no nome da peça e da tabela de
 * chapas ("MDF 15 mm Amadeirado (2 faces)") do começo do manual.
 * ---------------------------------------------------------------------------
 */
import { fitaCells } from './plani-list.js';
import type { OcrWord } from './table-reconstruct.js';

/** Chapa da tabela de materiais do manual. */
export interface ManualMaterial {
  thickness: number;
  color: string;
}

/** O que uma página deixa para as seguintes: o manual traz o material no começo e o título da seção antes da tabela. */
export interface ManualState {
  materials: ManualMaterial[];
  /** Espessura e cor do último título de seção ("PEÇAS AMADEIRADAS (MDF 15 MM)"). */
  heading: { thickness?: number; color?: string } | null;
  /** Cores de chapa que algum título já reivindicou (o que sobra é das outras seções). */
  claimedColors: Set<string>;
}

export const newManualState = (): ManualState => ({ materials: [], heading: null, claimedColors: new Set() });

export interface ManualPage {
  /** Linhas "Função, Quantidade, Comprimento, Largura, Material, Fita C1, C2, L1, L2" (✓ nos lados fitados). */
  rows: string[];
}

const sameLine = (a: OcrWord, b: OcrWord): boolean => Math.abs(a.top - b.top) < Math.max(2.5, a.height * 0.5);
const normalize = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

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

/** "MDF 15 mm Amadeirado (2 faces)" -> { thickness: 15, color: 'Amadeirado' }, na parte esquerda da página. */
function readMaterials(words: OcrWord[], pageWidth: number): ManualMaterial[] {
  const materials: ManualMaterial[] = [];
  for (const line of textLines(words.filter((w) => w.left < pageWidth * 0.33))) {
    const match = /^MDF\s+(\d+(?:[.,]\d+)?)\s*mm\s+(.+?)\s*\(\d+(?:\s+faces?\)?)?$/i.exec(line.map((w) => w.text).join(' '));
    if (match) materials.push({ thickness: Number(match[1]!.replace(',', '.')), color: match[2]! });
  }
  return materials;
}

/** "3. PLANO DE CORTE — PEÇAS AMADEIRADAS (MDF 15 MM)": cor e espessura do título, se houver. */
function readHeading(line: string, materials: ManualMaterial[]): ManualState['heading'] {
  if (!/^\d+\.\s+PLANO DE CORTE/i.test(line)) return null;
  const thickness = /\(MDF\s+(\d+(?:[.,]\d+)?)\s*MM(?:\s|\))/i.exec(line)?.[1];
  const text = normalize(line);
  const color = materials.find((m) => text.includes(normalize(m.color).slice(0, 7)))?.color;
  return { thickness: thickness ? Number(thickness.replace(',', '.')) : undefined, color };
}

/** Decimal com vírgula em centímetro -> milímetro, sem sobra de ponto flutuante: "49,4" -> "494". */
export function cmToMm(value: string): string {
  const mm = Math.round(Number(value.replace(',', '.')) * 10 * 1000) / 1000;
  return String(mm);
}

/** Lados fitados pelo texto da coluna de posição: só o que vem depois de "fitar" conta. */
export function fitaFromText(description: string): { frente: boolean; base: boolean; all: boolean } {
  const tail = /\bfitar\b(.*)$/i.exec(normalize(description))?.[1] ?? '';
  if (/\b(4|quatro)\s+lados\b/.test(tail)) return { frente: true, base: true, all: true };
  return { frente: /\bfrente\b/.test(tail), base: /\bbase\b/.test(tail), all: false };
}

function pickMaterial(thickness: number | undefined, color: string | undefined, state: ManualState): string {
  const candidates = state.materials.filter((m) => m.thickness === thickness);
  let chosen: ManualMaterial | undefined;
  if (candidates.length === 1) chosen = candidates[0];
  else if (candidates.length > 1) {
    chosen = candidates.find((m) => color && m.color === color) ?? candidates.find((m) => !state.claimedColors.has(m.color)) ?? candidates[0];
  }
  const finalColor = chosen?.color ?? color;
  return ['MDF', finalColor, thickness != null ? `${thickness}mm` : undefined].filter(Boolean).join(' ');
}

/**
 * Lê uma página do manual. Devolve null se não houver tabela de peças com a coluna "Medidas".
 * `state` guarda o que o manual diz fora da tabela (materiais, título da seção) e passa de página em página.
 */
export function readManualPage(words: OcrWord[], pageWidth: number, state: ManualState): ManualPage | null {
  const lines = textLines(words);
  const text = (line: OcrWord[]): string => line.map((w) => w.text).join(' ');

  // Tabela de chapas do começo do manual.
  const materials = readMaterials(words, pageWidth);
  if (materials.length > 0 && /Material\s*\/\s*Insumo/i.test(words.map((w) => w.text).join(' '))) state.materials = materials;

  // Cabeçalhos de tabela: linha com "Qtd.". Só as que têm "Medidas" são de peça, mas todas limitam a tabela de cima.
  const allHeaders = lines.filter((line) => line.some((w) => w.text === 'Qtd.'));
  const headers = allHeaders.filter((line) => line.some((w) => w.text === 'Medidas'));
  const rows: string[] = [];

  // Os títulos de seção e os cabeçalhos são tratados na ordem em que aparecem na página.
  type Event = { top: number; kind: 'heading'; line: OcrWord[] } | { top: number; kind: 'table'; header: OcrWord[]; end: number };
  const events: Event[] = [];
  for (const line of lines) {
    if (readHeading(text(line), state.materials)) events.push({ top: line[0]!.top, kind: 'heading', line });
  }
  for (const header of headers) {
    // A tabela acaba no próximo cabeçalho de tabela ou no próximo título de seção.
    const stops = [...allHeaders.map((other) => other[0]!.top), ...events.map((e) => e.top)].filter((top) => top > header[0]!.top + 5);
    events.push({ top: header[0]!.top, kind: 'table', header, end: stops.length > 0 ? Math.min(...stops) : Infinity });
  }
  events.sort((a, b) => a.top - b.top);

  for (const event of events) {
    if (event.kind === 'heading') {
      state.heading = readHeading(text(event.line), state.materials);
      if (state.heading?.color) state.claimedColors.add(state.heading.color);
      continue;
    }
    rows.push(...readTable(words, event.header, event.end, state));
  }
  return rows.length > 0 ? { rows } : null;
}

function readTable(words: OcrWord[], header: OcrWord[], end: number, state: ManualState): string[] {
  const find = (name: string): OcrWord | undefined => header.find((w) => w.text === name);
  const qtd = find('Qtd.');
  const medidas = find('Medidas');
  const posicao = find('Posição');
  if (!qtd || !medidas || !posicao) return [];
  const headerTop = header[0]!.top;
  // "Nome da Peça" às vezes quebra em duas linhas e fica acima do resto do cabeçalho.
  const nome = words.find((w) => w.text === 'Nome' && Math.abs(w.top - headerTop) < 15);
  const nameLeft = (nome?.left ?? qtd.left + 30) - 2;
  const columns = {
    qty: { left: qtd.left - 8, right: nameLeft },
    name: { left: nameLeft, right: medidas.left - 2 },
    dim: { left: medidas.left - 2, right: posicao.left - 2 },
    note: { left: posicao.left - 2, right: Infinity },
  };
  const inColumn = (w: OcrWord, c: { left: number; right: number }): boolean => w.left >= c.left && w.left < c.right;

  const starts = words
    .filter((w) => w.left < qtd.left - 8 && /^[A-Z]\d+$/.test(w.text) && w.top > headerTop + 5 && w.top < end - 1)
    .sort((a, b) => a.top - b.top);
  if (starts.length === 0) return [];
  const lineStep = starts.length > 1 ? Math.min(...starts.slice(1).map((s, i) => s.top - starts[i]!.top)) / 2.6 : 14.3;
  const step = Math.min(lineStep, 16);

  const rows: string[] = [];
  for (const [index, start] of starts.entries()) {
    // A célula quebra em até duas ou três linhas: o limite da última linha é o texto que vem depois da tabela.
    const bottom = Math.min(starts[index + 1]?.top ?? Infinity, start.top + step * 3.2, end);
    const band = words.filter((w) => w.top >= start.top - 2 && w.top < bottom - 2);
    const join = (c: { left: number; right: number }): string =>
      band
        .filter((w) => inColumn(w, c))
        .sort((a, b) => (sameLine(a, b) ? a.left - b.left : a.top - b.top))
        .map((w) => w.text)
        .join(' ');

    const qty = /^\d+$/.test(join(columns.qty)) ? Number(join(columns.qty)) : NaN;
    const dimension = /(\d+(?:[.,]\d+)?)\s*[×x]\s*(\d+(?:[.,]\d+)?)/i.exec(join(columns.dim));
    if (!dimension || !Number.isFinite(qty) || qty <= 0) continue;

    let name = join(columns.name);
    const inName = /\((\d+(?:[.,]\d+)?)\s*mm\)/i.exec(name);
    name = name.replace(/\s*\(\d+(?:[.,]\d+)?\s*mm\)/i, '').trim();
    const thickness = inName ? Number(inName[1]!.replace(',', '.')) : state.heading?.thickness;
    const material = pickMaterial(thickness, state.heading?.color, state);

    const length = cmToMm(dimension[1]!);
    const width = cmToMm(dimension[2]!);
    const fita = fitaFromText(join(columns.note));
    const sides = {
      top: fita.frente,
      bottom: fita.all,
      left: fita.base,
      right: fita.all,
    };
    const cells = fitaCells(sides, Number(length), Number(width));
    rows.push([name, String(qty), length, width, material, ...cells.map((on) => (on ? '✓' : ''))].join('\t'));
  }
  return rows;
}
