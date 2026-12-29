/**
 * regex-patterns.ts
 * ---------------------------------------------------------------------------
 * Expressões regulares e listas de palavras-chave usadas pelo parser.
 * Portadas literalmente do parser.js legado, incluindo os comentários que
 * explicam cada uma (o "porquê" de cada regex é tão importante quanto o
 * "o quê" para manter esse motor de interpretação manutenível).
 * ---------------------------------------------------------------------------
 */

/**
 * Vocabulário de marcador de quantidade, reaproveitado por QUANTITY_RE,
 * DIMENSION_FIRST_RE e pela separação de múltiplas peças. "pe[çc]as?" aceita
 * tanto "peça"/"peças" quanto a grafia sem cedilha "peca"/"pecas" (comum em
 * mensagens digitadas rápido ou copiadas de fontes sem acentuação).
 */
export const QUANTITY_MARKER_WORDS = 'pe[çc]as?|pças|pça|pç|pc|unidades|unidade|unid|und|un';

/**
 * Quantidade no início da linha: "2=", "2 pç", "2 pc", "2 un", "2 -", "2*"
 * ou apenas "2 ". O "\"" entra na mesma lista por causa de um caso real:
 * uma linha digitada como "2"850*515" onde o usuário claramente queria
 * "2*850*515" (mesma posição/função do "*" das linhas vizinhas) — trocou o
 * símbolo sem querer, provavelmente sem perceber.
 */
export const QUANTITY_RE = new RegExp('^(\\d+)\\s*(' + QUANTITY_MARKER_WORDS + '|=|-|\\*|")?\\.?\\s*(.+)$', 'i');

/**
 * Duas medidas (comprimento x largura), aceitando:
 *  - separador "x", "×" (sinal de multiplicação de verdade, comum ao colar
 *    de calculadora/teclado de símbolos no celular), "pro" (=por), "/" ou
 *    "*" (ex: "3*624*480" — lista onde o usuário usa "*" no lugar de "x"
 *    em toda a mensagem)
 *  - decimais com ponto, vírgula ou aspa simples (56'5 = 56,5)
 *  - a palavra "fita" colada a um dos números, indicando fita naquele lado
 *  - uma terceira medida opcional (espessura), ex: "820 x 400 x 18"
 *
 * "fita" só é reconhecida como essa marcação quando faz sentido como
 * palavra isolada (antes do separador "x"/"×"/"pro", ou no fim, sem mais
 * letras coladas depois) — isso evita confundir com o início de uma
 * palavra maior colada sem espaço, como "49'5fitado os 4 lados", onde
 * "fita" faz parte de "fitado", não é a marcação de fita no número.
 */
export const DIMENSIONS_RE =
  /(\d+(?:[.,']\d+)?)\.?\s*(fita(?=\s*(?:x|×|pro)))?\s*(?:x|×|pro|\/|\*)\s*(\d+(?:[.,']\d+)?)\s*(fita(?![a-zà-öø-ÿ]))?(?:\s*(?:x|×|pro|\*)?\s*(\d+(?:[.,']\d+)?))?/i;

/**
 * Igual a DIMENSIONS_RE, mas sem aceitar "/" como separador.
 * Usada apenas quando a linha não tem quantidade explícita na frente
 * (ex: "160 x 90 6mm"). Sem essa restrição, uma fração como "1/4 de FCC"
 * seria lida como uma peça de 1x4.
 */
export const DIMENSIONS_NO_SLASH_RE =
  /(\d+(?:[.,']\d+)?)\.?\s*(fita(?=\s*(?:x|×|pro)))?\s*(?:x|×|pro|\*)\s*(\d+(?:[.,']\d+)?)\s*(fita(?![a-zà-öø-ÿ]))?(?:\s*(?:x|×|pro|\*)?\s*(\d+(?:[.,']\d+)?))?/i;

/**
 * Formato alternativo, com as medidas ANTES da quantidade e separadas dela
 * por dois-pontos: "760x395: 2 peças", "210x 356: 1 peça". Vem de listas
 * exportadas de outros programas de otimização de corte, onde a convenção é
 * "comprimento x largura: quantidade" em vez de "quantidade=comprimento/
 * largura". A quantidade é opcional — "465x650: peça" (sem número) tem
 * quantidade implícita 1, mesma regra usada em outros formatos sem marcador
 * explícito. Diferente do formato principal, aqui não há como a peça
 * carregar fita/espessura/material inline: sempre herda do contexto
 * corrente (ver buildPieceFromDimensionFirstMatch).
 */
export const DIMENSION_FIRST_RE = new RegExp(
  '^(\\d+(?:[.,\']\\d+)?)\\s*[x×]\\s*(\\d+(?:[.,\']\\d+)?)\\s*:\\s*(\\d+)?\\s*(?:' + QUANTITY_MARKER_WORDS + ')?\\.?$',
  'i',
);

/**
 * Segundo formato "medidas antes da quantidade" (real user list): a
 * quantidade vem entre parênteses no final, sem dois-pontos nem palavra
 * nenhuma — "35x20 (1)", "73×3,5 (5)", "9,5×15(1)" (sem espaço antes do
 * parêntese também aceito). Diferente de DIMENSION_FIRST_RE, aqui a
 * quantidade é sempre obrigatória (não faria sentido um parêntese vazio) —
 * mesma limitação de não carregar fita/espessura/material inline (ver
 * buildPieceFromDimensionFirstMatch).
 */
export const DIMENSION_FIRST_PARENS_RE =
  /^(\d+(?:[.,']\d+)?)\s*[x×]\s*(\d+(?:[.,']\d+)?)\s*\(\s*(\d+)\s*\)\.?$/i;

/**
 * Quarto formato "medidas antes/depois da quantidade" (real user list): a
 * quantidade vem entre parênteses NO INÍCIO da linha, sem espaço nenhum até
 * o fim ("(1)120.8x7", "(4)70x51") — visualmente o oposto de
 * DIMENSION_FIRST_PARENS_RE (lá a quantidade vem no final). Comentário do
 * próprio usuário ao reportar essa lista: "por falta de espaço, o sistema
 * não reconheceu" — mensagem exportada de outro programa/planilha que
 * remove todo espaço em branco para caber mais peças na tela. Mesma
 * limitação dos outros formatos "medidas primeiro": não carrega fita/
 * espessura/material inline, sempre herda do contexto corrente (ver
 * buildPieceFromDimensionFirstMatch).
 */
export const QUANTITY_PARENS_FIRST_RE =
  /^\(\s*(\d+)\s*\)\s*(\d+(?:[.,']\d+)?)\s*[x×]\s*(\d+(?:[.,']\d+)?)\.?$/i;

/**
 * Sexto formato (real user list): "240x35=8", "66.6x273=2" — medidas
 * primeiro e a quantidade DEPOIS do "=" (o inverso de "quantidade=
 * comprimento/largura"). Sem isso, "66.6x273=2" era lida como 66 peças de
 * 6x273 e, nas demais, o "=8" virava Função. Mesma limitação dos outros
 * formatos "medidas primeiro": sem fita/espessura/material inline.
 */
export const DIMENSION_FIRST_EQUALS_RE = new RegExp(
  "^(\\d+(?:[.,']\\d+)?)\\s*[x×]\\s*(\\d+(?:[.,']\\d+)?)\\s*=\\s*(\\d+)\\s*(?:" + QUANTITY_MARKER_WORDS + ')?\\.?$',
  'i',
);

/**
 * Sétimo formato (real user list): "550 X 660 X 15 = 8" — comprimento x
 * largura x ESPESSURA, e a quantidade depois do "=" (ou ":"). O terceiro
 * número é a espessura em mm (ver tryMatchDimensionsThicknessLine, que só
 * aceita valores plausíveis de chapa).
 */
export const DIMENSIONS_THICKNESS_QTY_RE = new RegExp(
  "^(\\d+(?:[.,']\\d+)?)\\s*[x×]\\s*(\\d+(?:[.,']\\d+)?)\\s*[x×]\\s*(\\d+(?:[.,']\\d+)?)\\s*(?:mm)?\\s*[=:]\\s*(\\d+)\\s*(?:" +
    QUANTITY_MARKER_WORDS +
    ')?\\.?$',
  'i',
);

/**
 * Oitavo formato (real user list): "230x25-4" — duas medidas coladas e a
 * quantidade depois do traço, no fim da linha. Um "-" no fim SEM número
 * depois continua sendo o sinal de fita (ver extractTrailingFitaSigns).
 */
export const DIMENSION_FIRST_DASH_RE = new RegExp(
  "^(\\d+(?:[.,']\\d+)?)\\s*[x×]\\s*(\\d+(?:[.,']\\d+)?)\\s*-\\s*(\\d+)\\s*(?:" + QUANTITY_MARKER_WORDS + ')?\\.?$',
  'i',
);

/**
 * Quinto formato (real user list, lista de marcadores): "4 peças — 1200 ×
 * 700 mm" — quantidade + palavra de quantidade ("peças") + travessão/hífen
 * + as duas medidas + unidade "mm" opcional. A palavra de quantidade é
 * obrigatória de propósito (sem ela, "2 - 700x500" já é coberto pelo
 * formato principal e não deve mudar de caminho). Sem fita/espessura/
 * material inline, como os outros formatos "medidas primeiro".
 */
export const QUANTITY_DASH_DIMENSIONS_RE = new RegExp(
  '^(\\d+)\\s*(?:' +
    QUANTITY_MARKER_WORDS +
    ")\\s*[—–-]\\s*(\\d+(?:[.,']\\d+)?)\\s*[x×]\\s*(\\d+(?:[.,']\\d+)?)\\s*(?:mm)?\\.?$",
  'i',
);

/**
 * Terceiro formato alternativo: uma lista inteira de peças na mesma linha,
 * separada por ponto, cada peça no formato "quantidade+pc+comprimento*
 * largura" (ex: "1pc96*65. 1pc192*65. 4pc69.5*65"). Usada em conjunto com
 * `expandPcSeparatedPieces` (ver text-normalize.ts), que já separou cada
 * peça na própria linha antes desta regex rodar — aqui só falta reconhecer
 * uma peça isolada. Mesma limitação do formato "comprimento x largura:
 * quantidade": sem fita/espessura/material inline, sempre herda do
 * contexto corrente.
 */
export const PC_ASTERISK_RE = /^(\d+)\s*pc\s*([\d.,']+)\s*\*\s*([\d.,']+)$/i;

/**
 * Linha só com a espessura padrão do bloco: "De 15", "Tudo de 15mm", "Todas
 * de 6 mm", "esses são de 15 ml" (frase falada, declarando retroativamente
 * a espessura das peças já listadas acima — ver o backfill de
 * pendingThickness em analyze.ts), ou até só "18mm" sozinha (sem "de" — ver
 * segunda alternativa abaixo). "ml" entra como grafia alternativa de "mm"
 * (uso real de um usuário) — o valor numérico não muda, só o texto aceito
 * antes dele.
 *
 * Duas alternativas depois do prefixo opcional: "de N [unidade]" (unidade
 * opcional, já existia) OU "N unidade" sem "de" (unidade OBRIGATÓRIA aqui)
 * — sem exigir isso, uma linha com só um número solto (sem "de" nem
 * unidade) viraria espessura por engano.
 *
 * Uma janela de até 2 palavras soltas é tolerada entre "esse(s)/essa(s)" e
 * "são" (ex: "essas agora são de 6mm", caso real de um usuário) — mas só
 * ali: o resto da frase ("de N[unidade]", ou só "Nmm") continua colado
 * sem nada no meio, senão a regra ficaria genérica demais e passaria a
 * bater com QUALQUER linha que termine em "de Nmm" (ex: "MDF branco de
 * 15mm", que é um cabeçalho de MATERIAL, não uma declaração de espessura
 * solta — ver a checagem de "mdf" mais abaixo em analyze.ts). Continua
 * exigindo que a linha INTEIRA seja só essa declaração (^...$) — nada de
 * nome de material depois, isso é outro formato (ver
 * THICKNESS_WITH_TRAILING_MATERIAL_RE).
 *
 * A ordem "mm|ml|m" importa: alternação de regex tenta da esquerda pra
 * direita e para na primeira que bater — com "m" antes de "ml", a entrada
 * "ml" bateria só o "m" e sobraria um "l" solto, quebrando o "$" no final.
 */
export const THICKNESS_ONLY_RE =
  /^(?:tudo|todos|todas|(?:esses?|essas?)(?:\s+\S+){0,2}\s+s[ãa]o|s[ãa]o)?\s*(?:de\s+(\d+)\s*(?:mm|ml|m)?|(\d+)\s*(?:mm|ml))\.?$/i;

/** Espessura mencionada dentro de outra linha: "...de 15mm", "...de 6m", "...de 6ml". */
export const THICKNESS_SUFFIX_RE = /de\s+(\d+)\s*(?:mm|ml|m)?\.?/i;

/**
 * Declaração de espessura RETROATIVA (para as peças já listadas acima, ver
 * pendingThickness em analyze.ts) que também já traz o material na mesma
 * linha, depois de um ponto — caso real: "Todas essas pesas de 15mm.
 * Branca ok" (o usuário nem sempre escreve "peças" corretamente, e às
 * vezes emenda uma confirmação solta como "ok"/"blz" depois do nome do
 * material). Diferente de THICKNESS_ONLY_RE, aqui a linha OBRIGATORIAMENTE
 * continua depois do "Nmm" — é isso que distingue as duas: uma linha só
 * de espessura cai em THICKNESS_ONLY_RE, uma que continua com mais texto
 * (o material) cai aqui.
 */
export const THICKNESS_WITH_TRAILING_MATERIAL_RE =
  /^(?:tudo|todos?|todas?)\s+(?:\S+\s+){0,3}de\s+(\d+(?:[.,]\d+)?)\s*(?:mm|ml|m)?\.?\s+(.+)$/i;

/** Confirmação solta emendada no fim de um nome de material (ex: "Branca ok"). */
const TRAILING_ACKNOWLEDGEMENT_RE = /\s*\b(?:ok|blz|beleza|certo|show)\.?$/i;

/**
 * Remove uma confirmação solta do fim de um candidato a nome de material
 * (ver THICKNESS_WITH_TRAILING_MATERIAL_RE) — sem isso, "Branca ok" viraria
 * o nome do material ao pé da letra, incluindo o "ok".
 */
export function stripTrailingAcknowledgement(text: string): string {
  return text.replace(TRAILING_ACKNOWLEDGEMENT_RE, '').trim();
}

/**
 * Cabeçalho de material sem NENHUMA palavra-chave nem unidade na frente —
 * só o nome/cor seguido de um número solto (a espessura, sem "mm") e uma
 * palavra de acabamento conhecida no final (ex: "Branco 18 comum", "Freijó
 * fosco 15 texturizado"). Mais arriscado que GENERIC_THICKNESS_HEADER_RE
 * (não tem "mm" pra se ancorar, só um número puro) — por isso exige essa
 * palavra de acabamento no final como sinal de que é mesmo um cabeçalho de
 * material, e não outra coisa terminando num número (ex: "Quarto 2", que
 * de qualquer forma já é capturado antes por classifyHeaderLine via
 * ENVIRONMENT_OR_FURNITURE_KEYWORDS — esta regex só é tentada depois que
 * classifyHeaderLine devolve 'unknown').
 */
export const BARE_THICKNESS_HEADER_RE =
  /^([a-zà-öø-ÿ][a-zà-öø-ÿ\s]*?)\s+(\d+(?:[.,]\d+)?)\s*(?:comum|liso|lisa|fosco|fosca|brilhante|texturizado|texturizada|acetinado|acetinada)\.?$/i;

/**
 * Só o nome de um material, numa linha própria, sem nenhum número junto
 * (ex: "Freijó Trend") — a espessura vem à parte, numa linha SEGUINTE
 * (ex: "18mm"). Só letras/espaços (nenhum dígito ou pontuação) e curta (até
 * 30 caracteres) de propósito: evita capturar por engano uma frase qualquer
 * não reconhecida como se fosse um nome de material.
 */
export const NAME_ONLY_LINE_RE = /^[a-zà-öø-ÿ][a-zà-öø-ÿ\s]{1,29}$/i;

/**
 * Cabeçalho de material sem a palavra "MDF": "PEÇAS 15mm NAVAL BR" —
 * espessura e nome do material, usado em listas onde cada peça já declara a
 * própria fita através de códigos ao final da linha (ver fita-codes.ts) em
 * vez de um fitamento padrão do bloco inteiro.
 */
export const PECAS_HEADER_RE = new RegExp('^(?:' + QUANTITY_MARKER_WORDS + ')\\s+(\\d+)\\s*mm\\s+(.+)$', 'i');

/**
 * Cabeçalho com o tipo de chapa, a espessura NO MEIO e o acabamento/nome depois:
 * "COMPENSADO 15mm NAVAL", "Compensado 15mm Naval". Sem "MDF" no texto, e a
 * espessura não fica no fim da linha (GENERIC_THICKNESS_HEADER_RE) nem depois
 * de uma palavra de quantidade (PECAS_HEADER_RE). Só vale para tipos de chapa
 * conhecidos, para não confundir com uma frase qualquer. Grupos: tipo, espessura, resto.
 */
export const BOARD_THICKNESS_NAME_HEADER_RE =
  /^(compensad[oa]|mdp|aglomerad[oa]|madeirit[e]?|osb|hdf|eucatex|laminad[oa])\s+(\d+(?:[.,]\d+)?)\s*mm\s+([a-zà-öø-ÿ][a-zà-öø-ÿ\s]{0,29})\.?$/i;

/**
 * Cabeçalho de material sem "MDF" e sem nenhuma palavra de quantidade na
 * frente — só o nome/cor do material seguido da espessura, terminando a
 * linha (ex: "cinza jazz 18 mm", "branco tx 15mm"). Mais genérico que
 * PECAS_HEADER_RE (aqui não há palavra-marcador alguma antes da
 * espessura) — por isso só é testado depois que a linha já falhou como
 * peça, espessura solta, frase de fitamento e os outros formatos de
 * cabeçalho, evitando reinterpretar por engano o que já foi tratado antes.
 */
export const GENERIC_THICKNESS_HEADER_RE =
  /^(.+?)\s+(\d+(?:[.,]\d+)?)\s*mm(?:\s+(comum|liso|lisa|fosco|fosca|brilhante|texturizado|texturizada|acetinado|acetinada))?(?:\s+([12]\s*(?:f|faces?)))?\.?$/i;

/**
 * Indica que o começo do sufixo é uma palavra de fitamento (sem o número
 * na frente) — usada por buildPieceFromMatch para desfazer uma captura
 * errada do "terceiro número" de DIMENSIONS_RE (a espessura embutida
 * opcional, ex: "820 x 400 x 18"): quando a linha é na verdade uma
 * abreviação de fitamento sem a palavra "lado(s)" (ex: "73x90 1 menor",
 * "168x78 4 lados"), esse dígito solto some capturado como espessura por
 * engano, e o resto ("menor"/"lados") bate aqui.
 */
export const FITAMENTO_ADJECTIVE_AT_START_RE = /^(?:lados?|maior(?:es)?|menor(?:es)?|grandes?|pequen[oa]s?)\b/i;

/** Rótulos de seção que devem ir para conferência, mas nunca virar peça ou ambiente. */
export const DISCARD_LABELS = ['ferragens', 'acessórios', 'acessorios', 'hardware', 'acabamentos'];

/**
 * Ferragem/acessório listado com quantidade mas sem medidas de corte ("4-
 * rodízio de silicone de 35mm", "1kit de rodanas com mola"). Só é consultada
 * em linha que começa com quantidade e NÃO tem par de medidas — esses itens
 * não são peças e não podem virar cabeçalho de material ou de Função (a "35mm"
 * do rodízio não é a espessura de nenhum MDF).
 */
export const HARDWARE_ITEM_RE =
  /\b(?:kit|ferragens?|pist(?:[aã]o|[oõ]es|on)|rod[ií]zios?|rodanas?|roldanas?|dobradi[çc]as?|corredi[çc]as?|puxador(?:es)?|parafusos?|cavilhas?|minifix|cabideiros?|trilhos?|suportes?|fechaduras?|amortecedor(?:es)?|sapatas?|ganchos?|pregos?|buchas?|perfil|perfis|l[âa]mpadas?|tomadas?|ventosas?)\b/i;

/** Linha puramente decorativa, ex: "----------x-------------". */
export const SEPARATOR_LINE_RE = /^[-=_*]{2,}[xX]?[-=_*]{0,}$/;

/** Texto que é só uma unidade de medida solta ("mm", "cm"), sem valor real. */
export const UNIT_ONLY_RE = /^(mm|cm|m)\.?$/i;

/**
 * Indica que uma linha provavelmente tentava ser uma peça (duas medidas
 * com algum separador entre elas) mas não bateu com DIMENSIONS_RE — por
 * exemplo, por um erro de digitação. Serve para decidir se a linha vai
 * para a lista de conferência (em vez de ser ignorada silenciosamente,
 * como aconteceria com o nome de um ambiente que tem número, "Quarto 2").
 */
export const LOOKS_LIKE_PIECE_RE = /\d+\s*[.,'+\-*/x×]+\s*\d+/i;

/**
 * Sinal de número cortado por digitação: um símbolo (. , ' + - * /) colado
 * imediatamente a um dígito, logo depois da medida já interpretada.
 * Ex: em "32..2" a medida capturada seria só "32", sobrando "..2" — o "."
 * seguido de dígito aqui indica que a medida real provavelmente é outra.
 * Um ponto final comum de frase ("70.5.") não cai nessa regra, porque não
 * há dígito depois do símbolo.
 */
export const SUSPICIOUS_ADJACENT_RE = /^[.,'+\-*/]+\d/;

/**
 * Indica que depois da primeira peça reconhecida numa linha ainda sobra
 * o início de UMA SEGUNDA peça (ex: "2=47/47, 3=50/60"). O parser lê uma
 * peça por linha só quando não consegue separá-las com segurança (ver
 * splitIntoPieceSegments) — nesses casos a linha inteira vai para a
 * lista de conferência, em vez de perder a segunda peça em silêncio.
 */
export const MULTIPLE_PIECES_RE = new RegExp(
  '[;,]\\s*\\d+\\s*(?:' + QUANTITY_MARKER_WORDS + ')?\\.?\\s*[=\\-]',
  'i',
);

/**
 * Divide uma linha com mais de uma peça separada por vírgula ou
 * ponto-e-vírgula (ex: "2=47/47, 3=50/60") em segmentos individuais,
 * cada um processado depois como uma peça própria.
 *
 * O corte só acontece IMEDIATAMENTE ANTES do início de uma nova
 * quantidade (dígitos seguidos de "=" ou "-", com ou sem marcador entre
 * eles) — isso evita cortar por engano uma vírgula decimal, como em
 * "2=56,5/42, 3=50/60" (a vírgula depois do "56" não é seguida de
 * "número=", então não é tratada como separador de peças).
 */
export const PIECE_SEPARATOR_RE = new RegExp(
  '[;,]\\s*(?=\\d+\\s*(?:' + QUANTITY_MARKER_WORDS + ')?\\.?\\s*[=\\-])',
  'i',
);

/**
 * Cabeçalho de material com o tipo de fita ("filamento") no fim:
 * "PLANO DE CORTE FRAPÊ DE 15MM FILAMENTO ABS", "NOVA IMBUIA 18MM FILAMENTO ABS",
 * "FRAPÊ DE 15MM FILAMENTO FITA 0,45". O que vem antes de "de Nmm" é o material;
 * o "filamento ..." do fim é a especificação da fita e não entra no nome.
 */
export const FILAMENTO_HEADER_RE = /^(?:plano\s+de\s+corte\s+)?(.+?)\s+(?:de\s+)?(\d+(?:[.,]\d+)?)\s*mm\s+filamento\b.*$/i;
