import { AlertCircle, AlertTriangle, Check, Info, X } from 'lucide-react';
import type { ToastAction, Tone } from '../useToast';

const icons = { error: AlertCircle, warning: AlertTriangle, success: Check, info: Info };

export function Toast({
  text,
  tone,
  action,
  onDismiss,
}: {
  text: string;
  tone: Tone;
  action?: ToastAction;
  onDismiss: () => void;
}) {
  if (!text) return null;
  const Icon = icons[tone];
  return (
    // Failures interrupt the screen reader; confirmations wait their turn.
    <div className={`toast toast-${tone}`} data-tone={tone} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon size={18} />
      <span>{text}</span>
      {action && (
        <button
          className="toast-action"
          onClick={() => {
            onDismiss();
            action.run();
          }}
        >
          {action.label}
        </button>
      )}
      <button className="icon-button" aria-label="Dismiss notification" onClick={onDismiss}>
        <X size={14} />
      </button>
    </div>
  );
}
