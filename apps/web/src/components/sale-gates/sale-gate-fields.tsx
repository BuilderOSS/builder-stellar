'use client';

import { useState } from 'react';
import { Stack } from 'styled-system/jsx';

import { Button, Callout, ChoiceGroup, FieldHelperText, FieldLabel, Textarea } from '@/components/ui';
import {
  buildAllowlistTree,
  GATE_DESCRIPTION,
  GATE_LABEL,
  parseAllowlistAddresses,
  type SaleGateKind
} from '@/lib/sale-gates/gate';
import { uploadFile } from '@/lib/upload-image';

/** A gate as a form holds it: the published root and URI once the invite list is uploaded. */
export type SaleGateDraft = {
  kind: SaleGateKind;
  /** The pasted addresses, kept so an edit can republish. */
  addresses: string;
  root: string;
  treeUri: string;
};

export const OPEN_GATE_DRAFT: SaleGateDraft = { kind: 'open', addresses: '', root: '', treeUri: '' };

const ORDER: SaleGateKind[] = ['open', 'holders', 'allowlist'];

/**
 * "Who can join": Everyone, Members only, or Invited wallets (docs/designs/private-sales.md).
 * For invited wallets the list is built here, published to IPFS like a claim list, and its root
 * and link go into the call. The list is public; only acting on the sale is gated.
 */
export function SaleGateFields({
  id,
  label,
  value,
  onChange,
  disabled,
  error,
  scope
}: {
  id: string;
  label: string;
  value: SaleGateDraft;
  onChange: (value: SaleGateDraft) => void;
  disabled?: boolean;
  error?: string;
  /** The network passphrase and Token the published list is bound to; null outside a tribe. */
  scope: { network: string; token: string } | null;
}) {
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState('');
  const addresses = parseAllowlistAddresses(value.addresses);
  const published = value.kind === 'allowlist' && Boolean(value.root && value.treeUri);

  async function publish() {
    setPublishError('');
    if (!scope) return setPublishError('Open this from your tribe to publish its invite list.');
    setPublishing(true);
    try {
      const tree = buildAllowlistTree(addresses, scope);
      const file = new File([JSON.stringify(tree)], `invite-list-${tree.merkleRoot.slice(0, 12)}.json`, {
        type: 'application/json'
      });
      const { ipfsUri } = await uploadFile(file, 'claim-list');
      onChange({ ...value, root: tree.merkleRoot, treeUri: ipfsUri });
    } catch (cause) {
      setPublishError(cause instanceof Error ? cause.message : 'The list could not be published.');
    } finally {
      setPublishing(false);
    }
  }

  return (
    <Stack gap="3">
      <ChoiceGroup
        label={label}
        variant="card"
        value={value.kind}
        onValueChange={(kind) => onChange({ ...value, kind: kind as SaleGateKind })}
        options={ORDER.map((kind) => ({
          value: kind,
          label: GATE_LABEL[kind],
          description: GATE_DESCRIPTION[kind],
          disabled
        }))}
      />
      {value.kind === 'allowlist' ? (
        <Stack gap="2">
          <FieldLabel htmlFor={`${id}-addresses`}>Invited wallets</FieldLabel>
          <Textarea
            id={`${id}-addresses`}
            value={value.addresses}
            onChange={(event) => onChange({ ...value, addresses: event.target.value, root: '', treeUri: '' })}
            placeholder="One Stellar address per line"
            rows={5}
            disabled={disabled || publishing}
          />
          <FieldHelperText>
            {addresses.length
              ? `${addresses.length.toLocaleString()} ${addresses.length === 1 ? 'wallet' : 'wallets'}. `
              : ''}
            The list is published to IPFS and anyone can read it. To change it later, publish a new list by vote.
          </FieldHelperText>
          <div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void publish()}
              disabled={disabled || publishing || !addresses.length || published}
              loading={publishing}
            >
              {published ? 'List published' : publishing ? 'Publishing the list' : 'Publish the list'}
            </Button>
          </div>
          {published ? <FieldHelperText>Published at {value.treeUri}</FieldHelperText> : null}
          {publishError ? (
            <Callout variant="error" title="The list wasn't published" description={publishError} />
          ) : null}
        </Stack>
      ) : null}
      {error ? <FieldHelperText tone="error">{error}</FieldHelperText> : null}
    </Stack>
  );
}

/** The draft as the gate value proposals and Setup calls take. */
export function gateDraftView(draft: SaleGateDraft) {
  if (draft.kind === 'allowlist') return { kind: 'allowlist' as const, root: draft.root, treeUri: draft.treeUri };
  return { kind: draft.kind };
}

/** A form-level check: an invite list must be published before it can be proposed or set. */
export function gateDraftError(draft: SaleGateDraft): string | null {
  if (draft.kind !== 'allowlist') return null;
  if (!parseAllowlistAddresses(draft.addresses).length && !draft.root) return 'Add at least one wallet.';
  if (!draft.root || !draft.treeUri) return 'Publish the list first.';
  return null;
}
