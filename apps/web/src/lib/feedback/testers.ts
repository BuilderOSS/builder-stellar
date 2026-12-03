import { audit, query, transaction } from '@/lib/appdata/db';

import type { Tester } from './contract';
import { FeedbackError } from './reports';

type TesterRow = { address: string; label: string | null; granted_by: string | null; created_at: Date };

const tester = (r: TesterRow): Tester => ({
  address: r.address,
  label: r.label,
  grantedBy: r.granted_by,
  createdAt: r.created_at.toISOString()
});

export async function listTesters(): Promise<Tester[]> {
  const rows = await query<TesterRow>(
    'SELECT address, label, granted_by, created_at FROM appdata.feedback_testers ORDER BY created_at DESC'
  );
  return rows.map(tester);
}

/**
 * Give an account the Flag it tab. The role grants nothing else: no admin check anywhere reads the
 * tester list. `actor` is the admin, or null for the command line. Audited.
 */
export async function addTester(actor: string | null, address: string, label: string | null): Promise<Tester> {
  return transaction(async (db) => {
    const [row] = await query<TesterRow>(
      `INSERT INTO appdata.feedback_testers (address, label, granted_by) VALUES ($1, $2, $3)
       ON CONFLICT (address) DO NOTHING RETURNING address, label, granted_by, created_at`,
      [address, label, actor],
      db
    );
    if (!row) throw new FeedbackError(409, 'ALREADY_TESTER', 'That account is already a tester.');
    await audit(db, { actor, action: 'feedback.tester.add', target: address, after: { label } });
    return tester(row);
  });
}

/** Take the tab away. Their reports stay. Audited. */
export async function removeTester(actor: string | null, address: string): Promise<void> {
  await transaction(async (db) => {
    const [row] = await query<TesterRow>(
      'DELETE FROM appdata.feedback_testers WHERE address = $1 RETURNING address, label, granted_by, created_at',
      [address],
      db
    );
    if (!row) throw new FeedbackError(404, 'NOT_FOUND', 'That account is not a tester.');
    await audit(db, { actor, action: 'feedback.tester.remove', target: address, before: { label: row.label } });
  });
}
