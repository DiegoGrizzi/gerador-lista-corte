/**
 * pdf-table-extractor.ts
 * ---------------------------------------------------------------------------
 * Ponto de entrada do fluxo de importação de PDF. Para CADA página, tenta
 * primeiro ler o texto NATIVO do PDF (sem OCR nenhum — ver
 * native-pdf-words.ts e native-table-reconstruct.ts): rápido e sem o
 * ruído/instabilidade do Tesseract, mas só funciona em PDFs exportados por
 * um programa/site que gera texto de verdade (ex: Cortecloud Central).
 * Quando a página não tem texto nativo aproveitável (ex: PDF gerado por
 * "Imprimir para PDF" a partir de uma tela, como o "Corte Certo" — sem
 * NENHUM texto selecionável) ou o texto nativo não bate com o formato de
 * tabela conhecido, cai pro caminho antigo: renderiza a página como
 * imagem, corrige a rotação se necessário, e faz OCR com posição de
 * palavra. Páginas sem tabela reconhecível em nenhum dos dois caminhos
 * (ex: as que só têm o desenho do plano de corte) são ignoradas em
 * silêncio, do mesmo jeito que uma linha não reconhecida numa mensagem
 * colada é ignorada pelo parser.
 *
 * Tudo injetado (deps) para os testes substituírem por dublês, sem tocar
 * em PDF/Tesseract/arquivo de verdade — mesmo padrão de
 * ../ocr/ocr-orchestrator.ts.
 * ---------------------------------------------------------------------------
 */
import fs from 'node:fs/promises';

import sharp from 'sharp';

import { cleanupTempFile, writeTempImage } from '../temp-file.js';
import { readCutListTablePage } from './cut-list-table.js';
import { colorFromFileName, cutPlanRowsToText, readCutPlanPage } from './cutplan-report.js';
import { cleanModelarTable } from './modelar-table.js';
import {
  countPlanPieces,
  extractPlanPageGeometry,
  legendLineImage,
  parseLegendDims,
  parsePlanHeader,
  PLAN_TABLE_HEADER,
  planPageRows,
  type LegendEntry,
  type PlanHeader,
  type PlanPageGeometry,
} from './plan-drawing.js';
import { extractNativePdfWords, type NativePdfPage } from './native-pdf-words.js';
import {
  findNativeTableStatedTotal,
  nativeTableRowsToText,
  reconstructNativeTableRows,
  type NativeTableRow,
} from './native-table-reconstruct.js';
import { budgetRowsToText, readCorteCloudBudgetPage, type BudgetRow } from './cortecloud-budget.js';
import { dinaboxRowsWithFita } from './dinabox-fita.js';
import { newManualState, readManualPage } from './manual-corte.js';
import { CUTLIST_OPTIMIZER_HEADER, cutlistOptimizerRows, newCutlistState, readCutlistOptimizerPage } from './cutlist-optimizer.js';
import { readDinaboxPage } from './dinabox-sheets.js';
import { PLANI_LIST_HEADER, readPlaniListPage } from './plani-list.js';
import { extractPlaniPageEdges, type PlaniPageEdges } from './plani-edges.js';
import { PLANI_SHEET_FITA_HEADER, readPlaniSheetPage } from './plani-sheets.js';
import { looksLikePieceList, plainTextLines } from './plain-text-page.js';
import { renderPdfPages, type RenderedPage } from './pdf-renderer.js';
import { detectRotation, recognizeDigitWords, recognizeNumberLine, recognizeWords } from './table-ocr.js';
import { reconstructTableText, type OcrWord } from './table-reconstruct.js';

export interface PdfTableExtractorDeps {
  extractNativePdfWords: (pdfBuffer: Buffer) => Promise<NativePdfPage[]>;
  reconstructNativeTableRows: (words: OcrWord[]) => NativeTableRow[] | null;
  nativeTableRowsToText: (rows: NativeTableRow[]) => string;
  /** Total impresso na página (caixa sob a coluna Qtde), se houver. Opcional: dublês de teste podem omitir. */
  findNativeTableStatedTotal?: (words: OcrWord[]) => number | null;
  renderPdfPages: (pdfBuffer: Buffer) => Promise<RenderedPage[]>;
  detectRotation: (tesseractPath: string, imagePath: string) => Promise<number>;
  recognizeWords: (
    tesseractPath: string,
    lang: string,
    imagePath: string,
    psm: number,
  ) => Promise<OcrWord[]>;
  reconstructTableText: (words: OcrWord[]) => string | null;
  rotateImage: (imagePath: string, degrees: number) => Promise<string>;
  /** Retângulos e contornos de cada página, para o plano de corte desenhado (ver plan-drawing.ts). Opcional: dublês de teste podem omitir. */
  extractPlanPageGeometry?: (pdfBuffer: Buffer) => Promise<Array<PlanPageGeometry | null>>;
  /** Peças e tracejado (fita) do plano de corte do Plani. Opcional: sem ele, usa o leitor do PDF. */
  extractPlaniPageEdges?: (pdfBuffer: Buffer) => Promise<Array<PlaniPageEdges | null>>;
  /** Lê uma linha curta de números (a medida da legenda). Opcional, junto de extractPlanPageGeometry. */
  recognizeNumberLine?: (tesseractPath: string, lang: string, imagePath: string) => Promise<string>;
  /** Lê só números de uma imagem recortada (lista de peças do orçamento do CorteCloud). Opcional: dublês de teste podem omitir. */
  recognizeDigitWords?: (tesseractPath: string, imagePath: string) => Promise<OcrWord[]>;
  tesseractPath: string;
  lang: string;
}

/**
 * Modos de segmentação de página tentados, em ordem — ver o comentário no
 * topo de table-ocr.ts: psm 3 (automático) costuma ler o cabeçalho
 * corretamente na maioria das páginas; psm 6 ("bloco único de texto") só
 * entra como segunda tentativa, para os casos raros de cabeçalho com fundo
 * colorido que psm 3 não reconhece.
 */
const PSM_ATTEMPTS = [3, 6];

async function defaultRotateImage(imagePath: string, degrees: number): Promise<string> {
  const rotatedPath = imagePath.replace(/(\.[^.]+)$/, `-rotated$1`);
  await sharp(imagePath).rotate(degrees).toFile(rotatedPath);
  return rotatedPath;
}

export function createDefaultPdfTableExtractorDeps(
  tesseractPath: string,
  lang: string,
): PdfTableExtractorDeps {
  return {
    extractNativePdfWords,
    reconstructNativeTableRows,
    nativeTableRowsToText,
    findNativeTableStatedTotal,
    renderPdfPages,
    detectRotation,
    recognizeWords,
    reconstructTableText,
    rotateImage: defaultRotateImage,
    extractPlanPageGeometry,
    recognizeNumberLine,
    recognizeDigitWords,
    tesseractPath,
    lang,
  };
}

/**
 * Extrai o texto das tabelas de "Lista de Cortes" de um PDF — texto nativo
 * quando disponível, OCR como reserva (ver comentário no topo do arquivo).
 * Devolve string vazia se nenhuma página tiver uma tabela reconhecível —
 * não é um erro, só significa que o PDF não tinha nada aproveitável (ex:
 * só desenhos, ou nenhuma página de lista).
 */
/** Idioma do OCR da medida da legenda: só dígitos, ponto e "x"; o modelo em inglês acerta os decimais melhor que o em português. */
const NUMBER_LINE_LANG = 'eng';

/** Modos de leitura do cabeçalho de uma página de plano desenhado (texto solto: o 11 e o 6 leem melhor que o 3). */
const PLAN_HEADER_PSM_ATTEMPTS = [11, 6, 3];

interface PlanPageReading {
  rows: string[];
  statedPieces: number | null;
}

/**
 * Lê uma página de plano de corte DESENHADO (ver plan-drawing.ts): as peças vêm
 * dos retângulos do desenho, a medida de cada uma da legenda (OCR de uma linha
 * curta, em alta resolução) e o material do cabeçalho. Devolve null se a página
 * não parece um plano desenhado ou algo essencial não foi lido (a página então
 * segue o caminho de OCR de sempre).
 */
async function readPlanDrawingPage(
  page: RenderedPage,
  geometry: PlanPageGeometry,
  deps: PdfTableExtractorDeps,
): Promise<PlanPageReading | null> {
  if (!deps.recognizeNumberLine) return null;
  const legend: LegendEntry[] = [];
  for (const swatch of geometry.swatches) {
    const image = await legendLineImage(geometry, swatch);
    const path = await writeTempImage(image, '.png');
    try {
      const text = await deps.recognizeNumberLine(deps.tesseractPath, NUMBER_LINE_LANG, path);
      legend.push({ fill: swatch.fill, dims: parseLegendDims(text) });
    } finally {
      await cleanupTempFile(path);
    }
  }
  if (legend.filter((entry) => entry.dims).length * 2 < legend.length) return null;
  const counted = countPlanPieces(geometry.pieces, legend);
  if (!counted) return null;

  const upright = await sharp(page.imageBuffer)
    .rotate(geometry.legendAxis === 'row' ? 270 : 0)
    .png()
    .toBuffer();
  const uprightPath = await writeTempImage(upright, '.png');
  let header: PlanHeader = { material: null, statedPieces: null };
  try {
    for (const psm of PLAN_HEADER_PSM_ATTEMPTS) {
      const parsed = parsePlanHeader(await deps.recognizeWords(deps.tesseractPath, deps.lang, uprightPath, psm));
      header = {
        material: header.material ?? parsed.material,
        statedPieces: header.statedPieces ?? parsed.statedPieces,
      };
      if (header.material && header.statedPieces != null) break;
    }
  } finally {
    await cleanupTempFile(uprightPath);
  }
  return { rows: planPageRows(counted, header.material, page.pageNumber), statedPieces: header.statedPieces };
}

/** Junta linhas iguais (mesma medida e material) de várias páginas numa só, somando a quantidade. */
function mergePlanRows(rows: string[]): string[] {
  const merged = new Map<string, string[]>();
  const order: string[] = [];
  for (const row of rows) {
    const cells = row.split('\t');
    const key = cells.slice(1).join('\t');
    const qty = Number(cells[0]);
    const existing = merged.get(key);
    if (existing && qty > 0) {
      existing[0] = String(Number(existing[0]) + qty);
    } else {
      // Linha de quantidade 0 (medida não lida) nunca se junta: cada uma vai para a conferência.
      const uniqueKey = qty > 0 ? key : `${key}#${order.length}`;
      merged.set(uniqueKey, cells);
      order.push(uniqueKey);
    }
  }
  return order.map((key) => merged.get(key)!.join('\t'));
}

/** Lê o código ("7" de "7.1") da etiqueta de uma peça do DinaBox, pelo OCR de dígitos. */
async function readDinaboxLabel(png: Buffer, deps: PdfTableExtractorDeps): Promise<number | null> {
  const imagePath = await writeTempImage(png, '.png');
  try {
    const words = await deps.recognizeDigitWords!(deps.tesseractPath, imagePath);
    const match = /(\d+)\.(\d+)/.exec(words.map((w) => w.text).join(' '));
    return match ? Number(match[1]) : null;
  } finally {
    await cleanupTempFile(imagePath);
  }
}

/**
 * Lista de Corte Simplificada do Plani que veio como imagem (sem texto no PDF): o OCR dá o texto
 * e a posição das colunas, e o leitor da lista lê a fita pelo desenho da coluna Borda.
 * As palavras do OCR são convertidas de pixel para ponto, que é a unidade que o leitor espera.
 */
async function readPlaniListFromOcr(
  words: OcrWord[],
  uprightPath: string,
  renderedImage: Buffer,
  pageWidthPt: number,
  deps: PdfTableExtractorDeps,
): Promise<string[] | null> {
  if (!words.some((w) => /^\|?Quantidad/.test(w.text))) return null;
  const renderedWidth = (await sharp(renderedImage).metadata()).width ?? 0;
  if (renderedWidth === 0 || pageWidthPt <= 0) return null;
  const scale = renderedWidth / pageWidthPt;
  const upright = await fs.readFile(uprightPath);
  const uprightWidth = (await sharp(upright).metadata()).width ?? 0;
  const inPoints = words.map((w) => ({ ...w, left: w.left / scale, top: w.top / scale, width: w.width / scale, height: w.height / scale }));
  const readDigits = deps.recognizeDigitWords
    ? async (png: Buffer): Promise<OcrWord[]> => {
        const path = await writeTempImage(png, '.png');
        try {
          return await deps.recognizeDigitWords!(deps.tesseractPath, path);
        } finally {
          await cleanupTempFile(path);
        }
      }
    : undefined;
  const list = await readPlaniListPage(inPoints, uprightWidth / scale, upright, readDigits);
  return list?.rows ?? null;
}

export interface ExtractPdfOptions {
  /** Nome do arquivo enviado: no SCM CutPlan a cor do material só aparece nele. */
  fileName?: string;
}

export async function extractPdfTableText(
  pdfBuffer: Buffer,
  deps: PdfTableExtractorDeps,
  options: ExtractPdfOptions = {},
): Promise<string> {
  const color = colorFromFileName(options.fileName);
  const nativePages = await deps.extractNativePdfWords(pdfBuffer);
  const renderedPages = await deps.renderPdfPages(pdfBuffer);
  const tableBlocks: string[] = [];
  let statedTotal: number | null = null;
  // Linhas das páginas do SCM CutPlan: viram uma tabela só, no fim.
  const cutPlanRows: string[] = [];
  // Páginas de plano de corte desenhado (sem texto, ver plan-drawing.ts): também uma tabela só.
  const planRows: string[] = [];
  // Páginas da lista de peças do orçamento do CorteCloud (texto do PDF ilegível, lê-se pela imagem).
  const budgetRows: BudgetRow[] = [];
  let budgetStated: number | null = null;
  const planiListRows: string[] = [];
  let planStated: number | null = 0;
  let planGeometry: Array<PlanPageGeometry | null> | null | undefined;
  // Plano do Plani: peças e tracejado (fita) de cada página, lidos do PDF uma vez só.
  let planiEdges: Array<PlaniPageEdges | null> | null | undefined;
  const planiFitaRows: string[] = [];
  // Manual técnico de móvel: as páginas do texto corrido (materiais, ferragens) não são peças e saem do resultado.
  const manualRows: string[] = [];
  const manualState = newManualState();
  const plainTextBlocks = new Set<number>();
  // Projeto de móvel com a tabela "Plano de corte para a loja": vistas e furação não são peças e saem do resultado.
  const cutListRows: string[] = [];
  // Relatório do CutList Optimizer (imagem): a lista está na página 1 e as demais dizem o material de cada chapa.
  const cutlistState = newCutlistState();

  for (let i = 0; i < renderedPages.length; i++) {
    const page = renderedPages[i]!;

    const nativeWords = nativePages[i]?.words ?? [];
    if (nativeWords.length > 0) {
      // Relatório / plano de corte do SCM CutPlan (texto nativo, colunas Cant/Base/Altura).
      const cutPlan = readCutPlanPage(nativeWords, color);
      if (cutPlan) {
        cutPlanRows.push(...cutPlan.rows);
        statedTotal = cutPlan.statedTotal ?? statedTotal;
        continue;
      }
      // Lista de Corte Simplificada do Plani: texto pelas colunas, fita pelo desenho da coluna Borda.
      const planiList = await readPlaniListPage(nativeWords, nativePages[i]?.pageWidth ?? 0, page.imageBuffer);
      if (planiList) {
        planiListRows.push(...planiList.rows);
        continue;
      }
      // Manual técnico de móvel com tabelas "Cód. Qtd. Nome da Peça Medidas (cm) Posição e Fitagem".
      const manual = readManualPage(nativeWords, nativePages[i]?.pageWidth ?? 0, manualState);
      if (manual) {
        manualRows.push(...manual.rows);
        continue;
      }
      // Tabela "Cód. Peça Qtd Medida (mm) Fita", com o material no título em cima.
      const cutList = readCutListTablePage(nativeWords);
      if (cutList) {
        cutListRows.push(...cutList.rows);
        continue;
      }
      // Plano de corte do DinaBox (uma chapa por página, tabela "C Q E Nome A L F").
      const dinaboxSheet = readDinaboxPage(nativeWords);
      if (dinaboxSheet) {
        // O desenho da chapa marca a fita com uma linha azul em cada lado (ver dinabox-fita.ts).
        const fitaRows = await dinaboxRowsWithFita(
          dinaboxSheet.table,
          dinaboxSheet.material,
          page.imageBuffer,
          deps.recognizeDigitWords ? (png) => readDinaboxLabel(png, deps) : undefined,
        ).catch(() => null);
        if (fitaRows) planiFitaRows.push(...fitaRows);
        else planRows.push(...dinaboxSheet.rows);
        planStated = planStated != null && dinaboxSheet.statedPieces != null ? planStated + dinaboxSheet.statedPieces : null;
        continue;
      }
      // Plano de corte do Plani (uma chapa por página, legenda "A 2010 x 795" e etiquetas "1.A").
      if (planiEdges === undefined && /Aproveitamento:/.test(nativeWords.map((w) => w.text).join(' '))) {
        planiEdges = await (deps.extractPlaniPageEdges ?? extractPlaniPageEdges)(pdfBuffer).catch(() => null);
      }
      const planiSheet = readPlaniSheetPage(nativeWords, nativePages[i]?.pageWidth ?? 0, planiEdges?.[i]);
      if (planiSheet) {
        (planiSheet.withFita ? planiFitaRows : planRows).push(...planiSheet.rows);
        planStated = planStated != null && planiSheet.statedPieces != null ? planStated + planiSheet.statedPieces : null;
        continue;
      }
      const nativeRows = deps.reconstructNativeTableRows(nativeWords);
      if (nativeRows) {
        tableBlocks.push(deps.nativeTableRowsToText(nativeRows));
        statedTotal = deps.findNativeTableStatedTotal?.(nativeWords) ?? statedTotal;
        continue; // texto nativo bastou - não precisa renderizar/OCR essa página.
      }
      // Documento de texto corrido (um Word exportado): a lista são linhas como
      // "02 PÇ- 77.1 X 9.7 fitar 4 lados", sem tabela. As linhas vão como estão
      // e o leitor de listas as entende (ver plain-text-page.ts).
      const lines = plainTextLines(nativeWords);
      if (looksLikePieceList(lines)) {
        plainTextBlocks.add(tableBlocks.length);
        tableBlocks.push(lines.join('\n'));
        continue;
      }
    }

    // Página sem texto nenhum: pode ser um plano de corte desenhado, que se lê
    // pela geometria do desenho (ver plan-drawing.ts) e não pelo OCR da página.
    if (nativeWords.length === 0 && deps.extractPlanPageGeometry && deps.recognizeNumberLine) {
      if (planGeometry === undefined) {
        planGeometry = await deps.extractPlanPageGeometry(pdfBuffer).catch(() => null);
      }
      const geometry = planGeometry?.[i];
      if (geometry) {
        const reading = await readPlanDrawingPage(page, geometry, deps);
        if (reading) {
          planRows.push(...reading.rows);
          planStated = planStated != null && reading.statedPieces != null ? planStated + reading.statedPieces : null;
          continue;
        }
      }
    }

    const imagePath = await writeTempImage(page.imageBuffer, '.png');
    let correctedPath = imagePath;
    try {
      const rotation = await deps.detectRotation(deps.tesseractPath, imagePath);
      if (rotation !== 0) {
        correctedPath = await deps.rotateImage(imagePath, rotation);
      }
      for (const psm of PSM_ATTEMPTS) {
        const words = await deps.recognizeWords(deps.tesseractPath, deps.lang, correctedPath, psm);
        if (deps.recognizeDigitWords) {
          const budget = await readCorteCloudBudgetPage(page.imageBuffer, words, {
            recognizeDigitWords: (path) => deps.recognizeDigitWords!(deps.tesseractPath, path),
            recognizeWords: (path, mode) => deps.recognizeWords(deps.tesseractPath, deps.lang, path, mode),
          });
          if (budget) {
            budgetRows.push(...budget.rows);
            budgetStated = budget.statedTotal ?? budgetStated;
            break;
          }
        }
        if (readCutlistOptimizerPage(words, cutlistState)) break;
        const planiListText = await readPlaniListFromOcr(
          words,
          correctedPath,
          page.imageBuffer,
          nativePages[i]?.pageWidth ?? 0,
          deps,
        ).catch(() => null);
        if (planiListText) {
          planiListRows.push(...planiListText);
          break;
        }
        const tableText = deps.reconstructTableText(words);
        if (tableText) {
          // A tabela do Modelar sai do OCR com linhas quebradas e o desenho da
          // borda virando lixo: ver modelar-table.ts.
          tableBlocks.push(cleanModelarTable(tableText, page.pageNumber) ?? tableText);
          break;
        }
      }
    } finally {
      await cleanupTempFile(imagePath);
      if (correctedPath !== imagePath) await cleanupTempFile(correctedPath);
    }
  }

  const projectRows = [...manualRows, ...cutListRows];
  if (projectRows.length > 0) {
    for (const index of [...plainTextBlocks].sort((a, b) => b - a)) tableBlocks.splice(index, 1);
    tableBlocks.push([PLANI_LIST_HEADER, ...projectRows].join('\n'));
  }
  const cutlistRows = cutlistOptimizerRows(cutlistState);
  if (cutlistRows.length > 0) tableBlocks.push([CUTLIST_OPTIMIZER_HEADER, ...cutlistRows].join('\n'));
  if (cutPlanRows.length > 0) tableBlocks.push(cutPlanRowsToText(cutPlanRows));
  if (planiListRows.length > 0) tableBlocks.push([PLANI_LIST_HEADER, ...planiListRows].join('\n'));
  if (budgetRows.length > 0) {
    tableBlocks.push(budgetRowsToText(budgetRows));
    if (budgetStated != null) statedTotal = budgetStated;
  }
  if (planiFitaRows.length > 0) tableBlocks.push([PLANI_SHEET_FITA_HEADER, ...mergePlanRows(planiFitaRows)].join('\n'));
  if (planRows.length > 0 || planiFitaRows.length > 0) {
    if (planRows.length > 0) tableBlocks.push([PLAN_TABLE_HEADER, ...mergePlanRows(planRows)].join('\n'));
    // O total só confere quando TODAS as páginas do plano trouxeram o "Peças: N" do cabeçalho.
    if (planStated != null) statedTotal = (statedTotal ?? 0) + planStated;
  }

  // A linha do total vai no fim do texto: o parser a reconhece (extractStatedTotal)
  // e a interface confere a soma das quantidades lidas contra ela.
  if (statedTotal != null && tableBlocks.length > 0)
    tableBlocks.push('Total de peças: ' + statedTotal);
  return tableBlocks.join('\n\n');
}
