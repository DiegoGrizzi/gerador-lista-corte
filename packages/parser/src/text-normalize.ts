/**
 * text-normalize.ts
 * ---------------------------------------------------------------------------
 * Pequenas limpezas de texto aplicadas antes de tentar interpretar uma linha
 * (formatação do WhatsApp, erros de digitação comuns, palavras de
 * preenchimento). Ver equivalentes no parser.js legado.
 * ---------------------------------------------------------------------------
 */

import { UNIT_ONLY_RE, QUANTITY_MARKER_WORDS } from './regex-patterns.js';

/**
 * Prefixo que o WhatsApp acrescenta a cada linha ao copiar várias mensagens
 * de uma conversa: "[15:29, 15/10/2026] Nome: " (iPhone) ou "15/10/2026
 * 15:29 - Nome: " (Android). Cada linha da lista costuma ser uma mensagem
 * separada, então o prefixo aparece em todas.
 */
const WHATSAPP_EXPORT_PREFIX_RE =
  /^[‎‏\s]*(?:\[\d{1,2}[:.]\d{2}(?::\d{2})?,\s*\d{1,2}\/\d{1,2}\/\d{2,4}\]|\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?\s*-)\s*[^:\n]{1,60}:[ \t]?/;

/** Remove o prefixo "[hora, data] Nome:" de cada linha de uma conversa do WhatsApp copiada. */
export function stripWhatsAppExportPrefixes(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(WHATSAPP_EXPORT_PREFIX_RE, ''))
    .join('\n');
}

/** "(x2) 210,5 x 36" e "(2x) 210,5 x 36": a quantidade entre parênteses na frente das medidas. */
const PARENTHESIZED_QUANTITY_RE = /^([ \t]*(?:[*•–-][ \t]+)?)\([ \t]*(?:x[ \t]*(\d+)|(\d+)[ \t]*x)[ \t]*\)[ \t]*(?=\d)/gim;

export function normalizeParenthesizedQuantity(text: string): string {
  return text.replace(PARENTHESIZED_QUANTITY_RE, (_all, lead: string, after?: string, before?: string) => lead + (after ?? before) + ' pç ');
}

const DOT_AFTER_QUANTITY_RE = new RegExp('^(\\s*\\d+)\\.(?=\\s*(?:' + QUANTITY_MARKER_WORDS + ')\\b)', 'gim');

/** "2.peca 83x40" (ponto digitado no lugar do espaço depois da quantidade) vira "2 peca 83x40". */
export function normalizeDotAfterQuantity(text: string): string {
  return text.replace(DOT_AFTER_QUANTITY_RE, '$1 ');
}

const QUANTITY_ONLY_RE = new RegExp('^(\\d+)\\s*(?:' + QUANTITY_MARKER_WORDS + ')\\.?$', 'i');
// Aceita ponto sobrando colado ao número ("15.x35.", comum em mensagem digitada rápido).
const DIMENSIONS_ONLY_RE = /^(\d+(?:[.,]\d+)?)\.?\s*[x×]\s*(\d+(?:[.,]\d+)?)\.?$/i;

/**
 * Junta quantidade e medidas escritas em linhas SEPARADAS ("8 peça" numa
 * linha, "15.x35." na seguinte — cada uma geralmente uma mensagem diferente
 * do WhatsApp) numa linha só no formato principal ("8=15x35"). A quantidade
 * normalmente vem ANTES da medida; quando uma medida aparece sem quantidade
 * antes dela, a próxima linha só de quantidade é dela (quantidade depois).
 * Uma quantidade que não encontra nenhuma medida volta como estava.
 */
export function joinSplitQuantityLines(text: string): string {
  const out: string[] = [];
  let pendingQty: number | null = null;
  let pendingRaw = '';
  let danglingIndex: number | null = null;
  let danglingDims = '';

  const flushPending = (): void => {
    if (pendingQty != null) out.push(pendingRaw);
    pendingQty = null;
  };

  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) {
      out.push(raw);
      continue;
    }

    const quantityMatch = line.match(QUANTITY_ONLY_RE);
    if (quantityMatch) {
      const qty = parseInt(quantityMatch[1]!, 10);
      if (danglingIndex != null) {
        out[danglingIndex] = qty + '=' + danglingDims;
        danglingIndex = null;
      } else {
        flushPending();
        pendingQty = qty;
        pendingRaw = raw;
      }
      continue;
    }

    const dimensionsMatch = line.match(DIMENSIONS_ONLY_RE);
    if (dimensionsMatch) {
      const dims = dimensionsMatch[1] + 'x' + dimensionsMatch[2];
      if (pendingQty != null) {
        out.push(pendingQty + '=' + dims);
        pendingQty = null;
        danglingIndex = null;
      } else {
        // Sem quantidade antes: assume 1 (uma "quantidade depois" pode
        // trocar isso). Reescrever já como "1=medidas" evita que o parser
        // leia o comprimento decimal ("75.0x50.0") como quantidade.
        danglingIndex = out.length;
        danglingDims = dims;
        out.push('1=' + dims);
      }
      continue;
    }

    flushPending();
    danglingIndex = null;
    out.push(raw);
  }
  flushPending();
  return out.join('\n');
}

// "MDF 6", "Fundo em MDF 6", "MDF 15, duas face naval" — espessura sem unidade,
// opcionalmente com um descritor depois da vírgula.
const MDF_THICKNESS_ONLY_RE = /^(?:fundo\s+em\s+)?mdf\s+(\d+(?:[.,]\d+)?)\s*(?:mm)?(?:\s*,\s*(.+))?$/i;
const COLOR_ONLY_RE = /^[a-zà-öø-ÿ][a-zà-öø-ÿ\s]{1,29}$/i;

/**
 * "MDF 6" (espessura sem unidade) seguido da cor numa linha própria
 * ("Branco", ou "Cor Louro Freijó") vira "MDF Branco 6mm" — a forma que o
 * resto do parser já entende. Um descritor depois da vírgula ("MDF 15, duas
 * face naval") é mantido depois da cor. Sem cor na linha seguinte, vira só
 * "MDF 6mm".
 */
export function mergeMdfThicknessAndColorLines(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i]!.trim().match(MDF_THICKNESS_ONLY_RE);
    if (!match) {
      out.push(lines[i]!);
      continue;
    }
    const descriptor = (match[2] ?? '').trim();
    let next = i + 1;
    while (next < lines.length && !lines[next]!.trim()) next++;
    const color = next < lines.length ? lines[next]!.trim().replace(/^cor\s*:?\s+/i, '') : '';
    const hasColor = COLOR_ONLY_RE.test(color);
    out.push(['MDF', hasColor ? color : '', descriptor, match[1] + 'mm'].filter(Boolean).join(' '));
    if (hasColor) i = next;
  }
  return out.join('\n');
}

/**
 * Remove marcação de negrito (*texto*), itálico (_texto_) ou tachado
 * (~texto~) do WhatsApp quando envolve a linha inteira — comum quando o
 * usuário destaca um cabeçalho ou uma peça inteira ao copiar a mensagem.
 */
export function stripWhatsAppFormatting(line: string): string {
  return line.replace(/^([*_~])(.+)\1$/, '$2');
}

/**
 * Corrige o erro de digitação mais comum: pontuação decimal repetida por
 * engano (32..2, 0,,30, 10''5) → normaliza para um único separador.
 */
export function normalizeTypos(line: string): string {
  return line.replace(/[.,']{2,}/g, '.');
}

/**
 * Expande uma lista de peças escrita numa única linha, separada por ponto,
 * no formato "quantidade + pc + comprimento*largura" (ex:
 * "1pc96*65. 1pc192*65. 4pc69.5*65"), transformando cada peça numa linha
 * própria — permite que o resto do analisador processe cada uma
 * normalmente, como se tivesse vindo em linhas separadas desde o início.
 *
 * O ponto só é tratado como separador de peça quando vem seguido (depois
 * de espaço) de um "número+pc" — ou seja, só nos pontos que realmente
 * separam uma peça da próxima. Um ponto decimal dentro de uma medida (ex:
 * "69.5", "1.90") nunca é seguido de espaço + "número+pc", então nunca é
 * confundido com esse separador e permanece intacto na mesma linha.
 */
export function expandPcSeparatedPieces(text: string): string {
  // Sem \b depois de "pc" de propósito: "pc" vem sempre colado direto no
  // número seguinte ("1pc96"), sem espaço — "c" e "9" são os dois
  // caracteres de palavra, então não há fronteira de palavra ali (\b não
  // bateria nunca, e a expansão inteira silenciosamente não faria nada).
  return text.replace(/\.\s+(?=\d+\s*pc)/gi, '\n');
}

/**
 * Saudação solta no começo da linha ("Boa tarde duas laterais de
 * 2050x550") — comum quando a mensagem inteira do WhatsApp começa com uma
 * saudação na mesma linha da primeira peça, em vez de numa linha própria.
 * Sem remover isso, a quantidade por extenso (ver normalizeLeadingNumberWord)
 * nunca fica no início da linha, e a peça inteira não é reconhecida.
 */
const GREETING_PREFIX_RE = /^(?:boa\s+tarde|boa\s+noite|bom\s+dia|ol[aá]|oi)[,.]?\s+/i;

export function stripGreetingPrefix(line: string): string {
  return line.replace(GREETING_PREFIX_RE, '');
}

/**
 * Quantidade por extenso, em português, no início da linha ("uma", "duas",
 * "cinco"...) — comum em mensagens digitadas/faladas em vez de copiadas de
 * uma lista. Cobre 1 a 20 (além disso, quem escreve por extenso quase
 * sempre já troca pra algarismo). "um"/"uma" e "dois"/"duas" têm as duas
 * formas de gênero; os demais não variam em português.
 *
 * Só troca a PRIMEIRA palavra da linha pelo algarismo equivalente — o
 * resto da linha (incluindo "de", medidas, função...) continua intacto e
 * já é tratado normalmente pelo resto do motor de análise depois disso.
 */
const NUMBER_WORDS: Record<string, number> = {
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  três: 3,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
  nove: 9,
  dez: 10,
  onze: 11,
  doze: 12,
  treze: 13,
  quatorze: 14,
  catorze: 14,
  quinze: 15,
  dezesseis: 16,
  dezessete: 17,
  dezoito: 18,
  dezenove: 19,
  vinte: 20,
};

const LEADING_NUMBER_WORD_RE = new RegExp('^(' + Object.keys(NUMBER_WORDS).join('|') + ')\\b', 'i');

export function normalizeLeadingNumberWord(line: string): string {
  const match = line.match(LEADING_NUMBER_WORD_RE);
  if (!match) return line;
  const value = NUMBER_WORDS[match[1]!.toLowerCase()];
  if (value == null) return line;
  return value + line.slice(match[0].length);
}

/**
 * Remove palavras de preenchimento ("de", "pro") e pontuação solta de um
 * trecho de texto, para decidir se o que resta é um valor real de Função.
 * Retorna string vazia se não sobrar nada útil.
 */
export function stripFillers(text: string): string {
  const cleaned = text
    .replace(/\b(de|pro)\b/gi, '')
    .replace(/(^|\s)c\/(?=\s|$)/gi, ' ') // "c/" = "com" (ex: "2 peças c/ 75x1800")
    .replace(/\s+/g, ' ')
    .trim();
  if (UNIT_ONLY_RE.test(cleaned)) return '';
  if (/^[.,;:]*$/.test(cleaned)) return '';
  return cleaned;
}

const UNIT_FACTORS: { re: RegExp; factor: number }[] = [
  { re: /^(?:mil[ií]metros?|mm)$/i, factor: 1 },
  { re: /^(?:cent[ií]metros?|cm)$/i, factor: 10 },
  { re: /^metros?$/i, factor: 1000 },
];

/**
 * Frase que diz a unidade das medidas, numa linha própria ou no meio de um
 * texto: "As medidas seguem em milímetros", "medidas em cm", "tudo em
 * centímetros", "as medidas estão em metros". Exige "medidas"/"tudo"/
 * "valores" E um conector ("em", "são", "estão", "seguem") antes da unidade —
 * "Medidas MDF 15mm" (cabeçalho de material) não conta. Linhas que começam
 * com número (peças) nunca contam.
 */
const STATED_UNIT_RE =
  /^(?!\s*\d)[^\n]*?\b(?:medidas?|tudo|valores)\b[^\n]*?\b(?:em|s[ãa]o|est[ãa]o|seguem)\s+(?:em\s+)?(mil[ií]metros?|mm|cent[ií]metros?|cm|metros?)\b/im;

/** Fator mm da unidade que a mensagem diz usar (1, 10 ou 1000), ou null quando não diz nenhuma. */
export function detectStatedUnitFactor(text: string): number | null {
  const match = text.match(STATED_UNIT_RE);
  if (!match) return null;
  const unit = match[1]!;
  return UNIT_FACTORS.find((entry) => entry.re.test(unit))?.factor ?? null;
}


/**
 * Linha que informa o TOTAL de peças da lista ("Total de peças: 116",
 * "Total: 116 peças", "116 peças no total"). Exige a palavra "peças"/"pç"
 * (no rótulo ou depois do número) — "Total: 116" sozinho pode ser área ou
 * valor, então não conta. A interface usa o número para conferir a soma das
 * quantidades lidas.
 */
const PIECE_WORD = 'pe[çc]as?|pcs?|p[çc]s?';
const STATED_TOTAL_LINE_RES: RegExp[] = [
  new RegExp(`^\\s*total\\s+(?:geral\\s+)?(?:de\\s+)?(?:${PIECE_WORD})\\s*[:=\\-–]?\\s*(\\d+)\\s*$`, 'i'),
  new RegExp(`^\\s*total\\s*(?:geral\\s*)?[:=\\-–]?\\s*(\\d+)\\s*(?:${PIECE_WORD})\\s*$`, 'i'),
  new RegExp(`^\\s*(\\d+)\\s*(?:${PIECE_WORD})\\s+no\\s+total\\s*$`, 'i'),
];

/**
 * Tira do texto a linha que informa o total de peças (para ela não ir parar
 * na conferência como item não reconhecido) e devolve o número informado.
 * Sem linha de total, devolve o texto como está e total null. Com mais de uma
 * linha de total (vários PDFs importados de uma vez, cada um com o seu), o
 * total é a SOMA delas: a soma das quantidades lidas cobre todas as listas.
 */
export function extractStatedTotal(text: string): { text: string; total: number | null } {
  let total: number | null = null;
  const kept = text.split('\n').filter((line) => {
    for (const re of STATED_TOTAL_LINE_RES) {
      const match = line.match(re);
      if (match) {
        total = (total ?? 0) + Number(match[1]);
        return false;
      }
    }
    return true;
  });
  return total == null ? { text, total: null } : { text: kept.join('\n'), total };
}

/**
 * Par de medidas da peça com unidade colada em uma delas ou nas duas
 * ("1630mm x 65mm", "1670mm x 135", "50cm x 30cm"). O primeiro par da linha
 * é sempre o comprimento x largura; um terceiro número depois dele (espessura)
 * deixa a linha como está, para não confundir com "15mm x 400 x 300".
 */
const MEASURE_UNIT_PAIR_RE =
  /(\d+(?:[.,]\d+)?)\s*(mm|cm)?\s*(?:x|×|\*)\s*(\d+(?:[.,]\d+)?)\s*(mm|cm)?(?![a-zà-öø-ÿ])(?!\s*(?:x|×|\*)\s*\d)/i;

/**
 * Tira a unidade colada nas medidas das linhas de peça ("1630mm x 65mm" →
 * "1630 x 65") e devolve a unidade que elas dizem usar (1 = mm, 10 = cm), ou
 * null quando nenhuma linha traz unidade ou as linhas se contradizem. Só mexe
 * em linhas que começam com número (a quantidade); uma linha com mm numa
 * medida e cm na outra fica como está.
 */
export function stripMeasureUnits(text: string): { text: string; unitFactor: number | null } {
  const units = new Set<string>();
  const out = text
    .split('\n')
    .map((line) => {
      if (!/^\s*\d/.test(line)) return line;
      const match = MEASURE_UNIT_PAIR_RE.exec(line);
      if (!match) return line;
      const first = match[2]?.toLowerCase();
      const second = match[4]?.toLowerCase();
      if (!first && !second) return line;
      if (first && second && first !== second) return line;
      units.add((first || second)!);
      const pair = match[1] + ' x ' + match[3];
      return line.slice(0, match.index) + pair + line.slice(match.index + match[0].length);
    })
    .join('\n');
  const unitFactor = units.size === 1 ? (units.has('mm') ? 1 : 10) : null;
  return { text: out, unitFactor };
}

/** Linha só com três números ("230x25x4", "3x76x58", "15 x 140x60"); o grupo 2 é o espaço entre o primeiro número e o "x". */
const THREE_NUMBERS_LINE_RE = /^\s*(\d+(?:[.,']\d+)?)(\s*)[x×]\s*(\d+(?:[.,']\d+)?)\s*[x×]\s*(\d+)\s*$/i;

/** Espessuras de chapa que aparecem de verdade (mm). Qualquer outro terceiro número só pode ser quantidade. */
const PLAUSIBLE_THICKNESSES_MM = new Set([3, 6, 9, 12, 15, 16, 18, 19, 20, 22, 25, 30, 35, 38, 40]);

/** Até esse valor um número pode ser quantidade de peças; acima dele, só medida. */
const MAX_PLAUSIBLE_QUANTITY = 30;

function toFloat(text: string): number {
  return parseFloat(text.replace(',', '.'));
}

/**
 * Resolve as linhas de três números olhando a lista inteira. Os formatos
 * "quantidade x comprimento x largura" ("15 x 140x60", "3x76x58") e
 * "comprimento x largura x quantidade ou espessura" ("230x25x4") se parecem; o
 * que decide é o tamanho dos números:
 *   - primeiros números todos pequenos e algum terceiro grande: a quantidade
 *     vem na frente. As linhas são só reescritas com espaços ("3 x 76 x 58"),
 *     que é como o resto do leitor entende esse formato;
 *   - terceiros números todos pequenos e algum primeiro grande: a quantidade ou
 *     a espessura vem no fim. Se algum terceiro não é espessura de chapa (1, 2,
 *     4, 5...), é quantidade; se todos poderiam ser espessura (15, 18, 6...), é
 *     ambíguo e só o usuário decide (meaning). Reescreve em "A x B = N"
 *     (quantidade) ou "A x B x N = 1" (espessura);
 *   - sem como decidir pelos números: só valem como "no fim" as linhas com o
 *     "x" colado no primeiro número ou com o primeiro número em 100 ou mais; as
 *     outras seguem como "quantidade na frente", como sempre foi.
 * Sem resposta e ambíguo, devolve o texto como está, ambiguous = true e as
 * linhas ambíguas em ambiguousLines.
 */
export function resolveThreeNumberLines(
  text: string,
  meaning?: 'quantity' | 'thickness',
): { text: string; ambiguous: boolean; ambiguousLines: string[] } {
  const lines = text.split('\n');
  const found = lines.map((line) => THREE_NUMBERS_LINE_RE.exec(line)).filter((m): m is RegExpExecArray => m != null);
  if (found.length === 0) return { text, ambiguous: false, ambiguousLines: [] };

  const maxFirst = Math.max(...found.map((m) => toFloat(m[1]!)));
  const maxThird = Math.max(...found.map((m) => Number(m[4])));

  if (maxFirst <= MAX_PLAUSIBLE_QUANTITY && maxThird > MAX_PLAUSIBLE_QUANTITY) {
    const rewritten = lines.map((line) => {
      const m = THREE_NUMBERS_LINE_RE.exec(line);
      return m ? m[1] + ' x ' + m[3] + ' x ' + m[4] : line;
    });
    return { text: rewritten.join('\n'), ambiguous: false, ambiguousLines: [] };
  }

  const decidedByNumbers = maxThird <= MAX_PLAUSIBLE_QUANTITY && maxFirst > MAX_PLAUSIBLE_QUANTITY;
  const isQuantityLast = (m: RegExpExecArray): boolean => decidedByNumbers || m[2] === '' || toFloat(m[1]!) >= 100;
  const candidates = found.filter(isQuantityLast);
  if (candidates.length === 0) return { text, ambiguous: false, ambiguousLines: [] };

  const resolved = meaning ?? (candidates.some((m) => !PLAUSIBLE_THICKNESSES_MM.has(Number(m[4]))) ? 'quantity' : null);
  if (resolved == null) return { text, ambiguous: true, ambiguousLines: candidates.map((m) => m[0].trim()) };

  const rewritten = lines.map((line) => {
    const m = THREE_NUMBERS_LINE_RE.exec(line);
    if (!m || !isQuantityLast(m)) return line;
    return resolved === 'quantity' ? m[1] + ' x ' + m[3] + ' = ' + m[4] : m[1] + ' x ' + m[3] + ' x ' + m[4] + ' = 1';
  });
  return { text: rewritten.join('\n'), ambiguous: false, ambiguousLines: [] };
}

/**
 * Medida em metros com um ponto de sobra, digitada à mão: "2.18,5" ou "1.50.5"
 * (2,185 m e 1,505 m) vira "2,185" e "1,505". Só vale um dígito, duas casas, o
 * separador e uma casa a mais, que é o que nenhuma medida normal tem.
 */
export function normalizeMeterNotation(text: string): string {
  return text.replace(/(?<![\d.,])(\d)[.,](\d{2})[.,](\d)(?![\d.,])/g, '$1,$2$3');
}

/**
 * Unidade da espessura digitada errada logo depois de um número ("18 mlm",
 * "15mmm") vira "mm" — sem isso "Gianduia trama 18 mlm" não era lido como
 * material com espessura.
 */
export function normalizeThicknessUnitTypos(text: string): string {
  return text.replace(/(\d)\s*(?:mlm|mmm)\b/gi, '$1mm');
}

/** "2 peças", "1 peça (fundo)": a quantidade do grupo, com o papel das peças entre parênteses (opcional). */
const DIAGRAM_QTY_RE = /^(\d+)\s*pe[çc]as?(?:\s*\(\s*([^)]*?)\s*\))?\s*\.?$/i;
/** "66 cm (A) x 31 cm (L)": cada medida marcada com o que é — A (altura) ou C (comprimento) e L (largura). "em" é o OCR lendo "cm". */
const DIAGRAM_DIMS_RE =
  /^(\d+(?:[.,]\d+)?)\s*(cm|mm|em)?\s*\(\s*([ACL])\s*\)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*(cm|mm|em)?\s*\(\s*([ACL])\s*\)\s*\.?$/i;
/** Frase de fita pela medida: "Fitar 1 lado de 66 cm e 1 lado de 31 cm em cada peça". */
const DIAGRAM_FITA_RE = /\bfit\w*\b.*\b(?:um|uma|1|dois|duas|2)\s+lados?\b/i;

/**
 * Lista escrita em blocos, um por tamanho de peça (ou lida de um desenho):
 *
 *   2 peças
 *   66 cm (A) x 31 cm (L)
 *   MDF branco 15 mm
 *   Fitar 1 lado de 66 cm e 1 lado de 31 cm em cada peça
 *
 * vira a linha do material seguida de "2=66cm x 31cm Fitar 1 lado de 66 cm e 1
 * lado de 31 cm", que o leitor já sabe ler. (A) é a altura, o comprimento da peça
 * (C também vale) e (L) a largura, na ordem em que vierem. O papel entre
 * parênteses depois de "peça" ("1 peça (fundo)") vira a Função.
 */
export function normalizeDiagramBlocks(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const qty = DIAGRAM_QTY_RE.exec(lines[i]!.trim());
    let j = i + 1;
    while (qty && j < lines.length && lines[j]!.trim() === '') j++;
    const dims = qty ? DIAGRAM_DIMS_RE.exec(lines[j]?.trim() ?? '') : null;
    if (!qty || !dims || /^L$/i.test(dims[3]!) === /^L$/i.test(dims[6]!)) {
      out.push(lines[i]!);
      continue;
    }
    const firstIsLargura = /^L$/i.test(dims[3]!);
    const unitOf = (raw: string | undefined): string => (raw ? (/^em$/i.test(raw) ? 'cm' : raw.toLowerCase()) : '');
    const unit = unitOf(dims[2]) || unitOf(dims[5]);
    const compr = firstIsLargura ? dims[4]! : dims[1]!;
    const larg = firstIsLargura ? dims[1]! : dims[4]!;

    // Logo abaixo das medidas: o material e/ou a frase de fita do grupo.
    let material = '';
    let fita = '';
    let k = j + 1;
    for (; k < lines.length; k++) {
      const next = lines[k]!.trim();
      if (!material && /^mdf\b/i.test(next)) material = next;
      else if (!fita && DIAGRAM_FITA_RE.test(next)) {
        // Só as partes "N lado(s) de <medida>": o resto ("apenas", "em cada peça", lixo do OCR) não entra.
        const parts = next.match(/\b(?:um|uma|1|dois|duas|2)\s+lados?\s+(?:d[eoa]\s+)?\d+(?:[.,]\d+)?(?:\s*(?:cm|mm)\b)?/gi);
        fita = parts
          ? 'Fitar ' + parts.join(' e ')
          : next.replace(/\bem\s+cada\s+pe[çc]a\b/gi, '').replace(/\bapenas\b/gi, '').replace(/\s+/g, ' ').replace(/[.\s]+$/, '').trim();
      } else break;
    }
    const piece = [qty[1] + '=' + compr + unit + ' x ' + larg + unit, qty[2], fita].filter(Boolean).join(' ');
    // O material do bloco vale para as peças do bloco: vai na frente delas.
    if (material) out.push(material);
    out.push(piece);
    i = k - 1;
  }
  return out.join('\n');
}

/** "(2 un.)": a quantidade de um cartão, que no desenho não traz as medidas. */
const CARD_QTY_RE = /^\(\s*\d+\s*un\.?\s*\)$/i;
/** "2 peças de 66 x 51 cm: fitar 1 lado de 66 cm": uma linha do "Resumo do corte" (pode vir com marcador na frente). */
const SUMMARY_ITEM_RE = /^[\s*•·\-–]*(\d+)\s*pe[çc]as?\s+de\s+/i;

/**
 * Lista desenhada em cartões ("(2 un.)", "MDF branco 15 mm", "Fitar 1 lado de 66 cm")
 * mais um "Resumo do corte" com as medidas de cada grupo, na mesma ordem. Os
 * cartões só trazem o material; o resumo, a quantidade, a medida e a fita. Junta o
 * k-ésimo cartão com a k-ésima linha do resumo: o material do cartão vem na frente
 * da linha. Se a conta de cartões e de linhas não fecha, não mexe em nada.
 */
export function normalizeCardSummary(text: string): string {
  const lines = text.split('\n');
  const summaryAt = lines.findIndex((line) => /^\W*resumo\b/i.test(line.trim()));
  if (summaryAt < 0) return text;

  const cards: Array<{ start: number; material: string }> = [];
  for (let i = 0; i < summaryAt; i++) {
    if (!CARD_QTY_RE.test(lines[i]!.trim())) continue;
    let material = '';
    for (let j = i + 1; j < summaryAt && lines[j]!.trim() !== ''; j++) {
      if (!material && /^mdf\b/i.test(lines[j]!.trim())) material = lines[j]!.trim();
    }
    cards.push({ start: i, material });
  }
  const items = lines.slice(summaryAt + 1).filter((line) => SUMMARY_ITEM_RE.test(line.trim()));
  if (cards.length === 0 || cards.length !== items.length) return text;

  const paired = items.flatMap((item, index) => {
    const line = item.trim().replace(/^[*•·\-–\s]+/, '').replace(/\(\s*lado\s+d[ao]\s+\w+\s*\)/gi, '').replace(/\s+([.,;:])/g, '$1').replace(/\s+/g, ' ').trim();
    return cards[index]!.material ? [cards[index]!.material, line] : [line];
  });
  return [...lines.slice(0, cards[0]!.start), ...paired].join('\n');
}

/** "Vê orçamento branco trama", "ver pedido de cinza jazz": o pedido na frente do nome do material. */
const QUOTE_PREFIX_RE =
  /^(?:v[êe]|ver|veja)\s+(?:o\s+|um\s+)?(?:or[çc]amento|pedido|cota[çc][ãa]o)\s+(?:d[eoa]s?\s+|p(?:ra|ara)\s+)?([a-zà-öø-ÿ][a-zà-öø-ÿ\s]*)$/i;
/** "15 mm fitada", "Obs peças 18mm todas fitadas": a espessura e, na mesma linha, que é fitada. */
const THICKNESS_FITADA_RE =
  /^(?:obs\.?:?\s*)?(?:pe[çc]as?\s+)?(?:de\s+)?(\d+(?:[.,]\d+)?)\s*(?:mm|ml)\s+((?:tod[ao]s?\s+|tudo\s+)?fitad[ao]s?)\s*\.?$/i;

/**
 * Cabeçalho de material escrito à mão em duas linhas:
 *
 *   Vê orçamento branco trama
 *   15 mm fitada
 *
 * vira "branco trama" / "15mm" / "fitada": o nome do material sem o pedido na
 * frente, a espessura numa linha própria (o que o leitor já entende) e a frase
 * de fita. "Obs peças 18mm todas fitadas" no meio da lista também vira a
 * espessura nova e a fita: o material continua o de antes.
 */
export function normalizeMaterialIntro(text: string): string {
  return text
    .split('\n')
    .flatMap((line) => {
      const trimmed = line.trim();
      const quote = QUOTE_PREFIX_RE.exec(trimmed);
      if (quote) return [quote[1]!.trim()];
      const thickness = THICKNESS_FITADA_RE.exec(trimmed);
      if (thickness) return [thickness[1] + 'mm', thickness[2]!];
      return [line];
    })
    .join('\n');
}

/**
 * "398×340x=2": um "x" sobrando antes do "=" da quantidade (digitado a mais). Sem
 * isso a quantidade se perdia e a peça saía com 1 unidade.
 */
export function normalizeStrayTimes(text: string): string {
  return text.replace(/(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*[x×]\s*=\s*(\d+)/g, '$1×$2=$3');
}

const GRID_QTY_ALIASES = new Set(['quantidade', 'qtd', 'qtde', 'quant', 'qt']);
const GRID_COMPR_ALIASES = new Set(['comprimento', 'compr', 'comp']);
const GRID_LARG_ALIASES = new Set(['largura', 'larg']);
const GRID_HEADER_TITLES = { qty: 'Quantidade', compr: 'Comprimento', larg: 'Largura' } as const;
const GRID_NUMBER_RE = /^\d+(?:[.,]\d+)?$/;
/** Separador "X" entre comprimento e largura, como o OCR o lê: "X", "x", "xXx", "×". */
const GRID_TIMES_RE = /^[xX×]+$/;

/**
 * Tabela de print de tela, em colunas separadas só por espaço (nenhuma tabulação nem "|"), que o OCR
 * devolve assim:
 *
 *   # Compr. X Largura Quant. Nome
 *   1 1880 X 880 5
 *   2 944 X 1380 8
 *
 * O cabeçalho diz a ordem das colunas (o que o OCR não reconhece, como "#", "Nome" ou lixo, é ignorado)
 * e cada linha de números a segue; o número de ordem da linha ("1", "2"), quando existe, é descartado.
 * A tabela vira uma tabela com tabulação, que o leitor de tabelas já sabe ler. Só mexe no texto se a
 * linha de cabeçalho trouxer Comprimento e Largura e logo abaixo vier ao menos uma linha de números.
 */
export function normalizeSpacedGridTable(text: string): string {
  const lines = text.split(/\r?\n/);
  const result: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const columns = line.includes('\t') || line.includes('|') ? null : spacedGridColumns(line);
    if (!columns) {
      result.push(line);
      continue;
    }
    // Uma linha que o OCR leu mal ("o" no lugar do 5) segue como está, para cair na conferência;
    // a tabela só termina em duas linhas seguidas que não são de números.
    const body: Array<{ text: string; ok: boolean }> = [];
    let misses = 0;
    for (let j = i + 1; j < lines.length && misses < 2; j++) {
      if (lines[j]!.trim() === '') continue;
      const cells = spacedGridRow(lines[j]!, columns);
      body.push({ text: cells ? cells.join('\t') : lines[j]!, ok: cells != null });
      misses = cells ? 0 : misses + 1;
    }
    // As linhas ruins depois da última boa já não fazem parte da tabela: voltam ao texto.
    while (body.length > 0 && !body[body.length - 1]!.ok) body.pop();
    if (body.length === 0) {
      result.push(line);
      continue;
    }
    result.push(columns.map((c) => GRID_HEADER_TITLES[c]).join('\t'), ...body.map((row) => row.text));
    // body não conta as linhas em branco puladas: acha de novo onde a tabela acabou.
    let consumed = 0;
    let j = i + 1;
    for (; j < lines.length && consumed < body.length; j++) if (lines[j]!.trim() !== '') consumed++;
    i = j - 1;
  }
  return result.join('\n');
}

/** Ordem das colunas Comprimento, Largura e Quantidade num cabeçalho separado por espaço; null se não for um. */
function spacedGridColumns(line: string): Array<'qty' | 'compr' | 'larg'> | null {
  const columns: Array<'qty' | 'compr' | 'larg'> = [];
  for (const token of line.trim().split(/\s+/)) {
    const name = token.toLowerCase().replace(/[^a-zçãõáéíóúê]/g, '');
    if (GRID_QTY_ALIASES.has(name) && !columns.includes('qty')) columns.push('qty');
    else if (GRID_COMPR_ALIASES.has(name) && !columns.includes('compr')) columns.push('compr');
    else if (GRID_LARG_ALIASES.has(name) && !columns.includes('larg')) columns.push('larg');
  }
  return columns.includes('compr') && columns.includes('larg') ? columns : null;
}

/**
 * Os números de uma linha da tabela (sem o "X" e sem o número de ordem), ou null se a linha não for dela.
 * Só a quantidade pode ter sido mal lida ("o" no lugar do 5): ela vira 0, e a linha vai para a
 * conferência com as medidas, esperando o vendedor dizer a quantidade. Medida mal lida não tem conserto.
 */
function spacedGridRow(line: string, columns: Array<'qty' | 'compr' | 'larg'>): string[] | null {
  const tokens: Array<string | null> = [];
  for (const raw of line.trim().split(/\s+/)) {
    if (GRID_TIMES_RE.test(raw)) continue;
    // "1º", "2º;" : o OCR cola um sinal depois do número de ordem.
    const token = raw.replace(/[^\d]+$/, '');
    tokens.push(GRID_NUMBER_RE.test(token) ? token : null);
  }
  if (tokens.length === columns.length + 1) tokens.shift();
  if (tokens.length !== columns.length) return null;
  const cells: string[] = [];
  for (const [i, column] of columns.entries()) {
    const token = tokens[i]!;
    if (token == null && column !== 'qty') return null;
    cells.push(token ?? '0');
  }
  return cells;
}
