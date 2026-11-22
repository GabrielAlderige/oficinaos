import { consultaBrasilApi } from './integrations/receita/cnpj';
import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { v7 as uuidv7 } from 'uuid';
import type { Env } from './config/env';
import { createAuthCaches, type AuthCaches, type ServiceDeps } from './core/auth-context';
import { createAuthGuard } from './core/plugins/auth-guard';
import { registerErrorHandling } from './core/plugins/error-handler';
import { registerSecurity } from './core/plugins/security';
import type { Database } from './db/client';
import { createEmailProvider, type EmailProvider } from './integrations/email/email';
import { createNfseProvider, type NfseProvider } from './integrations/fiscal/nfse';
import { FocusNotaDePecas } from './integrations/fiscal/nota-de-pecas';
import { StoneConnect } from './integrations/payments/maquininha';
import { FocusNfseProvider } from './integrations/fiscal/focus';
import { createChargesGateway, createPaymentGateway, type PaymentGateway } from './integrations/payments';
import { AutomationsService } from './modules/automations/automations.service';
import { automationRoutes } from './modules/automations/automations.routes';
import { BillingService } from './modules/billing/billing.service';
import { billingRoutes } from './modules/billing/billing.routes';
import { ChargesService } from './modules/charges/charges.service';
import { chargeRoutes, paymentWebhookRoutes, workOrderChargeRoutes } from './modules/charges/charges.routes';
import { InvoicesService } from './modules/invoices/invoices.service';
import { fiscalSettingsRoutes, invoiceRoutes, workOrderInvoiceRoutes } from './modules/invoices/invoices.routes';
import { ProductInvoicesService } from './modules/invoices/product-invoices.service';
import { productInvoiceRoutes } from './modules/invoices/product-invoices.routes';
import { PosService } from './modules/pos/pos.service';
import { posRoutes, stoneWebhookRoutes } from './modules/pos/pos.routes';
import { createStorageProvider, type StorageProvider } from './integrations/storage/storage';
import { createVideoTranscoder, type VideoTranscoder } from './integrations/video/transcoder';
import { AUTH_CACHE_TTL_MS } from './modules/auth/auth.constants';
import { authRoutes } from './modules/auth/auth.routes';
import { AuthService } from './modules/auth/auth.service';
import { AccessTokens } from './modules/auth/tokens';
import { customerRoutes } from './modules/customers/customers.routes';
import { CustomersService } from './modules/customers/customers.service';
import { inventoryRoutes, partCategoryRoutes, partRoutes } from './modules/parts/parts.routes';
import { PartsService } from './modules/parts/parts.service';
import { notificationRoutes } from './modules/notifications/notifications.routes';
import { NotificationsService } from './modules/notifications/notifications.service';
import { appointmentRoutes } from './modules/appointments/appointments.routes';
import { dashboardRoutes } from './modules/dashboard/dashboard.routes';
import { publicSupplierQuoteRoutes } from './modules/supplier-quotes/public-supplier-quotes.routes';
import { supplierQuoteRoutes, workOrderSupplierQuoteRoutes } from './modules/supplier-quotes/supplier-quotes.routes';
import { SupplierQuotesService } from './modules/supplier-quotes/supplier-quotes.service';
import {
  partPriceHistoryRoutes,
  purchaseOrderRoutes,
  supplierHistoryRoutes,
  workOrderPurchaseRoutes,
} from './modules/purchases/purchases.routes';
import { PurchaseInsightsService } from './modules/purchases/purchase-insights.service';
import { PurchasesService } from './modules/purchases/purchases.service';
import { financeRoutes } from './modules/finance/finance.routes';
import { partsSearchRoutes, supplierPriceListRoutes } from './modules/parts-search/parts-search.routes';
import { platformRoutes } from './modules/platform/platform.routes';
import { prospectsRoutes } from './modules/prospects/prospects.routes';
import { ProspectsService } from './modules/prospects/prospects.service';
import { PlatformService } from './modules/platform/platform.service';
import { sampleDataRoutes } from './modules/sample-data/sample-data.routes';
import { SampleDataService } from './modules/sample-data/sample-data.service';
import {
  followUpRoutes,
  leadRoutes,
  publicTrackingRoutes,
  workOrderReviewRoutes,
  satisfactionRoutes,
  publicSurveyRoutes,
} from './modules/aftersales/aftersales.routes';
import { FollowUpsService } from './modules/aftersales/follow-ups.service';
import { LeadsService } from './modules/aftersales/leads.service';
import { ReviewsService } from './modules/aftersales/reviews.service';
import { importRoutes } from './modules/imports/imports.routes';
import { ImportsService } from './modules/imports/imports.service';
import { reportRoutes } from './modules/reports/reports.routes';
import { ReportsService } from './modules/reports/reports.service';
import { PartsSearchService } from './modules/parts-search/parts-search.service';
import { FinanceService } from './modules/finance/finance.service';
import { supplierRoutes } from './modules/suppliers/suppliers.routes';
import { SuppliersService } from './modules/suppliers/suppliers.service';
import { DashboardService } from './modules/dashboard/dashboard.service';
import { AppointmentsService } from './modules/appointments/appointments.service';
import { paymentRoutes, workOrderPaymentRoutes } from './modules/payments/payments.routes';
import { PaymentsService } from './modules/payments/payments.service';
import { publicQuoteRoutes } from './modules/quotes/public-quotes.routes';
import { quoteRoutes, workOrderQuoteRoutes } from './modules/quotes/quotes.routes';
import { QuotesService } from './modules/quotes/quotes.service';
import { searchRoutes } from './modules/search/search.routes';
import { serviceRoutes } from './modules/services/services.routes';
import { ServicesService } from './modules/services/services.service';
import { vehicleRoutes } from './modules/vehicles/vehicles.routes';
import { VehiclesService } from './modules/vehicles/vehicles.service';
import { uploadRoutes, workOrderAttachmentRoutes } from './modules/uploads/uploads.routes';
import { UploadsService } from './modules/uploads/uploads.service';
import { VideoProcessor, VideosService } from './modules/uploads/videos.service';
import { workOrderRoutes } from './modules/work-orders/work-orders.routes';
import { TrackingService } from './modules/work-orders/tracking.service';
import { InspectionsService } from './modules/work-orders/inspections.service';
import { WorkOrdersService } from './modules/work-orders/work-orders.service';
import { memberRoutes } from './modules/members/members.routes';
import { MembersService } from './modules/members/members.service';
import { organizationRoutes } from './modules/organizations/organizations.routes';
import { commissionRoutes } from './modules/commissions/commissions.routes';
import { packageRoutes } from './modules/packages/packages.routes';
import { counterSaleRoutes } from './modules/counter-sales/counter-sales.routes';
import { CounterSalesService } from './modules/counter-sales/counter-sales.service';
import { checklistRoutes } from './modules/checklists/checklists.routes';
import { assistantRoutes } from './modules/assistant/assistant.routes';
import { customerPortalRoutes, publicPortalRoutes } from './modules/portal/portal.routes';
import { PortalService } from './modules/portal/portal.service';
import { networkRoutes } from './modules/network/network.routes';
import { NetworkService } from './modules/network/network.service';
import { AssistantService, createAssistantModel, type AssistantModel } from './modules/assistant/assistant.service';
import { AssistantQuotaService } from './modules/assistant/assistant.quota';
import { ChecklistsService } from './modules/checklists/checklists.service';
import { tutorialsRoutes } from './modules/tutorials/tutorials.routes';
import { TutorialsService } from './modules/tutorials/tutorials.service';
import { vehicleCatalogRoutes } from './modules/vehicle-catalog/vehicle-catalog.routes';
import { VehicleCatalogService } from './modules/vehicle-catalog/vehicle-catalog.service';
import { PackagesService } from './modules/packages/packages.service';
import { CommissionsService } from './modules/commissions/commissions.service';
import { messagingRoutes, whatsappWebhookRoutes } from './modules/messaging/messaging.routes';
import { MessagingService } from './modules/messaging/messaging.service';
import { OrganizationsService } from './modules/organizations/organizations.service';
import { systemRoutes } from './modules/system/system.routes';
import { CicloDoTeste } from './modules/billing/ciclo-do-teste';
import { AvisosDeAtraso } from './modules/billing/avisos-de-atraso';
import { FimDaFundadora } from './modules/billing/fim-da-fundadora';

export interface Services {
  auth: AuthService;
  organizations: OrganizationsService;
  members: MembersService;
  customers: CustomersService;
  vehicles: VehiclesService;
  /** serviços de mão de obra do catálogo ("services" já é o nome deste objeto) */
  catalogServices: ServicesService;
  parts: PartsService;
  workOrders: WorkOrdersService;
  inspections: InspectionsService;
  uploads: UploadsService;
  /** vídeo na OS (E45): criar, prazo e limpeza; e a fila da conversão */
  videos: VideosService;
  videoProcessor: VideoProcessor;
  quotes: QuotesService;
  notifications: NotificationsService;
  payments: PaymentsService;
  appointments: AppointmentsService;
  dashboard: DashboardService;
  suppliers: SuppliersService;
  supplierQuotes: SupplierQuotesService;
  purchases: PurchasesService;
  purchaseInsights: PurchaseInsightsService;
  finance: FinanceService;
  partsSearch: PartsSearchService;
  reports: ReportsService;
  followUps: FollowUpsService;
  reviews: ReviewsService;
  leads: LeadsService;
  imports: ImportsService;
  tracking: TrackingService;
  invoices: InvoicesService;
  productInvoices: ProductInvoicesService;
  pos: PosService;
  charges: ChargesService;
  billing: BillingService;
  /** os e-mails do teste grátis (boas-vindas, metade, faltam 3 dias, último dia, acabou) */
  cicloDoTeste: CicloDoTeste;
  /** os avisos de que o sistema vai ficar só para consulta (atraso e fim da carência) */
  avisosDeAtraso: AvisosDeAtraso;
  /** o fim dos 12 meses do preço de fundadora: aviso e reajuste no gateway */
  fimDaFundadora: FimDaFundadora;
  automations: AutomationsService;
  messaging: MessagingService;
  commissions: CommissionsService;
  packages: PackagesService;
  counterSales: CounterSalesService;
  checklists: ChecklistsService;
  assistant: AssistantService;
  portal: PortalService;
  network: NetworkService;
  platform: PlatformService;
  prospects: ProspectsService;
  sampleData: SampleDataService;
  tutorials: TutorialsService;
  vehicleCatalog: VehicleCatalogService;
}

declare module 'fastify' {
  interface FastifyInstance {
    db: Database;
    env: Env;
    tokens: AccessTokens;
    email: EmailProvider;
    storage: StorageProvider;
    services: Services;
    /**
     * Caches curtos de sessão, papel e assinatura (30 s). Exposto porque
     * mudança feita FORA da API — o relógio passando, o suporte mexendo no
     * banco — só aparece quando o cache vence; quem precisa do efeito na hora
     * limpa a entrada.
     */
    caches: AuthCaches;
  }
}

export interface AppDeps {
  env: Env;
  db: Database;
  /** os testes injetam o provider em memória para ler os links enviados */
  email?: EmailProvider;
  /** os testes injetam o storage em memória: nenhum arquivo toca o disco */
  storage?: StorageProvider;
  /** emissor de nota fiscal padrão: o simulador (E18) */
  nfse?: NfseProvider;
  /** emissor de verdade por oficina (Focus NFe); os testes injetam um falso */
  emissorDaOficina?: ServiceDeps['emissorDaOficina'];
  /** emissor de nota de peças por oficina (E50); os testes injetam um falso */
  emissorDePecasDaOficina?: ServiceDeps['emissorDePecasDaOficina'];
  maquininhaDaOficina?: ServiceDeps['maquininhaDaOficina'];
  /** consulta do regime pelo CNPJ (E51); os testes injetam uma falsa */
  consultaCnpj?: ServiceDeps['consultaCnpj'];
  /** gateway de cobrança; o padrão é o simulador (E19) */
  gateway?: PaymentGateway;
  /** cobrança da oficina para o cliente; `null` desliga */
  chargesGateway?: PaymentGateway | null;
  /** conversão do vídeo da OS (E45); os testes injetam um que não roda ffmpeg */
  transcoder?: VideoTranscoder;
  /** o modelo do assistente (E49); `null` desliga. Os testes injetam um falso */
  assistantModel?: AssistantModel | null;
}

/** Monta a API sem abrir porta: o server.ts escuta; os testes usam `app.inject()`. */
export async function buildApp({
  env,
  db,
  email = createEmailProvider(env),
  storage = createStorageProvider(env),
  nfse = createNfseProvider(env),
  emissorDaOficina = (opcoes) => new FocusNfseProvider(opcoes),
  emissorDePecasDaOficina = (opcoes) => new FocusNotaDePecas(opcoes),
  maquininhaDaOficina = (opcoes) =>
    new StoneConnect({ secretKey: opcoes.secretKey, serviceRefererName: env.STONE_SERVICE_REFERER_NAME ?? '', baseUrl: env.STONE_BASE_URL }),
  consultaCnpj = consultaBrasilApi,
  gateway = createPaymentGateway(env),
  chargesGateway = createChargesGateway(env, gateway),
  transcoder = createVideoTranscoder(env),
  assistantModel = createAssistantModel(env),
}: AppDeps) {
  const app = Fastify({
    // nos testes o nível padrão é 'silent' (TEST_LOG_LEVEL=error mostra os erros)
    logger: {
      level: env.LOG_LEVEL,
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'res.headers["set-cookie"]',
          '*.password',
          '*.passwordHash',
          '*.token',
          '*.refreshToken',
        ],
        censor: '[redacted]',
      },
    },
    genReqId: () => uuidv7(),
    bodyLimit: 1_048_576,
    /**
     * De onde o `X-Forwarded-For` é confiável (E41). Em produção vale
     * `TRUST_PROXY=uniquelocal`: o Caddy está na rede privada do compose, e
     * cabeçalho vindo de fora dela continua sendo ignorado. Vazio (o padrão, e
     * o caso do desenvolvimento) lê o socket, como antes. Ver `config/env.ts`
     * para o que quebra em silêncio sem isso.
     */
    trustProxy: env.TRUST_PROXY === '' ? false : env.TRUST_PROXY,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  const tokens = new AccessTokens(env.JWT_SECRET);
  const caches = createAuthCaches(AUTH_CACHE_TTL_MS);
  const deps: ServiceDeps = {
    db,
    env,
    email,
    storage,
    nfse,
    emissorDaOficina,
    emissorDePecasDaOficina,
    maquininhaDaOficina,
    consultaCnpj,
    gateway,
    chargesGateway,
    tokens,
    caches,
    log: app.log,
  };
  // o canal de WhatsApp nasce antes de quem manda mensagem por ele (E22)
  const messaging = new MessagingService(deps);
  const packages = new PackagesService(deps);
  const platform = new PlatformService(deps);
  const prospects = new ProspectsService(deps);
  const tutorials = new TutorialsService(deps);
  const vehicleCatalog = new VehicleCatalogService(deps);
  const workOrders = new WorkOrdersService(deps, messaging, packages);
  const payments = new PaymentsService(deps);
  const finance = new FinanceService(deps, payments);
  const videos = new VideosService(deps);
  const videoProcessor = new VideoProcessor(deps, transcoder, videos);
  const customers = new CustomersService(deps);
  const parts = new PartsService(deps);
  const appointments = new AppointmentsService(deps, workOrders);
  const dashboard = new DashboardService(deps);
  const catalogServices = new ServicesService(deps);
  const services: Services = {
    auth: new AuthService(deps),
    organizations: new OrganizationsService(deps),
    members: new MembersService(deps),
    customers,
    vehicles: new VehiclesService(deps),
    catalogServices,
    parts,
    workOrders,
    inspections: new InspectionsService(deps),
    uploads: new UploadsService(deps, videos, videoProcessor),
    videos,
    videoProcessor,
    quotes: new QuotesService(deps, messaging),
    notifications: new NotificationsService(deps),
    payments,
    appointments,
    dashboard,
    suppliers: new SuppliersService(deps),
    supplierQuotes: new SupplierQuotesService(deps),
    purchases: new PurchasesService(deps),
    purchaseInsights: new PurchaseInsightsService(deps),
    // o financeiro baixa conta de OS registrando o pagamento no caixa (E7)
    finance,
    pos: new PosService(deps, payments, finance),
    // a oferta escolhida vira item da OS pelo service da OS, não por aqui
    partsSearch: new PartsSearchService(deps, workOrders),
    reports: new ReportsService(deps),
    followUps: new FollowUpsService(deps),
    reviews: new ReviewsService(deps),
    leads: new LeadsService(deps),
    imports: new ImportsService(deps),
    tracking: new TrackingService(deps),
    invoices: new InvoicesService(deps),
    productInvoices: new ProductInvoicesService(deps),
    charges: new ChargesService(deps),
    billing: new BillingService(deps),
    cicloDoTeste: new CicloDoTeste(deps),
    avisosDeAtraso: new AvisosDeAtraso(deps),
    fimDaFundadora: new FimDaFundadora(deps),
    automations: new AutomationsService(deps),
    messaging,
    commissions: new CommissionsService(deps),
    packages,
    counterSales: new CounterSalesService(deps),
    checklists: new ChecklistsService(deps),
    // consulta pelos services de sempre: as mesmas regras e permissões da tela
    portal: new PortalService(deps),
    network: new NetworkService(deps, dashboard, parts),
    assistant: new AssistantService(
      deps,
      assistantModel,
      { workOrders, customers, parts, appointments, catalogServices },
      new AssistantQuotaService(deps),
    ),
    platform,
    prospects,
    sampleData: new SampleDataService(deps),
    tutorials,
    vehicleCatalog,
  };

  app.decorate('db', db);
  app.decorate('env', env);
  app.decorate('tokens', tokens);
  app.decorate('email', email);
  app.decorate('storage', storage);
  app.decorate('services', services);
  app.decorate('caches', caches);
  app.decorateRequest('auth', null);

  app.addHook('onSend', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  registerErrorHandling(app);
  await registerSecurity(app, env);
  await app.register(cookie);

  // toda rota exige login, salvo as que declaram config.auth = 'public'.
  // preValidation: autoriza ANTES de validar o corpo (sem permissão = 403, sem revelar o formato esperado)
  app.addHook('preValidation', createAuthGuard({ db, tokens, caches, auth: services.auth }));

  await app.register(systemRoutes, { prefix: '/api/v1' });
  await app.register(authRoutes, { prefix: '/api/v1/auth' });
  await app.register(organizationRoutes, { prefix: '/api/v1/organization' });
  await app.register(memberRoutes, { prefix: '/api/v1/members' });
  await app.register(customerRoutes, { prefix: '/api/v1/customers' });
  await app.register(vehicleRoutes, { prefix: '/api/v1/vehicles' });
  await app.register(searchRoutes, { prefix: '/api/v1/search' });
  await app.register(serviceRoutes, { prefix: '/api/v1/services' });
  await app.register(partCategoryRoutes, { prefix: '/api/v1/part-categories' });
  await app.register(partRoutes, { prefix: '/api/v1/parts' });
  await app.register(inventoryRoutes, { prefix: '/api/v1/inventory' });
  await app.register(workOrderRoutes, { prefix: '/api/v1/work-orders' });
  await app.register(workOrderAttachmentRoutes, { prefix: '/api/v1/work-orders' });
  await app.register(uploadRoutes, { prefix: '/api/v1/uploads' });
  await app.register(workOrderQuoteRoutes, { prefix: '/api/v1/work-orders' });
  await app.register(quoteRoutes, { prefix: '/api/v1/quotes' });
  await app.register(notificationRoutes, { prefix: '/api/v1/notifications' });
  await app.register(workOrderPaymentRoutes, { prefix: '/api/v1/work-orders' });
  await app.register(paymentRoutes, { prefix: '/api/v1/payments' });
  await app.register(appointmentRoutes, { prefix: '/api/v1/appointments' });
  await app.register(dashboardRoutes, { prefix: '/api/v1/dashboard' });
  await app.register(supplierRoutes, { prefix: '/api/v1/suppliers' });
  await app.register(supplierQuoteRoutes, { prefix: '/api/v1/supplier-quotes' });
  await app.register(workOrderSupplierQuoteRoutes, { prefix: '/api/v1/work-orders' });
  await app.register(purchaseOrderRoutes, { prefix: '/api/v1/purchase-orders' });
  await app.register(workOrderPurchaseRoutes, { prefix: '/api/v1/work-orders' });
  await app.register(supplierHistoryRoutes, { prefix: '/api/v1/suppliers' });
  await app.register(partPriceHistoryRoutes, { prefix: '/api/v1/parts' });
  await app.register(financeRoutes, { prefix: '/api/v1/finance' });
  await app.register(partsSearchRoutes, { prefix: '/api/v1/parts-search' });
  await app.register(reportRoutes, { prefix: '/api/v1/reports' });
  await app.register(followUpRoutes, { prefix: '/api/v1/follow-ups' });
  await app.register(workOrderReviewRoutes, { prefix: '/api/v1/work-orders' });
  await app.register(satisfactionRoutes, { prefix: '/api/v1/satisfaction' });
  await app.register(leadRoutes, { prefix: '/api/v1/leads' });
  await app.register(importRoutes, { prefix: '/api/v1/imports' });
  await app.register(invoiceRoutes, { prefix: '/api/v1/invoices' });
  await app.register(workOrderInvoiceRoutes, { prefix: '/api/v1/work-orders' });
  await app.register(fiscalSettingsRoutes, { prefix: '/api/v1/fiscal-settings' });
  await app.register(productInvoiceRoutes, { prefix: '/api/v1/product-invoices' });
  await app.register(posRoutes, { prefix: '/api/v1/pos' });
  await app.register(chargeRoutes, { prefix: '/api/v1/charges' });
  await app.register(billingRoutes, { prefix: '/api/v1/billing' });
  await app.register(automationRoutes, { prefix: '/api/v1/automations' });
  await app.register(messagingRoutes, { prefix: '/api/v1/messaging' });
  await app.register(commissionRoutes, { prefix: '/api/v1/commissions' });
  await app.register(packageRoutes, { prefix: '/api/v1/service-packages' });
  await app.register(counterSaleRoutes, { prefix: '/api/v1/counter-sales' });
  await app.register(checklistRoutes, { prefix: '/api/v1/checklist-templates' });
  await app.register(assistantRoutes, { prefix: '/api/v1/assistant' });
  await app.register(customerPortalRoutes, { prefix: '/api/v1/customers' });
  await app.register(networkRoutes, { prefix: '/api/v1/network' });
  await app.register(vehicleCatalogRoutes, { prefix: '/api/v1/vehicle-catalog' });
  await app.register(platformRoutes, { prefix: '/api/v1/platform' });
  await app.register(sampleDataRoutes, { prefix: '/api/v1/sample-data' });
  await app.register(prospectsRoutes, { prefix: '/api/v1/prospects' });
  await app.register(tutorialsRoutes, { prefix: '/api/v1/tutorials' });
  await app.register(workOrderChargeRoutes, { prefix: '/api/v1/work-orders' });
  // sem login: quem prova a origem é o token que o gateway repete no aviso
  await app.register(paymentWebhookRoutes, { prefix: '/api/v1/webhooks' });
  // sem login: o aviso só aponta o pedido; a situação é perguntada à Stone com a chave da oficina
  await app.register(stoneWebhookRoutes, { prefix: '/api/v1/webhooks' });
  // sem login: quem prova a origem é a assinatura do corpo cru com o segredo do app da oficina
  await app.register(whatsappWebhookRoutes, { prefix: '/api/v1/webhooks' });
  await app.register(supplierPriceListRoutes, { prefix: '/api/v1/suppliers' });
  // sem login: o token do link é a credencial (limite por IP em cada rota)
  await app.register(publicQuoteRoutes, { prefix: '/api/v1/public' });
  await app.register(publicSupplierQuoteRoutes, { prefix: '/api/v1/public' });
  await app.register(publicTrackingRoutes, { prefix: '/api/v1/public' });
  await app.register(publicSurveyRoutes, { prefix: '/api/v1/public' });
  await app.register(publicPortalRoutes, { prefix: '/api/v1/public' });

  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
