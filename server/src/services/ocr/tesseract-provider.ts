import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';

import sharp from 'sharp';

import { recognizeWords } from '../pdf/table-ocr.js';
import { cleanupTempFile, writeTempImage } from '../temp-file.js';
import { hasSideBySideGroups, hasUnitCards, reconstructColumnGroups, summaryFromPlainText } from './column-groups.js';
import { OcrFailureError, type OcrProvider, type OcrResult } from './types.js';

/**
 * Largura mínima (em pixels) usada para ampliar a imagem QUANDO a
 * primeira tentativa (sem ampliar) falha — ver recognize() abaixo sobre
 * por que isso é tentado como reserva, não sempre de cara.
 */
const UPSCALE_TARGET_WIDTH_PX = 1600;

/**
 * Quantidade mínima de caracteres (sem espaço) no texto reconhecido pra
 * contar como "leu alguma coisa de verdade" — abaixo disso, a primeira
 * tentativa é tratada como falha e a ampliada é tentada por cima. Bem
 * abaixo do que uma tabela real tem (algumas dezenas de caracteres só no
 * cabeçalho), mas acima do que sobra de um título solto sem nenhuma linha
 * da tabela reconhecida (caso real: só "ARMÁRIO DA ÁREA DE SERVIÇO -
 * MAIOR", 35 caracteres, com o resto da tabela inteiro perdido).
 */
const MIN_USEFUL_TEXT_CHARS = 50;

/**
 * Amplia a imagem pra UPSCALE_TARGET_WIDTH_PX de largura. Se a imagem não
 * for processável por algum motivo (buffer corrompido, formato não
 * suportado), devolve o buffer original sem travar o OCR.
 */
async function upscaleImage(imageBuffer: Buffer): Promise<Buffer> {
  try {
    const metadata = await sharp(imageBuffer).metadata();
    if (!metadata.width || metadata.width >= UPSCALE_TARGET_WIDTH_PX) return imageBuffer;
    return await sharp(imageBuffer).resize({ width: UPSCALE_TARGET_WIDTH_PX, kernel: 'lanczos3' }).toBuffer();
  } catch {
    return imageBuffer;
  }
}

/** Cinza abaixo do qual o pixel conta como texto; a grade e o fundo dos cabeçalhos ficam acima e viram branco. */
const GRID_REMOVAL_THRESHOLD = 100;

/** Imagem em preto e branco sem a grade cinza; null se não der para processar. */
async function removeGrayGrid(imageBuffer: Buffer): Promise<Buffer | null> {
  try {
    return await sharp(imageBuffer).greyscale().threshold(GRID_REMOVAL_THRESHOLD).png().toBuffer();
  } catch {
    return null;
  }
}

export interface TesseractProviderOptions {
  tesseractPath: string;
  lang: string;
}

/** Executa o binário do tesseract e devolve o caminho do arquivo de texto gerado. */
function runTesseractCli(
  tesseractPath: string,
  imagePath: string,
  outputBase: string,
  lang: string,
  psm?: number,
): Promise<void> {
  const args = [imagePath, outputBase, '-l', lang, ...(psm ? ['--psm', String(psm)] : [])];
  return new Promise((resolve, reject) => {
    execFile(tesseractPath, args, (error) => {
      if (error) {
        const errno = (error as NodeJS.ErrnoException).code;
        if (errno === 'ENOENT') {
          reject(
            new OcrFailureError(
              `Tesseract não encontrado em "${tesseractPath}". Confira se está instalado e se a variável TESSERACT_PATH aponta para o caminho correto (ou se "tesseract" está no PATH do sistema).`,
              { cause: error },
            ),
          );
          return;
        }
        reject(new OcrFailureError(`Falha ao executar o Tesseract: ${error.message}`, { cause: error }));
        return;
      }
      resolve();
    });
  });
}

export class TesseractOcrProvider implements OcrProvider {
  readonly name = 'tesseract';

  private readonly tesseractPath: string;
  private readonly lang: string;

  constructor(options: TesseractProviderOptions) {
    this.tesseractPath = options.tesseractPath;
    this.lang = options.lang;
  }

  /** Roda o Tesseract uma vez, no buffer de imagem exatamente como recebido (sem ampliar). */
  private async recognizeOnce(imageBuffer: Buffer, psm?: number): Promise<OcrResult> {
    const imagePath = await writeTempImage(imageBuffer, '.png');
    const outputBase = imagePath.replace(/\.[^.]+$/, '');
    const outputTxtPath = `${outputBase}.txt`;

    try {
      await runTesseractCli(this.tesseractPath, imagePath, outputBase, this.lang, psm);

      let text: string;
      try {
        text = await fs.readFile(outputTxtPath, 'utf8');
      } catch (readErr) {
        throw new OcrFailureError('Não consegui ler o resultado gerado pelo Tesseract.', { cause: readErr });
      }

      return { text };
    } finally {
      await cleanupTempFile(imagePath);
      await cleanupTempFile(outputTxtPath);
    }
  }

  /**
   * Tenta ler a imagem como veio primeiro, e só amplia como RESERVA se
   * isso não ler texto suficiente — nunca amplia de cara. Caso real que
   * motivou essa ordem: ampliar sempre que a imagem for "pequena" ajudava
   * um print de tela de 457×209px (nada legível na resolução original),
   * mas do mesmo jeito ATRAPALHAVA uma foto de tabela de 514×827px que já
   * lia perfeitamente sem ampliar — a ampliação (mesmo moderada) borra uma
   * imagem que já tinha resolução suficiente pro texto dela, sem
   * acrescentar informação real nenhuma. Não dá pra decidir só pelo
   * tamanho da imagem se ela "precisa" de ampliação; tentar sem ampliar
   * primeiro e comparar o resultado é o sinal confiável.
   */
  async recognize(rawImageBuffer: Buffer): Promise<OcrResult> {
    const result = await this.recognizeText(rawImageBuffer);
    return hasSideBySideGroups(result.text) ? await this.recognizeColumns(rawImageBuffer, result) : result;
  }

  /**
   * Desenho com grupos de peças lado a lado: o texto corrido mistura as colunas, então
   * refaz a leitura com a posição das palavras e reescreve cada coluna como um bloco (ver
   * column-groups.ts). Se não der para separar as colunas, fica o texto corrido de antes.
   */
  private async recognizeColumns(imageBuffer: Buffer, plain: OcrResult): Promise<OcrResult> {
    const imagePath = await writeTempImage(imageBuffer, '.png');
    try {
      const columns = reconstructColumnGroups(await recognizeWords(this.tesseractPath, this.lang, imagePath, 3));
      if (!columns) return plain;
      // Cartões "(N un.)": as medidas completas estão no "Resumo do corte", que vai depois das colunas.
      const summary = hasUnitCards(columns) ? summaryFromPlainText(plain.text) : null;
      return { text: summary ? columns + '\n\n' + summary : columns };
    } catch {
      return plain;
    } finally {
      await cleanupTempFile(imagePath);
    }
  }

  private async recognizeText(rawImageBuffer: Buffer): Promise<OcrResult> {
    const firstAttempt = await this.recognizeOnce(rawImageBuffer);
    if (firstAttempt.text.trim().length >= MIN_USEFUL_TEXT_CHARS) return firstAttempt;

    const upscaled = await upscaleImage(rawImageBuffer);
    let best = firstAttempt;
    if (upscaled !== rawImageBuffer) {
      const secondAttempt = await this.recognizeOnce(upscaled);
      if (secondAttempt.text.trim().length > best.text.trim().length) best = secondAttempt;
      if (best.text.trim().length >= MIN_USEFUL_TEXT_CHARS) return best;
    }

    // Última reserva: print de tela de uma tabela com grade cinza grossa (caso real: colunas
    // # / Compr. / X / Largura / Quant.). As bordas encostam nas letras e o Tesseract devolve
    // vazio. Preto e branco com corte forte apaga o cinza da grade e deixa só o texto escuro.
    const withoutGrid = await removeGrayGrid(rawImageBuffer);
    if (withoutGrid) {
      const thirdAttempt = await this.recognizeOnce(withoutGrid, 6);
      if (thirdAttempt.text.trim().length > best.text.trim().length) best = thirdAttempt;
    }
    return best;
  }
}
