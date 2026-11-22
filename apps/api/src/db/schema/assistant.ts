import { sql } from 'drizzle-orm';
import { bigint, check, index, integer, pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { ASSISTANT_PACK_STATUSES } from '@oficinaos/shared';
import { id, timestamptz } from './_columns';
import { organizations, users } from './tenancy';

const list = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(','));

/**
 * Uma linha por pergunta ao assistente com IA (franquia do mês).
 *
 * A linha nasce RESERVED antes de chamar o modelo — é ela que segura a vaga da
 * franquia, então duas perguntas ao mesmo tempo não furam o limite. Deu certo:
 * DONE, com os tokens e o custo real. Falhou (rede, chave, erro da API): FAILED,
 * e a pergunta não conta.
 *
 * `month` é o mês no fuso da OFICINA ('YYYY-MM'): a franquia vira no dia 1º
 * dela, não no do servidor.
 */
export const assistantUsage = pgTable(
  'assistant_usage',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id),
    userId: uuid().references(() => users.id),
    month: text().notNull(),
    /** de onde a pergunta saiu: franquia do plano ou pacote comprado */
    source: text({ enum: ['PLAN', 'PACK'] }).notNull(),
    status: text({ enum: ['RESERVED', 'DONE', 'FAILED'] }).notNull().default('RESERVED'),
    model: text().notNull(),
    /** quantas chamadas ao modelo a pergunta precisou (buscas encadeadas) */
    calls: integer().notNull().default(0),
    inputTokens: integer().notNull().default(0),
    outputTokens: integer().notNull().default(0),
    cacheReadTokens: integer().notNull().default(0),
    cacheWriteTokens: integer().notNull().default(0),
    /** custo em milionésimos de dólar, pela tabela de preço do modelo; null = modelo sem preço conhecido */
    costMicroUsd: bigint({ mode: 'number' }),
    createdAt: timestamptz().notNull().defaultNow(),
    finishedAt: timestamptz(),
  },
  (t) => [
    index('assistant_usage_month_idx').on(t.organizationId, t.month, t.source, t.status),
    index('assistant_usage_source_idx').on(t.organizationId, t.source, t.status),
    check('assistant_usage_source_check', sql`${t.source} in ('PLAN', 'PACK')`),
    check('assistant_usage_status_check', sql`${t.status} in ('RESERVED', 'DONE', 'FAILED')`),
  ],
);

/**
 * Pacote extra pré-pago. Só vale depois do aviso de PAGO do gateway — nunca
 * pela palavra da tela. Não vence: o saldo é tudo que foi pago menos o que já
 * saiu de pacote em `assistant_usage`.
 */
export const assistantPacks = pgTable(
  'assistant_packs',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id),
    questions: integer().notNull(),
    priceCents: bigint({ mode: 'number' }).notNull(),
    status: text({ enum: ASSISTANT_PACK_STATUSES }).notNull().default('PENDING'),
    provider: text().notNull(),
    providerChargeId: text(),
    pixPayload: text(),
    paymentUrl: text(),
    createdBy: uuid().references(() => users.id),
    createdAt: timestamptz().notNull().defaultNow(),
    paidAt: timestamptz(),
  },
  (t) => [
    uniqueIndex('assistant_packs_provider_unique').on(t.provider, t.providerChargeId),
    index('assistant_packs_org_idx').on(t.organizationId, t.status),
    check('assistant_packs_status_check', sql`${t.status} in (${list(ASSISTANT_PACK_STATUSES)})`),
    check('assistant_packs_questions_check', sql`${t.questions} > 0`),
  ],
);

/**
 * "Já avisei este mês": o sino da franquia toca UMA vez por nível (80% e
 * acabou) por mês. A chave primária é a trava — a segunda pergunta que cruza
 * a linha não duplica o aviso.
 */
export const assistantAlerts = pgTable(
  'assistant_alerts',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id),
    month: text().notNull(),
    level: text({ enum: ['WARNING', 'EXHAUSTED'] }).notNull(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.month, t.level] })],
);
