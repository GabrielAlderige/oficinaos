import {
  formatBRL,
  ITEM_SOURCING_LABELS,
  PAYMENT_METHOD_LABELS,
  WORK_ORDER_STATUS_LABELS,
  type ItemSourcing,
  type PaymentMethod,
  type WorkOrderEvent,
  type WorkOrderStatus,
} from '@oficinaos/shared';
import { formatDateTime } from '../../lib/format';

/**
 * A timeline em frases (relatório de testes, 27/11). Antes cada linha dizia só
 * "Itens alterados" ou "Situação alterada": não dava para saber o quê, de
 * quanto para quanto, nem se foi o cliente. Aqui o evento vira o que uma
 * pessoa contaria: "Troca de velas: preço de R$ 150,00 para R$ 200,00".
 */

type Mudanca = { from: unknown; to: unknown };

const texto = (valor: unknown) => (typeof valor === 'string' ? valor : null);
const numero = (valor: unknown) => (typeof valor === 'number' ? valor : typeof valor === 'string' && valor !== '' ? Number(valor) : null);
const dinheiro = (valor: unknown) => {
  const n = numero(valor);
  return n === null || Number.isNaN(n) ? '—' : formatBRL(n);
};
const quantidade = (valor: unknown) => {
  const n = numero(valor);
  return n === null || Number.isNaN(n) ? '—' : n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
};
const km = (valor: unknown) => {
  const n = numero(valor);
  return n === null ? 'sem km' : `${n.toLocaleString('pt-BR')} km`;
};

/** "de X para Y" de um campo do item da OS. */
function mudancaDoItem(campo: string, m: Mudanca): string | null {
  switch (campo) {
    case 'unitPriceCents':
      return `preço de ${dinheiro(m.from)} para ${dinheiro(m.to)}`;
    case 'quantity':
      return `quantidade de ${quantidade(m.from)} para ${quantidade(m.to)}`;
    case 'discountCents':
      return `desconto de ${dinheiro(m.from)} para ${dinheiro(m.to)}`;
    case 'description':
      return `nome de “${texto(m.from) ?? ''}” para “${texto(m.to) ?? ''}”`;
    case 'isOptional':
      return m.to ? 'virou recomendado' : 'virou necessário';
    case 'sourcing':
      return `origem: ${ITEM_SOURCING_LABELS[m.to as ItemSourcing] ?? String(m.to)}`;
    case 'estimatedMinutes':
      return `tempo estimado de ${m.from ?? '—'} para ${m.to ?? '—'} min`;
    case 'mechanicUserId':
      return 'mecânico do item trocado';
    default:
      return null;
  }
}

function descontoDaOs(modo: unknown, valor: unknown): string {
  if (!modo || !numero(valor)) return 'sem desconto';
  return modo === 'PERCENT' ? `${((numero(valor) ?? 0) / 100).toLocaleString('pt-BR')}%` : dinheiro(valor);
}

/** "de X para Y" de um campo da OS (desconto, previsão, mecânico…). */
function mudancasDaOs(mudancas: Record<string, Mudanca>): string[] {
  const linhas: string[] = [];
  if (mudancas.discountMode || mudancas.discountValue) {
    const modo = mudancas.discountMode;
    const valor = mudancas.discountValue;
    const antes = descontoDaOs(modo ? modo.from : modo, valor ? valor.from : undefined);
    const depois = descontoDaOs(modo ? modo.to : modo, valor ? valor.to : undefined);
    // só um dos dois mudou: o outro não veio, e a frase fica pela metade
    linhas.push(modo && valor ? `Desconto de ${antes} para ${depois}` : `Desconto alterado (agora ${depois})`);
  }
  if (mudancas.surchargeCents) linhas.push(`Acréscimo de ${dinheiro(mudancas.surchargeCents.from)} para ${dinheiro(mudancas.surchargeCents.to)}`);
  if (mudancas.promisedAt) {
    const para = texto(mudancas.promisedAt.to);
    linhas.push(para ? `Previsão de entrega: ${formatDateTime(para)}` : 'Previsão de entrega retirada');
  }
  if (mudancas.mechanicUserId) linhas.push(`Mecânico: ${texto(mudancas.mechanicUserId.from) ?? 'ninguém'} → ${texto(mudancas.mechanicUserId.to) ?? 'ninguém'}`);
  if (mudancas.advisorUserId) linhas.push(`Atendente: ${texto(mudancas.advisorUserId.from) ?? 'ninguém'} → ${texto(mudancas.advisorUserId.to) ?? 'ninguém'}`);
  if (mudancas.odometerKm) linhas.push(`Km de ${km(mudancas.odometerKm.from)} para ${km(mudancas.odometerKm.to)}`);
  if (mudancas.warrantyDays) linhas.push(`Garantia: ${numero(mudancas.warrantyDays.to) ?? 0} dias`);
  if (mudancas.warrantyKm) linhas.push(`Garantia: ${km(mudancas.warrantyKm.to)}`);
  return linhas;
}

/** As linhas de detalhe de um evento (pode ser nenhuma). */
export function detalhesDoEvento(evento: WorkOrderEvent): string[] {
  const d = evento.data;
  switch (evento.type) {
    case 'STATUS_CHANGED': {
      const de = WORK_ORDER_STATUS_LABELS[d.from as WorkOrderStatus];
      const para = WORK_ORDER_STATUS_LABELS[d.to as WorkOrderStatus];
      return de && para ? [`De “${de}” para “${para}”`] : [];
    }
    case 'ITEMS_CHANGED': {
      if (texto(d.added)) {
        const qtd = numero(d.quantidade);
        const total = numero(d.totalCents);
        const extra = [qtd && qtd !== 1 ? `${quantidade(qtd)}×` : null, total !== null ? dinheiro(total) : null]
          .filter(Boolean)
          .join(' · ');
        return [`Entrou: ${texto(d.added)}${extra ? ` (${extra})` : ''}`];
      }
      if (texto(d.removed)) return [`Saiu: ${texto(d.removed)}`];
      if (texto(d.changed)) {
        const mudancas = (d.mudancas ?? {}) as Record<string, Mudanca>;
        const partes = Object.entries(mudancas)
          .map(([campo, m]) => mudancaDoItem(campo, m))
          .filter((parte): parte is string => Boolean(parte));
        const aviso = d.aprovado ? ' — depois da aprovação do cliente' : '';
        return [`${texto(d.changed)}: ${partes.length ? partes.join('; ') : 'alterado'}${aviso}`];
      }
      return [];
    }
    case 'DETAILS_CHANGED':
      return mudancasDaOs((d.mudancas ?? {}) as Record<string, Mudanca>);
    case 'QUOTE_SENT': {
      const itens = numero(d.itemCount);
      return [
        [`Orçamento nº ${numero(d.quoteNumber) ?? ''}`, dinheiro(d.totalCents), itens ? `${itens} ${itens === 1 ? 'item' : 'itens'}` : null]
          .filter(Boolean)
          .join(' · '),
      ];
    }
    case 'QUOTE_APPROVED':
      return [
        [
          d.decision === 'PARTIALLY_APPROVED' ? 'Aprovado em parte' : 'Aprovado',
          `total ${dinheiro(d.approvedTotalCents)}`,
          texto(d.signerName) ? `aceite de ${texto(d.signerName)}` : null,
          d.channel === 'PUBLIC_LINK' ? 'pelo link' : 'registrado pela oficina',
        ]
          .filter(Boolean)
          .join(' · '),
      ];
    case 'QUOTE_REJECTED':
      return [d.channel === 'PUBLIC_LINK' ? 'Recusado pelo link' : 'Recusa registrada pela oficina'];
    case 'CUSTOMER_QUESTION':
      return texto(d.message) ? [`“${texto(d.message)}”`] : [];
    case 'PAYMENT': {
      const forma = PAYMENT_METHOD_LABELS[d.method as PaymentMethod];
      const parcelas = numero(d.installments);
      const linha = [dinheiro(d.amountCents), forma, parcelas && parcelas > 1 ? `${parcelas}×` : null]
        .filter(Boolean)
        .join(' · ');
      if (d.canceled) return [`Cancelado: ${linha}`];
      return numero(d.taxaCents) ? [linha, `Taxa da maquininha: ${dinheiro(d.taxaCents)} (lançada como despesa)`] : [linha];
    }
    case 'NOTE':
      if (texto(d.cronometro)) return [`Cronômetro ${texto(d.cronometro)}: ${texto(d.item) ?? ''}`];
      if (texto(d.pacote)) return [`Pacote ${texto(d.pacote)} (${numero(d.itens) ?? 0} itens)`];
      return [];
    default:
      return [];
  }
}

/** Quem fez: a pessoa da equipe, o cliente pelo link ou o sistema. */
export function autorDoEvento(evento: WorkOrderEvent): string | null {
  if (evento.actorType === 'CUSTOMER') {
    const nome = texto(evento.data.signerName);
    return nome ? `cliente (${nome})` : 'cliente, pelo link';
  }
  if (evento.actorType === 'SYSTEM') return 'automático';
  return evento.actorName;
}
