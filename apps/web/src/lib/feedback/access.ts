import { Client as ManagerClient } from '@builder-stellar/manager-bindings';

import { query } from '@/lib/appdata/db';
import { getPlatformConfig } from '@/lib/platform/config';

import type { FeedbackAccess } from './contract';

/** How long the Manager's admin is trusted before it is read from chain again. */
const ADMIN_TTL_MS = 60_000;
let cachedAdmin: { admin: string | null; at: number } | null = null;

/**
 * The platform admin, read live from the Manager (`get_admin`) and kept for a minute. This is the
 * only server-side admin check in the app: the platform page itself is public and its actions
 * need the admin wallet to sign. A failed read is not cached, and counts as no admin.
 *
 * In development only, DEV_PLATFORM_ADMIN names an account to treat as the admin instead, so the
 * inbox can be tried with a test wallet. Production builds ignore it.
 */
export async function platformAdmin(now = Date.now()): Promise<string | null> {
  const devAdmin = process.env.DEV_PLATFORM_ADMIN?.trim();
  if (devAdmin && process.env.NODE_ENV !== 'production') return devAdmin;
  if (cachedAdmin && now - cachedAdmin.at < ADMIN_TTL_MS) return cachedAdmin.admin;
  const config = getPlatformConfig();
  const manager = new ManagerClient({
    contractId: config.managerAddress,
    rpcUrl: config.rpcUrl,
    networkPassphrase: config.passphrase,
    allowHttp: config.rpcUrl.startsWith('http://')
  });
  const { result } = await manager.get_admin();
  cachedAdmin = { admin: result || null, at: now };
  return cachedAdmin.admin;
}

/** Forget the cached admin (tests). */
export function resetPlatformAdminCache() {
  cachedAdmin = null;
}

export async function isPlatformAdmin(address: string): Promise<boolean> {
  try {
    return (await platformAdmin()) === address;
  } catch (error) {
    console.error('[feedback] Manager admin read failed:', error);
    return false;
  }
}

/** Testers see the Flag it tab; the platform admin always does, and also reads the inbox. */
export async function accessFor(address: string): Promise<Omit<FeedbackAccess, 'enabled'>> {
  const admin = await isPlatformAdmin(address);
  if (admin) return { tester: true, admin: true };
  const rows = await query<{ found: number }>('SELECT 1 AS found FROM appdata.feedback_testers WHERE address = $1', [
    address
  ]);
  return { tester: rows.length > 0, admin: false };
}
