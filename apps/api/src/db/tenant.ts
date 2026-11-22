import { sql } from 'drizzle-orm';
import type { Database } from './client';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface TenantContext {
  organizationId: string;
  userId?: string | null;
}

/** Únicas variáveis de sessão que as policies de RLS leem (migrations 0001 e 0003). */
type ContextKey =
  | 'app.org_id'
  | 'app.user_id'
  | 'app.invite_token_hash'
  | 'app.quote_token'
  | 'app.supplier_token_hash'
  | 'app.review_token_hash'
  | 'app.portal_token_hash'
  | 'app.tracking_token'
  | 'app.charge_provider_ref'
  | 'app.pos_order_ref'
  | 'app.subscription_provider_ref'
  | 'app.assistant_pack_ref'
  | 'app.job_runner'
  | 'app.phone_number_ref'
  | 'app.platform_admin';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(value: string, label: string) {
  if (!UUID.test(value)) throw new Error(`${label} precisa ser um UUID`);
}

/**
 * Abre uma transação e define as variáveis com `is_local = true`: o valor morre
 * no COMMIT/ROLLBACK e nunca vaza para a próxima requisição que pegar a mesma
 * conexão do pool (compatível com PgBouncer em modo transaction).
 */
async function withDbContext<T>(
  db: Database,
  settings: Partial<Record<ContextKey, string>>,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    const entries = Object.entries(settings);
    if (entries.length) {
      const calls = entries.map(([key, value]) => sql`set_config(${key}, ${value}, true)`);
      await tx.execute(sql`select ${sql.join(calls, sql`, `)}`);
    }
    return fn(tx);
  });
}

/**
 * Porta de entrada para dados de uma oficina. As policies de RLS leem
 * `app.org_id`; sem ele, nenhuma linha de tenant é visível.
 */
export async function withTenant<T>(db: Database, ctx: TenantContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  assertUuid(ctx.organizationId, 'withTenant: organizationId');
  if (ctx.userId) assertUuid(ctx.userId, 'withTenant: userId');
  return withDbContext(db, { 'app.org_id': ctx.organizationId, 'app.user_id': ctx.userId ?? '' }, fn);
}

/**
 * Sem oficina no contexto: só enxerga o que as policies `own_memberships` e
 * `member_organizations` liberam para o próprio usuário (login, seletor de oficina).
 */
export async function withUser<T>(db: Database, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  assertUuid(userId, 'withUser: userId');
  return withDbContext(db, { 'app.user_id': userId }, fn);
}

/** Capacidade do link de convite: libera ler só o convite cujo hash foi apresentado. */
export function withInviteToken<T>(db: Database, tokenHash: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withDbContext(db, { 'app.invite_token_hash': tokenHash }, fn);
}

/**
 * Capacidade do link do orçamento: libera ler AQUELE orçamento (e seus itens,
 * fotos e decisão) para quem apresenta o token, sem sessão e sem oficina no
 * contexto. Mesmo desenho do convite: o token é a capacidade, não uma chave da
 * oficina inteira — a escrita da aprovação continua rodando com `withTenant`.
 */
export function withQuoteToken<T>(db: Database, token: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withDbContext(db, { 'app.quote_token': token }, fn);
}

/**
 * Capacidade do link do fornecedor (E11): quem apresenta o HASH do token lê só
 * aquele convite, para a API descobrir a oficina. Nada além disso.
 */
export function withSupplierToken<T>(db: Database, tokenHash: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!/^[0-9a-f]{64}$/.test(tokenHash)) throw new Error('withSupplierToken: esperado o hash sha256 do token');
  return withDbContext(db, { 'app.supplier_token_hash': tokenHash }, fn);
}

/**
 * Capacidade do link da avaliação (E16): quem apresenta o HASH do token lê só
 * aquela avaliação, para a API descobrir a oficina. Mesmo desenho do orçamento.
 */
export function withReviewToken<T>(db: Database, tokenHash: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!/^[0-9a-f]{64}$/.test(tokenHash)) throw new Error('withReviewToken: esperado o hash sha256 do token');
  return withDbContext(db, { 'app.review_token_hash': tokenHash }, fn);
}

/**
 * Capacidade do link do app do cliente (E50): quem apresenta o HASH do token
 * lê só aquele cliente, para a API descobrir a oficina. Mesmo desenho da avaliação.
 */
export function withPortalToken<T>(db: Database, tokenHash: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!/^[0-9a-f]{64}$/.test(tokenHash)) throw new Error('withPortalToken: esperado o hash sha256 do token');
  return withDbContext(db, { 'app.portal_token_hash': tokenHash }, fn);
}

/**
 * Capacidade do link "acompanhe seu veículo" (E17): o token lê só aquela OS,
 * para a API descobrir a oficina. Mesmo desenho do orçamento.
 */
export function withTrackingToken<T>(db: Database, token: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withDbContext(db, { 'app.tracking_token': token }, fn);
}

/**
 * Capacidade do aviso do gateway (E19). O webhook chega SEM oficina: quem diz
 * de quem é o dinheiro é o id da cobrança no gateway. Com esta capacidade, a
 * API lê exatamente aquela cobrança, descobre a oficina e segue o resto do
 * trabalho com contexto normal — o mesmo desenho do link do orçamento.
 */
export function withChargeRef<T>(db: Database, providerChargeId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withDbContext(db, { 'app.charge_provider_ref': providerChargeId }, fn);
}

/**
 * Capacidade do aviso da maquininha (E50): o id do pedido na Pagar.me lê
 * exatamente aquela cobrança, para a API descobrir a oficina dona dela.
 */
export function withPosOrderRef<T>(db: Database, providerOrderId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withDbContext(db, { 'app.pos_order_ref': providerOrderId }, fn);
}

/**
 * Capacidade do aviso da assinatura (E20): o id da assinatura no gateway lê
 * exatamente aquela linha, para a API descobrir a oficina que pagou.
 */
export function withSubscriptionRef<T>(
  db: Database,
  providerSubscriptionId: string,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return withDbContext(db, { 'app.subscription_provider_ref': providerSubscriptionId }, fn);
}

/**
 * Capacidade do aviso do pacote extra do assistente: o id da cobrança no
 * gateway lê exatamente aquele pacote, para a API descobrir a oficina que pagou.
 */
export function withAssistantPackRef<T>(db: Database, providerChargeId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withDbContext(db, { 'app.assistant_pack_ref': providerChargeId }, fn);
}

/**
 * Capacidade do trabalhador de fundo (E21). O job roda sem pessoa e sem
 * oficina: ele precisa descobrir QUAIS oficinas existem para depois tratar
 * cada uma com contexto normal. A capacidade dá exatamente isso — ler o id
 * das oficinas — e nada mais; o trabalho de verdade continua passando pelo
 * RLS de sempre, oficina por oficina.
 */
export function withJobRunner<T>(db: Database, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withDbContext(db, { 'app.job_runner': 'on' }, fn);
}

/**
 * Capacidade do aviso do WhatsApp (E22). O webhook da Meta chega sem oficina e
 * sem pessoa: quem diz de quem é a conversa é o `phone_number_id`, o número da
 * oficina que recebeu a mensagem. Com esta capacidade a API lê exatamente
 * aquele canal, descobre a oficina e segue com contexto normal — o mesmo
 * desenho do aviso do gateway.
 */
export function withPhoneRef<T>(db: Database, phoneNumberId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withDbContext(db, { 'app.phone_number_ref': phoneNumberId }, fn);
}

/**
 * Capacidade de administrador da PLATAFORMA (E31). Abre a fila de "não achei
 * meu carro" de todas as oficinas, que é o que diz qual ficha preencher em
 * seguida. Quem decide se a pessoa é administradora é a API (`users
 * .is_platform_admin`); aqui só se declara a capacidade, e a policy
 * `platform_reads_requests` faz o resto.
 *
 * Só LEITURA: o catálogo em si não tem RLS, e escrever nele é decisão da API.
 */
export function withPlatformAdmin<T>(db: Database, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withDbContext(db, { 'app.platform_admin': 'on' }, fn);
}

/** Tabelas globais (users, sessions, plans, password_reset_tokens): sem contexto de tenant. */
export function withoutTenant<T>(db: Database, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withDbContext(db, {}, fn);
}
