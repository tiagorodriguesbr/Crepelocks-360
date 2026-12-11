import { BOOTSTRAPPED_ADMIN_EMAIL, BOOTSTRAPPED_ADMIN_UIDS } from './firebase';
import {
  type ModuleId,
  type PermissionLevel,
  type StoreUnit,
  type UserProfile,
} from '../types/unified';

export function normalizeEmail(email: string | null | undefined): string {
  return (email || '').trim().toLowerCase();
}

export function emailToInviteId(email: string): string {
  return normalizeEmail(email).replace(/[^a-z0-9]/g, '_');
}

export function isBootstrappedAdminEmail(email: string | null | undefined): boolean {
  return normalizeEmail(email) === normalizeEmail(BOOTSTRAPPED_ADMIN_EMAIL);
}

export function isBootstrappedAdminUid(uid: string | null | undefined): boolean {
  if (!uid) return false;
  return (BOOTSTRAPPED_ADMIN_UIDS as readonly string[]).includes(uid.trim());
}

export function isBootstrappedAdminUser(
  email: string | null | undefined,
  uid?: string | null,
): boolean {
  return isBootstrappedAdminEmail(email) || isBootstrappedAdminUid(uid);
}

export function isEffectiveFullAdmin(user: UserProfile | null | undefined): boolean {
  if (!user) return false;
  if (isBootstrappedAdminUser(user.email, user.uid)) return true;
  if (!user.active) return false;
  return (
    user.role === 'socio' ||
    user.role === 'diretor' ||
    user.fullAccessEnabled === true
  );
}

export function getModuleLevel(
  user: UserProfile | null | undefined,
  moduleId: ModuleId,
): PermissionLevel {
  if (!user) return 'none';
  if (isEffectiveFullAdmin(user)) return 'admin';
  if (!user.active) return 'none';
  return user.modulePermissions?.[moduleId] ?? 'none';
}

export function canViewModule(
  user: UserProfile | null | undefined,
  moduleId: ModuleId,
): boolean {
  const lvl = getModuleLevel(user, moduleId);
  return lvl === 'view' || lvl === 'edit' || lvl === 'admin';
}

export function canEditModule(
  user: UserProfile | null | undefined,
  moduleId: ModuleId,
): boolean {
  const lvl = getModuleLevel(user, moduleId);
  return lvl === 'edit' || lvl === 'admin';
}

export function canAdminModule(
  user: UserProfile | null | undefined,
  moduleId: ModuleId,
): boolean {
  return getModuleLevel(user, moduleId) === 'admin';
}

export function canAccessStore(
  user: UserProfile | null | undefined,
  storeId: string,
): boolean {
  if (!user) return false;
  if (isEffectiveFullAdmin(user)) return true;
  if (!user.active) return false;
  if (user.allStores) return true;
  return (user.allowedStoreIds || []).includes(storeId);
}

export function getAccessibleStores(
  user: UserProfile | null | undefined,
  stores: StoreUnit[],
): StoreUnit[] {
  if (!user || !user.active) return [];
  if (isEffectiveFullAdmin(user) || user.allStores) return stores;
  const allowed = new Set(user.allowedStoreIds || []);
  return stores.filter((s) => allowed.has(s.id));
}
