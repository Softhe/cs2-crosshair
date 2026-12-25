import { useEffect, useState } from 'react';

export type Tone = 'success' | 'warning' | 'error' | 'info';
/** One thing the user can do about a notification, such as undoing what it reports. */
export type ToastAction = { label: string; run: () => void };
export type Notify = (text: string, tone?: Tone, action?: ToastAction) => void;

/** One notification at a time. Errors stay longer: they usually need an action, not just a glance. */
export function useToast(first: () => { text: string; tone: Tone }) {
  const [initial] = useState(first);
  const [toast, setToast] = useState(initial.text);
  const [toastTone, setToastTone] = useState<Tone>(initial.tone);
  const [action, setAction] = useState<ToastAction | undefined>();
  // Counts notifications, so repeating the same text restarts its time on screen.
  const [shown, setShown] = useState(0);
  const notify: Notify = (text, tone = 'info', action) => {
    setShown((n) => n + 1);
    setToastTone(tone);
    setToast(text);
    setAction(action);
  };
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), toastTone === 'error' ? 15000 : 7000);
    return () => clearTimeout(timer);
  }, [toast, toastTone, shown]);
  return { toast, toastTone, toastAction: action, notify, setToast };
}
