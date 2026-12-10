import React, { useState } from 'react';
import { ArrowRight, Lock, ShieldCheck, Store } from 'lucide-react';
import { signInWithGooglePopup } from '../lib/firebase';

interface LoginScreenProps {
  disabledAccountMessage?: string | null;
  onSignOutDisabled?: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  disabledAccountMessage,
  onSignOutDisabled,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleLogin = async () => {
    setLoading(true);
    setError(null);
    try {
      await signInWithGooglePopup();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível concluir o login com Google.',
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F6F8F6] px-6 py-12 dark:bg-[#0B120D]">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-2xl border border-[#E2E7E2] bg-white md:grid-cols-12 dark:border-[#223125] dark:bg-[#121C14]">
        <div className="flex flex-col justify-between bg-[#193920] p-8 text-white md:col-span-5 md:p-10">
          <div>
            <img
              src="/assets/aistudio/LOGO__3feb9f85.png"
              alt="Logo Crepelocks"
              referrerPolicy="no-referrer"
              className="h-20 w-20 rounded-full border-2 border-white/20 object-cover"
            />
            <h1 className="mt-6 font-display text-3xl font-bold tracking-tight">
              Crepelocks 360
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-emerald-100/85">
              Plataforma unificada da rede: painel executivo, notas fiscais com
              leitor de código de barras, operação diária de loja e fichas técnicas
              de CMV em um único ambiente.
            </p>
          </div>

          <div className="mt-10 space-y-3 border-t border-white/15 pt-6 text-xs text-emerald-100/80">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-300" />
              <span>Controle de permissões por cargo, loja e módulo</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Store className="h-4 w-4 shrink-0 text-emerald-300" />
              <span>Gestão integrada da matriz, filiais e franqueados</span>
            </div>
          </div>
        </div>

        <div className="flex flex-col justify-center p-8 md:col-span-7 md:p-12">
          <p className="text-xs font-medium text-[#193920] dark:text-emerald-400">
            Acesso Corporativo Crepelocks
          </p>
          <h2 className="mt-2 font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
            Entrar no painel unificado
          </h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            Use sua conta Google autorizada para acessar seus módulos e unidades.
          </p>

          {disabledAccountMessage && (
            <div className="mt-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
              <div className="flex items-start gap-3">
                <Lock className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="flex-1">
                  <p className="font-medium">Acesso aguardando liberação</p>
                  <p className="mt-1 text-xs leading-relaxed opacity-90">
                    {disabledAccountMessage}
                  </p>
                  {onSignOutDisabled && (
                    <button
                      type="button"
                      onClick={onSignOutDisabled}
                      className="mt-3 text-xs font-semibold underline hover:no-underline"
                    >
                      Trocar de conta Google
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          )}

          {!disabledAccountMessage && (
            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={loading}
              className="mt-8 flex w-full items-center justify-between rounded-xl bg-[#193920] px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-[#122B18] disabled:opacity-60"
            >
              <span>{loading ? 'Conectando...' : 'Entrar com Google'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          )}

          <p className="mt-6 text-xs text-slate-500 dark:text-slate-400">
            Novos colaboradores e franqueados devem ser habilitados por um Sócio ou
            Diretor na aba Administração &amp; Rede.
          </p>
        </div>
      </div>
    </div>
  );
};
