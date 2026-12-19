import React, { useEffect, useMemo, useState } from 'react';
import { Check, Lock, Save } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { PermissionRecord, RoleRecord } from '../types/app';

export const RolesPage: React.FC = () => {
  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [permissions, setPermissions] = useState<PermissionRecord[]>([]);
  const [selectedRoleId, setSelectedRoleId] = useState<number>(0);
  const [draftPermissionIds, setDraftPermissionIds] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadMatrix = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ roles: RoleRecord[]; permissions: PermissionRecord[] }>(
        '/api/roles',
      );
      setRoles(data.roles);
      setPermissions(data.permissions);
      const initialRole = data.roles.find((r) => r.id === selectedRoleId) ?? data.roles[0];
      if (initialRole) {
        setSelectedRoleId(initialRole.id);
        setDraftPermissionIds(new Set(initialRole.permissionIds));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de chargement des rôles.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMatrix();
  }, []);

  const selectedRole = useMemo(
    () => roles.find((r) => r.id === selectedRoleId) ?? null,
    [roles, selectedRoleId],
  );

  const groupedPermissions = useMemo(() => {
    const map = new Map<string, PermissionRecord[]>();
    for (const perm of permissions) {
      const list = map.get(perm.module) ?? [];
      list.push(perm);
      map.set(perm.module, list);
    }
    return Array.from(map.entries());
  }, [permissions]);

  const selectRole = (role: RoleRecord) => {
    setSelectedRoleId(role.id);
    setDraftPermissionIds(new Set(role.permissionIds));
    setNotice(null);
    setError(null);
  };

  const togglePermission = (perm: PermissionRecord) => {
    if (
      selectedRole?.code === 'ADMINISTRATEUR' &&
      ['dashboard.view', 'users.manage', 'roles.manage', 'audit.view'].includes(perm.code)
    ) {
      return;
    }
    setDraftPermissionIds((prev) => {
      const next = new Set(prev);
      if (next.has(perm.id)) {
        next.delete(perm.id);
      } else {
        next.add(perm.id);
      }
      return next;
    });
  };

  const handleSave = async () => {
    if (!selectedRole) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ permissionIds: number[] }>(
        `/api/roles/${selectedRole.id}/permissions`,
        {
          method: 'PUT',
          body: JSON.stringify({ permissionIds: Array.from(draftPermissionIds) }),
        },
      );
      setRoles((prev) =>
        prev.map((r) =>
          r.id === selectedRole.id ? { ...r, permissionIds: res.permissionIds } : r,
        ),
      );
      setDraftPermissionIds(new Set(res.permissionIds));
      setNotice(`Permissions enregistrées côté serveur pour le rôle ${selectedRole.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Échec de l’enregistrement.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="animate-rr-fade space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-white/8 pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-3xl font-semibold text-white">Rôles & Permissions</h1>
          <p className="mt-1 text-sm text-[#A1A1AA]">
            Toutes les autorisations sont vérifiées côté serveur avant chaque requête.
          </p>
        </div>
        <button
          type="button"
          disabled={saving || !selectedRole}
          onClick={() => void handleSave()}
          className="inline-flex min-h-[42px] items-center justify-center gap-2 self-start whitespace-nowrap rounded-lg bg-[#C81E2B] px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-[#DF2937] disabled:opacity-55 sm:self-auto"
        >
          <Save className="h-4 w-4" />
          <span>{saving ? 'Enregistrement...' : 'Enregistrer'}</span>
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

      {/* Role selector bar */}
      <div className="flex flex-wrap gap-2">
        {roles.map((role) => {
          const isSelected = role.id === selectedRoleId;
          return (
            <button
              key={role.id}
              type="button"
              onClick={() => selectRole(role)}
              className={`min-h-[40px] whitespace-nowrap rounded-lg border px-4 py-2 text-sm font-medium transition-colors ${
                isSelected
                  ? 'border-[#C9A24B]/50 bg-[#C9A24B]/12 text-[#E2C275]'
                  : 'border-white/10 bg-[#0E0E12] text-[#A1A1AA] hover:border-white/20 hover:text-white'
              }`}
            >
              {role.name}
            </button>
          );
        })}
      </div>

      {selectedRole && (
        <div className="rounded-xl border border-white/8 bg-[#0E0E12] px-5 py-4">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-base font-semibold text-white">{selectedRole.name}</h2>
              <p className="mt-0.5 text-xs text-[#A1A1AA]">{selectedRole.description}</p>
            </div>
            <p className="font-mono font-tabular text-xs text-[#E2C275]">
              {draftPermissionIds.size} / {permissions.length} permissions actives
            </p>
          </div>
        </div>
      )}

      {loading ? (
        <div className="h-64 animate-pulse rounded-xl border border-white/8 bg-[#0E0E12]" />
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {groupedPermissions.map(([moduleName, perms]) => (
            <section
              key={moduleName}
              className="rounded-xl border border-white/8 bg-[#0E0E12] p-5"
            >
              <h3 className="mb-4 border-b border-white/8 pb-3 text-sm font-semibold text-white">
                {moduleName}
              </h3>
              <div className="space-y-2.5">
                {perms.map((perm) => {
                  const checked = draftPermissionIds.has(perm.id);
                  const lockedAdminPerm =
                    selectedRole?.code === 'ADMINISTRATEUR' &&
                    ['dashboard.view', 'users.manage', 'roles.manage', 'audit.view'].includes(
                      perm.code,
                    );
                  return (
                    <button
                      key={perm.id}
                      type="button"
                      disabled={lockedAdminPerm}
                      onClick={() => togglePermission(perm)}
                      className={`flex w-full items-start justify-between gap-3 rounded-lg border px-3.5 py-3 text-left transition-colors ${
                        checked
                          ? 'border-[#C9A24B]/35 bg-[#C9A24B]/8'
                          : 'border-white/6 bg-white/[0.015] hover:border-white/15'
                      } ${lockedAdminPerm ? 'cursor-not-allowed opacity-80' : ''}`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-white">{perm.label}</span>
                          {perm.isSensitive && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-[#E2C275]">
                              <Lock className="h-3 w-3" />
                              Sensible
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-[#A1A1AA]">{perm.description}</p>
                      </div>
                      <span
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                          checked
                            ? 'border-[#C9A24B] bg-[#C9A24B] text-[#070709]'
                            : 'border-white/25 bg-transparent'
                        }`}
                      >
                        {checked && <Check className="h-3.5 w-3.5 stroke-[2.5]" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};
