/**
 * Texto lido de uma foto que o leitor de listas já entende por si só: tem
 * peças e todas com material (a lista trouxe o material, como no desenho em
 * blocos "2 peças / 66 cm (A) x 31 cm (L) / MDF branco 15 mm"). Nesse caso não
 * adianta perguntar "qual o material dessa foto?": a resposta já está na imagem.
 */
import { analyzeText, looksLikeNoMaterial } from '@corte-cloud/parser';

export function listCarriesMaterial(text: string): boolean {
  let id = 0;
  const { pieces } = analyzeText(text, () => 'foto-' + ++id);
  return pieces.length > 0 && pieces.every((piece) => !looksLikeNoMaterial(piece.material));
}
