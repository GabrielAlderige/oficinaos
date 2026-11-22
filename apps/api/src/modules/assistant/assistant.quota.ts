import type { BetaMessage } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import {
  ASSISTANT_MONTHLY_INCLUDED,
  ASSISTANT_PACK,
  assistantQuota,
  can,
  dayKey,
  ErrorCode,
  formatBRL,
  type AssistantPack,
  type AssistantQuota,
  type AssistantStatus,
} from '@oficinaos/shared';
import { and, count, desc, eq, inArray, sql, sum } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { recordActivity } from '../../core/audit';
import type { AuthContext, ClientInfo, ServiceDeps } from '../../core/auth-context';
import { AppError, notFound } from '../../core/errors';
import { readTimezone } from '../../core/org-settings';
import { assistantAlerts, assistantPacks, assistantUsage } from '../../db/schema';
import { withAssistantPackRef, withTenant, type Tx } from '../../db/tenant';
import type { AvisoDeCobranca } from '../../integrations/payments';
import * as billingRepo from '../billing/billing.repository';
import * as orgRepo from '../organizations/organizations.repository';
import * as quotesRepo from '../quotes/quotes.repository';

/**
 * Preço por MILHÃO de tokens, em dólar (tabela da Anthropic, nov/2026). A
 * escrita de cache custa 125% da entrada; a leitura, o valor da tabela de cada
 * modelo. Ao trocar de modelo ou o preço mudar, é aqui. Token × preço dá o custo em
 * milionésimos de dólar, sem conta de ponto flutuante acumulando erro.
 *
 * Modelo fora da tabela grava custo `null`: melhor um buraco visível no
 * relatório do que um número inventado.
 */
const PRECO_POR_MILHAO: Record<string, { entrada: number; saida: number; cacheLeitura: number; cacheEscrita: number }> = {
  'claude-opus-5-5': { entrada: 4, saida: 20, cacheLeitura: 0.2, cacheEscrita: 5 },
  'claude-sonnet-5-5': { entrada: 2, saida: 10, cacheLeitura: 0.1, cacheEscrita: 2.5 },
  'claude-haiku-5-5': { entrada: 0.1, saida: 0.5, cacheLeitura: 0.01, cacheEscrita: 0.125 },
};

/** O que uma pergunta gastou, somando todas as chamadas ao modelo dela. */
export interface TotaisDaPergunta {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export const totaisZerados = (): TotaisDaPergunta => ({
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
});

export function somarUso(totais: TotaisDaPergunta, resposta: BetaMessage) {
  const uso = resposta.usage;
  totais.calls += 1;
  totais.inputTokens += uso?.input_tokens ?? 0;
  totais.outputTokens += uso?.output_tokens ?? 0;
  totais.cacheReadTokens += uso?.cache_read_input_tokens ?? 0;
  totais.cacheWriteTokens += uso?.cache_creation_input_tokens ?? 0;
}

export function custoEmMicroDolar(model: string, t: TotaisDaPergunta): number | null {
  const preco = PRECO_POR_MILHAO[model];
  if (!preco) return null;
  return Math.round(
    t.inputTokens * preco.entrada +
      t.outputTokens * preco.saida +
      t.cacheReadTokens * preco.cacheLeitura +
      t.cacheWriteTokens * preco.cacheEscrita,
  );
}

/** 'YYYY-MM' → 'YYYY-MM-01' do mês seguinte. */
function primeiroDoMesSeguinte(mes: string): string {
  const [ano, m] = mes.split('-').map(Number) as [number, number];
  return m === 12 ? `${ano + 1}-01-01` : `${ano}-${String(m + 1).padStart(2, '0')}-01`;
}

const CONTA = ['RESERVED', 'DONE'] as const;

/** a cobrança do pacote vence em 3 dias: depois disso o Pix não serve mais na tela */
const PRAZO_DO_PIX_MS = 3 * 86_400_000;
/** pacote sem cobrança há mais que isso foi largado no meio (queda da API): gera outro */
const GERANDO_MS = 2 * 60_000;
const pixValido = (row: { createdAt: Date }) => Date.now() - row.createdAt.getTime() < PRAZO_DO_PIX_MS;

export interface Reserva {
  id: string;
  source: 'PLAN' | 'PACK';
}

/**
 * A franquia do assistente: quanto a oficina pode perguntar no mês, quanto
 * cada pergunta custou de verdade, e o pacote extra pré-pago.
 *
 * Regras:
 * - a vaga é RESERVADA antes de chamar o modelo, com trava por oficina: duas
 *   perguntas ao mesmo tempo não furam a franquia;
 * - pergunta que falha devolve a vaga (FAILED não conta), mas guarda os tokens
 *   que chegaram a ser gastos — o custo da plataforma é real mesmo no erro;
 * - pacote só vale com o aviso de PAGO do gateway, nunca pela tela;
 * - o sino toca uma vez por mês em 80% e uma vez quando acaba.
 */
export class AssistantQuotaService {
  constructor(private readonly deps: ServiceDeps) {}

  private async mesDaOficina(tx: Tx, organizationId: string) {
    const tz = await readTimezone(tx, organizationId);
    return dayKey(new Date(), tz).slice(0, 7);
  }

  private async conta(tx: Tx, organizationId: string, mes: string): Promise<AssistantQuota> {
    const [doPlano] = await tx
      .select({ total: count() })
      .from(assistantUsage)
      .where(
        and(
          eq(assistantUsage.organizationId, organizationId),
          eq(assistantUsage.month, mes),
          eq(assistantUsage.source, 'PLAN'),
          inArray(assistantUsage.status, CONTA),
        ),
      );
    const [doPacote] = await tx
      .select({ total: count() })
      .from(assistantUsage)
      .where(
        and(
          eq(assistantUsage.organizationId, organizationId),
          eq(assistantUsage.source, 'PACK'),
          inArray(assistantUsage.status, CONTA),
        ),
      );
    const [comprado] = await tx
      .select({ total: sum(assistantPacks.questions) })
      .from(assistantPacks)
      .where(and(eq(assistantPacks.organizationId, organizationId), eq(assistantPacks.status, 'PAID')));
    return assistantQuota({
      included: ASSISTANT_MONTHLY_INCLUDED,
      usedFromPlan: doPlano?.total ?? 0,
      packBalance: Number(comprado?.total ?? 0) - (doPacote?.total ?? 0),
    });
  }

  async status(auth: AuthContext): Promise<Pick<AssistantStatus, 'month' | 'pendingPack' | 'pack'>> {
    return withTenant(this.deps.db, auth, async (tx) => {
      const mes = await this.mesDaOficina(tx, auth.organizationId);
      const quota = await this.conta(tx, auth.organizationId, mes);
      const [pendente] = await tx
        .select()
        .from(assistantPacks)
        .where(and(eq(assistantPacks.organizationId, auth.organizationId), eq(assistantPacks.status, 'PENDING')))
        .orderBy(desc(assistantPacks.createdAt))
        .limit(1);
      return {
        month: {
          included: quota.included,
          usedFromPlan: quota.usedFromPlan,
          packBalance: quota.packBalance,
          remaining: quota.remaining,
          level: quota.level,
          resetsOn: primeiroDoMesSeguinte(mes),
        },
        // Pix vencido não volta para a tela: a pessoa compra de novo e recebe um válido
        pendingPack: pendente?.providerChargeId && pixValido(pendente) ? this.pacoteDto(pendente) : null,
        pack: { questions: ASSISTANT_PACK.questions, priceCents: ASSISTANT_PACK.priceCents },
      };
    });
  }

  /** Segura a vaga da próxima pergunta, ou recusa com 402 se a franquia acabou. */
  async reservar(auth: AuthContext, model: string): Promise<Reserva> {
    const avisos: { level: 'WARNING' | 'EXHAUSTED'; quota: AssistantQuota; mes: string }[] = [];
    const reserva = await withTenant(this.deps.db, auth, async (tx) => {
      // trava por oficina até o fim da transação: a contagem e a reserva andam juntas
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`assistant:${auth.organizationId}`}))`);
      const mes = await this.mesDaOficina(tx, auth.organizationId);
      const antes = await this.conta(tx, auth.organizationId, mes);
      if (!antes.nextSource) {
        throw new AppError(
          402,
          ErrorCode.ASSISTANT_QUOTA_EXHAUSTED,
          'Acabaram as perguntas do mês',
          `A oficina usou as ${antes.included} perguntas do mês. Compre um pacote de ${ASSISTANT_PACK.questions} perguntas por ${formatBRL(ASSISTANT_PACK.priceCents)}, ou espere a franquia voltar no dia 1º.`,
        );
      }
      const id = uuidv7();
      await tx.insert(assistantUsage).values({
        id,
        organizationId: auth.organizationId,
        userId: auth.userId,
        month: mes,
        source: antes.nextSource,
        model,
      });

      const depois = assistantQuota({
        included: antes.included,
        usedFromPlan: antes.usedFromPlan + (antes.nextSource === 'PLAN' ? 1 : 0),
        packBalance: antes.packBalance - (antes.nextSource === 'PACK' ? 1 : 0),
      });
      for (const level of ['WARNING', 'EXHAUSTED'] as const) {
        if (depois.level !== level) continue;
        // a chave primária é a trava: o mesmo aviso não toca duas vezes no mês
        const novo = await tx
          .insert(assistantAlerts)
          .values({ organizationId: auth.organizationId, month: mes, level })
          .onConflictDoNothing()
          .returning({ level: assistantAlerts.level });
        if (novo.length) {
          await this.tocarSino(tx, auth.organizationId, level, depois);
          avisos.push({ level, quota: depois, mes });
        }
      }
      return { id, source: antes.nextSource };
    });

    // e-mail fora da transação: servidor de e-mail lento não segura a trava
    for (const aviso of avisos) await this.mandarEmail(auth.organizationId, aviso.level, aviso.quota, aviso.mes);
    return reserva;
  }

  /** A pergunta terminou: grava o gasto real. */
  async concluir(auth: AuthContext, reserva: Reserva, model: string, totais: TotaisDaPergunta) {
    await this.fechar(auth, reserva, model, totais, 'DONE');
  }

  /** A pergunta falhou: devolve a vaga, mas guarda o que foi gasto. */
  async devolver(auth: AuthContext, reserva: Reserva, model: string, totais: TotaisDaPergunta) {
    await this.fechar(auth, reserva, model, totais, 'FAILED');
  }

  private async fechar(auth: AuthContext, reserva: Reserva, model: string, t: TotaisDaPergunta, status: 'DONE' | 'FAILED') {
    await withTenant(this.deps.db, auth, (tx) =>
      tx
        .update(assistantUsage)
        .set({ status, ...t, costMicroUsd: custoEmMicroDolar(model, t), finishedAt: new Date() })
        .where(and(eq(assistantUsage.organizationId, auth.organizationId), eq(assistantUsage.id, reserva.id))),
    );
  }

  private async tocarSino(tx: Tx, organizationId: string, level: 'WARNING' | 'EXHAUSTED', quota: AssistantQuota) {
    const equipe = await quotesRepo.quoteWatchers(tx, organizationId);
    const pacote = `${ASSISTANT_PACK.questions} perguntas por ${formatBRL(ASSISTANT_PACK.priceCents)}`;
    await quotesRepo.insertNotifications(
      tx,
      equipe
        .filter((membro) => can(membro.role, 'billing:manage'))
        .map((membro) => ({
          organizationId,
          userId: membro.userId,
          type: level === 'WARNING' ? ('ASSISTANT_QUOTA_WARNING' as const) : ('ASSISTANT_QUOTA_EXHAUSTED' as const),
          title:
            level === 'WARNING'
              ? `Assistente: restam ${quota.remaining} perguntas no mês`
              : 'Assistente: acabaram as perguntas do mês',
          body:
            level === 'WARNING'
              ? `A oficina já usou ${quota.usedFromPlan} das ${quota.included} perguntas do plano. Se precisar de mais, há o pacote de ${pacote}.`
              : `As ${quota.included} perguntas do plano acabaram. Para continuar usando agora, compre o pacote de ${pacote}; senão, a franquia volta no dia 1º.`,
          link: '/configuracoes/plano',
        })),
    );
  }

  private async mandarEmail(organizationId: string, level: 'WARNING' | 'EXHAUSTED', quota: AssistantQuota, mes: string) {
    try {
      const dono = await withTenant(this.deps.db, { organizationId }, (tx) => billingRepo.ownerContact(tx, organizationId));
      if (!dono) return;
      const pacote = `${ASSISTANT_PACK.questions} perguntas por ${formatBRL(ASSISTANT_PACK.priceCents)}`;
      await this.deps.email.send({
        to: dono.email,
        subject:
          level === 'WARNING'
            ? `OficinaOS: o assistente com IA está em ${Math.round((quota.usedFromPlan / quota.included) * 100)}% do mês`
            : 'OficinaOS: acabaram as perguntas do assistente neste mês',
        text: [
          `Olá, ${dono.name}.`,
          '',
          level === 'WARNING'
            ? `A oficina já usou ${quota.usedFromPlan} das ${quota.included} perguntas do assistente com IA incluídas no plano em ${mes}. Restam ${quota.remaining}.`
            : `A oficina usou as ${quota.included} perguntas do assistente com IA incluídas no plano em ${mes}.`,
          '',
          `Se precisar de mais, dá para comprar um pacote de ${pacote}, pago uma vez só, em Configurações → Plano ou dentro do próprio assistente. As perguntas do pacote não vencem.`,
          `Sem pacote, nada é cobrado: o assistente volta no dia ${primeiroDoMesSeguinte(mes).split('-').reverse().join('/')}.`,
        ].join('\n'),
      });
    } catch (erro) {
      // aviso que não saiu não pode derrubar a pergunta: o sino já tocou
      this.deps.log.warn({ err: erro, organizationId }, 'e-mail da franquia do assistente não saiu');
    }
  }

  // ================================ pacote extra ================================

  private pacoteDto(row: typeof assistantPacks.$inferSelect): AssistantPack {
    return {
      id: row.id,
      questions: row.questions,
      priceCents: row.priceCents,
      status: row.status,
      pixPayload: row.pixPayload,
      paymentUrl: row.paymentUrl,
      simulated: row.provider === 'simulador',
      createdAt: row.createdAt.toISOString(),
      paidAt: row.paidAt?.toISOString() ?? null,
    };
  }

  /**
   * Compra o pacote: cria a cobrança avulsa no gateway da plataforma (o mesmo
   * da assinatura). Já existe um pendente com Pix válido? Devolve ele — clique
   * duplo e "comprar de novo" não geram duas cobranças. Clique duplo enquanto a
   * primeira cobrança ainda está sendo gerada recebe 409. Pix vencido (3 dias)
   * é cancelado e dá lugar a um novo.
   */
  async comprarPacote(auth: AuthContext, client: ClientInfo): Promise<AssistantPack> {
    let vencida: string | null = null;
    const preparo = await withTenant(this.deps.db, auth, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`assistant-pack:${auth.organizationId}`}))`);
      const [pendente] = await tx
        .select()
        .from(assistantPacks)
        .where(and(eq(assistantPacks.organizationId, auth.organizationId), eq(assistantPacks.status, 'PENDING')))
        .orderBy(desc(assistantPacks.createdAt))
        .limit(1);
      if (pendente?.providerChargeId && pixValido(pendente)) return { tipo: 'pronto' as const, pacote: this.pacoteDto(pendente) };
      if (pendente && !pendente.providerChargeId && Date.now() - pendente.createdAt.getTime() < GERANDO_MS) {
        // o primeiro clique ainda está falando com o gateway: o segundo não pode gerar outra cobrança
        throw new AppError(409, ErrorCode.CONFLICT, 'Gerando a cobrança', 'A cobrança do pacote está sendo gerada. Aguarde alguns segundos.');
      }
      if (pendente) {
        // Pix vencido, ou cobrança largada no meio: sai da frente. Se o antigo
        // ainda for pago, o aviso do gateway libera do mesmo jeito.
        await tx
          .update(assistantPacks)
          .set({ status: pendente.providerChargeId ? 'EXPIRED' : 'CANCELED' })
          .where(eq(assistantPacks.id, pendente.id));
        vencida = pendente.providerChargeId;
      }

      const oficina = await orgRepo.findOrganization(tx, auth.organizationId);
      if (!oficina) throw notFound('Oficina não encontrada.');
      if (!oficina.document) {
        throw new AppError(
          422,
          ErrorCode.BAD_REQUEST,
          'Falta o CPF ou CNPJ da oficina',
          'Preencha o CPF ou CNPJ da oficina em Configurações → Oficina antes de comprar. Ele vai na cobrança.',
        );
      }
      const assinatura = await billingRepo.findSubscription(tx, auth.organizationId);
      const dono = await billingRepo.ownerContact(tx, auth.organizationId);
      const id = uuidv7();
      await tx.insert(assistantPacks).values({
        id,
        organizationId: auth.organizationId,
        questions: ASSISTANT_PACK.questions,
        priceCents: ASSISTANT_PACK.priceCents,
        provider: this.deps.gateway.driver,
        createdBy: auth.userId,
      });
      const tz = oficina.timezone;
      const venceEm = dayKey(new Date(Date.now() + 3 * 86_400_000), tz);
      return { tipo: 'novo' as const, id, oficina, assinatura, email: oficina.email ?? dono?.email ?? null, venceEm };
    });
    if (preparo.tipo === 'pronto') return preparo.pacote;
    if (vencida) {
      // o Pix vencido não deve continuar pagável no gateway (melhor esforço: a nova cobrança sai mesmo se isto falhar)
      await this.deps.gateway.cancelar(vencida).catch((erro: unknown) => {
        this.deps.log.warn({ err: erro, providerChargeId: vencida }, 'não deu para cancelar o Pix vencido do pacote');
      });
    }

    let resposta;
    try {
      resposta = await this.deps.gateway.criar({
        chargeId: preparo.id,
        method: 'LINK',
        amountCents: ASSISTANT_PACK.priceCents,
        dueDate: preparo.venceEm,
        description: `OficinaOS — pacote de ${ASSISTANT_PACK.questions} perguntas do assistente com IA`,
        cliente: {
          id: auth.organizationId,
          name: preparo.oficina.legalName ?? preparo.oficina.name,
          document: preparo.oficina.document,
          email: preparo.email,
          phone: preparo.oficina.whatsapp ?? preparo.oficina.phone,
          zip: null,
          street: null,
          number: null,
          district: null,
          city: null,
          state: null,
          providerCustomerId: preparo.assinatura?.providerCustomerId ?? null,
        },
      });
    } catch (erro) {
      await withTenant(this.deps.db, auth, (tx) =>
        tx.update(assistantPacks).set({ status: 'CANCELED' }).where(eq(assistantPacks.id, preparo.id)),
      );
      throw erro;
    }

    return withTenant(this.deps.db, auth, async (tx) => {
      const [row] = await tx
        .update(assistantPacks)
        .set({
          providerChargeId: resposta.providerChargeId,
          pixPayload: resposta.pixPayload,
          paymentUrl: resposta.paymentUrl,
        })
        .where(and(eq(assistantPacks.organizationId, auth.organizationId), eq(assistantPacks.id, preparo.id)))
        .returning();
      await recordActivity(tx, {
        organizationId: auth.organizationId,
        actorUserId: auth.userId,
        action: 'assistant.pack_ordered',
        entityType: 'assistant_pack',
        entityId: preparo.id,
        metadata: { questions: ASSISTANT_PACK.questions, amountCents: ASSISTANT_PACK.priceCents },
        ...client,
      });
      return this.pacoteDto(row!);
    });
  }

  /**
   * O aviso do gateway. Devolve `null` quando a cobrança não é de pacote (aí
   * a rota segue para a cobrança do cliente, como antes).
   */
  async avisoDoGateway(aviso: AvisoDeCobranca): Promise<{ handled: boolean; reason: string } | null> {
    const ref = aviso.providerChargeId;
    const achado = await withAssistantPackRef(this.deps.db, ref, (tx) =>
      tx
        .select({ id: assistantPacks.id, organizationId: assistantPacks.organizationId })
        .from(assistantPacks)
        .where(eq(assistantPacks.providerChargeId, ref))
        .limit(1),
    );
    const pacote = achado[0];
    if (!pacote) return null;

    return withTenant(this.deps.db, { organizationId: pacote.organizationId }, async (tx) => {
      const [atual] = await tx
        .select()
        .from(assistantPacks)
        .where(and(eq(assistantPacks.organizationId, pacote.organizationId), eq(assistantPacks.id, pacote.id)))
        .for('update');
      if (!atual) return { handled: false, reason: 'pacote sumiu' };

      if (aviso.status === 'PAID') {
        // reenvio do gateway: o pacote não entra duas vezes
        if (atual.status === 'PAID') return { handled: false, reason: 'aviso repetido' };
        await tx
          .update(assistantPacks)
          .set({ status: 'PAID', paidAt: aviso.paidAt ?? new Date() })
          .where(eq(assistantPacks.id, atual.id));
        await recordActivity(tx, {
          organizationId: atual.organizationId,
          actorType: 'SYSTEM',
          action: 'assistant.pack_paid',
          entityType: 'assistant_pack',
          entityId: atual.id,
          metadata: { questions: atual.questions, amountCents: aviso.paidAmountCents ?? atual.priceCents },
        });
        return { handled: true, reason: 'pacote do assistente liberado' };
      }
      if (aviso.status === 'REFUNDED') {
        // estornado: o pacote sai do saldo (a conta da franquia nunca fica negativa)
        await tx.update(assistantPacks).set({ status: 'CANCELED' }).where(eq(assistantPacks.id, atual.id));
        return { handled: true, reason: 'pacote do assistente estornado' };
      }
      if (atual.status === 'PENDING' && (aviso.status === 'EXPIRED' || aviso.status === 'FAILED' || aviso.status === 'CANCELED')) {
        // vencido sem pagar: some da tela, e a próxima compra gera cobrança nova
        await tx
          .update(assistantPacks)
          .set({ status: aviso.status === 'CANCELED' ? 'CANCELED' : 'EXPIRED' })
          .where(eq(assistantPacks.id, atual.id));
        return { handled: true, reason: `pacote do assistente ${aviso.status}` };
      }
      return { handled: false, reason: `situação ${aviso.status}` };
    });
  }
}
