import React, { useState } from 'react';
import { Lock, LogOut, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { BRAND_LOGO_URL } from '../../lib/format';

export const LockScreen: React.FC = () => {
  const { user, unlockSession, logout } = useAuth();
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user || !user.isLocked) {
    return null;
  }

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await unlockSession(password);
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Échec du déverrouillage.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleUnlock = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await unlockSession();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ré-authentification annulée.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#070709]/95 p-4 backdrop-blur-lg"
      role="dialog"
      aria-modal="true"
      aria-label="Session verrouillée"
    >
      <div className="w-full max-w-sm rounded-2xl border border-[#C9A24B]/25 bg-[#0F0F14] p-7 text-center shadow-2xl">
        <img
          src={BRAND_LOGO_URL}
          alt="RESTAURANT ROUGE"
          referrerPolicy="no-referrer"
          className="mx-auto h-20 w-auto object-contain"
        />
        <div className="mt-4 flex items-center justify-center gap-2 text-[#E2C275]">
          <Lock className="h-4 w-4" />
          <h2 className="font-display text-xl font-semibold text-white">Session verrouillée</h2>
        </div>
        <p className="mt-2 text-xs text-[#A1A1AA]">
          {user.fullName} · {user.roleName}
        </p>

        {error && (
          <div className="mt-4 rounded-lg border border-[#C81E2B]/50 bg-[#C81E2B]/15 px-3 py-2 text-xs text-[#FCA5A5]">
            {error}
          </div>
        )}

        {user.authProvider === 'password' ? (
          <form onSubmit={handleUnlock} className="mt-5 space-y-3 text-left">
            <label htmlFor="unlock-pass" className="block text-xs font-medium text-[#D4D4D8]">
              Mot de passe
            </label>
            <input
              id="unlock-pass"
              type="password"
              required
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Saisissez votre mot de passe"
              className="w-full rounded-lg border border-white/12 bg-[#16161E] px-3.5 py-2.5 text-sm text-white placeholder-[#71717A] focus:border-[#C9A24B] focus:outline-none"
            />
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[#C81E2B] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#DF2937] disabled:opacity-55"
            >
              {submitting ? 'Vérification...' : 'Déverrouiller'}
            </button>
          </form>
        ) : (
          <button
            type="button"
            disabled={submitting}
            onClick={handleGoogleUnlock}
            className="mt-5 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#C81E2B] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#DF2937] disabled:opacity-55"
          >
            <ShieldCheck className="h-4 w-4" />
            <span>{submitting ? 'Vérification...' : 'Confirmer avec Google'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => void logout()}
          className="mt-4 inline-flex items-center gap-1.5 text-xs text-[#A1A1AA] transition-colors hover:text-white"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Se déconnecter</span>
        </button>
      </div>
    </div>
  );
};
