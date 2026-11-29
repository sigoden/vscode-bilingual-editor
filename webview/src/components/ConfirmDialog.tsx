import { useUiStore } from '../stores/uiStore';

export function ConfirmDialog() {
  const confirm = useUiStore((state) => state.confirm);
  const resolve = useUiStore((state) => state.resolveConfirm);
  if (!confirm) {
    return null;
  }
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal">
        <h2>{confirm.title}</h2>
        <p>{confirm.message}</p>
        <div className="modal-actions">
          <button type="button" onClick={() => resolve(false)}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={() => resolve(true)}>
            {confirm.confirmLabel ?? 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  );
}
