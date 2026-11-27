import { ROLE_LABELS, TRIAL_DAYS } from '@oficinaos/shared';
import { Check, ChevronRight, ChevronsUpDown, LogOut, Moon, ShieldCheck, Sun, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useMatches, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Avatar } from '../../components/ui/display';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../components/ui/overlays';
import { api } from '../../lib/api-client';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';
import { formatDate, initials } from '../../lib/format';
import { linkDaImplantacao } from '../../lib/implantacao';
import { useMe, useSession } from '../../lib/session';
import { useTheme } from '../../lib/theme';
import { usePersistentState } from '../../lib/use-persistent-state';
import { useCrumbLabels } from './crumbs';

export function ThemeToggle() {
  const { theme, toggle } = useTheme();
  return (
    // no celular ele mora no menu da conta: a barra de cima é do nome da tela (E53)
    <Button variant="ghost" size="icon" className="hidden sm:inline-flex" onClick={toggle} aria-label={theme === 'dark' ? 'Usar tema claro' : 'Usar tema escuro'}>
      {theme === 'dark' ? <Sun /> : <Moon />}
    </Button>
  );
}

export function Breadcrumbs() {
  const labels = useCrumbLabels();
  const crumbs = useMatches()
    .map((match) => ({
      path: match.pathname,
      label: labels[match.pathname] ?? (match.handle as { crumb?: string } | undefined)?.crumb,
    }))
    .filter((c): c is { path: string; label: string } => Boolean(c.label))
    .filter((c, i, all) => all.findIndex((x) => x.path === c.path) === i);
  return (
    <nav aria-label="Trilha de navegação" className="min-w-0">
      <ol className="flex items-center gap-1.5 text-sm">
        {crumbs.map((crumb, i) => (
          // no celular só o nome da tela atual: a trilha inteira cortava os dois
          <li key={crumb.path} className={cn('min-w-0 items-center gap-1.5', i === crumbs.length - 1 ? 'flex' : 'hidden sm:flex')}>
            {i > 0 && <ChevronRight className="hidden size-3.5 shrink-0 text-muted sm:block" aria-hidden="true" />}
            {i === crumbs.length - 1 ? (
              <span aria-current="page" className="truncate font-medium">
                {crumb.label}
              </span>
            ) : (
              <Link to={crumb.path} className="truncate text-muted hover:text-foreground">
                {crumb.label}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Seletor de oficina: só vira menu para quem participa de mais de uma. */
export function OrganizationSwitcher({ collapsed }: { collapsed: boolean }) {
  const me = useMe();
  const { switchOrganization } = useSession();
  const navigate = useNavigate();
  const [switching, setSwitching] = useState(false);
  const multiple = me.organizations.length > 1;

  const content = (
    <>
      <span className="grid size-8 shrink-0 place-items-center rounded-md bg-accent-soft text-xs font-semibold text-accent dark:text-accent-bright">
        {initials(me.organization.name)}
      </span>
      {!collapsed && (
        <span className="min-w-0 flex-1 text-left">
          <span className="block truncate text-sm font-medium">{me.organization.name}</span>
          <span className="block truncate text-xs text-muted">{ROLE_LABELS[me.role]}</span>
        </span>
      )}
      {!collapsed && multiple && <ChevronsUpDown className="size-4 shrink-0 text-muted" />}
    </>
  );
  const boxClass = cn(
    'flex w-full items-center gap-2.5 rounded-lg border border-border bg-surface p-2',
    collapsed && 'justify-center border-transparent p-1',
  );

  if (!multiple) {
    return (
      <div className={boxClass} title={collapsed ? me.organization.name : undefined}>
        {content}
      </div>
    );
  }

  async function select(organizationId: string) {
    if (organizationId === me.organization.id) return;
    setSwitching(true);
    try {
      const next = await switchOrganization(organizationId);
      toast.success(`Agora você está em ${next.organization.name}.`);
      navigate('/');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSwitching(false);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={cn(boxClass, 'hover:bg-surface-muted')} aria-label="Trocar de oficina">
          {content}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>Suas oficinas</DropdownMenuLabel>
        {me.organizations.map((org) => (
          <DropdownMenuItem key={org.id} disabled={switching} onSelect={() => void select(org.id)}>
            <span className="min-w-0 flex-1">
              <span className="block truncate">{org.name}</span>
              <span className="block text-xs text-muted">{ROLE_LABELS[org.role]}</span>
            </span>
            {org.id === me.organization.id && <Check className="!text-accent dark:!text-accent-bright" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function UserMenu() {
  const me = useMe();
  const { signOut } = useSession();
  const navigate = useNavigate();
  const { theme, toggle } = useTheme();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="rounded-full" aria-label="Menu da conta">
          <Avatar name={me.user.name} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64">
        <div className="px-2 py-1.5">
          <p className="truncate text-sm font-medium">{me.user.name}</p>
          <p className="truncate text-xs text-muted">{me.user.email}</p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate('/configuracoes/sessoes')}>
          <ShieldCheck />
          Sessões e segurança
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={toggle} className="sm:hidden">
          {theme === 'dark' ? <Sun /> : <Moon />}
          {theme === 'dark' ? 'Usar tema claro' : 'Usar tema escuro'}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {/* o guard da rota leva para /entrar quando a sessão some */}
        <DropdownMenuItem onSelect={() => void signOut()}>
          <LogOut />
          Sair
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Falta confirmar o e-mail (E29).
 *
 * Fica no topo do conteúdo, e não na barra lateral, porque no celular a barra
 * não existe — e é justamente quem trabalha pelo celular que costuma nunca
 * abrir o e-mail. O aviso não bloqueia nada: só diz o que está em jogo (a
 * recuperação de senha) e oferece o reenvio.
 *
 * Dá para fechar: ele aparecia no topo de TODA tela, e no celular tomava um
 * quinto dela. Fechado, some por um dia e volta — esquecer de vez seria
 * deixar a oficina sem como recuperar a senha.
 */
const UM_DIA_MS = 24 * 60 * 60 * 1000;

export function EmailVerificationNotice() {
  const { user } = useMe();
  const [enviando, setEnviando] = useState(false);
  const [enviado, setEnviado] = useState(false);
  const [fechadoEm, setFechadoEm] = usePersistentState<number>(`oficinaos:aviso-email:${user.id}`, 0);

  if (user.emailVerifiedAt || enviado || Date.now() - fechadoEm < UM_DIA_MS) return null;

  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-sm">
      <p className="min-w-0 flex-1">
        <strong>Falta confirmar seu e-mail.</strong> Mandamos um link para {user.email} — é por ele que você
        recupera a senha se um dia esquecer.
      </p>
      <Button
        size="sm"
        variant="secondary"
        loading={enviando}
        onClick={async () => {
          setEnviando(true);
          try {
            await api('/auth/resend-verification', { method: 'POST' });
            setEnviado(true);
            toast.success(`Link novo enviado para ${user.email}.`);
          } catch (erro) {
            toast.error(errorMessage(erro));
          } finally {
            setEnviando(false);
          }
        }}
      >
        Reenviar link
      </Button>
      <button
        type="button"
        onClick={() => setFechadoEm(Date.now())}
        aria-label="Fechar o aviso até amanhã"
        title="Fechar até amanhã"
        className="-mr-1 grid size-8 place-items-center rounded-md text-muted hover:bg-warning/15 hover:text-foreground"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * Aviso da assinatura (E20). Três estados que a oficina precisa ver sem
 * procurar: o teste correndo, o pagamento em aberto (com os dias que ainda
 * restam) e o bloqueio — que é só de escrita, e a frase diz isso.
 */
export function TrialNotice() {
  const me = useMe();
  const { subscription } = me;
  if (!subscription) return null;

  if (subscription.bloqueada) {
    return (
      <div className="rounded-lg border border-danger/40 bg-danger-soft p-3 text-xs">
        <p className="font-medium">
          {subscription.status === 'TRIALING' ? 'O período de teste terminou' : 'Assinatura em aberto'}
        </p>
        <p className="mt-0.5">Tudo continua salvo e visível, mas não dá para gravar até acertar a assinatura.</p>
        <Link className="mt-1 inline-block underline underline-offset-2" to="/configuracoes/plano">
          Ver o plano
        </Link>
      </div>
    );
  }

  if (subscription.emCarencia) {
    return (
      <div className="rounded-lg border border-warning/40 bg-warning-soft p-3 text-xs">
        <p className="font-medium">Pagamento em aberto</p>
        <p className="mt-0.5">
          A oficina trabalha por mais {subscription.diasRestantes}{' '}
          {subscription.diasRestantes === 1 ? 'dia' : 'dias'}.
        </p>
        <Link className="mt-1 inline-block underline underline-offset-2" to="/configuracoes/plano">
          Acertar agora
        </Link>
      </div>
    );
  }

  if (!subscription.emTeste || !subscription.trialEndsAt) return null;
  // o teste de 30 dias ainda não começou (D92): o relógio está parado até o 1º orçamento
  if (!subscription.trialStartedAt) {
    return (
      <div className="rounded-lg border border-border bg-surface-muted/60 p-3 text-xs">
        <p className="font-medium">Teste de {TRIAL_DAYS} dias no {subscription.planName}</p>
        <p className="mt-0.5 text-muted">Começa a contar no primeiro orçamento que você enviar.</p>
        <a
          className="mt-1 inline-block underline underline-offset-2"
          href={linkDaImplantacao(me.organization.name)}
          target="_blank"
          rel="noreferrer"
        >
          Pedir a implantação grátis
        </a>
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-border bg-surface-muted/60 p-3 text-xs">
      <p className="font-medium">Plano {subscription.planName} em teste</p>
      <p className="mt-0.5 text-muted">
        {subscription.diasRestantes === 0
          ? 'Termina hoje'
          : `${subscription.diasRestantes} ${subscription.diasRestantes === 1 ? 'dia restante' : 'dias restantes'}`}
        , até {formatDate(subscription.trialEndsAt)}
      </p>
      <Link className="mt-1 inline-block underline underline-offset-2" to="/configuracoes/plano">
        Ver planos
      </Link>
    </div>
  );
}
