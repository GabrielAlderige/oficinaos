import { NavLink, Outlet } from 'react-router';
import { PageHeader } from '../../components/ui/display';
import { cn } from '../../lib/cn';

/**
 * Onze seções não cabem numa fileira de abas: a última aparecia cortada
 * ("Sessõ") e ninguém sabia que havia mais. No computador elas viram uma
 * coluna em quatro grupos, por assunto (E53); no celular continuam numa
 * fileira que rola de lado, que é o gesto natural ali.
 */
const GRUPOS: { titulo: string; abas: { to: string; label: string }[] }[] = [
  {
    titulo: 'A oficina',
    abas: [
      { to: 'oficina', label: 'Dados da oficina' },
      { to: 'equipe', label: 'Equipe' },
      { to: 'plano', label: 'Plano' },
    ],
  },
  {
    titulo: 'Serviço e venda',
    abas: [
      { to: 'precos', label: 'Preços e estoque' },
      { to: 'checklists', label: 'Checklists' },
      { to: 'maquininha', label: 'Maquininha' },
      { to: 'fiscal', label: 'Nota fiscal' },
    ],
  },
  {
    titulo: 'Clientes',
    abas: [
      { to: 'whatsapp', label: 'WhatsApp' },
      { to: 'automacoes', label: 'Mensagens automáticas' },
    ],
  },
  {
    titulo: 'Conta',
    abas: [
      { to: 'importar', label: 'Importar planilha' },
      { to: 'sessoes', label: 'Sessões e segurança' },
    ],
  },
];

export function SettingsLayout() {
  return (
    <>
      <PageHeader title="Configurações" description="Dados da oficina, preços, equipe e segurança da sua conta." />
      <div className="lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-8">
        <nav
          aria-label="Seções das configurações"
          className="-mx-4 mb-6 flex gap-1 overflow-x-auto border-b border-border px-4 [scrollbar-width:none] lg:sticky lg:top-20 lg:mx-0 lg:mb-0 lg:flex-col lg:gap-4 lg:self-start lg:overflow-visible lg:border-b-0 lg:px-0"
        >
          {GRUPOS.map((grupo) => (
            <div key={grupo.titulo} className="flex gap-1 lg:flex-col lg:gap-0.5">
              <p className="hidden px-2.5 pb-1 text-[11px] font-semibold tracking-wide text-muted uppercase lg:block">
                {grupo.titulo}
              </p>
              {grupo.abas.map((tab) => (
                <NavLink
                  key={tab.to}
                  to={tab.to}
                  className={({ isActive }) =>
                    cn(
                      'text-sm font-medium whitespace-nowrap transition-colors',
                      // celular: aba com sublinhado; computador: item de lista
                      '-mb-px border-b-2 px-3 py-2 lg:mb-0 lg:rounded-md lg:border-b-0 lg:px-2.5 lg:py-1.5',
                      isActive
                        ? 'border-accent text-foreground lg:bg-accent-soft dark:border-accent-bright'
                        : 'border-transparent text-muted hover:text-foreground lg:hover:bg-surface-muted',
                    )
                  }
                >
                  {tab.label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="min-w-0">
          <Outlet />
        </div>
      </div>
    </>
  );
}
