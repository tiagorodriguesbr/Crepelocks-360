import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import {
  type ConfirmActionRequest,
  resolveConfirmAction,
  subscribeConfirmAction,
} from '../lib/confirmAction';

export const ConfirmActionDialog: React.FC = () => {
  const [request, setRequest] = useState<ConfirmActionRequest | null>(null);

  useEffect(() => {
    return subscribeConfirmAction(setRequest);
  }, []);

  useEffect(() => {
    if (!request) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        resolveConfirmAction(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [request]);

  if (!request) return null;

  const isDanger = request.variant === 'danger';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-action-title"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          resolveConfirmAction(false);
        }
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-[#E2E7E2] bg-white p-5 shadow-2xl dark:border-[#223125] dark:bg-[#121C14]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                isDanger
                  ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                  : 'bg-[#EBF3EC] text-[#193920] dark:bg-emerald-950/60 dark:text-emerald-300'
              }`}
            >
              {isDanger ? (
                <AlertTriangle className="h-4.5 w-4.5" />
              ) : (
                <CheckCircle2 className="h-4.5 w-4.5" />
              )}
            </div>
            <div>
              <h3
                id="confirm-action-title"
                className="font-display text-base font-bold text-slate-900 dark:text-slate-100"
              >
                {request.title}
              </h3>
              <p className="mt-1 text-sm font-medium text-slate-700 dark:text-slate-200">
                {request.message}
              </p>
              {request.detail && (
                <p className="mt-2 rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-3 py-2 text-xs text-slate-600 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-300">
                  {request.detail}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => resolveConfirmAction(false)}
            aria-label="Fechar confirmação"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-[#18261B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={() => resolveConfirmAction(false)}
            className="rounded-lg border border-[#E2E7E2] bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-200 dark:hover:bg-[#18261B]"
          >
            {request.cancelLabel}
          </button>
          <button
            type="button"
            autoFocus
            onClick={() => resolveConfirmAction(true)}
            className={`rounded-lg px-4 py-2 text-xs font-semibold text-white ${
              isDanger
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-[#193920] hover:bg-[#122B18] dark:bg-emerald-700 dark:hover:bg-emerald-600'
            }`}
          >
            {request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
