import React, { useEffect, useState } from 'react';
import { HardDrive, KeyRound, Save } from 'lucide-react';
import { PWAInstallButton } from '../components/pwa/PWAInstallButton';
import { useAuth } from '../context/AuthContext';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { apiFetch } from '../lib/api';
import { getLocalOfflineStats } from '../lib/db-local';
import { formatDateTimeLome } from '../lib/format';
import type { SettingItem } from '../types/app';

export const SettingsPage: React.FC = () => {
  const { user, hasPermission, refreshSession } = useAuth();
  const isOnline = useOnlineStatus();

  const [settings, setSettings] = useState<SettingItem[]>([]);
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [offlineStats, setOfflineStats] = useState<{
    pendingQueueCount: number;
    lastBootAt: string | null;
  }>({ pendingQueueCount: 0, lastBootAt: null });

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [savingSettings, setSavingSettings] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const canEditSettings = hasPermission('settings.manage');

  useEffect(() => {
    const loadAll = async () => {
      try {
        const [stats, settingsRes] = await Promise.all([
          getLocalOfflineStats(),
          apiFetch<{ settings: SettingItem[] }>('/api/settings'),
        ]);
        setOfflineStats(stats);
        setSettings(settingsRes.settings);
        setDraftValues(
          Object.fromEntries(settingsRes.settings.map((s) => [s.key, s.value])),
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erreur de chargement des paramètres.');
      }
    };
    void loadAll();
  }, []);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setError(null);
    setNotice(null);
    try {
      const updates = Object.entries(draftValues).map(([key, value]) => ({ key, value }));
      const res = await apiFetch<{ settings: SettingItem[] }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ updates }),
      });
      setSettings(res.settings);
      await refreshSession();
      setNotice('Paramètres enregistrés avec succès.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de sauvegarder.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (newPassword !== confirmPassword) {
      setError('Les deux mots de passe ne correspondent pas.');
      return;
    }
    setSavingPassword(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: currentPassword || undefined,
          newPassword,
        }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Modification impossible.');
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <div className="animate-rr-fade space-y-8">
      <div className="border-b border-white/8 pb-5">
        <h1 className="font-display text-3xl font-semibold text-white">Paramètres</h1>
        <p className="mt-1 text-sm text-[#A1A1AA]">
          Identité, devise FCFA (XOF), fuseau Africa/Lome, sécurité de session et application hors ligne.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-[#C81E2B]/40 bg-[#C81E2B]/12 px-4 py-3 text-sm text-[#FCA5A5]">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Global Restaurant Configuration */}
        <section className="rounded-xl border border-white/8 bg-[#0E0E12] p-6 lg:col-span-7">
          <h2 className="mb-5 border-b border-white/8 pb-3 text-sm font-semibold text-white">
            Configuration générale & Sécurité
          </h2>

          <form onSubmit={handleSaveSettings} className="space-y-4">
            {settings.map((item) => (
              <div key={item.key}>
                <label className="mb-1 block text-xs font-medium text-[#E4E4E7]">
                  {item.description ?? item.key}
                </label>
                <input
                  type="text"
                  disabled={!canEditSettings}
                  value={draftValues[item.key] ?? ''}
                  onChange={(e) =>
                    setDraftValues((prev) => ({ ...prev, [item.key]: e.target.value }))
                  }
                  className="w-full rounded-lg border border-white/12 bg-[#16161E] px-3.5 py-2.5 text-sm text-white focus:border-[#C9A24B] focus:outline-none disabled:opacity-60"
                />
              </div>
            ))}

            {canEditSettings ? (
              <div className="pt-2">
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#C81E2B] px-5 py-2 text-sm font-semibold text-white hover:bg-[#DF2937] disabled:opacity-55"
                >
                  <Save className="h-4 w-4" />
                  <span>{savingSettings ? 'Enregistrement...' : 'Enregistrer les paramètres'}</span>
                </button>
              </div>
            ) : (
              <p className="text-xs text-[#71717A]">
                Seul un administrateur peut modifier la configuration globale.
              </p>
            )}
          </form>
        </section>

        {/* Right Column: Personal Security + Offline PWA */}
        <div className="space-y-6 lg:col-span-5">
          {/* PWA & IndexedDB Offline Readiness */}
          <section className="rounded-xl border border-white/8 bg-[#0E0E12] p-6">
            <div className="mb-4 flex items-center gap-2 border-b border-white/8 pb-3">
              <HardDrive className="h-4 w-4 text-[#C9A24B]" />
              <h2 className="text-sm font-semibold text-white">Application PWA & Hors ligne</h2>
            </div>

            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-[#A1A1AA]">Connexion actuelle</dt>
                <dd className={isOnline ? 'text-emerald-300' : 'text-[#E2C275]'}>
                  {isOnline ? 'En ligne' : 'Hors ligne'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#A1A1AA]">Éléments en file locale</dt>
                <dd className="font-mono font-tabular text-white">
                  {offlineStats.pendingQueueCount}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#A1A1AA]">Dernier démarrage local</dt>
                <dd className="font-mono font-tabular text-[#D4D4D8]">
                  {formatDateTimeLome(offlineStats.lastBootAt)}
                </dd>
              </div>
            </dl>

            <div className="mt-5">
              <PWAInstallButton />
            </div>
          </section>

          {/* Personal Password Change */}
          <section className="rounded-xl border border-white/8 bg-[#0E0E12] p-6">
            <div className="mb-4 flex items-center gap-2 border-b border-white/8 pb-3">
              <KeyRound className="h-4 w-4 text-[#C9A24B]" />
              <h2 className="text-sm font-semibold text-white">Mon mot de passe</h2>
            </div>

            <form onSubmit={handleChangePassword} className="space-y-3">
              {user?.authProvider === 'password' && (
                <div>
                  <label className="mb-1 block text-xs text-[#D4D4D8]">Mot de passe actuel</label>
                  <input
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full rounded-lg border border-white/12 bg-[#16161E] px-3 py-2 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">Nouveau mot de passe</label>
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min. 10 car., Maj, min, chiffre"
                  className="w-full rounded-lg border border-white/12 bg-[#16161E] px-3 py-2 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-[#D4D4D8]">Confirmer</label>
                <input
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full rounded-lg border border-white/12 bg-[#16161E] px-3 py-2 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={savingPassword}
                className="mt-1 inline-flex min-h-[42px] w-full items-center justify-center rounded-lg border border-[#C9A24B]/40 bg-[#C9A24B]/10 px-4 py-2 text-sm font-medium text-[#E2C275] hover:bg-[#C9A24B]/20 disabled:opacity-55"
              >
                {savingPassword ? 'Mise à jour...' : 'Modifier le mot de passe'}
              </button>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
};
