/**
 * cortecloud-budget.ts
 * ---------------------------------------------------------------------------
 * Lê a página "Orçamento do serviço" do CorteCloud salva como PDF (imprimir a
 * tela do navegador). Depois das tabelas de Chapas, Fitas e Componentes vem a
 * "Lista de peças":
 *
 *   Função da peça | Qtde. | Cliente | Chapa | C | L | Girar | Fita | C1 C2 L1 L2
 *   Frente gaveta      4     QUARTO…   Mdf 15 Mm Cumaru…  97.5  792.0   ( )   Fita 0.4 X 22…  ( ) ( ) (✓) (✓)
 *
 * O PDF tem camada de texto, mas as letras saem trocadas por outras (a fonte
 * do navegador vem sem o mapa de caracteres): "Frente gaveta" vira lixo. Por
 * isso a leitura é pela imagem da página:
 *   - as linhas da tabela vêm das linhas cinzas que separam uma peça da outra;
 *   - função e chapa vêm do OCR da página inteira (texto comum, bem legível);
 *   - quantidade, C e L vêm de um OCR só de números, em colunas recortadas;
 *   - a fita não é texto, é a bolinha marcada (azul) em cada lado C1, C2, L1, L2:
 *     o que se lê é a cor dos pixels dentro de cada bolinha.
 * A coluna "Girar" não é lida: ela só diz que a peça pode ser girada na chapa.
 * ---------------------------------------------------------------------------
 */
import sharp from 'sharp';

import { cleanupTempFile, writeTempImage } from '../temp-file.js';
import type { OcrWord } from './table-reconstruct.js';

export interface BudgetRow {
  funcao: string;
  qty: number;
  length: string;
  width: string;
  /** Texto da chapa como o OCR leu (ainda sem a correção por votação). */
  material: string;
  /** Lados fitados: C1, C2, L1, L2. */
  fita: [boolean, boolean, boolean, boolean];
}

export interface BudgetPage {
  rows: BudgetRow[];
  /** Total de peças impresso sob a coluna Qtde (a caixa "128"), se achou. */
  statedTotal: number | null;
}

export interface BudgetDeps {
  /** OCR só de números de uma imagem recortada. */
  recognizeDigitWords: (imagePath: string) => Promise<OcrWord[]>;
  /** OCR de texto comum de uma imagem recortada, no modo de página indicado. */
  recognizeWords: (imagePath: string, psm: number) => Promise<OcrWord[]>;
}

interface Header {
  funcaoLeft: number;
  qtdeLeft: number;
  clienteLeft: number;
  chapaLeft: number;
  girarLeft: number;
  fitaLeft: number;
  top: number;
  bottom: number;
}

const normalizeWord = (text: string): string => text.toLowerCase().replace(/[^a-zçãõáéíóúê]/g, '');

/** Acha o cabeçalho da lista de peças (Qtde. / Cliente / Chapa / Girar / Fita) no OCR da página. */
export function findBudgetHeader(words: OcrWord[]): Header | null {
  const by = (name: string) => words.filter((w) => normalizeWord(w.text) === name);
  for (const cliente of by('cliente')) {
    const near = (name: string) =>
      by(name)
        .filter((w) => Math.abs(w.top - cliente.top) < 25)
        .sort((a, b) => a.left - b.left)[0];
    const qtde = near('qtde');
    const chapa = near('chapa');
    const girar = near('girar');
    if (!qtde || !chapa || !girar) continue;
    const funcao = near('função') ?? near('funcao');
    const fita = near('fita');
    const all = [qtde, cliente, chapa, girar, ...(fita ? [fita] : [])];
    return {
      funcaoLeft: funcao?.left ?? qtde.left - 220,
      qtdeLeft: qtde.left,
      clienteLeft: cliente.left,
      chapaLeft: chapa.left,
      girarLeft: girar.left,
      // Sem a palavra "Fita" no OCR, a coluna começa uns 105 px depois de "Girar".
      fitaLeft: fita?.left ?? girar.left + 105,
      top: Math.min(...all.map((w) => w.top)),
      bottom: Math.max(...all.map((w) => w.top + w.height)),
    };
  }
  return null;
}

interface Raster {
  data: Buffer;
  width: number;
  height: number;
}

async function decode(imageBuffer: Buffer): Promise<Raster> {
  const { data, info } = await sharp(imageBuffer).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

function pixel(r: Raster, x: number, y: number): [number, number, number] {
  const i = (y * r.width + x) * 3;
  return [r.data[i]!, r.data[i + 1]!, r.data[i + 2]!];
}

/** Cinza claro de linha de tabela (nem branco, nem texto escuro). */
const isRuleGray = ([red, green, blue]: [number, number, number]): boolean =>
  red > 190 && red < 252 && Math.abs(red - green) < 12 && Math.abs(green - blue) < 14;

/** Azul das bolinhas marcadas (o contorno e o visto). */
const isCheckBlue = ([red, , blue]: [number, number, number]): boolean => blue > 140 && blue - red > 70;

interface Band {
  top: number;
  bottom: number;
}

/** Faixas de altura entre duas linhas cinzas horizontais seguidas. */
function findBands(raster: Raster): Band[] {
  const x0 = Math.round(raster.width * 0.1);
  const x1 = Math.round(raster.width * 0.9);
  const rules: Band[] = [];
  let open: Band | null = null;
  for (let y = 0; y < raster.height; y++) {
    let gray = 0;
    let total = 0;
    for (let x = x0; x < x1; x += 2) {
      total++;
      if (isRuleGray(pixel(raster, x, y))) gray++;
    }
    const isRule = gray / total >= 0.9;
    if (isRule && !open) open = { top: y, bottom: y };
    else if (isRule && open) open.bottom = y;
    else if (!isRule && open) {
      rules.push(open);
      open = null;
    }
  }
  const bands: Band[] = [];
  for (let i = 0; i + 1 < rules.length; i++) {
    const top = rules[i]!.bottom + 1;
    const bottom = rules[i + 1]!.top - 1;
    if (bottom - top > 25) bands.push({ top, bottom });
  }
  return bands;
}

/** Centros (x) das quatro colunas de bolinhas C1, C2, L1, L2. */
function findCircleColumns(raster: Raster, header: Header, bands: Band[]): number[] | null {
  const xStart = Math.min(raster.width - 1, header.fitaLeft + 120);
  const counts: number[] = [];
  for (let x = xStart; x < raster.width; x++) {
    let count = 0;
    for (const band of bands) {
      for (let y = band.top; y <= band.bottom; y++) {
        const [r, g, b] = pixel(raster, x, y);
        if (r < 245 || g < 245 || b < 245) count++;
      }
    }
    counts.push(count);
  }
  const threshold = Math.max(2, bands.length);
  const runs: Array<{ from: number; to: number }> = [];
  let from = -1;
  let gap = 0;
  counts.forEach((count, i) => {
    if (count >= threshold) {
      if (from < 0) from = i;
      gap = 0;
    } else if (from >= 0) {
      gap++;
      if (gap > 2) {
        runs.push({ from, to: i - gap });
        from = -1;
        gap = 0;
      }
    }
  });
  if (from >= 0) runs.push({ from, to: counts.length - 1 - gap });
  const circles = runs.filter((run) => run.to - run.from + 1 >= 18 && run.to - run.from + 1 <= 50);
  if (circles.length < 4) return null;
  return circles.slice(-4).map((run) => xStart + (run.from + run.to) / 2);
}

function isChecked(raster: Raster, cx: number, cy: number): boolean {
  let blue = 0;
  for (let y = Math.round(cy) - 15; y <= Math.round(cy) + 15; y++) {
    for (let x = Math.round(cx) - 15; x <= Math.round(cx) + 15; x++) {
      if (x < 0 || y < 0 || x >= raster.width || y >= raster.height) continue;
      if (isCheckBlue(pixel(raster, x, y))) blue++;
    }
  }
  return blue >= 12;
}

/** Recorta uma faixa vertical (a coluna), em preto e branco, e lê só números. */
async function readDigitColumn(
  imageBuffer: Buffer,
  area: { left: number; top: number; width: number; height: number },
  deps: BudgetDeps,
): Promise<OcrWord[]> {
  const png = await sharp(imageBuffer).extract(area).greyscale().threshold(170).png().toBuffer();
  const path = await writeTempImage(png, '.png');
  try {
    const words = await deps.recognizeDigitWords(path);
    return words.map((w) => ({ ...w, left: w.left + area.left, top: w.top + area.top }));
  } finally {
    await cleanupTempFile(path);
  }
}

const TEXT_SCALE = 2;

/** Recorta uma coluna de texto, amplia e lê em bloco (psm 6). Sem as linhas cinzas da tabela. */
async function readTextColumn(
  imageBuffer: Buffer,
  area: { left: number; top: number; width: number; height: number },
  deps: BudgetDeps,
): Promise<OcrWord[]> {
  const png = await sharp(imageBuffer)
    .extract(area)
    .greyscale()
    .resize({ width: area.width * TEXT_SCALE })
    .threshold(200)
    .png()
    .toBuffer();
  const path = await writeTempImage(png, '.png');
  try {
    const words = await deps.recognizeWords(path, 6);
    return words.map((w) => ({
      text: w.text,
      left: w.left / TEXT_SCALE + area.left,
      top: w.top / TEXT_SCALE + area.top,
      width: w.width / TEXT_SCALE,
      height: w.height / TEXT_SCALE,
    }));
  } finally {
    await cleanupTempFile(path);
  }
}

/** Junta as palavras de uma célula em linhas (de cima para baixo) e, em cada linha, da esquerda para a direita. */
function textOf(cell: OcrWord[]): string {
  const sorted = [...cell].sort((a, b) => a.top - b.top);
  const lines: OcrWord[][] = [];
  for (const word of sorted) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(center(line[0]!) - center(word)) < word.height * 0.6) line.push(word);
    else lines.push([word]);
  }
  return lines.map((line) => line.sort((a, b) => a.left - b.left).map((w) => w.text).join(' ')).join(' ');
}

/** O CorteCloud imprime uma casa decimal ("97.5", "1500.0"); o OCR às vezes perde o ponto. */
function fixDecimal(token: string): string | null {
  const clean = token.replace(/^\.+|\.+$/g, '');
  if (!/^\d+(?:\.\d+)?$/.test(clean)) return null;
  if (clean.includes('.')) return clean;
  return clean.length >= 2 ? `${clean.slice(0, -1)}.${clean.slice(-1)}` : clean;
}

const center = (w: OcrWord): number => w.top + w.height / 2;

/** Tira o ® e os restos que o OCR lê no lugar dele (um acento solto na letra vizinha, "Árauco"). */
function cleanChapa(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[®©]/g, ' ')
    .replace(/\s+\(?\S?\)?$/, (tail) => (tail.trim().replace(/[()]/g, '').length <= 1 ? '' : tail))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Lê uma página da lista de peças. Devolve null se a página não for essa
 * lista (ex: a primeira, com o resumo do orçamento) ou se a estrutura não
 * bater (linhas ou bolinhas não encontradas).
 */
export async function readCorteCloudBudgetPage(
  imageBuffer: Buffer,
  words: OcrWord[],
  deps: BudgetDeps,
): Promise<BudgetPage | null> {
  const header = findBudgetHeader(words);
  if (!header) return null;

  const raster = await decode(imageBuffer);
  const bands = findBands(raster);
  const headerCenter = (header.top + header.bottom) / 2;
  const headerIndex = bands.findIndex((b) => headerCenter >= b.top && headerCenter <= b.bottom);
  if (headerIndex < 0) return null;
  const body = bands.slice(headerIndex + 1);
  if (body.length === 0) return null;

  const circles = findCircleColumns(raster, header, body);
  if (!circles) return null;

  const area = { top: body[0]!.top, height: body[body.length - 1]!.bottom - body[0]!.top + 1 };
  const qtdeWords = await readDigitColumn(
    imageBuffer,
    { ...area, left: Math.max(0, header.qtdeLeft - 25), width: header.clienteLeft - 15 - Math.max(0, header.qtdeLeft - 25) },
    deps,
  );
  // C e L ficam em recortes separados: lidos juntos, o Tesseract cola os dois números ("97.5792.0").
  const measureLeft = header.chapaLeft + 245;
  const splitAt = header.chapaLeft + 335;
  const lengthWords = await readDigitColumn(imageBuffer, { ...area, left: measureLeft, width: splitAt - measureLeft }, deps);
  const widthWords = await readDigitColumn(
    imageBuffer,
    { ...area, left: splitAt, width: header.girarLeft - 8 - splitAt },
    deps,
  );

  // Função e chapa: o OCR da página inteira perde palavras e embaralha as células de duas linhas;
  // lidas por coluna, em bloco, saem completas.
  const funcaoLeft = Math.max(0, header.funcaoLeft - 8);
  const funcaoWords = await readTextColumn(
    imageBuffer,
    { ...area, left: funcaoLeft, width: header.qtdeLeft - 10 - funcaoLeft },
    deps,
  );
  const chapaWords = await readTextColumn(
    imageBuffer,
    { ...area, left: header.chapaLeft - 8, width: measureLeft - (header.chapaLeft - 8) },
    deps,
  );

  const rows: BudgetRow[] = [];
  let statedTotal: number | null = null;
  for (const band of body) {
    const inBand = (w: OcrWord): boolean => center(w) >= band.top && center(w) <= band.bottom;
    const qtyToken = qtdeWords
      .filter(inBand)
      .sort((a, b) => a.left - b.left)
      .map((w) => w.text.replace(/\./g, ''))
      .find((t) => /^\d{1,4}$/.test(t));
    const firstMeasure = (list: OcrWord[]): string | null =>
      list
        .filter(inBand)
        .sort((a, b) => a.left - b.left)
        .map((w) => fixDecimal(w.text))
        .find((t): t is string => t != null) ?? null;
    const measures = [firstMeasure(lengthWords), firstMeasure(widthWords)].filter((t): t is string => t != null);
    if (!qtyToken) continue;
    if (measures.length < 2) {
      // Faixa sem medidas, só com a quantidade: é a caixa do total, sob a coluna Qtde.
      if (measures.length === 0) statedTotal = Number(qtyToken);
      continue;
    }
    const funcao = textOf(funcaoWords.filter(inBand));
    const material = cleanChapa(textOf(chapaWords.filter(inBand)));
    const cy = (band.top + band.bottom) / 2;
    rows.push({
      funcao,
      qty: Number(qtyToken),
      length: measures[0]!,
      width: measures[1]!,
      material,
      fita: circles.map((cx) => isChecked(raster, cx, cy)) as BudgetRow['fita'],
    });
  }
  return { rows, statedTotal };
}

/** A espessura ("15 Mm") junta as variações de leitura do mesmo material. */
const THICKNESS_RE = /\b(\d+(?:[.,]\d+)?)\s*mm\b/i;

/**
 * O OCR erra letras da chapa aqui e ali ("Maf 15 Mm Cumaru"). A mesma chapa se
 * repete em dezenas de linhas, então vale a leitura mais comum entre as que têm
 * a mesma espessura.
 */
function voteMaterials(rows: BudgetRow[]): (row: BudgetRow) => string {
  const keyOf = (text: string): string => THICKNESS_RE.exec(text)?.[1]?.replace(',', '.') ?? text;
  const tally = new Map<string, Map<string, number>>();
  for (const row of rows) {
    if (!row.material) continue;
    const votes = tally.get(keyOf(row.material)) ?? new Map<string, number>();
    votes.set(row.material, (votes.get(row.material) ?? 0) + 1);
    tally.set(keyOf(row.material), votes);
  }
  const winner = new Map<string, string>();
  for (const [key, votes] of tally) {
    winner.set(key, [...votes].sort((a, b) => b[1] - a[1])[0]![0]);
  }
  return (row) => (row.material ? (winner.get(keyOf(row.material)) ?? row.material) : '');
}

export const BUDGET_TABLE_HEADER = 'Função\tQuantidade\tComprimento\tLargura\tMaterial\tFita C1\tFita C2\tFita L1\tFita L2';

/** Junta as páginas lidas numa tabela que o leitor de listas entende (fita lado a lado). */
export function budgetRowsToText(rows: BudgetRow[]): string {
  const materialOf = voteMaterials(rows);
  const lines = rows.map((row) =>
    [row.funcao, String(row.qty), row.length, row.width, materialOf(row), ...row.fita.map((on) => (on ? '✓' : ''))].join('\t'),
  );
  return [BUDGET_TABLE_HEADER, ...lines].join('\n');
}
