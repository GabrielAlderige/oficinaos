import { and, count, desc, eq, isNotNull, max, sql } from 'drizzle-orm';
import {
  FOUNDER_PRICE_CENTS,
  FOUNDER_PRICE_MONTHS,
  FOUNDER_SLOTS,
  FOUNDER_TRIAL_DAYS,
  situacaoDaAssinatura,
  ASSISTANT_MONTHLY_INCLUDED,
  dayKey,
  type AssistantCosts,
  type AssistantCostsQuery,
  type ExtendTrialInput,
  type MakeFounderInput,
  type MarkSetupDoneInput,
  type PlatformOrganization,
  type PlatformOverview,
} from '@oficinaos/shared';
import { recordActivity } from '../../core/audit';
import type { AuthContext, ClientInfo, ServiceDeps } from '../../core/auth-context';
import { AppError, notFound } from '../../core/errors';
import { ErrorCode } from '@oficinaos/shared';
import { memberships, organizations, plans, subscriptions, workOrders } from '../../db/schema';
import { withPlatformAdmin, withTenant } from '../../db/tenant';
import { iniciarTeste } from '../billing/inicio-do-teste';

const DIA = 86_400_000;
/** em teste e sem abrir OS há tantos dias: entra na conta de "ligar hoje" */
const DIAS_PARA_PARADA = 5;

/**
 * A plataforma operando o SaaS (E41).
 *
 * Só existe para quem tem `is_platform_admin` na conta — que não é papel de
 * oficina: nem o dono da oficina chega aqui.
 *
 * O que motivou: estender o teste de uma oficina exigia abrir o Postgres de
 * produção e escrever SQL na mão. Para um piloto com preço de fundador, que
 * precisa de 60 ou 90 dias em vez de 14, isso significava mexer no banco vivo
 * sem nenhum registro de quem fez nem por quê.
 */
export class PlatformService {
  constructor(private readonly deps: ServiceDeps) {}

  /**
   * Todas as oficinas, com a situação calculada pela MESMA função que a tela
   * da oficina usa (`situacaoDaAssinatura`). Se um dia a regra de carência
   * mudar, as duas telas mudam juntas — a pior versão disto seria a plataforma
   * dizer "em dia" enquanto a oficina vê "bloqueada".
   */
  async overview(): Promise<PlatformOverview> {
    const linhas = await withPlatformAdmin(this.deps.db, async (tx) => {
      const pessoas = tx
        .select({
          organizationId: memberships.organizationId,
          total: count().as('total'),
        })
        .from(memberships)
        .where(eq(memberships.isActive, true))
        .groupBy(memberships.organizationId)
        .as('pessoas');

      const ordens = tx
        .select({
          organizationId: workOrders.organizationId,
          total: count().as('total_os'),
          ultima: max(workOrders.createdAt).as('ultima_os'),
        })
        .from(workOrders)
        .groupBy(workOrders.organizationId)
        .as('ordens');

      return tx
        .select({
          id: organizations.id,
          name: organizations.name,
          document: organizations.document,
          email: organizations.email,
          whatsapp: organizations.whatsapp,
          createdAt: organizations.createdAt,
          activeUsers: sql<number>`coalesce(${pessoas.total}, 0)::int`,
          plan: plans.code,
          planName: plans.name,
          status: subscriptions.status,
          trialEndsAt: subscriptions.trialEndsAt,
          trialStartedAt: subscriptions.trialStartedAt,
          setupDoneAt: subscriptions.setupDoneAt,
          founderPriceCents: subscriptions.founderPriceCents,
          founderPriceUntil: subscriptions.founderPriceUntil,
          currentPeriodEnd: subscriptions.currentPeriodEnd,
          pastDueSince: subscriptions.pastDueSince,
          providerSubscriptionId: subscriptions.providerSubscriptionId,
          workOrders: sql<number>`coalesce(${ordens.total}, 0)::int`,
          lastWorkOrderAt: ordens.ultima,
        })
        .from(organizations)
        .innerJoin(subscriptions, eq(subscriptions.organizationId, organizations.id))
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .leftJoin(pessoas, eq(pessoas.organizationId, organizations.id))
        .leftJoin(ordens, eq(ordens.organizationId, organizations.id))
        .orderBy(desc(organizations.createdAt));
    });

    const agora = Date.now();
    const oficinas: PlatformOrganization[] = linhas.map((linha) => {
      // `max()` de subconsulta pode chegar como texto: normaliza para Date
      const ultima = linha.lastWorkOrderAt ? new Date(linha.lastWorkOrderAt) : null;
      const desde = ultima ?? linha.createdAt;
      const situacao = situacaoDaAssinatura({
        status: linha.status,
        trialEndsAt: linha.trialEndsAt,
        currentPeriodEnd: linha.currentPeriodEnd,
        pastDueSince: linha.pastDueSince,
      });
      return {
        id: linha.id,
        name: linha.name,
        document: linha.document,
        email: linha.email,
        whatsapp: linha.whatsapp,
        createdAt: linha.createdAt.toISOString(),
        activeUsers: Number(linha.activeUsers ?? 0),
        plan: linha.plan,
        planName: linha.planName,
        status: linha.status,
        trialEndsAt: linha.trialEndsAt?.toISOString() ?? null,
        trialStartedAt: linha.trialStartedAt?.toISOString() ?? null,
        setupDoneAt: linha.setupDoneAt?.toISOString() ?? null,
        founder: linha.founderPriceCents !== null,
        founderPriceUntil: linha.founderPriceUntil?.toISOString() ?? null,
        lastWorkOrderAt: ultima?.toISOString() ?? null,
        workOrders: Number(linha.workOrders ?? 0),
        diasParada: Math.max(0, Math.floor((agora - desde.getTime()) / DIA)),
        subscribed: linha.providerSubscriptionId !== null,
        emTeste: situacao.emTeste,
        emCarencia: situacao.emCarencia,
        bloqueada: situacao.bloqueada,
        diasRestantes: situacao.diasRestantes,
      };
    });

    return {
      organizations: oficinas,
      total: oficinas.length,
      emTeste: oficinas.filter((o) => o.emTeste).length,
      assinantes: oficinas.filter((o) => o.subscribed).length,
      bloqueadas: oficinas.filter((o) => o.bloqueada).length,
      fundadoras: oficinas.filter((o) => o.founder).length,
      vagasDeFundadora: Math.max(0, FOUNDER_SLOTS - oficinas.filter((o) => o.founder).length),
      paradas: oficinas.filter((o) => o.emTeste && o.diasParada >= DIAS_PARA_PARADA).length,
    };
  }

  /**
   * Estende o teste. Conta a partir de HOJE, não do fim anterior: o caso real
   * é "o teste venceu ontem e a oficina ainda está decidindo" — somar ao fim
   * já vencido daria menos dias do que quem estendeu quis dar, e ninguém
   * percebe até o cliente reclamar.
   */
  async extendTrial(
    auth: AuthContext,
    organizationId: string,
    input: ExtendTrialInput,
    client: ClientInfo,
  ): Promise<PlatformOrganization> {
    const novoFim = new Date(Date.now() + input.days * 86_400_000);

    const alterou = await withPlatformAdmin(this.deps.db, async (tx) => {
      const [assinatura] = await tx
        .select({ status: subscriptions.status, trialEndsAt: subscriptions.trialEndsAt })
        .from(subscriptions)
        .where(eq(subscriptions.organizationId, organizationId))
        .limit(1);
      if (!assinatura) throw notFound('Oficina não encontrada.');

      if (assinatura.status !== 'TRIALING') {
        throw new AppError(
          409,
          ErrorCode.CONFLICT,
          'Esta oficina não está em teste',
          `A assinatura está como ${assinatura.status}. Estender o teste de quem já assinou daria um teste que ninguém está usando — e esconderia o problema real, que é a cobrança.`,
        );
      }

      const [linha] = await tx
        .update(subscriptions)
        .set({ trialEndsAt: novoFim })
        .where(and(eq(subscriptions.organizationId, organizationId), eq(subscriptions.status, 'TRIALING')))
        .returning({ id: subscriptions.organizationId });
      return linha;
    });
    if (!alterou) throw notFound('Oficina não encontrada.');

    // a trilha fica NA oficina: é lá que a mudança faz efeito, e é lá que o
    // dono tem direito de ver que alguém da plataforma mexeu na assinatura dele
    await this.registrar(
      auth,
      organizationId,
      'subscription.trial_extended',
      { days: input.days, reason: input.reason, trialEndsAt: novoFim.toISOString() },
      client,
    );
    return this.umaOficina(organizationId);
  }

  /**
   * A implantação grátis da oferta Oficina Pronta foi feita (D92). Começa o
   * teste de 30 dias agora, se o primeiro orçamento ainda não o começou.
   * Marcar de novo não muda a data da primeira vez.
   */
  async markSetupDone(
    auth: AuthContext,
    organizationId: string,
    input: MarkSetupDoneInput,
    client: ClientInfo,
  ): Promise<PlatformOrganization> {
    const agora = new Date();
    const comecou = await withPlatformAdmin(this.deps.db, async (tx) => {
      const [assinatura] = await tx
        .select({ setupDoneAt: subscriptions.setupDoneAt })
        .from(subscriptions)
        .where(eq(subscriptions.organizationId, organizationId))
        .limit(1);
      if (!assinatura) throw notFound('Oficina não encontrada.');
      if (!assinatura.setupDoneAt) {
        await tx.update(subscriptions).set({ setupDoneAt: agora }).where(eq(subscriptions.organizationId, organizationId));
      }
      return iniciarTeste(tx, organizationId, agora);
    });

    await this.registrar(
      auth,
      organizationId,
      'subscription.setup_done',
      { note: input.note ?? null, trialStarted: comecou },
      client,
    );
    return this.umaOficina(organizationId);
  }

  /**
   * Torna a oficina fundadora (D92): 90 dias de teste a partir de hoje e o
   * Nitro mensal a R$ 279 por 12 meses depois do teste.
   *
   * Só para quem ainda não assinou: o preço entra na hora de assinar, e mudar
   * o valor de uma cobrança que já existe no gateway é outra conversa. As 10
   * vagas são contadas dentro de uma trava — dois cliques ao mesmo tempo não
   * fazem a 11ª fundadora.
   */
  async makeFounder(
    auth: AuthContext,
    organizationId: string,
    input: MakeFounderInput,
    client: ClientInfo,
  ): Promise<PlatformOrganization> {
    const agora = new Date();
    const fimDoTeste = new Date(agora.getTime() + FOUNDER_TRIAL_DAYS * DIA);
    const precoAte = new Date(fimDoTeste);
    precoAte.setMonth(precoAte.getMonth() + FOUNDER_PRICE_MONTHS);

    await withPlatformAdmin(this.deps.db, async (tx) => {
      // a fila das vagas: uma fundadora de cada vez
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('oficinaos:fundadoras'))`);
      const [assinatura] = await tx
        .select({
          status: subscriptions.status,
          founderPriceCents: subscriptions.founderPriceCents,
          providerSubscriptionId: subscriptions.providerSubscriptionId,
        })
        .from(subscriptions)
        .where(eq(subscriptions.organizationId, organizationId))
        .limit(1);
      if (!assinatura) throw notFound('Oficina não encontrada.');
      if (assinatura.founderPriceCents !== null) {
        throw new AppError(409, ErrorCode.CONFLICT, 'Já é fundadora', 'Esta oficina já ocupa uma das vagas de fundadora.');
      }
      if (assinatura.status !== 'TRIALING' || assinatura.providerSubscriptionId) {
        throw new AppError(
          409,
          ErrorCode.CONFLICT,
          'Esta oficina já assinou',
          'O preço de fundadora entra na hora de assinar. Para quem já tem cobrança no gateway, ajuste o valor direto no Asaas.',
        );
      }
      const [ocupadas] = await tx
        .select({ total: count() })
        .from(subscriptions)
        .where(isNotNull(subscriptions.founderPriceCents));
      if ((ocupadas?.total ?? 0) >= FOUNDER_SLOTS) {
        throw new AppError(409, ErrorCode.CONFLICT, 'Acabaram as vagas', `As ${FOUNDER_SLOTS} vagas de fundadora já estão ocupadas.`);
      }
      await tx
        .update(subscriptions)
        .set({
          trialEndsAt: fimDoTeste,
          trialStartedAt: agora,
          founderPriceCents: FOUNDER_PRICE_CENTS,
          founderPriceUntil: precoAte,
        })
        .where(and(eq(subscriptions.organizationId, organizationId), eq(subscriptions.status, 'TRIALING')));
    });

    await this.registrar(
      auth,
      organizationId,
      'subscription.founder',
      { reason: input.reason, trialEndsAt: fimDoTeste.toISOString(), priceCents: FOUNDER_PRICE_CENTS, priceUntil: precoAte.toISOString() },
      client,
    );
    return this.umaOficina(organizationId);
  }

  /**
   * A trilha fica NA oficina: é lá que a mudança faz efeito, e é lá que o dono
   * tem direito de ver que alguém da plataforma mexeu na assinatura dele.
   */
  private async registrar(
    auth: AuthContext,
    organizationId: string,
    action: string,
    metadata: Record<string, unknown>,
    client: ClientInfo,
  ) {
    await withTenant(this.deps.db, { organizationId }, (tx) =>
      recordActivity(tx, {
        organizationId,
        actorUserId: auth.userId,
        action,
        entityType: 'subscription',
        entityId: organizationId,
        metadata,
        ...client,
      }),
    );
    this.deps.caches.subscriptions.delete(organizationId);
  }

  private async umaOficina(organizationId: string): Promise<PlatformOrganization> {
    const visao = await this.overview();
    const oficina = visao.organizations.find((o) => o.id === organizationId);
    if (!oficina) throw notFound('Oficina não encontrada.');
    return oficina;
  }

  /**
   * Custo do assistente com IA por oficina, num mês (D94).
   *
   * O mês é o da franquia (`assistant_usage.month`, no fuso de cada oficina);
   * a receita de pacote é a do mês em que o PIX caiu, no fuso de Brasília. O
   * custo é o gravado pergunta a pergunta, pela tabela de preço do modelo — o
   * que não tinha preço aparece em `uncosted`, nunca somado como zero calado.
   */
  async assistantCosts(query: AssistantCostsQuery): Promise<AssistantCosts> {
    const month = query.month ?? dayKey(new Date(), 'America/Sao_Paulo').slice(0, 7);
    const usdBrl = this.deps.env.USD_BRL;
    const reais = (micro: number) => Math.round((micro * usdBrl) / 10_000);

    const { linhas, modelos } = await withPlatformAdmin(this.deps.db, async (tx) => {
      const linhas = await tx.execute<Record<string, string | number | null>>(sql`
        with uso as (
          select organization_id,
            count(*) filter (where source = 'PLAN' and status in ('RESERVED', 'DONE')) as questions_plan,
            count(*) filter (where source = 'PACK' and status in ('RESERVED', 'DONE')) as questions_pack,
            count(*) filter (where status = 'FAILED') as failed,
            coalesce(sum(calls), 0) as calls,
            coalesce(sum(input_tokens), 0) as input_tokens,
            coalesce(sum(output_tokens), 0) as output_tokens,
            coalesce(sum(cache_read_tokens), 0) as cache_read_tokens,
            coalesce(sum(cache_write_tokens), 0) as cache_write_tokens,
            coalesce(sum(cost_micro_usd), 0) as cost_micro_usd,
            count(*) filter (where status in ('DONE', 'FAILED') and calls > 0 and cost_micro_usd is null) as uncosted
          from assistant_usage
          where month = ${month}
          group by organization_id
        ),
        pacotes as (
          select organization_id, count(*) as packs_paid, coalesce(sum(price_cents), 0) as pack_revenue_cents
          from assistant_packs
          where status = 'PAID' and to_char(paid_at at time zone 'America/Sao_Paulo', 'YYYY-MM') = ${month}
          group by organization_id
        )
        select o.id as organization_id, o.name, p.code as plan,
          coalesce(u.questions_plan, 0) as questions_plan,
          coalesce(u.questions_pack, 0) as questions_pack,
          coalesce(u.failed, 0) as failed,
          coalesce(u.calls, 0) as calls,
          coalesce(u.input_tokens, 0) as input_tokens,
          coalesce(u.output_tokens, 0) as output_tokens,
          coalesce(u.cache_read_tokens, 0) as cache_read_tokens,
          coalesce(u.cache_write_tokens, 0) as cache_write_tokens,
          coalesce(u.cost_micro_usd, 0) as cost_micro_usd,
          coalesce(u.uncosted, 0) as uncosted,
          coalesce(k.packs_paid, 0) as packs_paid,
          coalesce(k.pack_revenue_cents, 0) as pack_revenue_cents
        from organizations o
        left join uso u on u.organization_id = o.id
        left join pacotes k on k.organization_id = o.id
        left join subscriptions s on s.organization_id = o.id
        left join plans p on p.id = s.plan_id
        where u.organization_id is not null or k.organization_id is not null
        order by coalesce(u.cost_micro_usd, 0) desc, o.name
      `);
      const modelos = await tx.execute<{ model: string; questions: string | number; cost_micro_usd: string | number }>(sql`
        select model,
          count(*) filter (where status in ('RESERVED', 'DONE')) as questions,
          coalesce(sum(cost_micro_usd), 0) as cost_micro_usd
        from assistant_usage
        where month = ${month}
        group by model
        order by 3 desc
      `);
      return { linhas: linhas.rows, modelos: modelos.rows };
    });

    const n = (valor: string | number | null | undefined) => Number(valor ?? 0);
    const rows = linhas.map((l) => {
      const costMicroUsd = n(l.cost_micro_usd);
      return {
        organizationId: String(l.organization_id),
        name: String(l.name),
        plan: l.plan === null ? null : String(l.plan),
        questionsPlan: n(l.questions_plan),
        questionsPack: n(l.questions_pack),
        failed: n(l.failed),
        calls: n(l.calls),
        inputTokens: n(l.input_tokens),
        outputTokens: n(l.output_tokens),
        cacheReadTokens: n(l.cache_read_tokens),
        cacheWriteTokens: n(l.cache_write_tokens),
        costMicroUsd,
        costBrlCents: reais(costMicroUsd),
        uncosted: n(l.uncosted),
        packsPaid: n(l.packs_paid),
        packRevenueCents: n(l.pack_revenue_cents),
      };
    });

    const somar = (campo: keyof (typeof rows)[number]) => rows.reduce((total, r) => total + (r[campo] as number), 0);
    const totalMicro = somar('costMicroUsd');
    return {
      month,
      usdBrl,
      included: ASSISTANT_MONTHLY_INCLUDED,
      totals: {
        questionsPlan: somar('questionsPlan'),
        questionsPack: somar('questionsPack'),
        failed: somar('failed'),
        calls: somar('calls'),
        inputTokens: somar('inputTokens'),
        outputTokens: somar('outputTokens'),
        cacheReadTokens: somar('cacheReadTokens'),
        cacheWriteTokens: somar('cacheWriteTokens'),
        costMicroUsd: totalMicro,
        // o total em reais sai do total em dólar, não da soma dos arredondamentos
        costBrlCents: reais(totalMicro),
        uncosted: somar('uncosted'),
        packsPaid: somar('packsPaid'),
        packRevenueCents: somar('packRevenueCents'),
      },
      models: modelos.map((m) => ({ model: m.model, questions: n(m.questions), costMicroUsd: n(m.cost_micro_usd) })),
      rows,
    };
  }
}
