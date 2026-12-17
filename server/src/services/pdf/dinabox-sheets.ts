/**
 * dinabox-sheets.ts
 * ---------------------------------------------------------------------------
 * Lê o PDF "Plano de corte DinaBox" (uma chapa por página), que tem texto de
 * verdade:
 *
 *   Informações do Lote            Informações do Material      Informações da Chapa
 *   ID: 760159  Nome: ARK          Nome: Gianduia               Dimensões: 2750mmx1850mm
 *                                  Espessura: 15.5mm            Total de peças: 10
 *   Lista de Peças      C = Código · Q = Quantidade · E = Nº Etiqueta · A = Altura · L = Largura · F = Frente
 *   C  Q  E  Nome                 A        L        F
 *   1  1  1  Direita - Sem        946.00   622.00   B
 *            puxador - Reta
 *   3  2  1  Tamponamento         1680.00  350.00   A
 *
 * A = Altura é o comprimento e L = Largura é a largura; Q é a quantidade (o
 * "E", número de etiqueta, e o "F", a face, não entram). O nome da peça pode
 * quebrar em duas linhas. O "Total de peças" do cabeçalho confere a soma dos Q.
 * O material é o "Nome" do bloco de material com a espessura ("Gianduia 15mm";
 * o programa escreve 15.5 para a chapa de 15 mm, então a espessura vai sem o
 * décimo). O desenho ao lado da tabela não é lido.
 * ---------------------------------------------------------------------------
 */
import type { DinaboxTableRow } from './dinabox-fita.js';
import type { OcrWord } from './table-reconstruct.js';

export interface DinaboxSheet {
  /** As mesmas linhas da tabela, com o código (C): o desenho da chapa é lido contra elas para achar a fita. */
  table: DinaboxTableRow[];
  material: string;
  /** Linhas "Quantidade, Comprimento, Largura, Função, Material" da chapa. */
  rows: string[];
  /** "Total de peças" do cabeçalho, se achou. */
  statedPieces: number | null;
  /** Soma das quantidades lidas. */
  countedPieces: number;
}

const MEASURE_RE = /^\d+(?:[.,]\d+)?$/;
const INT_RE = /^\d{1,4}$/;

const sameLine = (a: OcrWord, b: OcrWord): boolean => Math.abs(a.top - b.top) < Math.max(3, a.height * 0.5);

/** "Gianduia" e "15.5" -> "Gianduia 15mm". */
export function dinaboxMaterial(name: string, thickness: string | undefined): string {
  if (!thickness) return name;
  return `${name} ${Math.floor(Number(thickness.replace(',', '.')))}mm`;
}

/**
 * Lê uma página do DinaBox. Devolve null se a página não for de uma chapa dele
 * (cabeçalho "C Q E Nome A L F" ausente), para seguir pelos outros leitores.
 */
export function readDinaboxPage(words: OcrWord[]): DinaboxSheet | null {
  const text = words.map((w) => w.text).join(' ');
  if (!/Informações do Material/.test(text) || !/Lista de Peças/.test(text)) return null;

  // Cabeçalho da tabela: C Q E Nome A L F na mesma linha, depois de "Lista de Peças".
  const nome = words.find((w) => w.text === 'Nome' && words.some((o) => o.text === 'Q' && sameLine(o, w)));
  if (!nome) return null;
  const at = (letter: string): OcrWord | undefined => words.find((w) => w.text === letter && sameLine(w, nome));
  const [cHead, qHead, aHead, lHead, fHead] = [at('C'), at('Q'), at('A'), at('L'), at('F')];
  if (!cHead || !qHead || !aHead || !lHead || !fHead) return null;

  const materialName = /Informações do Material\s+Nome\s*:\s*(.*?)\s+Segue o veio/.exec(text)?.[1];
  if (!materialName) return null;
  const thickness = /Espessura\s*:\s*(\d+(?:[.,]\d+)?)/.exec(text)?.[1];
  const stated = /Total de peças\s*:\s*(\d+)/.exec(text)?.[1];
  const material = dinaboxMaterial(materialName, thickness);

  // Só a coluna da tabela (até um pouco depois do F): o desenho fica à direita.
  const right = fHead.left + 30;
  const body = words
    .filter((w) => w.top > nome.top + nome.height && w.left < right)
    .sort((a, b) => a.top - b.top || a.left - b.left);
  const lines: OcrWord[][] = [];
  for (const word of body) {
    const line = lines[lines.length - 1];
    if (line && sameLine(line[0]!, word)) line.push(word);
    else lines.push([word]);
  }

  interface Row {
    code: number;
    qty: number;
    name: string;
    length: string;
    width: string;
  }
  const rows: Row[] = [];
  /** Altura da última linha da tabela (de peça ou de continuação do nome): só a linha logo abaixo continua o nome. */
  let lastTop = -Infinity;
  for (const line of lines) {
    const cells = line.sort((a, b) => a.left - b.left);
    const code = cells.find((w) => Math.abs(w.left - cHead.left) < 8 && INT_RE.test(w.text));
    const qty = cells.find((w) => Math.abs(w.left - qHead.left) < 8 && INT_RE.test(w.text));
    const length = cells.find((w) => Math.abs(w.left - aHead.left) < 10 && MEASURE_RE.test(w.text));
    const width = cells.find((w) => Math.abs(w.left - lHead.left) < 10 && MEASURE_RE.test(w.text));
    const label = cells.filter((w) => w.left >= nome.left - 3 && w.left < aHead.left - 3).map((w) => w.text);
    if (code && qty && length && width) {
      rows.push({ code: Number(code.text), qty: Number(qty.text), name: label.join(' '), length: length.text, width: width.text });
      lastTop = line[0]!.top;
    } else if (rows.length > 0 && !code && !qty && !length && !width && label.length > 0 && line[0]!.top - lastTop < 14) {
      // Segunda linha do nome ("puxador - Reta"): ainda é a peça de cima. A data do rodapé, mais abaixo, não é.
      rows[rows.length - 1]!.name += ' ' + label.join(' ');
      lastTop = line[0]!.top;
    }
  }
  if (rows.length === 0) return null;
  return {
    table: rows.map((r) => ({ code: r.code, qty: r.qty, name: r.name, length: r.length, width: r.width })),
    material,
    rows: rows.map((r) => [String(r.qty), r.length, r.width, r.name, material].join('\t')),
    statedPieces: stated ? Number(stated) : null,
    countedPieces: rows.reduce((sum, r) => sum + r.qty, 0),
  };
}
