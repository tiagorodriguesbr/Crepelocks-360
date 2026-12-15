import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import {
  dismissActionToast,
  subscribeActionToasts,
  type ActionToastItem,
} from '../lib/actionToast';

export const ActionToastHost: React.FC = () => {
  const [toasts, setToasts] = useState<ActionToastItem[]>([]);

  useEffect(() => subscribeActionToasts(setToasts), []);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-5 left-4 right-4 z-[100] flex flex-col gap-2 sm:left-auto sm:right-5 sm:w-full sm:max-w-md"
    >
      {toasts.map((toast) => {
        const isError = toast.variant === 'error';
        const isInfo = toast.variant === 'info';
        return (
          <div
            key={toast.id}
            role="status"
            className={`pointer-events-auto flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium shadow-xl backdrop-blur-sm transition-all ${
              isError
                ? 'border-red-300 bg-red-50/95 text-red-950 dark:border-red-800 dark:bg-red-950/95 dark:text-red-100'
                : isInfo
                  ? 'border-slate-300 bg-white/95 text-slate-900 dark:border-[#223125] dark:bg-[#121C14]/95 dark:text-slate-100'
                  : 'border-emerald-400/80 bg-[#193920] text-white dark:border-emerald-700 dark:bg-emerald-950/95 dark:text-emerald-100'
            }`}
          >
            <span className="inline-flex items-start gap-2.5">
              {isError ? (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
              ) : isInfo ? (
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-500 dark:text-slate-300" />
              ) : (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300 dark:text-emerald-400" />
              )}
              <span className="leading-relaxed">{toast.message}</span>
            </span>
            <button
              type="button"
              aria-label="Fechar confirmação"
              onClick={() => dismissActionToast(toast.id)}
              className="rounded p-0.5 opacity-80 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
