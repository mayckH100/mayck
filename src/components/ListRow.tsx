import type { ReactNode } from 'react';

/**
 * Linha de lista tocável inteira: ícone, título e subtítulo empilhados e seta ›.
 * Use dentro de <div className="list-group"> para agrupar várias linhas num cartão.
 */
export function ListRow({ icon, title, subtitle, onClick, trailing, tone }: {
  icon?: ReactNode; title: ReactNode; subtitle?: ReactNode; onClick: () => void; trailing?: ReactNode; tone?: 'highlight';
}) {
  return (
    <button type="button" className={`list-row${tone ? ` ${tone}` : ''}`} onClick={onClick}>
      {icon != null && <span className="list-row-icon" aria-hidden="true">{icon}</span>}
      <span className="list-row-text">
        <span className="list-row-title">{title}</span>
        {subtitle && <span className="list-row-sub">{subtitle}</span>}
      </span>
      {trailing}
      <Chevron />
    </button>
  );
}

export function Chevron() {
  return <span className="chevron" aria-hidden="true">›</span>;
}
