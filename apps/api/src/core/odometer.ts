import { ErrorCode } from '@oficinaos/shared';
import { AppError } from './errors';
import { formatKm } from './normalize';

/**
 * Quilometragem que diminui é quase sempre erro de digitação, e km errado
 * estraga o "próxima troca em X km". A regra é a mesma do cadastro do veículo
 * (E3): recusa com 422 e pede confirmação explícita de quem está corrigindo.
 */
export function assertOdometerNotDecreasing(input: {
  previousKm: number | null;
  nextKm: number;
  confirmed: boolean;
  /** caminho do campo na resposta de erro (ex.: 'body.odometerKm') */
  field: string;
  /**
   * false na SAÍDA do carro: ali não há o que confirmar (ele rodou na oficina,
   * não voltou no tempo). A mensagem não pode pedir uma confirmação que a
   * tela não tem como dar — era o "Confirme se quer corrigir" sem botão.
   */
  canConfirm?: boolean;
}): void {
  const { previousKm, nextKm, confirmed, field, canConfirm = true } = input;
  if (previousKm === null || nextKm >= previousKm || (confirmed && canConfirm)) return;
  throw new AppError(
    422,
    ErrorCode.ODOMETER_DECREASE,
    'Quilometragem menor que a anterior',
    canConfirm
      ? `A última quilometragem registrada é ${formatKm(previousKm)}. Confirme se quer corrigir para ${formatKm(nextKm)}.`
      : `A última quilometragem registrada é ${formatKm(previousKm)}. Na saída o km não pode ser menor: confira o número no painel.`,
    [{ path: field, message: `Menor que a última registrada (${formatKm(previousKm)})` }],
  );
}
