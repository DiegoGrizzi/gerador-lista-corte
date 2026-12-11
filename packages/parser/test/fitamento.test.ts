import { describe, expect, it } from 'vitest';
import { parseFitaBySideDimension, parseFitamentoPhrase, resolveFitaFromType } from '../src/fitamento.js';

describe('parseFitamentoPhrase — "2 lados maior/menor" em algarismo, dentro de uma frase', () => {
  it.each([
    ['Fitado 2 lados maior', 'maior-dois'],
    ['(Fitado 2 lados maior)', 'maior-dois'],
    ['fitado 2 lados menores', 'menor-dois'],
    ['Fitado 1 lado menor', 'menor-um'],
    ['Fitado 1 lado maior', 'maior-um'],
    ['todas fitado 4 lados', 'all'],
  ])('"%s" → %s', (phrase, type) => {
    expect(parseFitamentoPhrase(phrase)).toBe(type);
  });

  it('"Fitado um lado" (sem maior/menor) continua ambíguo: nenhum tipo', () => {
    expect(parseFitamentoPhrase('Fitado um lado')).toBeNull();
  });

  it('não confunde "12 lados maior" com "2 lados maior"', () => {
    expect(parseFitamentoPhrase('12 lados maior')).toBeNull();
  });
});

describe('parseFitamentoPhrase', () => {
  it.each(['não precisa fita', 'nao precisa', 'sem fita', 'só cortar', 'so cortar'])(
    'recognizes "%s" as none-explicit',
    (phrase) => {
      expect(parseFitamentoPhrase(phrase)).toBe('none-explicit');
    },
  );

  it.each(['fitado os 4 lados', '4 lados', 'fita tudo', 'tudo fita'])('recognizes "%s" as all', (phrase) => {
    expect(parseFitamentoPhrase(phrase)).toBe('all');
  });

  it('recognizes "dois lados maior" as maior-dois', () => {
    expect(parseFitamentoPhrase('dois lados maior')).toBe('maior-dois');
  });

  it('recognizes "dois lados menor" as menor-dois', () => {
    expect(parseFitamentoPhrase('dois lados menor')).toBe('menor-dois');
  });

  it.each(['lado maior', 'parte maior'])('recognizes "%s" as maior-um', (phrase) => {
    expect(parseFitamentoPhrase(phrase)).toBe('maior-um');
  });

  it.each(['lado menor', 'parte menor'])('recognizes "%s" as menor-um', (phrase) => {
    expect(parseFitamentoPhrase(phrase)).toBe('menor-um');
  });

  it('returns null for unrelated text', () => {
    expect(parseFitamentoPhrase('gato pulou o muro')).toBeNull();
  });

  it('returns null for an empty string', () => {
    expect(parseFitamentoPhrase('')).toBeNull();
  });

  describe('abreviação curta ("1 menor", "2 maior", "sem"), sem a palavra "lado(s)"', () => {
    it('reconhece "sem" sozinho como none-explicit', () => {
      expect(parseFitamentoPhrase('sem')).toBe('none-explicit');
    });

    it('tolera pontuação/espaço sobrando em volta de "sem" (ex: resto de uma linha de peça)', () => {
      expect(parseFitamentoPhrase('. sem ')).toBe('none-explicit');
    });

    it.each(['1 menor', '1 pequena'])('reconhece "%s" como menor-um', (phrase) => {
      expect(parseFitamentoPhrase(phrase)).toBe('menor-um');
    });

    it.each(['1 maior', '1 grande'])('reconhece "%s" como maior-um', (phrase) => {
      expect(parseFitamentoPhrase(phrase)).toBe('maior-um');
    });

    it.each(['2 menor', 'dois menor', '2 menores'])('reconhece "%s" como menor-dois', (phrase) => {
      expect(parseFitamentoPhrase(phrase)).toBe('menor-dois');
    });

    it.each(['2 maior', 'dois maior', '2 maiores'])('reconhece "%s" como maior-dois', (phrase) => {
      expect(parseFitamentoPhrase(phrase)).toBe('maior-dois');
    });

    it('tolera o "." sobrando de "73x1,20. 2 menor" (a fita fica só com o resto da frase)', () => {
      expect(parseFitamentoPhrase('. 2 menor')).toBe('menor-dois');
    });

    it('não confunde "sem X" (com outra palavra depois) com o "sem" sozinho', () => {
      // Evita sequestrar uma linha como "Sem puxador" (comentário qualquer,
      // não uma instrução de fitamento) — só o "sem" isolado conta.
      expect(parseFitamentoPhrase('sem puxador')).toBeNull();
    });

    it('não confunde um número maior (ex: "12") com o "1" isolado', () => {
      expect(parseFitamentoPhrase('12 menor')).toBeNull();
    });
  });
});

describe('resolveFitaFromType', () => {
  // largura (60) > comprimento (50): "maior" refers to the largura side (L1/L2).
  const comprLargMaior = { compr: 50, larg: 60 };
  // largura (40) < comprimento (50): "maior" refers to the comprimento side (C1/C2).
  const comprLargMenor = { compr: 50, larg: 40 };

  it('returns all-false for null type', () => {
    expect(resolveFitaFromType(null, 50, 60)).toEqual({ c1: false, c2: false, l1: false, l2: false });
  });

  it('returns all-false for none-explicit', () => {
    expect(resolveFitaFromType('none-explicit', 50, 60)).toEqual({ c1: false, c2: false, l1: false, l2: false });
  });

  it('returns all-true for "all"', () => {
    expect(resolveFitaFromType('all', 50, 60)).toEqual({ c1: true, c2: true, l1: true, l2: true });
  });

  it('maior-um: puts the fita on L1 when largura is the larger side', () => {
    expect(resolveFitaFromType('maior-um', comprLargMaior.compr, comprLargMaior.larg)).toEqual({
      c1: false,
      c2: false,
      l1: true,
      l2: false,
    });
  });

  it('maior-um: puts the fita on C1 when comprimento is the larger side', () => {
    expect(resolveFitaFromType('maior-um', comprLargMenor.compr, comprLargMenor.larg)).toEqual({
      c1: true,
      c2: false,
      l1: false,
      l2: false,
    });
  });

  it('maior-dois: puts the fita on L1+L2 when largura is the larger side', () => {
    expect(resolveFitaFromType('maior-dois', comprLargMaior.compr, comprLargMaior.larg)).toEqual({
      c1: false,
      c2: false,
      l1: true,
      l2: true,
    });
  });

  it('maior-dois: puts the fita on C1+C2 when comprimento is the larger side', () => {
    expect(resolveFitaFromType('maior-dois', comprLargMenor.compr, comprLargMenor.larg)).toEqual({
      c1: true,
      c2: true,
      l1: false,
      l2: false,
    });
  });

  it('menor-um: puts the fita on L1 when largura is the smaller side', () => {
    expect(resolveFitaFromType('menor-um', comprLargMenor.compr, comprLargMenor.larg)).toEqual({
      c1: false,
      c2: false,
      l1: true,
      l2: false,
    });
  });

  it('menor-um: puts the fita on C1 when comprimento is the smaller side', () => {
    expect(resolveFitaFromType('menor-um', comprLargMaior.compr, comprLargMaior.larg)).toEqual({
      c1: true,
      c2: false,
      l1: false,
      l2: false,
    });
  });

  it('menor-dois: puts the fita on L1+L2 when largura is the smaller side', () => {
    expect(resolveFitaFromType('menor-dois', comprLargMenor.compr, comprLargMenor.larg)).toEqual({
      c1: false,
      c2: false,
      l1: true,
      l2: true,
    });
  });

  it('menor-dois: puts the fita on C1+C2 when comprimento is the smaller side', () => {
    expect(resolveFitaFromType('menor-dois', comprLargMaior.compr, comprLargMaior.larg)).toEqual({
      c1: true,
      c2: true,
      l1: false,
      l2: false,
    });
  });
});

describe('parseFitamentoPhrase — "revestimento" é fitamento', () => {
  it.each([
    ['revestimento nos 4 lados', 'all'],
    ['revestimento dos 4 lados', 'all'],
    ['revestimento em 1 lado grande de cada peça', 'maior-um'],
    ['sem revestimento', 'none-explicit'],
  ])('%s', (text, expected) => {
    expect(parseFitamentoPhrase(text)).toBe(expected);
  });
});

const fitaOf = (text: string, comprimento: number, largura: number) => parseFitaBySideDimension(text, comprimento, largura)?.fita ?? null;

describe('parseFitaBySideDimension — "Fita 1 lado 163": a medida diz qual lado leva a fita', () => {
  it('uma borda do lado do comprimento', () => {
    expect(fitaOf('Fita 1 lado 163.', 163, 55)).toEqual({ c1: true, c2: false, l1: false, l2: false });
  });

  it('uma borda do lado da largura', () => {
    expect(fitaOf('Fita 1 lado 163.', 55, 163)).toEqual({ c1: false, c2: false, l1: true, l2: false });
  });

  it('dois lados da medida', () => {
    expect(fitaOf('fitar 2 lados 219', 219, 55)).toEqual({ c1: true, c2: true, l1: false, l2: false });
    expect(fitaOf('Fita dois lados de 55', 219, 55)).toEqual({ c1: false, c2: false, l1: true, l2: true });
  });

  it('aceita espaço a mais, vírgula decimal e "um lado" por extenso', () => {
    expect(fitaOf('Fita  1 lado  50', 50, 55)).toEqual({ c1: true, c2: false, l1: false, l2: false });
    expect(fitaOf('Fita em um lado de 219,5', 219.5, 39.7)).toEqual({ c1: true, c2: false, l1: false, l2: false });
  });

  it('peça quadrada: vale o comprimento', () => {
    expect(fitaOf('Fita 1 lado 60', 60, 60)).toEqual({ c1: true, c2: false, l1: false, l2: false });
  });

  it('medida que não bate com a peça, ou frase sem medida, devolve null', () => {
    expect(fitaOf('Fita 1 lado 999', 163, 55)).toBeNull();
    expect(fitaOf('Fita 1 lado maior', 163, 55)).toBeNull();
    expect(fitaOf('Fitar 4 lados', 163, 55)).toBeNull();
  });
  it('duas partes: "1 lado de 405 e 1 lado de 1480" = uma borda de cada lado', () => {
    expect(fitaOf('1 lado de 405 e 1 lado de 1480', 405, 1480)).toEqual({ c1: true, c2: false, l1: true, l2: false });
  });

  it('duas partes: 2 lados de cada medida = os 4 lados', () => {
    expect(fitaOf('2 lados de 450 e 2 lados de 2680', 450, 2680)).toEqual({ c1: true, c2: true, l1: true, l2: true });
  });

  it('duas partes com quantidades diferentes: 2 lados de 416 e 1 lado de 2610', () => {
    expect(fitaOf('2 lados de 416 e 1 lado de 2610', 416, 2610)).toEqual({ c1: true, c2: true, l1: true, l2: false });
  });

  it('a medida vem na ordem que for: o lado da largura primeiro', () => {
    expect(fitaOf('1 lado de 1480 e 2 lados de 405', 405, 1480)).toEqual({ c1: true, c2: true, l1: true, l2: false });
  });

  it('devolve o que sobra da linha sem a frase de fita', () => {
    expect(parseFitaBySideDimension('(Fita 1 lado de 405) lateral', 405, 55)?.rest).toBe('lateral');
    expect(parseFitaBySideDimension('1 lado de 405 e 1 lado de 1480', 405, 1480)?.rest).toBe('');
  });

  it('uma das medidas não bate com a peça: devolve null', () => {
    expect(fitaOf('1 lado de 405 e 1 lado de 999', 405, 1480)).toBeNull();
  });
});

describe('parseFitamentoPhrase — combinações "um lado maior e um menor"', () => {
  it.each([
    ['fitar um lado maior e um menor', 'maior-um-menor-um'],
    ['um lado maior e um menor', 'maior-um-menor-um'],
    ['2 lados maior e um menor', 'maior-dois-menor-um'],
    ['fitar dois lados maior e um menor', 'maior-dois-menor-um'],
    ['um lado maior e 2 menor', 'maior-um-menor-dois'],
    ['um lado menor e um maior', 'maior-um-menor-um'],
    ['2 lados menor e um maior', 'maior-um-menor-dois'],
    ['2 lados maior e 2 menor', 'all'],
  ])('%s -> %s', (text, expected) => {
    expect(parseFitamentoPhrase(text)).toBe(expected);
  });

  it('"maior e maior" não é combinação', () => {
    expect(parseFitamentoPhrase('um lado maior e um maior')).not.toMatch(/menor/);
  });

  it('as frases simples continuam como eram', () => {
    expect(parseFitamentoPhrase('fitar 2 lados maior')).toBe('maior-dois');
    expect(parseFitamentoPhrase('fitar um lado maior')).toBe('maior-um');
    expect(parseFitamentoPhrase('fitar 4 lados')).toBe('all');
  });
});

describe('resolveFitaFromType — combinações', () => {
  it('um lado maior e um menor: uma borda de cada par', () => {
    expect(resolveFitaFromType('maior-um-menor-um', 2200, 80)).toEqual({ c1: true, c2: false, l1: true, l2: false });
    expect(resolveFitaFromType('maior-um-menor-um', 80, 2200)).toEqual({ c1: true, c2: false, l1: true, l2: false });
  });

  it('2 lados maior e um menor: o par maior inteiro e uma borda do menor', () => {
    expect(resolveFitaFromType('maior-dois-menor-um', 2180, 130)).toEqual({ c1: true, c2: true, l1: true, l2: false });
    expect(resolveFitaFromType('maior-dois-menor-um', 80, 450)).toEqual({ c1: true, c2: false, l1: true, l2: true });
  });

  it('um lado maior e 2 menor', () => {
    expect(resolveFitaFromType('maior-um-menor-dois', 450, 80)).toEqual({ c1: true, c2: false, l1: true, l2: true });
  });
});

describe('parseFitamentoPhrase — "fitada" sozinho', () => {
  it.each([
    ['fitada', 'all'],
    ['fitadas.', 'all'],
    ['todas fitadas', 'all'],
    ['tudo fitado', 'all'],
    ['Tudo Fitado.', 'all'],
  ])('%s -> %s', (text, expected) => {
    expect(parseFitamentoPhrase(text)).toBe(expected);
  });

  it('"fitada" no meio de uma frase de lados continua valendo o que a frase diz', () => {
    expect(parseFitamentoPhrase('fitada 2 lados maior')).toBe('maior-dois');
    expect(parseFitamentoPhrase('fitado um lado maior')).toBe('maior-um');
  });
});

describe('parseFitamentoPhrase — "quatro lados" por extenso e "lado maior e menor" sem número', () => {
  it.each([
    ['Fita os quatro lados', 'all'],
    ['fita quatro lados', 'all'],
    ['Fita os 4 lados', 'all'],
    ['Fita um lado maior e menor', 'maior-um-menor-um'],
    ['fitar um lado maior e menor', 'maior-um-menor-um'],
    ['um lado menor e maior', 'maior-um-menor-um'],
    ['dois lados maior e menor', 'maior-dois-menor-um'],
  ])('%s -> %s', (text, expected) => {
    expect(parseFitamentoPhrase(text)).toBe(expected);
  });

  it('"um lado maior" e "maior e maior" continuam como eram', () => {
    expect(parseFitamentoPhrase('Fita um lado maior')).toBe('maior-um');
    expect(parseFitamentoPhrase('um lado maior e maior')).toBe('maior-um');
  });
});
