import { NavLink } from 'react-router';
import { cn } from '../../lib/cn';

/**
 * As telas do dinheiro. "A pagar" saiu na E23 (a despesa se lança no fluxo de
 * caixa) e voltou: quem quer saber "o que eu devo e quando vence" procurava a
 * aba e não achava. A comissão entrou aqui (E26) porque é dinheiro saindo.
 */
export function FinanceTabs() {
  const abas = [
    { to: '/financeiro/receber', label: 'A receber' },
    { to: '/financeiro/pagar', label: 'A pagar' },
    { to: '/financeiro/caixa', label: 'Fluxo de caixa' },
    { to: '/financeiro/resultado', label: 'Lucro do mês' },
    { to: '/financeiro/analises', label: 'Análises' },
    { to: '/financeiro/comissoes', label: 'Comissões' },
  ];

  return (
    <nav aria-label="Seções do financeiro" className="mb-5 flex gap-1 overflow-x-auto border-b border-border [scrollbar-width:none]">
      {abas.map((aba) => (
        <NavLink
          key={aba.to}
          to={aba.to}
          className={({ isActive }) =>
            cn(
              '-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors',
              isActive
                ? 'border-accent text-foreground dark:border-accent-bright'
                : 'border-transparent text-muted hover:text-foreground',
            )
          }
        >
          {aba.label}
        </NavLink>
      ))}
    </nav>
  );
}
