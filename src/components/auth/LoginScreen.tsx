import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck, WifiOff } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { apiFetch } from '../../lib/api';
import { BRAND_LOGO_URL, LOGIN_BACKGROUND_URL } from '../../lib/format';
import { PWAInstallButton } from '../pwa/PWAInstallButton';

type AuthMode = 'login' | 'claim' | 'forgot' | 'reset';

export const LoginScreen: React.FC = () => {
  const {
    requiresInitialAdminClaim,
    bootstrapError,
    loginWithCredentials,
    claimInitialAdmin,
    loginWithGoogleAccount,
  } = useAuth();
  const isOnline = useOnlineStatus();

  const [mode, setMode] = useState<AuthMode>(requiresInitialAdminClaim ? 'claim' : 'login');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Claim admin fields
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('admin');
  const [email, setEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Reset token field
  const [resetToken, setResetToken] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const resetMessages = () => {
    setErrorMessage(null);
    setInfoMessage(null);
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (!isOnline) {
      setErrorMessage('Connexion réseau requise pour vérifier vos identifiants.');
      return;
    }
    setSubmitting(true);
    try {
      await loginWithCredentials(identifier, password);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Échec de la connexion.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClaimAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (newPassword !== confirmPassword) {
      setErrorMessage('Les deux mots de passe ne correspondent pas.');
      return;
    }
    setSubmitting(true);
    try {
      await claimInitialAdmin({ fullName, username, email, password: newPassword });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Impossible de créer le compte administrateur.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    resetMessages();
    if (!isOnline) {
      setErrorMessage('Connexion réseau requise pour se connecter avec Google.');
      return;
    }
    setSubmitting(true);
    try {
      await loginWithGoogleAccount();
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Authentification Google refusée ou compte non autorisé.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setSubmitting(true);
    try {
      const res = await apiFetch<{ message: string }>(
        '/api/auth/password-reset/request',
        { method: 'POST', body: JSON.stringify({ email }) },
        false,
      );
      setInfoMessage(res.message);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erreur lors de la demande.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetConfirmSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (newPassword !== confirmPassword) {
      setErrorMessage('Les deux mots de passe ne correspondent pas.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ message: string }>(
        '/api/auth/password-reset/confirm',
        { method: 'POST', body: JSON.stringify({ token: resetToken, newPassword }) },
        false,
      );
      setInfoMessage(res.message);
      setMode('login');
      setPassword('');
      setResetToken('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Jeton invalide ou expiré.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-screen w-full items-center justify-center overflow-hidden bg-[#070709] px-4 py-8 sm:px-6 lg:px-10">
      {/* Real CHEZ LE BOSS exterior photograph preserved at full fidelity */}
      <img
        src={LOGIN_BACKGROUND_URL}
        alt="Façade extérieure CHEZ LE BOSS — RESTAURANT ROUGE"
        referrerPolicy="no-referrer"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center"
      />

      {/* Measured contrast scrim ensuring crisp readability on all devices */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[linear-gradient(125deg,rgba(7,7,9,0.92)_0%,rgba(7,7,9,0.72)_48%,rgba(7,7,9,0.88)_100%)]"
      />

      {/* Top right discrete PWA install action */}
      <div className="fixed right-4 top-4 z-20 sm:right-6 sm:top-6">
        <PWAInstallButton compact />
      </div>

      {/* Main split layout: Brand showcase (left on desktop) + Secure Auth Card (right) */}
      <div className="animate-rr-fade relative z-10 grid w-full max-w-[1120px] items-center gap-8 lg:grid-cols-12 lg:gap-12">
        {/* Left Brand Column */}
        <section className="flex flex-col items-center text-center lg:col-span-6 lg:items-start lg:text-left">
          <img
            src={BRAND_LOGO_URL}
            alt="Logo officiel RESTAURANT ROUGE"
            referrerPolicy="no-referrer"
            className="h-auto w-44 max-w-[240px] object-contain drop-shadow-[0_18px_40px_rgba(0,0,0,0.85)] sm:w-56 lg:w-64"
          />
          <h1 className="font-display mt-5 max-w-lg text-balance text-3xl font-semibold tracking-tight text-white sm:text-4xl lg:text-[42px] lg:leading-[1.12]">
            Pilotage d’entreprise, rigueur et contrôle.
          </h1>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-[#D4D4D8] sm:text-base">
            Espace de gestion sécurisé pour les équipes de RESTAURANT ROUGE.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-[#E2C275] lg:justify-start">
            <span>Agoenyive, Lomé</span>
            <span aria-hidden="true">·</span>
            <span>Devise FCFA (XOF)</span>
            <span aria-hidden="true">·</span>
            <span>Accès protégé</span>
          </div>
        </section>

        {/* Right Authentication Surface */}
        <section className="w-full lg:col-span-6">
          <div className="mx-auto w-full max-w-[440px] rounded-2xl border border-white/12 bg-[#0B0B0F]/88 p-6 shadow-[0_24px_64px_rgba(0,0,0,0.65)] backdrop-blur-md sm:p-8">
            {/* Subtle Gold Hairline Top */}
            <div className="mb-6 flex items-center justify-between border-b border-white/10 pb-4">
              <div>
                <h2 className="font-display text-2xl font-semibold text-white">
                  {mode === 'login' && 'Connexion'}
                  {mode === 'claim' && 'Configuration initiale'}
                  {mode === 'forgot' && 'Mot de passe oublié'}
                  {mode === 'reset' && 'Réinitialiser le mot de passe'}
                </h2>
                <p className="mt-1 text-xs text-[#A1A1AA]">
                  {mode === 'login' && 'Identifiez-vous pour accéder à votre espace autorisé.'}
                  {mode === 'claim' && 'Créez le premier compte Administrateur sécurisé.'}
                  {mode === 'forgot' && 'Enregistrez une demande de réinitialisation auprès de l’administrateur.'}
                  {mode === 'reset' && 'Saisissez le jeton sécurisé reçu et choisissez un nouveau mot de passe.'}
                </p>
              </div>
              <Lock className="h-5 w-5 shrink-0 text-[#C9A24B]" />
            </div>

            {!isOnline && (
              <div className="mb-4 flex items-center gap-2.5 rounded-lg border border-[#C9A24B]/35 bg-[#C9A24B]/10 px-3.5 py-2.5 text-xs text-[#E2C275]">
                <WifiOff className="h-4 w-4 shrink-0" />
                <span>Hors ligne : l’interface reste disponible, mais l’authentification nécessite une connexion active.</span>
              </div>
            )}

            {bootstrapError && !errorMessage && (
              <div className="mb-4 rounded-lg border border-[#C9A24B]/30 bg-[#C9A24B]/10 px-3.5 py-2.5 text-xs text-[#E2C275]">
                {bootstrapError}
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="mb-4 rounded-lg border border-[#C81E2B]/50 bg-[#C81E2B]/15 px-3.5 py-2.5 text-xs leading-relaxed text-[#FCA5A5]"
              >
                {errorMessage}
              </div>
            )}

            {infoMessage && (
              <div
                role="status"
                className="mb-4 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-emerald-200"
              >
                {infoMessage}
              </div>
            )}

            {/* LOGIN FORM */}
            {mode === 'login' && (
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div>
                  <label htmlFor="rr-identifier" className="mb-1.5 block text-xs font-medium text-[#E4E4E7]">
                    Identifiant ou email
                  </label>
                  <input
                    id="rr-identifier"
                    type="text"
                    required
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="ex. admin ou nom@restaurantrouge.tg"
                    className="w-full rounded-lg border border-white/12 bg-[#14141A] px-3.5 py-2.5 text-sm text-white placeholder-[#71717A] transition-colors focus:border-[#C9A24B] focus:outline-none focus:ring-1 focus:ring-[#C9A24B]"
                  />
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label htmlFor="rr-password" className="text-xs font-medium text-[#E4E4E7]">
                      Mot de passe
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        resetMessages();
                        setMode('forgot');
                      }}
                      className="text-xs text-[#E2C275] transition-colors hover:text-white"
                    >
                      Mot de passe oublié ?
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="rr-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••••"
                      className="w-full rounded-lg border border-white/12 bg-[#14141A] px-3.5 py-2.5 pr-10 text-sm text-white placeholder-[#71717A] transition-colors focus:border-[#C9A24B] focus:outline-none focus:ring-1 focus:ring-[#C9A24B]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#A1A1AA] hover:text-white"
                      aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting || !isOnline}
                  className="mt-2 inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[#C81E2B] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#DF2937] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A24B] disabled:cursor-not-allowed disabled:opacity-55"
                >
                  {submitting ? 'Vérification...' : 'Se connecter'}
                </button>

                <div className="relative my-4 flex items-center">
                  <div className="flex-1 border-t border-white/10" />
                  <span className="px-3 text-xs text-[#71717A]">ou</span>
                  <div className="flex-1 border-t border-white/10" />
                </div>

                <button
                  type="button"
                  disabled={submitting || !isOnline}
                  onClick={handleGoogleSignIn}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2.5 rounded-lg border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-medium text-[#F5F5F7] transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A24B] disabled:cursor-not-allowed disabled:opacity-55"
                >
                  <ShieldCheck className="h-4 w-4 text-[#C9A24B]" />
                  <span>Continuer avec Google</span>
                </button>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-[#A1A1AA]">
                  <button
                    type="button"
                    onClick={() => {
                      resetMessages();
                      setMode('reset');
                    }}
                    className="inline-flex items-center gap-1.5 hover:text-[#E2C275]"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    <span>J’ai un code de réinitialisation</span>
                  </button>
                  {requiresInitialAdminClaim && (
                    <button
                      type="button"
                      onClick={() => {
                        resetMessages();
                        setMode('claim');
                      }}
                      className="text-[#E2C275] hover:text-white"
                    >
                      Configuration initiale
                    </button>
                  )}
                </div>
              </form>
            )}

            {/* FIRST-RUN ADMIN CLAIM FORM */}
            {mode === 'claim' && (
              <form onSubmit={handleClaimAdminSubmit} className="space-y-3.5">
                <p className="rounded-lg border border-[#C9A24B]/30 bg-[#C9A24B]/10 px-3 py-2 text-xs leading-relaxed text-[#E2C275]">
                  Aucun compte administrateur n’est encore créé. Ce formulaire se verrouille automatiquement dès la validation.
                </p>
                <div>
                  <label htmlFor="claim-name" className="mb-1 block text-xs font-medium text-[#E4E4E7]">
                    Nom complet
                  </label>
                  <input
                    id="claim-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Direction RESTAURANT ROUGE"
                    className="w-full rounded-lg border border-white/12 bg-[#14141A] px-3.5 py-2 text-sm text-white placeholder-[#71717A] focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="claim-user" className="mb-1 block text-xs font-medium text-[#E4E4E7]">
                      Identifiant
                    </label>
                    <input
                      id="claim-user"
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="w-full rounded-lg border border-white/12 bg-[#14141A] px-3.5 py-2 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="claim-email" className="mb-1 block text-xs font-medium text-[#E4E4E7]">
                      Email
                    </label>
                    <input
                      id="claim-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@restaurantrouge.tg"
                      className="w-full rounded-lg border border-white/12 bg-[#14141A] px-3.5 py-2 text-sm text-white placeholder-[#71717A] focus:border-[#C9A24B] focus:outline-none"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="claim-pass" className="mb-1 block text-xs font-medium text-[#E4E4E7]">
                      Mot de passe
                    </label>
                    <input
                      id="claim-pass"
                      type="password"
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="10+ car., Maj, min, chiffre"
                      className="w-full rounded-lg border border-white/12 bg-[#14141A] px-3.5 py-2 text-sm text-white placeholder-[#71717A] focus:border-[#C9A24B] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="claim-confirm" className="mb-1 block text-xs font-medium text-[#E4E4E7]">
                      Confirmation
                    </label>
                    <input
                      id="claim-confirm"
                      type="password"
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Répéter le mot de passe"
                      className="w-full rounded-lg border border-white/12 bg-[#14141A] px-3.5 py-2 text-sm text-white placeholder-[#71717A] focus:border-[#C9A24B] focus:outline-none"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={submitting || !isOnline}
                  className="mt-1 inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[#C81E2B] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#DF2937] disabled:opacity-55"
                >
                  {submitting ? 'Initialisation...' : 'Créer le compte Administrateur'}
                </button>
                <div className="flex items-center justify-between pt-1 text-xs text-[#A1A1AA]">
                  <button
                    type="button"
                    onClick={() => {
                      resetMessages();
                      setMode('login');
                    }}
                    className="hover:text-white"
                  >
                    Déjà un compte ? Se connecter
                  </button>
                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={submitting || !isOnline}
                    className="text-[#E2C275] hover:text-white"
                  >
                    Continuer avec Google
                  </button>
                </div>
              </form>
            )}

            {/* FORGOT PASSWORD FORM */}
            {mode === 'forgot' && (
              <form onSubmit={handleForgotSubmit} className="space-y-4">
                <div>
                  <label htmlFor="forgot-email" className="mb-1.5 block text-xs font-medium text-[#E4E4E7]">
                    Adresse email associée au compte
                  </label>
                  <input
                    id="forgot-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nom@restaurantrouge.tg"
                    className="w-full rounded-lg border border-white/12 bg-[#14141A] px-3.5 py-2.5 text-sm text-white placeholder-[#71717A] focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting || !isOnline}
                  className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[#C81E2B] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#DF2937] disabled:opacity-55"
                >
                  {submitting ? 'Envoi...' : 'Enregistrer la demande'}
                </button>
                <div className="flex items-center justify-between pt-1 text-xs text-[#A1A1AA]">
                  <button
                    type="button"
                    onClick={() => {
                      resetMessages();
                      setMode('login');
                    }}
                    className="hover:text-white"
                  >
                    Retour à la connexion
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      resetMessages();
                      setMode('reset');
                    }}
                    className="text-[#E2C275] hover:text-white"
                  >
                    Saisir un code
                  </button>
                </div>
              </form>
            )}

            {/* RESET PASSWORD WITH TOKEN */}
            {mode === 'reset' && (
              <form onSubmit={handleResetConfirmSubmit} className="space-y-3.5">
                <div>
                  <label htmlFor="reset-token" className="mb-1 block text-xs font-medium text-[#E4E4E7]">
                    Jeton de réinitialisation
                  </label>
                  <input
                    id="reset-token"
                    type="text"
                    required
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    placeholder="Collez le code sécurisé fourni par l’administrateur"
                    className="w-full rounded-lg border border-white/12 bg-[#14141A] px-3.5 py-2.5 font-mono text-xs text-white placeholder-[#71717A] focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="reset-new-pass" className="mb-1 block text-xs font-medium text-[#E4E4E7]">
                    Nouveau mot de passe
                  </label>
                  <input
                    id="reset-new-pass"
                    type="password"
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="10+ caractères, Maj, min, chiffre"
                    className="w-full rounded-lg border border-white/12 bg-[#14141A] px-3.5 py-2 text-sm text-white placeholder-[#71717A] focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="reset-confirm-pass" className="mb-1 block text-xs font-medium text-[#E4E4E7]">
                    Confirmer le nouveau mot de passe
                  </label>
                  <input
                    id="reset-confirm-pass"
                    type="password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Répéter le mot de passe"
                    className="w-full rounded-lg border border-white/12 bg-[#14141A] px-3.5 py-2 text-sm text-white placeholder-[#71717A] focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting || !isOnline}
                  className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[#C81E2B] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#DF2937] disabled:opacity-55"
                >
                  {submitting ? 'Mise à jour...' : 'Mettre à jour le mot de passe'}
                </button>
                <div className="pt-1 text-center text-xs text-[#A1A1AA]">
                  <button
                    type="button"
                    onClick={() => {
                      resetMessages();
                      setMode('login');
                    }}
                    className="hover:text-white"
                  >
                    Retour à la connexion
                  </button>
                </div>
              </form>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
