export interface ConfirmActionOptions {
  title?: string;
  message?: string;
  detail?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'primary' | 'danger';
}

export interface ConfirmActionRequest {
  id: string;
  title: string;
  message: string;
  detail?: string;
  confirmLabel: string;
  cancelLabel: string;
  variant: 'primary' | 'danger';
  resolve: (confirmed: boolean) => void;
}

type ConfirmListener = (req: ConfirmActionRequest | null) => void;

const listeners = new Set<ConfirmListener>();
let activeRequest: ConfirmActionRequest | null = null;
let counter = 0;

function emit() {
  for (const listener of listeners) {
    listener(activeRequest);
  }
}

export function subscribeConfirmAction(listener: ConfirmListener): () => void {
  listeners.add(listener);
  listener(activeRequest);
  return () => {
    listeners.delete(listener);
  };
}

export function resolveConfirmAction(confirmed: boolean) {
  const current = activeRequest;
  if (!current) return;
  activeRequest = null;
  emit();
  current.resolve(confirmed);
}

export function confirmAction(options?: ConfirmActionOptions): Promise<boolean> {
  if (activeRequest) {
    const stale = activeRequest;
    activeRequest = null;
    stale.resolve(false);
  }

  const isDanger = options?.variant === 'danger';
  return new Promise<boolean>((resolve) => {
    counter += 1;
    activeRequest = {
      id: `confirm_${Date.now()}_${counter}`,
      title: options?.title || (isDanger ? 'Confirmar exclusão' : 'Confirmar alterações'),
      message:
        options?.message ||
        (isDanger
          ? 'Você deseja mesmo excluir este registro?'
          : 'Você deseja mesmo alterar / salvar as alterações?'),
      detail: options?.detail,
      confirmLabel:
        options?.confirmLabel || (isDanger ? 'Sim, excluir' : 'Sim, salvar alterações'),
      cancelLabel: options?.cancelLabel || 'Cancelar',
      variant: isDanger ? 'danger' : 'primary',
      resolve,
    };
    emit();
  });
}
