'use client';

import { UserPlus, UserX } from 'lucide-react';
import { useState } from 'react';
import { css } from 'styled-system/css';

import {
  Address,
  Button,
  Callout,
  ConfirmAction,
  Field,
  IconButton,
  ListRow,
  Section,
  Skeleton
} from '@/components/ui';
import { FieldHelperText, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { feedbackApi, FeedbackRequestError, useTesters } from '@/lib/feedback/client';
import { when } from '@/lib/feedback/format';
import { toaster } from '@/lib/toaster';

const form = css({ display: 'grid', gap: '3', md: { gridTemplateColumns: '2fr 1fr auto', alignItems: 'end' } });

/**
 * Who sees the Flag it tab on this site, besides the platform admin. Adding someone grants the tab
 * and nothing else; removing them keeps their flags. Both are written to the audit trail.
 */
export function FeedbackTesters({ admin }: { admin: string }) {
  const testers = useTesters();
  const [address, setAddress] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function add() {
    setBusy(true);
    setError('');
    try {
      await feedbackApi.addTester(address.trim(), label.trim());
      setAddress('');
      setLabel('');
      await testers.mutate();
      toaster.create({ type: 'success', title: 'Tester added', duration: 3000 });
    } catch (e) {
      setError(e instanceof FeedbackRequestError ? e.message : 'That did not save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(who: string) {
    try {
      await feedbackApi.removeTester(who);
      await testers.mutate();
    } catch (e) {
      toaster.create({
        type: 'error',
        title: 'The tester was not removed',
        description: e instanceof FeedbackRequestError ? e.message : undefined
      });
    }
  }

  return (
    <Section
      id="testers"
      title="Testers"
      description="Accounts that see the Flag it tab on this site. It grants nothing else."
    >
      <ListRow title={<Address value={admin} compact />} meta="Platform admin: always sees the tab" />
      {testers.error ? (
        <Callout variant="error" title="The tester list did not load" description="Try again in a moment." />
      ) : !testers.data ? (
        <Skeleton className={css({ height: '16', borderRadius: 'card' })} />
      ) : (
        testers.data.testers.map((t) => (
          <ListRow
            key={t.address}
            title={<Address value={t.address} compact />}
            meta={`${t.label ? `${t.label}, ` : ''}added ${when(t.createdAt)}`}
            trailing={
              <ConfirmAction
                trigger={
                  <IconButton label={`Remove ${t.label ?? 'this tester'}`} size="sm">
                    <UserX aria-hidden="true" />
                  </IconButton>
                }
                title="Remove this tester?"
                description="They stop seeing the Flag it tab. Their flags stay in the inbox."
                confirmLabel="Remove tester"
                onConfirm={() => remove(t.address)}
              />
            }
          />
        ))
      )}
      <form
        className={form}
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <Field>
          <FieldLabel htmlFor="tester-address">Account address</FieldLabel>
          <Input
            id="tester-address"
            placeholder="G…"
            autoComplete="off"
            spellCheck={false}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="tester-label">Name (optional)</FieldLabel>
          <Input id="tester-label" maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} />
        </Field>
        <Button type="submit" variant="secondary" disabled={!address.trim()} loading={busy}>
          <UserPlus aria-hidden="true" />
          Add tester
        </Button>
      </form>
      {error ? <FieldHelperText tone="error">{error}</FieldHelperText> : null}
    </Section>
  );
}
