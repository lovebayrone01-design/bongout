import React, { useEffect, useState } from 'react';
import { Copy, KeyRound, LockOpen, Plus, ShieldAlert, UserCheck, UserX, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateTimeLome } from '../lib/format';
import type { ManagedUser, RoleRecord } from '../types/app';

export const UsersPage: React.FC = () => {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState<number>(0);
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const [issuedReset, setIssuedReset] = useState<{
    userName: string;
    token: string;
    expiresAt: string;
  } | null>(null);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [usersRes, rolesRes] = await Promise.all([
        apiFetch<{ users: ManagedUser[] }>('/api/users'),
        apiFetch<{ roles: RoleRecord[] }>('/api/roles'),
      ]);
      setUsers(usersRes.users);
      setRoles(rolesRes.roles);
      if (rolesRes.roles.length > 0 && roleId === 0) {
        const defaultRole =
          rolesRes.roles.find((r) => r.code === 'CAISSIER') ?? rolesRes.roles[0]!;
        setRoleId(defaultRole.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de chargement des utilisateurs.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          fullName,
          username,
          email,
          roleId,
          password,
          mustChangePassword: true,
        }),
      });
      setShowCreateModal(false);
      setFullName('');
      setUsername('');
      setEmail('');
      setPassword('');
      setNotice('Utilisateur créé avec succès.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de créer le compte.');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateUser = async (
    targetId: string,
    payload: { roleId?: number; isActive?: boolean; unlockAccount?: boolean },
    successMsg: string,
  ) => {
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/users/${targetId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setNotice(successMsg);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mise à jour impossible.');
    }
  };

  const handleIssueResetToken = async (userItem: ManagedUser) => {
    setError(null);
    try {
      const res = await apiFetch<{ token: string; expiresAt: string }>(
        `/api/users/${userItem.id}/reset-token`,
        { method: 'POST' },
      );
      setIssuedReset({
        userName: userItem.fullName,
        token: res.token,
        expiresAt: res.expiresAt,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de générer le jeton.');
    }
  };

  const copyToken = async (token: string) => {
    try {
      await navigator.clipboard.writeText(token);
      setNotice('Code copié dans le presse-papiers.');
    } catch {
      setNotice('Copiez le code manuellement ci-dessus.');
    }
  };

  return (
    <div className="animate-rr-fade space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-white/8 pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-3xl font-semibold text-white">Utilisateurs</h1>
          <p className="mt-1 text-sm text-[#A1A1AA]">
            Création des comptes équipe, attribution des rôles, déblocage et réinitialisation sécurisée.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreateModal(true)}
          className="inline-flex min-h-[42px] items-center justify-center gap-2 self-start whitespace-nowrap rounded-lg bg-[#C81E2B] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#DF2937] sm:self-auto"
        >
          <Plus className="h-4 w-4" />
          <span>Nouvel utilisateur</span>
        </button>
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

      {/* Users Table */}
      <div className="overflow-hidden rounded-xl border border-white/8 bg-[#0E0E12]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-white/8 text-xs font-medium text-[#A1A1AA]">
                <th className="px-5 py-3.5">Utilisateur</th>
                <th className="px-5 py-3.5">Rôle</th>
                <th className="px-5 py-3.5">Statut</th>
                <th className="px-5 py-3.5">Dernière connexion</th>
                <th className="px-5 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-sm text-[#71717A]">
                    Chargement des comptes...
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-sm text-[#71717A]">
                    Aucun utilisateur trouvé.
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const isLocked = Boolean(u.lockedUntil && new Date(u.lockedUntil) > new Date());
                  return (
                    <tr key={u.id} className="transition-colors hover:bg-white/[0.02]">
                      <td className="px-5 py-4">
                        <p className="font-medium text-white">{u.fullName}</p>
                        <p className="text-xs text-[#A1A1AA]">
                          {u.username ? `${u.username} · ` : ''}
                          {u.email}
                        </p>
                      </td>
                      <td className="px-5 py-4">
                        <select
                          value={u.roleId}
                          aria-label={`Rôle de ${u.fullName}`}
                          onChange={(e) =>
                            void handleUpdateUser(
                              u.id,
                              { roleId: Number(e.target.value) },
                              `Rôle mis à jour pour ${u.fullName}.`,
                            )
                          }
                          className="rounded-lg border border-white/12 bg-[#16161E] px-2.5 py-1.5 text-xs text-white focus:border-[#C9A24B] focus:outline-none"
                        >
                          {roles.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-5 py-4 text-xs">
                        {isLocked ? (
                          <span className="inline-flex items-center gap-1.5 text-[#FCA5A5]">
                            <ShieldAlert className="h-3.5 w-3.5" />
                            Verrouillé ({u.failedLoginAttempts} échecs)
                          </span>
                        ) : u.isActive ? (
                          <span className="text-emerald-300">Actif</span>
                        ) : (
                          <span className="text-[#A1A1AA]">Désactivé</span>
                        )}
                      </td>
                      <td className="px-5 py-4 font-mono font-tabular text-xs text-[#A1A1AA]">
                        {formatDateTimeLome(u.lastLoginAt)}
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex items-center justify-end gap-2">
                          {isLocked && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleUpdateUser(
                                  u.id,
                                  { unlockAccount: true },
                                  `Compte ${u.fullName} débloqué.`,
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-[#C9A24B]/35 bg-[#C9A24B]/10 px-2.5 py-1.5 text-xs text-[#E2C275] hover:bg-[#C9A24B]/20"
                              title="Débloquer ce compte"
                            >
                              <LockOpen className="h-3.5 w-3.5" />
                              <span>Débloquer</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleIssueResetToken(u)}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-white/[0.03] px-2.5 py-1.5 text-xs text-[#E4E4E7] hover:bg-white/10"
                            title="Générer un code de réinitialisation"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                            <span>Réinitialiser</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleUpdateUser(
                                u.id,
                                { isActive: !u.isActive },
                                u.isActive
                                  ? `Compte ${u.fullName} désactivé.`
                                  : `Compte ${u.fullName} réactivé.`,
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-white/[0.03] px-2.5 py-1.5 text-xs text-[#D4D4D8] hover:bg-white/10"
                            title={u.isActive ? 'Désactiver' : 'Réactiver'}
                          >
                            {u.isActive ? (
                              <UserX className="h-3.5 w-3.5 text-[#FCA5A5]" />
                            ) : (
                              <UserCheck className="h-3.5 w-3.5 text-emerald-300" />
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create User Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Créer un utilisateur"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/12 bg-[#0F0F14] p-6 shadow-2xl">
            <div className="mb-5 flex items-center justify-between border-b border-white/8 pb-4">
              <h2 className="font-display text-xl font-semibold text-white">Nouvel utilisateur</h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg p-1.5 text-[#A1A1AA] hover:bg-white/5 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateUser} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#E4E4E7]">Nom complet</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full rounded-lg border border-white/12 bg-[#16161E] px-3.5 py-2.5 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#E4E4E7]">Identifiant</label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="ex. caisse1"
                    className="w-full rounded-lg border border-white/12 bg-[#16161E] px-3.5 py-2.5 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#E4E4E7]">Rôle</label>
                  <select
                    value={roleId}
                    onChange={(e) => setRoleId(Number(e.target.value))}
                    className="w-full rounded-lg border border-white/12 bg-[#16161E] px-3 py-2.5 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                  >
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#E4E4E7]">Adresse email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-white/12 bg-[#16161E] px-3.5 py-2.5 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#E4E4E7]">
                  Mot de passe temporaire
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min. 10 car., Maj, min, chiffre"
                  className="w-full rounded-lg border border-white/12 bg-[#16161E] px-3.5 py-2.5 text-sm text-white focus:border-[#C9A24B] focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-lg border border-white/12 px-4 py-2 text-sm text-[#D4D4D8] hover:bg-white/5"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-[#C81E2B] px-5 py-2 text-sm font-semibold text-white hover:bg-[#DF2937] disabled:opacity-55"
                >
                  {saving ? 'Création...' : 'Créer le compte'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Issued Password Reset Token Modal */}
      {issuedReset && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#C9A24B]/30 bg-[#0F0F14] p-6 shadow-2xl">
            <h2 className="font-display text-xl font-semibold text-white">
              Code de réinitialisation généré
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#A1A1AA]">
              Transmettez ce code à usage unique à <strong className="text-white">{issuedReset.userName}</strong>.
              Il expire le {formatDateTimeLome(issuedReset.expiresAt)}.
            </p>
            <div className="mt-4 flex items-center justify-between gap-2 rounded-lg border border-white/12 bg-[#16161E] px-3.5 py-3">
              <code className="break-all font-mono text-xs text-[#E2C275]">{issuedReset.token}</code>
              <button
                type="button"
                onClick={() => void copyToken(issuedReset.token)}
                className="shrink-0 rounded-lg p-1.5 text-[#D4D4D8] hover:bg-white/10"
                aria-label="Copier le code"
              >
                <Copy className="h-4 w-4" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => setIssuedReset(null)}
              className="mt-5 w-full rounded-lg bg-[#C81E2B] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#DF2937]"
            >
              Fermer
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
