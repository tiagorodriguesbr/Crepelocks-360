import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { getFirestoreErrorMessage } from '../lib/firebase';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: getFirestoreErrorMessage(error),
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F6F8F6] p-6 dark:bg-[#0B120D]">
          <div className="w-full max-w-lg rounded-xl border border-[#E2E7E2] bg-white p-8 dark:border-[#223125] dark:bg-[#121C14]">
            <div className="mb-4 flex items-center gap-3 text-amber-700 dark:text-amber-400">
              <AlertTriangle className="h-6 w-6 shrink-0" />
              <h2 className="font-display text-lg font-semibold">
                Ocorreu uma falha de permissão ou carregamento
              </h2>
            </div>
            <p className="mb-6 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              {this.state.errorMessage || 'Erro inesperado ao carregar o módulo.'}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#193920] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#122B18]"
            >
              <RotateCcw className="h-4 w-4" />
              Recarregar Aplicação
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
