interface BannerProps {
  kind: 'warning' | 'error' | 'info';
  message: string;
  actions?: Array<{ label: string; title?: string; onClick: () => void; primary?: boolean }>;
  onDismiss?: () => void;
}

export function Banner({ kind, message, actions, onDismiss }: BannerProps) {
  return (
    <div className={`banner banner-${kind}`}>
      <span className="banner-message">{message}</span>
      <span className="banner-actions">
        {actions?.map((action) => (
          <button
            key={action.label}
            type="button"
            className={action.primary ? 'primary' : ''}
            title={action.title}
            onClick={action.onClick}
          >
            {action.label}
          </button>
        ))}
        {onDismiss ? (
          <button type="button" className="icon-button" onClick={onDismiss} aria-label="Dismiss">
            ×
          </button>
        ) : null}
      </span>
    </div>
  );
}
