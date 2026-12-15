export type ActionToastVariant = 'success' | 'error' | 'info';

export interface ActionToastItem {
  id: number;
  message: string;
  variant: ActionToastVariant;
}

type ToastListener = (toasts: ActionToastItem[]) => void;

let nextToastId = 1;
let activeToasts: ActionToastItem[] = [];
const listeners = new Set<ToastListener>();
let lastMessage = '';
let lastTimestamp = 0;

function emit() {
  const snapshot = [...activeToasts];
  listeners.forEach((fn) => fn(snapshot));
}

export function dismissActionToast(id: number): void {
  activeToasts = activeToasts.filter((t) => t.id !== id);
  emit();
}

export function notifyAction(
  message: string,
  variant: ActionToastVariant = 'success',
  durationMs = 4500,
): void {
  const clean = message.trim();
  if (!clean) return;
  const now = Date.now();
  if (clean === lastMessage && now - lastTimestamp < 300) return;
  lastMessage = clean;
  lastTimestamp = now;

  const id = nextToastId++;
  activeToasts = [...activeToasts.slice(-2), { id, message: clean, variant }];
  emit();

  if (durationMs > 0) {
    setTimeout(() => {
      dismissActionToast(id);
    }, durationMs);
  }
}

export function subscribeActionToasts(listener: ToastListener): () => void {
  listeners.add(listener);
  listener([...activeToasts]);
  return () => {
    listeners.delete(listener);
  };
}
