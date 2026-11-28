import { can, PLAN_FEATURE_MATRIX, type Permission, type PlanFeature } from '@oficinaos/shared';
import {
  Building2,
  ChevronDown,
  CalendarDays,
  Car,
  ClipboardList,
  FileText,
  GraduationCap,
  House,
  Landmark,
  Menu,
  MessageSquare,
  Network,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  PhoneCall,
  ReceiptText,
  Search,
  Settings,
  ShoppingBag,
  Sparkles,
  Target,
  UserPlus,
  Users,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useMatches } from 'react-router';
import { Brand } from '../../components/brand';
import { NotificationsBell } from '../../features/notifications/NotificationsBell';
import { AssistantButton } from '../../features/assistant/AssistantButton';
import { ReportsDialog } from '../../features/reports/ReportsDialog';
import { Button } from '../../components/ui/button';
import { Sheet } from '../../components/ui/overlays';
import { cn } from '../../lib/cn';
import { useMe } from '../../lib/session';
import { usePersistentState } from '../../lib/use-persistent-state';
import { BottomNav } from './BottomNav';
import { CommandMenu } from './CommandMenu';
import { DesktopHint } from './DesktopHint';
import { InstallPrompt } from './InstallPrompt';
import { CrumbProvider } from './crumbs';
import {
  Breadcrumbs,
  EmailVerificationNotice,
  OrganizationSwitcher,
  ThemeToggle,
  TrialNotice,
  UserMenu,
} from './shell-parts';

/** O que uma rota pode declarar no `handle` (ver `app/router.tsx`). */
interface Handle {
  /** ocupa a tela inteira, sem a largura de leitura (a conversa) */
  wide?: boolean;
  /** o nome da tela no aviso "fica melhor no computador" */
  desktop?: string;
}

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  /** some do menu para quem não tem acesso (a API recusa de qualquer jeito) */
  permission?: Permission;
  /**
   * some do menu quando o plano da oficina não inclui (E40). É coisa DIFERENTE
   * de `permission`: papel é "esta pessoa pode", plano é "esta oficina
   * contratou". Quem digitar o endereço na mão cai no convite para assinar, e
   * a API recusa com 402 de qualquer jeito.
   */
  feature?: PlanFeature;
  /**
   * só para administrador da PLATAFORMA (E41) — que é marca da CONTA, não
   * papel de oficina. Nenhum dono de oficina vê estas telas.
   */
  platformOnly?: boolean;
}

interface NavGroup {
  /** o título da seção; vazio no primeiro grupo, que não precisa de nome */
  label?: string;
  /** começa fechado e abre com um toque (lembra a escolha); abre sozinho se a tela atual está nele */
  collapsible?: boolean;
  items: NavItem[];
}

/**
 * O menu em dois andares (E53), por frequência de uso e não por assunto.
 *
 * Em cima, só o que se usa todo dia — onze destinos (Orçamentos e Serviços
 * subiram depois do relatório de testes de 27/11), que cabem na tela sem
 * rolar. O resto (o que se configura uma vez, ou se abre de vez em quando)
 * fica em "Mais ferramentas", fechado, e abre sozinho quando a tela atual está
 * lá. Tutoriais e Configurações ficam presos no pé. Antes eram 18 itens
 * iguais em cinco blocos: o dono novo não sabia por onde começar.
 *
 * Orçamentos também é o filtro "Aguardando aprovação" das OS.
 */
const NAV: NavGroup[] = [
  {
    items: [
      { to: '/', label: 'Início', icon: House, end: true },
      { to: '/ordens', label: 'Ordens de serviço', icon: ClipboardList, permission: 'work_orders:read' },
      // orçamento é o meio do fluxo da OS: escondido em "mais", ninguém achava a lista do que espera resposta
      { to: '/orcamentos', label: 'Orçamentos', icon: FileText, permission: 'work_orders:read' },
      { to: '/agenda', label: 'Agenda', icon: CalendarDays, permission: 'appointments:read' },
      { to: '/conversas', label: 'Conversas', icon: MessageSquare, permission: 'messages:send' },
      { to: '/clientes', label: 'Clientes', icon: Users },
      { to: '/pecas', label: 'Peças e estoque', icon: Package, permission: 'catalog:read' },
      // o catálogo de serviços é o passo 3 da primeira configuração: precisa estar à vista
      { to: '/servicos', label: 'Serviços', icon: Wrench, permission: 'catalog:read' },
      // sem permissão de propósito (E36): quem está de macacão precisa disto mais do que o dono
      { to: '/ficha-do-carro', label: 'Ficha do carro', icon: Car },
      // a peça vendida sem OS (E49): o atendente vende no balcão o dia inteiro
      { to: '/balcao', label: 'Venda de balcão', icon: ShoppingBag, permission: 'counter_sales:sell' },
      { to: '/financeiro', label: 'Financeiro', icon: Landmark, permission: 'finance:read' },
    ],
  },
  {
    label: 'Mais ferramentas',
    collapsible: true,
    items: [
      {
        to: '/pesquisa-de-pecas',
        label: 'Pesquisa de peças',
        icon: Search,
        permission: 'parts:view_cost',
        feature: 'parts_search',
      },
      { to: '/veiculos', label: 'Veículos', icon: Car },
      { to: '/pos-venda', label: 'Pós-venda', icon: PhoneCall, permission: 'customers:view_contact' },
      { to: '/funil', label: 'Funil', icon: Target, permission: 'customers:view_contact' },
      { to: '/notas', label: 'Notas fiscais', icon: ReceiptText, permission: 'invoices:read' },
      // a rede de oficinas (E50): o resultado de todas as unidades lado a lado
      { to: '/rede', label: 'Minha rede', icon: Network, permission: 'organization:manage', feature: 'multi_branch' },
    ],
  },
  {
    label: 'Plataforma',
    items: [
      { to: '/plataforma/interessados', label: 'Interessados', icon: UserPlus, platformOnly: true },
      { to: '/plataforma/oficinas', label: 'Oficinas', icon: Building2, platformOnly: true },
      { to: '/plataforma/assistente', label: 'Custo do assistente', icon: Sparkles, platformOnly: true },
      { to: '/plataforma/catalogo', label: 'Catálogo de veículos', icon: Car, platformOnly: true },
      { to: '/plataforma/tutoriais', label: 'Aulas', icon: GraduationCap, platformOnly: true },
    ],
  },
];

/**
 * Presos no pé, fora da rolagem. Tutoriais sem permissão (E39): quem mais
 * precisa é quem chegou agora — normalmente o mecânico ou o atendente.
 */
const RODAPE: NavItem[] = [
  { to: '/tutoriais', label: 'Tutoriais', icon: GraduationCap },
  { to: '/configuracoes', label: 'Configurações', icon: Settings },
];

function ItemDoMenu({ item, collapsed, onNavigate }: { item: NavItem; collapsed: boolean; onNavigate?: () => void }) {
  const { to, label, icon: Icon, end } = item;
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      title={collapsed ? label : undefined}
      className={({ isActive }) =>
        cn(
          'relative flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[15px] font-medium transition-colors',
          // ativo: a etiqueta laranja pendurada na ferramenta que está em uso
          isActive
            ? 'bg-white/[0.08] text-foreground shadow-[inset_3px_0_0_var(--accent)]'
            : 'text-muted hover:bg-white/[0.05] hover:text-foreground',
          collapsed && 'justify-center px-0',
        )
      }
    >
      {({ isActive }) => (
        <>
          <Icon className={cn('size-4 shrink-0', isActive && 'text-accent')} aria-hidden="true" />
          <span className={cn(collapsed && 'sr-only')}>{label}</span>
        </>
      )}
    </NavLink>
  );
}

function SidebarContent({ collapsed, onToggle, onNavigate }: {
  collapsed: boolean;
  onToggle?: () => void;
  onNavigate?: () => void;
}) {
  const { role, subscription, user } = useMe();
  const { pathname } = useLocation();
  const [maisAberto, setMaisAberto] = usePersistentState('oficinaos:menu-mais-aberto', false);
  const doPlano = subscription ? PLAN_FEATURE_MATRIX[subscription.plan] : [];
  const pode = (item: NavItem) =>
    (!item.permission || can(role, item.permission)) &&
    (!item.feature || doPlano.includes(item.feature)) &&
    (!item.platformOnly || user.isPlatformAdmin);
  const grupos = NAV.map((grupo) => ({ ...grupo, items: grupo.items.filter(pode) })).filter(
    (grupo) => grupo.items.length > 0,
  );
  const naTela = (item: NavItem) => (item.end ? pathname === item.to : pathname.startsWith(item.to));
  return (
    <div className="painel-ferramentas flex h-full flex-col gap-4 p-3">
      <div className={cn('flex items-center justify-between gap-2 px-1 pt-1', collapsed && 'flex-col')}>
        <Link to="/" aria-label="OficinaOS, início" onClick={onNavigate}>
          <Brand compact={collapsed} />
        </Link>
        {onToggle && (
          <Button variant="ghost" size="icon" className="size-8" onClick={onToggle} aria-label={collapsed ? 'Expandir menu' : 'Recolher menu'}>
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </Button>
        )}
      </div>

      <OrganizationSwitcher collapsed={collapsed} />

      {/* o menu rola quando não cabe; o esmaecido no pé avisa que há mais embaixo
          (antes o último item aparecia cortado ao meio, parecendo defeito), e o
          pb-6 deixa o último item subir acima dele no fim da rolagem */}
      <nav
        aria-label="Principal"
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pb-6 [mask-image:linear-gradient(to_bottom,black_calc(100%-1.5rem),transparent)]"
      >
        {grupos.map((grupo, indice) => {
          // recolhido (só ícones) mostra tudo: não há onde pôr o "abrir"
          const fechado = Boolean(grupo.collapsible) && !collapsed && !maisAberto && !grupo.items.some(naTela);
          return (
            <div key={grupo.label ?? indice} className="flex flex-col gap-0.5">
              {grupo.label && !collapsed && grupo.collapsible && (
                <button
                  type="button"
                  onClick={() => setMaisAberto(fechado)}
                  aria-expanded={!fechado}
                  className="flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[15px] font-medium text-muted transition-colors hover:bg-white/[0.05] hover:text-foreground"
                >
                  <ChevronDown
                    className={cn('size-4 shrink-0 transition-transform', fechado && '-rotate-90')}
                    aria-hidden="true"
                  />
                  {grupo.label}
                </button>
              )}
              {grupo.label && !collapsed && !grupo.collapsible && (
                <p className="px-2.5 pb-1 text-[11px] font-semibold tracking-wide text-muted uppercase">
                  {grupo.label}
                </p>
              )}
              {/* recolhido, a divisória faz o papel do título */}
              {grupo.label && collapsed && <div className="mx-auto mb-1 h-px w-6 bg-border" aria-hidden="true" />}
              {!fechado &&
                grupo.items.map((item) => (
                  <div key={item.to} className={cn(grupo.collapsible && !collapsed && 'pl-3')}>
                    <ItemDoMenu item={item} collapsed={collapsed} onNavigate={onNavigate} />
                  </div>
                ))}
            </div>
          );
        })}
      </nav>

      <div className="flex flex-col gap-0.5 border-t border-border pt-3">
        {RODAPE.filter(pode).map((item) => (
          <ItemDoMenu key={item.to} item={item} collapsed={collapsed} onNavigate={onNavigate} />
        ))}
      </div>

      {!collapsed && <TrialNotice />}
    </div>
  );
}

export function AppShell() {
  const [collapsed, setCollapsed] = usePersistentState('oficinaos:sidebar-collapsed', false);
  const [mobileOpen, setMobileOpen] = useState(false);
  // a conversa pede a tela inteira: coluna de contatos + fio, sem a largura de
  // leitura das outras telas e sem rolagem da página (quem rola é o fio)
  const matches = useMatches();
  const telaCheia = matches.some((match) => (match.handle as Handle | undefined)?.wide);
  // a tela que é larga demais para um celular avisa antes, em vez de abrir
  // apertada e deixar a pessoa descobrir sozinha (E24)
  const avisoDeDesktop = matches
    .map((match) => (match.handle as Handle | undefined)?.desktop)
    .filter((titulo): titulo is string => Boolean(titulo))
    .at(-1);

  return (
    <CrumbProvider>
    <div className={cn('flex min-h-dvh', telaCheia && 'h-dvh overflow-hidden')}>
      <aside
        className={cn(
          'sticky top-0 hidden h-dvh shrink-0 border-r border-black/25 transition-[width] duration-200 lg:block dark:border-white/[0.06]',
          collapsed ? 'w-[68px]' : 'w-60',
        )}
      >
        <SidebarContent collapsed={collapsed} onToggle={() => setCollapsed(!collapsed)} />
      </aside>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen} title="Menu principal">
        <SidebarContent collapsed={false} onNavigate={() => setMobileOpen(false)} />
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-background/85 px-4 backdrop-blur sm:px-6">
          <Button variant="ghost" size="icon" className="-ml-2 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Abrir menu">
            <Menu />
          </Button>
          <Breadcrumbs />
          <div className="ml-auto flex items-center gap-1.5">
            <CommandMenu />
            <AssistantButton />
            {/* relatório não é lugar onde se "fica": abre por cima e devolve a pessoa ao que estava fazendo */}
            <ReportsDialog />
            <NotificationsBell />
            <ThemeToggle />
            <UserMenu />
          </div>
        </header>
        <main
          className={cn(
            'w-full flex-1',
            telaCheia
              ? 'min-h-0 overflow-hidden px-3 py-3 sm:px-4 sm:py-4'
              : 'mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:py-8',
          )}
        >
          {!telaCheia && <EmailVerificationNotice />}
          {avisoDeDesktop ? (
            <DesktopHint key={avisoDeDesktop} titulo={avisoDeDesktop}>
              <Outlet />
            </DesktopHint>
          ) : (
            <Outlet />
          )}
        </main>
        <InstallPrompt />
        <BottomNav onAbrirMenu={() => setMobileOpen(true)} />
      </div>
    </div>
    </CrumbProvider>
  );
}
