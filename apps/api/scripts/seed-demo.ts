/**
 * Oficina de demonstração: dados **obviamente fictícios** (DATABASE.md §8) para
 * mostrar o produto funcionando e para o time navegar sem inventar cadastro.
 *
 *   npm run db:seed:demo
 *
 * Tudo é criado pela própria API, com `app.inject`: o seed passa pelas mesmas
 * regras de domínio que a tela usa, então os totais, as reservas, o livro-razão
 * do estoque e as provas de aprovação nascem coerentes. Depois as datas são
 * espalhadas pelos últimos 30 dias, senão o painel mostraria tudo num dia só.
 */
import { sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { formatBRL } from '@oficinaos/shared';
import { buildApp } from '../src/app';
import { readEnv } from '../src/config/env';
import { loadEnv } from '../src/config/load-env';
import { createDatabase } from '../src/db/client';
import { withTenant, withUser } from '../src/db/tenant';
import { createEmailProvider } from '../src/integrations/email/email';
import { createStorageProvider } from '../src/integrations/storage/storage';

loadEnv();

/**
 * O domínio de TODAS as contas da demo. O reset acha a oficina por ele, então
 * nenhuma conta de verdade pode estar nele. Em produção vem do ambiente
 * (DEMO_DOMINIO=demo.oficinaosbr.cloud), junto com uma senha que não é a
 * daqui: este arquivo está num repositório público.
 */
export const DEMO_DOMINIO = process.env.DEMO_DOMINIO || 'oficinaos.dev';
export const DEMO_EMAIL = `demo@${DEMO_DOMINIO}`;
export const DEMO_PASSWORD = process.env.DEMO_SENHA || 'demonstracao2026';
const DA_DEMO = `%@${DEMO_DOMINIO}`;
const ORG = 'Oficina Demonstração';

/** CPF com dígitos verificadores certos, mas de uma faixa obviamente falsa. */
function cpfFicticio(indice: number): string {
  const base = `9000000${String(indice).padStart(2, '0')}`.slice(0, 9);
  const digito = (parcial: string, peso: number) => {
    const soma = [...parcial].reduce((total, n, i) => total + Number(n) * (peso - i), 0);
    const resto = (soma * 10) % 11;
    return String(resto === 10 ? 0 : resto);
  };
  const d1 = digito(base, 10);
  const d2 = digito(base + d1, 11);
  return base + d1 + d2;
}

/** CNPJ com dígitos verificadores certos, de uma faixa obviamente falsa. */
const CNPJ_FICTICIO = (() => {
  const base = '90000000000';
  const digito = (parcial: string) => {
    const pesos = parcial.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const soma = [...parcial].reduce((total, n, i) => total + Number(n) * pesos[i]!, 0);
    const resto = soma % 11;
    return String(resto < 2 ? 0 : 11 - resto);
  };
  const doze = `${base}1`;
  const d1 = digito(doze);
  return doze + d1 + digito(doze + d1);
})();

/** +55 11 90000-00xx: faixa reservada para exemplo, nunca de gente de verdade. */
const telefoneFicticio = (indice: number) => `(11) 90000-${String(indice).padStart(4, '0')}`;

const CLIENTES = [
  'Ana Paula Ribeiro', 'Bruno Carvalho', 'Camila Nogueira', 'Diego Fontes', 'Eduarda Lima',
  'Fábio Marques', 'Gabriela Prado', 'Henrique Dias', 'Isabela Moraes', 'João Vitor Salles',
];

const VEICULOS = [
  { make: 'Volkswagen', model: 'Gol', plate: 'DEM1A01', yearManufacture: 2014 },
  { make: 'Fiat', model: 'Uno', plate: 'DEM1A02', yearManufacture: 2012 },
  { make: 'Chevrolet', model: 'Onix', plate: 'DEM1A03', yearManufacture: 2019 },
  { make: 'Hyundai', model: 'HB20', plate: 'DEM1A04', yearManufacture: 2018 },
  { make: 'Toyota', model: 'Corolla', plate: 'DEM1A05', yearManufacture: 2020 },
  { make: 'Renault', model: 'Sandero', plate: 'DEM1A06', yearManufacture: 2016 },
  { make: 'Ford', model: 'Ka', plate: 'DEM1A07', yearManufacture: 2015 },
  { make: 'Honda', model: 'Civic', plate: 'DEM1A08', yearManufacture: 2017 },
  { make: 'Jeep', model: 'Renegade', plate: 'DEM1A09', yearManufacture: 2021 },
  { make: 'Nissan', model: 'Kicks', plate: 'DEM1A10', yearManufacture: 2019 },
  { make: 'Volkswagen', model: 'Saveiro', plate: 'DEM1A11', yearManufacture: 2013 },
  { make: 'Fiat', model: 'Strada', plate: 'DEM1A12', yearManufacture: 2022 },
  { make: 'Chevrolet', model: 'S10', plate: 'DEM1A13', yearManufacture: 2018 },
  { make: 'Peugeot', model: '208', plate: 'DEM1A14', yearManufacture: 2016 },
  { make: 'Citroën', model: 'C3', plate: 'DEM1A15', yearManufacture: 2015 },
];

// `estimatedMinutes` é o tempo de catálogo: é contra ele que o relatório de
// mecânicos compara o cronômetro (E15)
const SERVICOS = [
  { name: 'Troca de óleo e filtro', priceCents: 16000, maintenanceKm: 10000, estimatedMinutes: 30 },
  { name: 'Alinhamento e balanceamento', priceCents: 12000, estimatedMinutes: 45 },
  { name: 'Troca de pastilhas de freio', priceCents: 18000, estimatedMinutes: 60 },
  { name: 'Troca de discos de freio', priceCents: 26000, estimatedMinutes: 90 },
  { name: 'Revisão de suspensão', priceCents: 24000, estimatedMinutes: 90 },
  { name: 'Troca de correia dentada', priceCents: 48000, estimatedMinutes: 240 },
  { name: 'Troca de embreagem', priceCents: 95000, estimatedMinutes: 360 },
  { name: 'Higienização do ar-condicionado', priceCents: 14000, estimatedMinutes: 60 },
  { name: 'Troca de bateria', priceCents: 9000, estimatedMinutes: 20 },
  { name: 'Diagnóstico eletrônico', priceCents: 15000, estimatedMinutes: 45 },
  { name: 'Troca de amortecedores', priceCents: 42000, estimatedMinutes: 180 },
  { name: 'Revisão completa', priceCents: 38000, maintenanceKm: 20000, estimatedMinutes: 120 },
];

const PECAS = [
  { name: 'Óleo 5W30 sintético (1 L)', sku: 'OL-5W30', salePriceCents: 5500, initialQuantity: 40, initialUnitCostCents: 3200, minQuantity: 12 },
  { name: 'Filtro de óleo', sku: 'FL-OLEO', salePriceCents: 4500, initialQuantity: 18, initialUnitCostCents: 2400, minQuantity: 6 },
  { name: 'Filtro de ar', sku: 'FL-AR', salePriceCents: 6500, initialQuantity: 14, initialUnitCostCents: 3600, minQuantity: 5 },
  { name: 'Pastilha de freio dianteira', sku: 'FR-PAST-D', salePriceCents: 22000, initialQuantity: 8, initialUnitCostCents: 12000, minQuantity: 4 },
  { name: 'Disco de freio ventilado', sku: 'FR-DISC', salePriceCents: 31000, initialQuantity: 4, initialUnitCostCents: 18000, minQuantity: 4 },
  { name: 'Correia dentada', sku: 'MT-CORR', salePriceCents: 19000, initialQuantity: 3, initialUnitCostCents: 9800, minQuantity: 2 },
  { name: 'Bateria 60 Ah', sku: 'EL-BAT60', salePriceCents: 42000, initialQuantity: 5, initialUnitCostCents: 27000, minQuantity: 2 },
  { name: 'Amortecedor dianteiro', sku: 'SU-AMOR-D', salePriceCents: 28000, initialQuantity: 2, initialUnitCostCents: 16000, minQuantity: 4 },
  { name: 'Vela de ignição', sku: 'MT-VELA', salePriceCents: 4800, initialQuantity: 24, initialUnitCostCents: 2600, minQuantity: 8 },
  { name: 'Fluido de freio DOT 4', sku: 'FR-FLUI', salePriceCents: 3900, initialQuantity: 10, initialUnitCostCents: 1900, minQuantity: 4 },
];

/** Fornecedores fictícios (DATABASE.md §8): telefone da faixa de exemplo, sem CNPJ de ninguém. */
const FORNECEDORES = [
  { name: 'Central Autopeças Demonstração', contactName: 'Roberto', categories: ['Freios', 'Suspensão'], leadTimeDays: 1, rating: 5 },
  { name: 'Distribuidora de Motores Exemplo', contactName: 'Sandra', categories: ['Motor', 'Filtros', 'Lubrificantes'], leadTimeDays: 2, rating: 4 },
  { name: 'Elétrica Automotiva Fictícia', contactName: 'Paulo', categories: ['Elétrica'], leadTimeDays: 3, rating: 4 },
  { name: 'Peças Rápidas de Teste', contactName: 'Mônica', categories: ['Freios', 'Filtros'], leadTimeDays: 0, rating: 3 },
  { name: 'Atacado de Suspensão Modelo', contactName: 'Jair', categories: ['Suspensão', 'Direção'], leadTimeDays: 5, rating: 3 },
];

/**
 * Listas de preço fictícias (E14): duas planilhas como as que chegam por
 * WhatsApp, para a pesquisa de peças ter o que comparar com o estoque. O
 * preço é inventado, mas a oficina inteira é de demonstração — e cada oferta
 * mostra de qual fornecedor veio.
 */
const LISTAS_DE_PRECO: Record<number, string> = {
  0: [
    'Código;Descrição;Marca;Preço;Unidade',
    'CA-PAST-D;Pastilha de freio dianteira;Fras-le;138,90;PC',
    'CA-PAST-T;Pastilha de freio traseira;Fras-le;121,50;PC',
    'CA-DISC;Disco de freio ventilado;Bosch;196,00;PC',
    'CA-FLUI;Fluido de freio DOT 4;Bosch;21,90;PC',
    'CA-AMOR;Amortecedor dianteiro;Cofap;172,00;PC',
  ].join('\n'),
  3: [
    'Código;Descrição;Marca;Preço;Unidade',
    'PR-PAST-D;Pastilha de freio dianteira;TRW;129,90;PC',
    'PR-FL-OLEO;Filtro de óleo;Tecfil;26,50;PC',
    'PR-FL-AR;Filtro de ar;Tecfil;38,90;PC',
    'PR-VELA;Vela de ignição;NGK;27,90;PC',
  ].join('\n'),
};

/** A peça de índice N compra do fornecedor de índice X (as sem entrada ficam sem preferido). */
const PREFERIDO_POR_PECA: Record<number, number> = { 0: 1, 1: 1, 2: 1, 3: 0, 4: 0, 5: 1, 6: 2, 7: 4, 9: 3 };

const EQUIPE = [
  { name: 'Bruno Tavares', role: 'ADMIN' as const },
  { name: 'Carla Menezes', role: 'MANAGER' as const },
  { name: 'Diego Rocha', role: 'MECHANIC' as const },
  { name: 'Elisa Campos', role: 'ATTENDANT' as const },
  { name: 'Fábio Nunes', role: 'FINANCE' as const },
];

/** O caminho de cada OS: o seed empurra a OS até o status desejado. */
type Roteiro =
  | 'OPEN'
  | 'DIAGNOSING'
  | 'AWAITING_QUOTE'
  | 'AWAITING_APPROVAL'
  | 'QUOTE_REJECTED'
  | 'APPROVED'
  | 'IN_PROGRESS'
  | 'WAITING_PARTS'
  | 'COMPLETED'
  | 'DELIVERED_PAID'
  | 'DELIVERED_PARTIAL'
  | 'CANCELED';

const ROTEIROS: Roteiro[] = [
  'DELIVERED_PAID', 'DELIVERED_PAID', 'DELIVERED_PAID', 'DELIVERED_PARTIAL', 'DELIVERED_PAID',
  'COMPLETED', 'COMPLETED', 'IN_PROGRESS', 'IN_PROGRESS', 'WAITING_PARTS',
  'APPROVED', 'AWAITING_APPROVAL', 'AWAITING_APPROVAL', 'AWAITING_APPROVAL', 'QUOTE_REJECTED',
  'AWAITING_QUOTE', 'DIAGNOSING', 'OPEN', 'OPEN', 'CANCELED',
];

const RECLAMACOES = [
  'Barulho ao frear', 'Revisão dos 20.000 km', 'Puxando para a direita', 'Luz do painel acesa',
  'Ar-condicionado não gela', 'Troca de óleo', 'Vibração acima de 80 km/h', 'Não pega de manhã',
  'Barulho na suspensão', 'Embreagem patinando',
];

/**
 * Ordem de apagamento: filhos antes dos pais. `work_orders` e `appointments` se
 * apontam, então a ligação é desfeita antes de qualquer DELETE.
 */
const NA_ORDEM = [
  // nasceram depois do reset (E21 a E39) e ninguém aponta para elas: sem
  // apagar, o delete da oficina batia na chave estrangeira e o reset morria
  'automation_runs', 'automation_settings', 'catalog_vehicle_requests', 'commission_payouts',
  'conversations', 'message_templates', 'messaging_channels', 'tutorial_views',
  'quote_approvals', 'quote_attachments', 'quote_items', 'quotes',
  // financeiro (E13): a baixa aponta para o lançamento, o pagamento também
  // cobrança online (E19): ela aponta para o pagamento, então sai antes dele
  'payment_webhook_events', 'charges',
  'financial_settlements', 'payments', 'financial_entries', 'work_order_item_timers',
  // pós-venda e CRM (E16)
  'follow_ups', 'reviews', 'leads',
  // cotação (E11) e compras (E12): as escolhas apontam para o item da OS e
  // para a peça, então saem antes de ambos
  // o histórico de preço aponta para a compra e para a cotação que o geraram
  'part_price_history',
  'purchase_return_items', 'purchase_returns', 'purchase_receipt_items', 'purchase_receipts',
  // o movimento aponta para a compra que o gerou (e o recebimento aponta para
  // o movimento): entra depois dos recebimentos e antes dos pedidos
  'inventory_movements',
  // o item do pedido aponta para a escolha da cotação: ele sai ANTES dela
  'purchase_order_items', 'supplier_quote_awards', 'purchase_orders',
  'supplier_quote_response_items', 'supplier_quote_responses', 'supplier_quote_invites',
  'supplier_quote_request_items', 'supplier_quote_requests',
  // nota fiscal (E18): o item aponta para a nota e para o item da OS
  'invoice_items', 'invoices',
  // o anexo (foto, assinatura da entrega) aponta para a vistoria: sai antes dela.
  // Na ordem antiga o reset só quebrava depois de alguém entregar um carro com
  // assinatura na demo — foi o que o tutorial da entrega fez
  'work_order_events', 'attachments', 'vehicle_inspections',
  'work_order_items', 'appointments', 'work_orders',
  // a peça aponta para o fornecedor preferido: fornecedor sai depois dela
  // pesquisa de peças (E14): a oferta aponta para a peça e para o fornecedor
  'part_offers', 'part_search_queries', 'supplier_price_list_items',
  // pacotes de serviço (E27) apontam para a peça e para o serviço
  'service_package_items', 'service_packages',
  'part_applications', 'parts', 'suppliers', 'part_categories', 'services', 'financial_categories',
  'odometer_readings', 'vehicles', 'customers',
  'messages', 'notifications', 'activity_logs',
  'organization_fiscal_settings',
  // assinatura do SaaS (E20): o histórico de pagamento sai antes da assinatura
  'subscription_payments', 'lifecycle_emails',
  'organization_counters', 'usage_counters', 'subscriptions', 'invitations', 'memberships',
];

/**
 * Apaga a oficina de demonstração inteira. Conta demo é feita para mexerem
 * nela, então precisa de um jeito de voltar ao começo. Roda como DONA das
 * tabelas porque a auditoria é append-only para a aplicação — de propósito.
 */
async function reset(): Promise<void> {
  const url = process.env.DATABASE_OWNER_URL;
  if (!url) throw new Error('Falta DATABASE_OWNER_URL no .env');
  const { db, pool } = createDatabase(url, { max: 1 });
  try {
    // `users` é global, sem RLS: é por aqui que se acha a oficina de novo
    const { rows: usuarios } = await db.execute<{ id: string }>(
      sql`select id from users where email like ${DA_DEMO}`,
    );
    if (!usuarios.length) {
      console.log('Não havia oficina de demonstração.');
      return;
    }
    // RLS é FORÇADO, então nem a dona das tabelas enxerga linha sem contexto:
    // a oficina sai do vínculo do próprio usuário (policy own_memberships)
    const oficinas = new Set<string>();
    for (const usuario of usuarios) {
      const { rows } = await withUser(db, usuario.id, (tx) =>
        tx.execute<{ organization_id: string }>(sql`select organization_id from memberships`),
      );
      for (const linha of rows) oficinas.add(linha.organization_id);
    }

    // a sessão aponta para a oficina ativa: sai antes dela
    await db.execute(sql`delete from sessions where user_id in (select id from users where email like ${DA_DEMO})`);
    await db.execute(
      sql`delete from password_reset_tokens where user_id in (select id from users where email like ${DA_DEMO})`,
    );
    // nasceu depois do reset (E29) e ficou de fora: sem apagar, o delete dos
    // usuários bate na chave estrangeira e o reset morre pela metade
    await db.execute(
      sql`delete from email_verification_tokens where user_id in (select id from users where email like ${DA_DEMO})`,
    );

    for (const organizationId of oficinas) {
      await withTenant(db, { organizationId }, async (tx) => {
        await tx.execute(sql`update work_orders set appointment_id = null`);
        await tx.execute(sql`update appointments set work_order_id = null`);
        /**
         * A lista à mão envelhece: cada etapa nova cria tabela, e o reset da
         * demo de produção (cron de segunda) morreu calado depois da E49/E50
         * por sete tabelas que ninguém lembrou de pôr aqui. Agora toda tabela
         * com `organization_id` entra; a lista só dá a ORDEM conhecida, e o
         * que faltar nela vai na frente, com nova tentativa enquanto houver
         * progresso (cada uma num savepoint, para o erro de chave não matar
         * a transação inteira).
         */
        const { rows } = await tx.execute<{ table_name: string }>(sql`
          select table_name from information_schema.columns
          where table_schema = 'public' and column_name = 'organization_id' and table_name <> 'organizations'
        `);
        const daOficina = new Set(rows.map((r) => r.table_name));
        const novas = [...daOficina].filter((t) => !NA_ORDEM.includes(t)).sort();
        let faltam = [...novas, ...NA_ORDEM.filter((t) => daOficina.has(t))];
        while (faltam.length) {
          const sobraram: string[] = [];
          for (const tabela of faltam) {
            try {
              await tx.transaction((sp) => sp.execute(sql`delete from ${sql.identifier(tabela)}`));
            } catch {
              sobraram.push(tabela);
            }
          }
          if (sobraram.length === faltam.length) {
            throw new Error(`Reset da demo travou nas tabelas: ${sobraram.join(', ')}`);
          }
          faltam = sobraram;
        }
        await tx.execute(sql`delete from organizations where id = ${organizationId}`);
      });
    }
    await db.execute(sql`delete from users where email like ${DA_DEMO}`);
    console.log(`Oficina de demonstração apagada (${oficinas.size}).`);
  } finally {
    await pool.end();
  }
}

async function main(): Promise<void> {
  // em produção só com domínio e senha próprios: o padrão daqui é público, e
  // o domínio de desenvolvimento poderia um dia ser de alguém
  if (
    process.env.NODE_ENV === 'production' &&
    (!process.env.DEMO_SENHA || !process.env.DEMO_DOMINIO || DEMO_DOMINIO === 'oficinaos.dev')
  ) {
    throw new Error('Em produção o seed de demonstração exige DEMO_DOMINIO e DEMO_SENHA próprios.');
  }
  if (process.argv.includes('--reset')) {
    await reset();
    if (!process.argv.includes('--seed')) return;
  }
  const env = readEnv(process.env);
  const { db, pool } = createDatabase(env.DATABASE_URL, { max: 4 });
  const app = await buildApp({
    env,
    db,
    email: createEmailProvider(env),
    storage: createStorageProvider(env),
  });
  await app.ready();

  let ip = 0;
  const chamar = async (
    method: 'GET' | 'POST' | 'PATCH' | 'PUT',
    url: string,
    payload?: unknown,
    token?: string,
  ) => {
    ip += 1;
    const res = await app.inject({
      method,
      url: `/api/v1${url}`,
      payload: payload as never,
      // rotas com cookie de sessão exigem Origin da lista do CORS
      headers: { origin: env.APP_URL, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      // o limite por IP é por endereço: o seed dispara centenas de chamadas
      remoteAddress: `10.90.${Math.floor(ip / 250)}.${ip % 250}`,
    });
    if (res.statusCode >= 400) {
      throw new Error(`${method} ${url} → ${res.statusCode}: ${res.body}`);
    }
    return res.json() as never;
  };

  // 1. a oficina e o dono
  const cadastro = await chamar('POST', '/auth/signup', {
    name: 'Ana Souza',
    email: DEMO_EMAIL,
    password: DEMO_PASSWORD,
    organizationName: ORG,
    whatsapp: telefoneFicticio(1),
  }).catch((erro: Error) => {
    if (erro.message.includes('EMAIL_ALREADY_REGISTERED')) return null;
    throw erro;
  });
  if (!cadastro) {
    console.log(`A oficina de demonstração já existe (${DEMO_EMAIL}). Nada a fazer.`);
    await app.close();
    await pool.end();
    return;
  }
  const { accessToken: dono, me } = cadastro as {
    accessToken: string;
    me: { user: { id: string }; organization: { id: string } };
  };
  const organizationId = me.organization.id;

  await chamar(
    'PATCH',
    '/organization',
    {
      document: CNPJ_FICTICIO,
      legalName: `${ORG} LTDA`,
      phone: telefoneFicticio(1),
      whatsapp: telefoneFicticio(1),
      address: { zip: '01310-100', street: 'Avenida Paulista', number: '1000', district: 'Bela Vista', city: 'São Paulo', state: 'SP', complement: '' },
      businessHours: {
        mon: [['08:00', '12:00'], ['13:00', '18:00']],
        tue: [['08:00', '12:00'], ['13:00', '18:00']],
        wed: [['08:00', '12:00'], ['13:00', '18:00']],
        thu: [['08:00', '12:00'], ['13:00', '18:00']],
        fri: [['08:00', '12:00'], ['13:00', '18:00']],
        sat: [['08:00', '12:00']],
      },
    },
    dono,
  );

  /**
   * As configurações ficam em OUTRO endpoint, e o seed nunca as tocava — por
   * isso o convite de avaliação (E16) morria com 422 no fim da execução: sem
   * link do Google não há para onde mandar o cliente. Fica aqui em cima porque
   * é pré-requisito do que vem depois, não enfeite.
   */
  await chamar(
    'PATCH',
    '/organization/settings',
    { googleReviewUrl: 'https://g.page/r/oficina-de-demonstracao/review' },
    dono,
  );

  // 2. a equipe: um por papel, todos com a mesma senha da conta demo
  const equipe: { userId: string; role: string; token: string }[] = [];
  for (const [indice, pessoa] of EQUIPE.entries()) {
    const email = `${pessoa.role.toLowerCase()}@${DEMO_DOMINIO}`;
    const convite = (await chamar('POST', '/members/invitations', { email, role: pessoa.role }, dono)) as {
      inviteUrl: string;
    };
    const token = convite.inviteUrl.slice(convite.inviteUrl.lastIndexOf('/') + 1);
    const aceite = (await chamar('POST', '/auth/accept-invite', {
      token,
      name: pessoa.name,
      password: DEMO_PASSWORD,
    })) as { accessToken: string; me: { user: { id: string } } };
    equipe.push({ userId: aceite.me.user.id, role: pessoa.role, token: aceite.accessToken });
    // cor na agenda, para as colunas não saírem todas cinzas
    const membros = (await chamar('GET', '/members', undefined, dono)) as {
      data: { id: string; userId: string }[];
    };
    const membro = membros.data.find((m) => m.userId === aceite.me.user.id);
    const cores = ['#2563eb', '#16a34a', '#ea580c', '#9333ea', '#0891b2'];
    if (membro) await chamar('PATCH', `/members/${membro.id}`, { calendarColor: cores[indice] }, dono);
  }
  const mecanicos = equipe.filter((p) => p.role === 'MECHANIC' || p.role === 'ADMIN');

  // 3. catálogo
  const servicos: string[] = [];
  for (const servico of SERVICOS) {
    const criado = (await chamar('POST', '/services', servico, dono)) as { id: string };
    servicos.push(criado.id);
  }
  const fornecedores: string[] = [];
  for (const [indice, fornecedor] of FORNECEDORES.entries()) {
    const criado = (await chamar(
      'POST',
      '/suppliers',
      { ...fornecedor, whatsapp: telefoneFicticio(indice + 40) },
      dono,
    )) as { id: string };
    fornecedores.push(criado.id);
    const lista = LISTAS_DE_PRECO[indice];
    if (lista) await chamar('POST', `/suppliers/${criado.id}/price-list`, { csv: lista }, dono);
  }

  const pecas: string[] = [];
  for (const [indice, peca] of PECAS.entries()) {
    const preferido = PREFERIDO_POR_PECA[indice];
    const criada = (await chamar(
      'POST',
      '/parts',
      { ...peca, preferredSupplierId: preferido === undefined ? null : fornecedores[preferido] },
      dono,
    )) as { id: string };
    pecas.push(criada.id);
  }

  // 4. clientes e veículos
  const clientes: string[] = [];
  for (const [indice, nome] of CLIENTES.entries()) {
    const criado = (await chamar(
      'POST',
      '/customers',
      {
        name: nome,
        document: cpfFicticio(indice + 1),
        whatsapp: telefoneFicticio(indice + 10),
        email: `cliente${indice + 1}@exemplo.invalido`,
        // endereço completo porque a NFS-e exige o do tomador (E18); as ruas
        // são as mesmas da oficina, que é fictícia e declarada como tal
        address: {
          zip: '01310-100',
          street: 'Avenida Paulista',
          number: String(100 + indice * 7),
          complement: '',
          district: 'Bela Vista',
          city: 'São Paulo',
          state: 'SP',
        },
      },
      dono,
    )) as { id: string };
    clientes.push(criado.id);
  }

  const veiculos: { id: string; customerId: string }[] = [];
  for (const [indice, veiculo] of VEICULOS.entries()) {
    const customerId = clientes[indice % clientes.length]!;
    const criado = (await chamar(
      'POST',
      '/vehicles',
      { ...veiculo, customerId, odometerKm: 30000 + indice * 7000 },
      dono,
    )) as { id: string };
    veiculos.push({ id: criado.id, customerId });
  }

  // 5. as ordens de serviço, cada uma empurrada até o status do roteiro
  const criadas: { id: string; number: number; roteiro: Roteiro }[] = [];
  for (const [indice, roteiro] of ROTEIROS.entries()) {
    const veiculo = veiculos[indice % veiculos.length]!;
    const mecanico = mecanicos[indice % mecanicos.length]!;
    const ordem = (await chamar(
      'POST',
      '/work-orders',
      {
        customerId: veiculo.customerId,
        vehicleId: veiculo.id,
        complaint: RECLAMACOES[indice % RECLAMACOES.length],
        // acima da km do cadastro do carro e crescendo a cada OS dele: a trava
        // de km menor (E55) recusava 36.000 num Onix cadastrado com 37.000, e o
        // reset de segunda morria aqui desde 30/11. A km "de verdade" de cada OS
        // é recalculada no fim do seed (`update work_orders ... odometer_km`).
        odometerKm: 30000 + (indice % veiculos.length) * 7000 + 500 + indice * 200,
        mechanicUserId: mecanico.userId,
        items: [
          { type: 'SERVICE', serviceId: servicos[indice % servicos.length] },
          { type: 'PART', partId: pecas[indice % pecas.length], quantity: indice % 3 === 0 ? 2 : 1 },
          ...(indice % 4 === 0
            ? [{ type: 'SERVICE', serviceId: servicos[(indice + 5) % servicos.length], isOptional: true }]
            : []),
        ],
      },
      dono,
    )) as { id: string; number: number };
    criadas.push({ ...ordem, roteiro });

    const acao = (caminho: string, corpo?: unknown) =>
      chamar('POST', `/work-orders/${ordem.id}/${caminho}`, corpo ?? {}, dono);

    if (roteiro === 'OPEN') continue;
    if (roteiro === 'CANCELED') {
      await acao('cancel', { reason: 'Cliente desistiu do serviço' });
      continue;
    }
    await acao('start-diagnosis');
    if (roteiro === 'DIAGNOSING') continue;
    await acao('finish-diagnosis');
    if (roteiro === 'AWAITING_QUOTE') continue;

    const orcamento = (await chamar('POST', `/work-orders/${ordem.id}/quotes`, {}, dono)) as {
      id: string;
      items: { id: string; isOptional: boolean }[];
    };
    if (roteiro === 'AWAITING_APPROVAL') continue;
    if (roteiro === 'QUOTE_REJECTED') {
      await chamar(
        'POST',
        `/quotes/${orcamento.id}/manual-decision`,
        { decision: 'REJECTED', channel: 'PHONE', rejectionReason: 'Vai fazer em outro lugar' },
        dono,
      );
      continue;
    }
    // quando há item recomendado, o cliente aprova só o necessário: é o caso
    // que faz "taxa em valor" ser diferente de "taxa em quantidade"
    const recomendados = orcamento.items.filter((item) => item.isOptional);
    await chamar(
      'POST',
      `/quotes/${orcamento.id}/manual-decision`,
      recomendados.length
        ? {
            decision: 'PARTIALLY_APPROVED',
            channel: 'WHATSAPP',
            approvedItemIds: orcamento.items.filter((item) => !item.isOptional).map((item) => item.id),
          }
        : { decision: 'APPROVED', channel: indice % 2 ? 'PHONE' : 'IN_PERSON' },
      dono,
    );
    if (roteiro === 'APPROVED') continue;
    await acao('start');
    if (roteiro === 'IN_PROGRESS') continue;
    if (roteiro === 'WAITING_PARTS') {
      await acao('wait-parts');
      continue;
    }
    await acao('complete');
    if (roteiro === 'COMPLETED') continue;

    const ficha = (await chamar('GET', `/work-orders/${ordem.number}`, undefined, dono)) as {
      totals: { approvedTotalCents: number; totalCents: number };
    };
    const devido = ficha.totals.approvedTotalCents || ficha.totals.totalCents;
    const valor = roteiro === 'DELIVERED_PAID' ? devido : Math.round(devido / 2);
    if (valor > 0) {
      await chamar(
        'POST',
        `/work-orders/${ordem.id}/payments`,
        { method: indice % 3 === 0 ? 'PIX' : indice % 3 === 1 ? 'CREDIT_CARD' : 'CASH', amountCents: valor },
        dono,
      );
    }
    await acao('deliver');
  }

  // 6. agenda: alguns compromissos de hoje e dos próximos dias
  const agora = new Date();
  const emDias = (dias: number, hora: number) => {
    const data = new Date(agora);
    data.setDate(data.getDate() + dias);
    data.setHours(hora, 0, 0, 0);
    return data;
  };
  for (let indice = 0; indice < 10; indice += 1) {
    const veiculo = veiculos[(indice + 3) % veiculos.length]!;
    const inicio = emDias(Math.floor(indice / 3), 8 + (indice % 3) * 2);
    const agendamento = (await chamar(
      'POST',
      '/appointments',
      {
        customerId: veiculo.customerId,
        vehicleId: veiculo.id,
        mechanicUserId: mecanicos[indice % mecanicos.length]!.userId,
        title: SERVICOS[indice % SERVICOS.length]!.name,
        startsAt: inicio.toISOString(),
        endsAt: new Date(inicio.getTime() + 90 * 60_000).toISOString(),
        force: true,
      },
      dono,
    )) as { id: string };
    // parte confirmada, parte não: o painel de atenção precisa ter o que mostrar
    if (indice % 3 === 0) await chamar('POST', `/appointments/${agendamento.id}/confirm`, {}, dono);
  }

  /** Um dia deste mês, como "AAAA-MM-DD" (nunca depois do 28, por fevereiro). */
  const diaDoMes = (dia: number) => {
    const data = new Date();
    data.setDate(Math.min(dia, 28));
    return data.toISOString().slice(0, 10);
  };

  /**
   * 6.1 despesas do mês (E13). As contas a RECEBER a própria API criou ao
   * finalizar cada OS; a oficina também paga aluguel, luz e salário, e sem
   * isso o fluxo de caixa teria só uma ponta.
   */
  const categorias = (await chamar('GET', '/finance/categories?direction=PAYABLE', undefined, dono)) as {
    data: { id: string; systemKey: string | null }[];
  };
  const categoriaPor = (chave: string) => categorias.data.find((c) => c.systemKey === chave)!.id;
  const DESPESAS = [
    // os valores acompanham o tamanho da oficina fictícia (ela fatura ~R$ 4 mil
    // no mês): despesa de oficina grande num movimento pequeno faria a demo
    // abrir com prejuízo de −266% e não ensinaria nada
    { chave: 'RENT', descricao: 'Aluguel do galpão', valor: 120000, dia: 5, paga: true },
    { chave: 'UTILITIES', descricao: 'Energia elétrica', valor: 38400, dia: 10, paga: true },
    { chave: 'UTILITIES', descricao: 'Internet e telefone', valor: 14900, dia: 12, paga: true },
    { chave: 'PAYROLL', descricao: 'Salários da equipe', valor: 120000, dia: 5, paga: true },
    { chave: 'TAXES', descricao: 'Guia do Simples Nacional (DAS)', valor: 32000, dia: 20, paga: false },
    { chave: 'FEES', descricao: 'Taxa do alvará da prefeitura', valor: 9500, dia: 10, paga: true },
    { chave: 'TOOLS', descricao: 'Manutenção do elevador', valor: 28000, dia: 25, paga: false },
    { chave: 'PARTS', descricao: 'Óleo e filtros — Distribuidora Paulista', valor: 84000, dia: 15, paga: false },
  ];
  for (const despesa of DESPESAS) {
    const criada = (await chamar(
      'POST',
      '/finance/entries',
      {
        direction: 'PAYABLE',
        categoryId: categoriaPor(despesa.chave),
        description: despesa.descricao,
        amountCents: despesa.valor,
        dueDate: diaDoMes(despesa.dia),
      },
      dono,
    )) as { data: { id: string }[] };
    if (despesa.paga) {
      await chamar(
        'POST',
        `/finance/entries/${criada.data[0]!.id}/settlements`,
        { clientRequestId: uuidv7(), amountCents: despesa.valor, method: 'BANK_TRANSFER' },
        dono,
      );
    }
  }

  /**
   * 6.1.1 uma cotação respondida (E11) que vira compra recebida (E12).
   *
   * Sem isso, três telas abrem vazias na demonstração: o quadro de cotação, a
   * lista de pedidos e o provider "cotações respondidas" da pesquisa de peças.
   * O caminho é o de verdade — pedido de preço por link, dois fornecedores
   * respondendo pela página pública, escolha, pedido e recebimento.
   */
  const paraCotar = criadas.find((ordem) => ordem.roteiro === 'AWAITING_APPROVAL');
  if (paraCotar) {
    const ficha = (await chamar('GET', `/work-orders/${paraCotar.number}`, undefined, dono)) as {
      items: { id: string; type: string; description: string }[];
    };
    const pecaDaOs = ficha.items.find((item) => item.type === 'PART');
    if (pecaDaOs) {
      const cotacao = (await chamar(
        'POST',
        '/supplier-quotes',
        {
          workOrderId: paraCotar.id,
          workOrderItemIds: [pecaDaOs.id],
          supplierIds: [fornecedores[0], fornecedores[3]],
          message: 'Preciso para amanhã, se possível.',
        },
        dono,
      )) as { quote: { id: string }; links: { supplierId: string; link: string }[] };

      // cada fornecedor responde no próprio link, com preço e prazo diferentes
      const precos = [13_900, 12_490];
      const prazos = [1, 3];
      for (const [indice, elo] of cotacao.links.entries()) {
        const token = elo.link.slice(elo.link.lastIndexOf('/') + 1);
        const publica = (await chamar('GET', `/public/supplier-quotes/${token}`)) as {
          contentHash: string;
          items: { id: string }[];
        };
        await chamar('POST', `/public/supplier-quotes/${token}/responses`, {
          contentHash: publica.contentHash,
          responderName: indice === 0 ? 'Roberto' : 'Mônica',
          shippingCents: indice === 0 ? 0 : 2_500,
          items: publica.items.map((item) => ({
            requestItemId: item.id,
            availability: 'AVAILABLE',
            unitPriceCents: precos[indice],
            brand: indice === 0 ? 'Fras-le' : 'TRW',
            leadTimeDays: prazos[indice],
          })),
        });
      }

      // a oficina escolhe a mais barata e gera o pedido
      // o quadro já diz qual é a mais barata de cada peça
      const quadro = (await chamar('GET', `/supplier-quotes/${cotacao.quote.id}`, undefined, dono)) as {
        items: { id: string; cheapestResponseItemId: string | null }[];
      };
      const linha = quadro.items[0]!;
      const melhor = linha.cheapestResponseItemId;
      if (melhor) {
        await chamar(
          'POST',
          `/supplier-quotes/${cotacao.quote.id}/award`,
          { awards: [{ requestItemId: linha.id, responseItemId: melhor }] },
          dono,
        );
        const pedidos = (await chamar(
          'POST',
          '/purchase-orders/from-quote',
          { supplierQuoteRequestId: cotacao.quote.id },
          dono,
        )) as { orders: { id: string; version: number; items: { id: string; quantity: number; unitCostCents: number }[] }[] };

        for (const pedido of pedidos.orders) {
          await chamar('POST', `/purchase-orders/${pedido.id}/order`, { version: pedido.version }, dono);
          await chamar(
            'POST',
            `/purchase-orders/${pedido.id}/receipts`,
            {
              clientRequestId: uuidv7(),
              invoiceNumber: '4512',
              shippingCents: 2_500,
              payableDueDate: diaDoMes(28),
              items: pedido.items.map((item) => ({
                purchaseOrderItemId: item.id,
                quantity: item.quantity,
                unitCostCents: item.unitCostCents,
              })),
            },
            dono,
          );
        }
      }
    }
  }

  /**
   * 6.2 pós-venda, avaliações e funil (E16). As avaliações passam pelo caminho
   * de verdade: a oficina pede o link e o "cliente" responde pela página
   * pública. A fila de pós-venda não é semeada — ela se monta sozinha quando a
   * tela abre, a partir das OS entregues.
   */
  /**
   * A avaliação deixou de ser interna (E23): o convite leva para o Google, e
   * não existe mais rota pública para gravar nota aqui dentro. O seed continua
   * DISPARANDO os convites — é isso que a tela de pós-venda mostra — mas não
   * tem mais nota para semear, porque a nota mora no Google.
   */
  const entregues = criadas.filter((ordem) => ordem.roteiro.startsWith('DELIVERED'));
  for (const ordem of entregues) {
    await chamar('POST', `/work-orders/${ordem.id}/review-invite`, {}, dono);
  }

  /**
   * Nota fiscal (E18). O emissor da demonstração é o SIMULADOR: nenhuma nota
   * de verdade é emitida, e a tela carimba "simulação" em tudo. Sem isto a
   * tela de notas abriria vazia na conta demo.
   */
  await chamar(
    'PUT',
    '/fiscal-settings',
    {
      municipalRegistration: '1234567',
      taxRegime: 'SIMPLES_NACIONAL',
      cnae: '4520-0/01',
      serviceListItem: '14.01',
      issRateBps: 500,
      rpsSeries: '1',
      additionalInformation: 'Garantia de 90 dias para serviços, conforme o CDC.',
    },
    dono,
  );
  for (const ordem of entregues.slice(0, 3)) {
    await chamar('POST', `/work-orders/${ordem.id}/invoices`, { clientRequestId: uuidv7() }, dono);
  }

  /**
   * Uma cobrança em aberto (E19). O gateway é o SIMULADOR: nada é cobrado de
   * ninguém, e a tela diz isso. Sem ela o cartão "Cobrança online" não
   * apareceria em OS nenhuma da demonstração.
   */
  const paraCobrar = criadas.find((ordem) => ordem.roteiro.startsWith('COMPLETED'));
  if (paraCobrar) {
    const resumo = (await chamar('GET', `/work-orders/${paraCobrar.id}/charges`, undefined, dono)) as {
      availableCents: number;
      enabled: boolean;
    };
    // desligada (o padrão em produção): a API recusaria, e o cartão nem aparece
    if (resumo.enabled && resumo.availableCents > 0) {
      await chamar(
        'POST',
        `/work-orders/${paraCobrar.id}/charges`,
        { clientRequestId: uuidv7(), method: 'PIX', amountCents: resumo.availableCents },
        dono,
      );
    }
  }

  const LEADS = [
    { name: 'Rafael Moura', phone: '(11) 90000-0101', source: 'WHATSAPP', vehicleDesc: 'Honda Fit 2015', need: 'Barulho na suspensão dianteira', estimatedValueCents: 98000, stage: 'NEW' },
    { name: 'Tatiane Alves', phone: '(11) 90000-0102', source: 'REFERRAL', vehicleDesc: 'Hyundai HB20 2019', need: 'Revisão dos 60 mil km', estimatedValueCents: 145000, stage: 'CONTACTED' },
    { name: 'Wagner Pinto', phone: '(11) 90000-0103', source: 'PHONE', vehicleDesc: 'Fiat Toro 2021', need: 'Troca de embreagem', estimatedValueCents: 310000, stage: 'QUOTED' },
    { name: 'Simone Braga', phone: '(11) 90000-0104', source: 'WALK_IN', vehicleDesc: 'Renault Kwid 2020', need: 'Ar-condicionado não gela', estimatedValueCents: 76000, stage: 'WAITING' },
    { name: 'Otávio Ramos', phone: '(11) 90000-0105', source: 'SOCIAL', vehicleDesc: 'VW Saveiro 2016', need: 'Alinhamento e pneus', estimatedValueCents: 52000, stage: 'LOST', lostReason: 'Achou mais barato na concorrência' },
  ] as const;
  for (const lead of LEADS) {
    const { stage, lostReason, ...dados } = lead as { stage: string; lostReason?: string } & Record<string, unknown>;
    const criado = (await chamar('POST', '/leads', dados, dono)) as { id: string };
    if (stage !== 'NEW') {
      await chamar('POST', `/leads/${criado.id}/stage`, { stage, lostReason: lostReason ?? '' }, dono);
    }
  }

  /**
   * 7. espalhar as datas pelos últimos 30 dias. O resto do seed passa pela API,
   * mas "quando aconteceu" a API sempre grava como agora — e um painel com tudo
   * no mesmo dia não mostra nada. O deslocamento é determinístico pelo número da
   * OS, então o histórico fica igual a cada execução.
   */
  // como DONA das tabelas: a prova de aprovação é append-only para a aplicação
  // (E6), e é assim que tem de continuar — o seed é a exceção, não a regra
  const ownerUrl = process.env.DATABASE_OWNER_URL;
  if (!ownerUrl) throw new Error('Falta DATABASE_OWNER_URL no .env');
  const dona = createDatabase(ownerUrl, { max: 1 });
  await withTenant(dona.db, { organizationId, userId: me.user.id }, async (tx) => {
    // o deslocamento cabe no mês corrente: espalhado o bastante para o gráfico
    // ter forma, e sem jogar metade do movimento para o mês passado — foi o que
    // fez a única recusa cair fora da conta e a taxa de aprovação virar 100%
    const DIAS = sql`make_interval(days => (number * 37) % greatest(extract(day from now())::int, 1))`;
    await tx.execute(sql`
      update work_orders set
        opened_at    = opened_at    - ${DIAS} - interval '1 day',
        approved_at  = approved_at  - ${DIAS},
        started_at   = started_at   - ${DIAS},
        completed_at = completed_at - ${DIAS},
        delivered_at = delivered_at - ${DIAS},
        created_at   = created_at   - ${DIAS} - interval '1 day'
      where organization_id = ${organizationId}
    `);
    await tx.execute(sql`
      update quotes set sent_at = sent_at - make_interval(days => (number * 37) % greatest(extract(day from now())::int, 1))
      where organization_id = ${organizationId}
    `);
    await tx.execute(sql`
      update quote_approvals a set created_at = q.sent_at + interval '6 hours'
      from quotes q
      where q.id = a.quote_id and a.organization_id = ${organizationId}
    `);
    await tx.execute(sql`
      update payments p set paid_at = w.delivered_at, created_at = w.delivered_at
      from work_orders w
      where w.id = p.work_order_id and p.organization_id = ${organizationId} and w.delivered_at is not null
    `);
    // a baixa da despesa acontece no dia do vencimento, e não no dia em que o
    // seed rodou: senão o fluxo de caixa mostra tudo numa coluna só
    await tx.execute(sql`
      update financial_settlements s set paid_at = e.due_date::timestamptz + interval '10 hours',
                                         created_at = e.due_date::timestamptz + interval '10 hours'
      from financial_entries e
      where e.id = s.entry_id and s.organization_id = ${organizationId}
    `);
    // e a conta a receber vence no dia em que a OS foi finalizada
    await tx.execute(sql`
      update financial_entries e set due_date = (w.completed_at at time zone 'America/Sao_Paulo')::date,
                                     created_at = w.completed_at
      from work_orders w
      where w.id = e.work_order_id and e.organization_id = ${organizationId} and w.completed_at is not null
    `);
    /**
     * Cronômetro (E15): as OS já executadas ganham o tempo real dos serviços,
     * perto do estimado do catálogo (umas mais rápidas, outras mais lentas).
     * Pela API isso exigiria esperar minutos de relógio; aqui a volta já nasce
     * fechada, na data em que o serviço foi feito.
     */
    await tx.execute(sql`
      insert into work_order_item_timers
        (id, organization_id, work_order_item_id, work_order_id, mechanic_user_id, started_at, stopped_at, minutes, created_at)
      select gen_random_uuid(), i.organization_id, i.id, w.id,
             coalesce(i.mechanic_user_id, w.mechanic_user_id),
             w.started_at,
             w.started_at + make_interval(mins => minutos.valor),
             minutos.valor,
             w.started_at
      from work_order_items i
      join work_orders w on w.organization_id = i.organization_id and w.id = i.work_order_id
      cross join lateral (
        select greatest(15, round(coalesce(i.estimated_minutes, 60) * (0.7 + ((w.number * 7) % 8) / 10.0))::int) as valor
      ) minutos
      where i.organization_id = ${organizationId}
        and i.type = 'SERVICE'
        and i.approval_status <> 'REJECTED'
        and w.started_at is not null
        and w.completed_at is not null
        and coalesce(i.mechanic_user_id, w.mechanic_user_id) is not null
    `);
    // clientes novos ao longo do mês, para o gráfico ter o que mostrar
    // dentro do mês corrente, como as OS: jogar para trás 1 a 26 dias mandava
    // todo mundo para o mês passado no começo do mês, e o painel dizia 0
    await tx.execute(sql`
      update customers
      set created_at = created_at - make_interval(days => abs(hashtext(id::text)) % greatest(extract(day from now())::int, 1))
      where organization_id = ${organizationId}
    `);
    /**
     * Quilometragem coerente com o carro e com a data: cada OS fica um pouco
     * abaixo da km atual do carro, e mais abaixo quanto mais antiga. Antes ela
     * saía do índice da OS, e o histórico do carro mostrava uma visita antiga
     * com 106 mil km num Gol que hoje tem 30 mil.
     */
    await tx.execute(sql`
      update work_orders w
      set odometer_km = v.odometer_km - 350 - (extract(epoch from (now() - w.opened_at)) / 86400)::int * 55 - (w.number % 9) * 130
      from vehicles v
      where v.organization_id = w.organization_id and v.id = w.vehicle_id
        and w.organization_id = ${organizationId} and w.odometer_km is not null
    `);
    await tx.execute(sql`
      update vehicle_inspections i set odometer_km = w.odometer_km
      from work_orders w
      where w.organization_id = i.organization_id and w.id = i.work_order_id
        and i.organization_id = ${organizationId} and i.odometer_km is not null
    `);
    await tx.execute(sql`
      update odometer_readings r set km = w.odometer_km, recorded_at = w.opened_at
      from work_orders w
      where w.organization_id = r.organization_id and w.id = r.work_order_id
        and r.organization_id = ${organizationId}
    `);
  });

  // a conta demo é de mentira e nunca recebe e-mail: sem isto, toda tela da
  // demonstração (e todo tutorial gravado nela) abre com o aviso de confirmar
  await dona.db.execute(sql`update users set email_verified_at = now() where email like ${DA_DEMO}`);
  await dona.pool.end();

  const resumo = (await chamar('GET', '/dashboard/summary?period=month', undefined, dono)) as {
    billedCents: number;
    completedOrders: number;
  };

  console.log('');
  console.log(`Oficina de demonstração criada: ${ORG}`);
  console.log(`  entrar com: ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
  console.log(`  a equipe usa a mesma senha: admin@ / manager@ / mechanic@ / attendant@ / finance@${DEMO_DOMINIO}`);
  console.log(`  ${criadas.length} ordens de serviço, ${clientes.length} clientes, ${veiculos.length} veículos, ${fornecedores.length} fornecedores`);
  console.log(`  faturado no mês: ${formatBRL(resumo.billedCents)} em ${resumo.completedOrders} OS`);
  console.log('');

  await app.close();
  await pool.end();
}

await main();
