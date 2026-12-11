import React, { useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Lock,
  Mail,
  ShieldCheck,
  Store,
} from 'lucide-react';
import firestoreRulesText from '../../firestore.rules?raw';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  getAuthErrorMessage,
  getFirestoreErrorMessage,
  sendPasswordReset,
  signInWithEmailPassword,
  signInWithGooglePopup,
} from '../lib/firebase';

interface LoginScreenProps {
  disabledAccountMessage?: string | null;
  authError?: string | null;
  onClearAuthError?: () => void;
  onSignOutDisabled?: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  disabledAccountMessage,
  authError,
  onClearAuthError,
  onSignOutDisabled,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loadingMode, setLoadingMode] = useState<'email' | 'google' | 'reset' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resetSentMsg, setResetSentMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'rules' | 'domain' | null>(null);

  const rawError = error || authError || null;
  const displayError = rawError
    ? rawError.trim().startsWith('{')
      ? getFirestoreErrorMessage(rawError)
      : rawError
    : null;

  const isFirestorePermissionError = Boolean(
    displayError &&
      /permission|insufficient|permission_denied/i.test(displayError),
  );
  const isFirestoreOfflineError = Boolean(
    displayError &&
      /client is offline|unavailable|failed-precondition|permission denied on the service/i.test(
        displayError,
      ),
  );
  const isUnauthorizedDomainError = Boolean(
    displayError &&
      /unauthorized-domain|domínio|authorized domains/i.test(displayError),
  );
  const currentHost =
    typeof window !== 'undefined' ? window.location.hostname : '';

  const handleCopyText = async (text: string, key: 'rules' | 'domain') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2500);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError('Informe seu e-mail e senha para entrar.');
      return;
    }
    setLoadingMode('email');
    setError(null);
    setResetSentMsg(null);
    onClearAuthError?.();
    try {
      await signInWithEmailPassword(email, password);
    } catch (err) {
      setError(getAuthErrorMessage(err));
    } finally {
      setLoadingMode(null);
    }
  };

  const handleForgotPassword = async () => {
    if (!email.trim()) {
      setError('Digite seu e-mail acima antes de solicitar a redefinição de senha.');
      return;
    }
    setLoadingMode('reset');
    setError(null);
    setResetSentMsg(null);
    onClearAuthError?.();
    try {
      await sendPasswordReset(email);
      setResetSentMsg(
        `Se o e-mail ${email.trim()} estiver cadastrado, enviamos um link de redefinição de senha.`,
      );
    } catch (err) {
      setError(getAuthErrorMessage(err));
    } finally {
      setLoadingMode(null);
    }
  };

  const handleGoogleLogin = async () => {
    setLoadingMode('google');
    setError(null);
    setResetSentMsg(null);
    onClearAuthError?.();
    try {
      await signInWithGooglePopup();
    } catch (err) {
      setError(getAuthErrorMessage(err));
    } finally {
      setLoadingMode(null);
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
            Entre com o e-mail e a senha cadastrados pelo administrador ou com sua conta Google autorizada.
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
                      Sair e trocar de conta
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {displayError && (
            <div className="mt-5 space-y-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <p className="font-medium leading-relaxed">{displayError}</p>
              {(isFirestoreOfflineError || isFirestorePermissionError) && (
                <div className="rounded-lg border border-red-200/80 bg-white/85 p-3 text-[11px] text-slate-700 dark:border-red-900/40 dark:bg-black/20 dark:text-slate-200">
                  <p className="font-semibold text-slate-900 dark:text-slate-100">
                    Configuração necessária no projeto{' '}
                    <span className="font-mono">{firebaseConfig.projectId}</span>:
                  </p>
                  {isFirestoreOfflineError ? (
                    <ol className="mt-1.5 list-decimal space-y-1 pl-4 leading-relaxed">
                      <li>
                        Seu login foi validado, mas o banco{' '}
                        <strong>Cloud Firestore</strong> ainda não responde neste
                        projeto (API desativada ou banco ainda não criado).
                      </li>
                      <li>
                        No Firebase Console, abra{' '}
                        <strong>Criação → Firestore Database</strong> e clique em{' '}
                        <strong>Criar banco de dados</strong> (mantenha o nome{' '}
                        <span className="font-mono">(default)</span> e selecione o
                        modo <strong>Produção</strong>).
                      </li>
                      <li>
                        Na aba <strong>Regras</strong> do Firestore, cole as regras
                        abaixo e clique em <strong>Publicar</strong>.
                      </li>
                    </ol>
                  ) : (
                    <p className="mt-1 leading-relaxed">
                      Abra o Firebase Console →{' '}
                      <strong>Firestore Database → Regras</strong>, cole as regras
                      atualizadas (já com seu UID administrador liberado) e clique
                      em <strong>Publicar</strong>.
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => handleCopyText(firestoreRulesText, 'rules')}
                    className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-[#193920] px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#122B18]"
                  >
                    {copiedKey === 'rules' ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        Regras copiadas!
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copiar Regras (firestore.rules)
                      </>
                    )}
                  </button>
                </div>
              )}
              {isUnauthorizedDomainError && currentHost && (
                <div className="rounded-lg border border-red-200/80 bg-white/80 p-3 text-[11px] text-slate-700 dark:border-red-900/40 dark:bg-black/20 dark:text-slate-200">
                  <p className="leading-relaxed">
                    Adicione o domínio{' '}
                    <span className="font-mono font-semibold">{currentHost}</span> em{' '}
                    <strong>Authentication → Settings → Authorized domains</strong> no
                    projeto <span className="font-mono">{firebaseConfig.projectId}</span>.
                  </p>
                  <button
                    type="button"
                    onClick={() => handleCopyText(currentHost, 'domain')}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  >
                    {copiedKey === 'domain' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        Domínio copiado!
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copiar domínio
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          )}

          {resetSentMsg && (
            <div className="mt-5 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{resetSentMsg}</span>
            </div>
          )}

          {!disabledAccountMessage && (
            <>
              <form onSubmit={handleEmailLogin} className="mt-6 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    E-mail de acesso
                  </label>
                  <div className="relative mt-1.5">
                    <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="usuario@crepelocks.com.br"
                      className="w-full rounded-xl border border-[#E2E7E2] bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 outline-none transition focus:border-[#193920] focus:ring-2 focus:ring-[#193920]/15 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-100"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Senha
                    </label>
                    <button
                      type="button"
                      disabled={loadingMode !== null}
                      onClick={handleForgotPassword}
                      className="text-xs font-medium text-[#193920] hover:underline disabled:opacity-50 dark:text-emerald-400"
                    >
                      {loadingMode === 'reset' ? 'Enviando...' : 'Esqueci minha senha'}
                    </button>
                  </div>
                  <div className="relative mt-1.5">
                    <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-xl border border-[#E2E7E2] bg-white py-2.5 pl-10 pr-10 text-sm text-slate-900 outline-none transition focus:border-[#193920] focus:ring-2 focus:ring-[#193920]/15 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loadingMode !== null}
                  className="flex w-full items-center justify-between rounded-xl bg-[#193920] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#122B18] disabled:opacity-60"
                >
                  <span>
                    {loadingMode === 'email' ? 'Entrando...' : 'Entrar com E-mail e Senha'}
                  </span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </form>

              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-[#E2E7E2] dark:bg-[#223125]" />
                <span className="text-[11px] font-medium text-slate-400">
                  ou acesse com
                </span>
                <div className="h-px flex-1 bg-[#E2E7E2] dark:bg-[#223125]" />
              </div>

              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={loadingMode !== null}
                className="flex w-full items-center justify-between rounded-xl border border-[#E2E7E2] bg-white px-5 py-3 text-sm font-semibold text-slate-800 transition hover:bg-[#F6F8F6] disabled:opacity-60 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-100 dark:hover:bg-[#19261C]"
              >
                <span>{loadingMode === 'google' ? 'Conectando...' : 'Entrar com Google'}</span>
                <ArrowRight className="h-4 w-4 text-slate-500" />
              </button>
            </>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E7E2] pt-4 text-xs text-slate-500 dark:border-[#223125] dark:text-slate-400">
            <span>
              Novos colaboradores e franqueados devem ser cadastrados por um Sócio ou
              Diretor na aba Administração.
            </span>
            <button
              type="button"
              onClick={() => handleCopyText(firestoreRulesText, 'rules')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E7E2] bg-[#F6F8F6] px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-200/70 dark:border-[#223125] dark:bg-[#0B120D] dark:text-slate-200 dark:hover:bg-[#19261C]"
            >
              {copiedKey === 'rules' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  Regras copiadas!
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copiar Regras do Firestore
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
