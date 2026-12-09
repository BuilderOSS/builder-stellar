import { scValToNative } from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';

import type { UpgradeModule } from '@/lib/admin-module-versions';
import { artworkAdditionTitle, contractCallLabel } from '@/lib/contract-call-labels';
import { parseProfile } from '@/lib/dao-profile';
import { formatDuration } from '@/lib/duration';
import { fromContractFastTrack, percentOfVotes } from '@/lib/fast-track';
import { moduleLabelInSentence } from '@/lib/module-updates';
import { encodeSupportedCall, type ProposalEncodingContext } from '@/lib/proposal-supported-calls';

export type ProposalCallInspection = {
  title: string;
  risk: string;
  fields: { label: string; value: string }[];
  /** A module upgrade: shown with the registry's verdict instead of a generic warning. */
  upgrade?: { module: UpgradeModule; fromHash: string; toHash: string };
  /** A claim list the call opens: its root (hex) and published tree, for its invitation links. */
  claimList?: { root: string; treeUri: string };
};

/** Inspect only target-role/spec-validated admin calls; never guess an external ABI. */
export function inspectProposalAdminCall(
  target: string,
  fn: string,
  args: unknown[],
  config: ProposalEncodingContext
): ProposalCallInspection | null {
  if (config.claimsContractId && target === config.claimsContractId && fn === 'open_list') {
    const values = encodeSupportedCall(target, fn, args, config).map(scValToNative);
    const text = (value: unknown) =>
      value instanceof Uint8Array
        ? Buffer.from(value).toString('hex')
        : JSON.stringify(value, (_, item) => (typeof item === 'bigint' ? item.toString() : item));
    return {
      title: 'Open a claim list',
      risk: 'High risk: lets the listed wallets mint up to the list total, paying the list price. The claims module needs a mint allowance for it (granted earlier in the same proposal).',
      fields: [
        { label: 'Root (32 bytes)', value: text(values[0]) },
        { label: 'Published claim list', value: text(values[1]) },
        { label: 'Payment asset', value: text(values[2]) },
        { label: 'Price per token (base units)', value: text(values[3]) },
        { label: 'Closes at (unix seconds)', value: text(values[4]) },
        { label: 'Most tokens', value: text(values[5]) }
      ],
      ...(values[0] instanceof Uint8Array && typeof values[1] === 'string'
        ? { claimList: { root: Buffer.from(values[0]).toString('hex'), treeUri: values[1] } }
        : {})
    };
  }
  if (config.claimsContractId && target === config.claimsContractId && fn === 'close_list') {
    const listId = Number(scValToNative(encodeSupportedCall(target, fn, args, config)[0]!));
    return {
      title: `Close claim list ${listId + 1}`,
      risk: 'Stops claims on this list when the proposal runs. Tokens already claimed stay with their holders; the rest can no longer be minted from this list. The call fails if the list has already ended, or if the claims module is a release without close_list (0.5.0 and earlier).',
      fields: [{ label: 'List ID', value: String(listId) }]
    };
  }
  if (target === config.governorContractId && fn === 'set_fast_track') {
    const [value] = encodeSupportedCall(target, fn, args, config).map(scValToNative) as [
      Parameters<typeof fromContractFastTrack>[0] | null | undefined
    ];
    if (!value)
      return {
        title: 'Turn the fast track off',
        risk: 'High risk: proposals made after this runs no longer need the fast-track threshold to cancel another proposal or name a vetoer; a simple majority will do. Every proposal then takes the full voting and queue times. Proposals already open keep the rule they were made with.',
        fields: []
      };
    const fast = fromContractFastTrack(value);
    const long = (seconds: number) => formatDuration(seconds, { style: 'long' });
    return {
      title: `Turn the fast track on at ${percentOfVotes(fast.thresholdBps)} of all votes`,
      // Flagged whenever it turns the fast track on or changes it (design §7): compare it with the current one.
      risk: 'High risk: urgent proposals that reach this share of all votes For pass within hours, including ones that veto another proposal or change the rules. Compare it with the tribe’s current fast track: a lower threshold or a shorter timing makes it easier to use.',
      fields: [
        { label: 'For votes needed', value: `${percentOfVotes(fast.thresholdBps)} of all votes` },
        { label: 'Wait before an urgent vote opens', value: long(fast.votingDelay) },
        { label: 'How long an urgent vote stays open', value: long(fast.votingPeriod) },
        { label: 'Safety delay after reaching the threshold', value: long(fast.queueDelay) },
        { label: 'Normal proposals can pass early', value: fast.earlyDecision ? 'Yes' : 'No' }
      ]
    };
  }
  if (target === config.governorContractId && fn === 'veto') {
    const [proposalId, caller] = encodeSupportedCall(target, fn, args, config).map(scValToNative) as [
      Uint8Array | string,
      string
    ];
    const id = proposalId instanceof Uint8Array ? Buffer.from(proposalId).toString('hex') : String(proposalId);
    const byTribe = Boolean(config.treasuryContractId) && caller === config.treasuryContractId;
    return {
      title: 'Veto a proposal',
      risk: `High risk: stops proposal ${id.slice(0, 8)}… for good when this runs, even if members passed it.${byTribe ? ' If the tribe’s fast track is on, or was on when this proposal was made, this runs only if it reached the fast-track threshold.' : ''}`,
      fields: [
        { label: 'Proposal ID', value: id },
        { label: 'Vetoed by', value: byTribe ? 'The members, by this vote (Treasury)' : caller }
      ]
    };
  }
  if (target === config.governorContractId && fn === 'set_vetoer') {
    const [vetoer, until] = encodeSupportedCall(target, fn, args, config).map(scValToNative) as [
      string | null | undefined,
      bigint | number | null | undefined
    ];
    if (!vetoer)
      return {
        title: 'Remove the vetoer',
        risk: 'Removes the vetoer and any pending nomination when this runs. Until then the vetoer can stop this proposal too.',
        fields: []
      };
    const date = until === null || until === undefined ? 'None' : new Date(Number(until) * 1000).toUTCString();
    return {
      title: 'Name a vetoer',
      risk: 'High risk: gives this address the power to stop any proposal before it runs, until the end date, once it accepts. Check the address and the date. If the fast track is on, or was on when this proposal was made, this runs only if it reached the fast-track threshold.',
      fields: [
        { label: 'Vetoer', value: vetoer },
        { label: 'Can veto until', value: date }
      ]
    };
  }
  const modules = [
    ['token', config.tokenContractId],
    ['governor', config.governorContractId],
    ['auction', config.auctionContractId],
    ['treasury', config.treasuryContractId],
    ['marketplace', config.marketplaceContractId],
    ['metadata', config.metadataContractId],
    ['claims', config.claimsContractId]
  ];
  const moduleName = modules.find(([, address]) => address && address === target)?.[0];
  if (config.treasuryContractId && target === config.treasuryContractId && fn === 'authorize') {
    // Indexed args are decoded JSON (types are not recoverable), so render the
    // tree as read; drafts are validated and encoded with explicit types.
    return {
      title: 'Authorise the next action (Treasury)',
      risk: 'High risk: lets the NEXT action of this proposal use the Treasury’s authorisation for exactly these nested calls (for example SAC transfers out of the Treasury). Read every node.',
      fields: authorizeFields(args[0])
    };
  }
  if (fn === 'migrate' && moduleName) {
    return {
      title: `Migrate ${moduleName} storage`,
      risk: 'Runs the module’s storage migration after an upgrade that changed storage. Fails with NothingToMigrate when the storage is current.',
      fields: []
    };
  }
  const metadataCall = !!config.metadataContractId && target === config.metadataContractId;
  if (!metadataCall && fn !== 'upgrade') return null;
  const encoded = encodeSupportedCall(target, fn, args, config);
  if (metadataCall && fn === 'regenerate') {
    return {
      title: `Seed traits for token #${String(scValToNative(encoded[0]!))}`,
      risk: 'Assigns pseudo-random traits to a token minted without artwork. Fails (AlreadySeeded) if the token already has traits.',
      fields: [{ label: 'Token ID', value: String(scValToNative(encoded[0]!)) }]
    };
  }
  if (fn === 'upgrade') {
    if (!moduleName) return null;
    const fromHash = Buffer.from(scValToNative(encoded[0]!)).toString('hex');
    const toHash = Buffer.from(scValToNative(encoded[1]!)).toString('hex');
    return {
      title: `Upgrade ${moduleLabelInSentence(moduleName as UpgradeModule)}`,
      risk: 'High risk: replaces the contract’s code. The contract checks on-chain that this upgrade is approved when the proposal runs; an unapproved one fails and changes nothing.',
      fields: [
        { label: 'Current WASM hash (32 bytes)', value: fromHash },
        { label: 'Target WASM hash (32 bytes)', value: toHash }
      ],
      upgrade: { module: moduleName as UpgradeModule, fromHash, toHash }
    };
  }
  if (fn === 'add_properties') {
    const names = scValToNative(encoded[0]!) as string[];
    const items = scValToNative(encoded[1]!) as { name: string; property_id: number; is_new_property: boolean }[];
    const group = scValToNative(encoded[2]!) as { base_uri: string; extension: string };
    return {
      title: artworkAdditionTitle(names.length, items.length),
      risk: 'High risk: changes collection artwork. Calls allocate property/IPFS reference slots in order. New-property IDs refer to this call’s names; other IDs refer to existing properties. Authority is Metadata’s own admin (the Treasury after launch).',
      fields: [
        { label: 'New property names (ordered)', value: JSON.stringify(names) },
        { label: 'Items (ordered; name, property_id, is_new_property)', value: JSON.stringify(items) },
        { label: 'IPFS directory', value: group.base_uri },
        { label: 'File extension', value: group.extension }
      ]
    };
  }
  if (fn === 'update_profile') {
    const [expectedSeq, raw] = encoded.map(scValToNative) as [number, string];
    const profile = parseProfile(raw);
    return {
      title: 'Update the tribe profile',
      risk: 'Replaces the tribe description, links and image. It applies only if no other profile update lands first (revision check). Authority is Metadata’s own admin (the Treasury after launch).',
      fields: [
        { label: 'Replaces revision', value: String(expectedSeq) },
        { label: 'Description', value: profile.description },
        { label: 'Links', value: profile.links.map((link) => `${link.label}: ${link.url}`).join('\n') || 'None' },
        { label: 'Image', value: profile.image || 'None' }
      ]
    };
  }
  const labels: Record<string, string> = {
    update_renderer_base: 'Artwork renderer'
  };
  if (!labels[fn]) return null;
  return {
    // The composer's own words for the call, so it reads the same before and after it's proposed.
    title: contractCallLabel(fn, 'metadata'),
    risk: 'High risk: changes collection metadata or its external renderer/content reference. Authority is Metadata’s own admin (the Treasury after launch).',
    fields: [{ label: `New ${labels[fn]!.toLowerCase()}`, value: scValToNative(encoded[0]!) as string }]
  };
}

type IndexedAuthNode = { contract?: unknown; fn_name?: unknown; fnName?: unknown; args?: unknown; sub?: unknown };
function authorizeFields(nodes: unknown): { label: string; value: string }[] {
  const lines: string[] = [];
  const walk = (list: unknown, depth: number) => {
    if (!Array.isArray(list)) return;
    for (const raw of list as IndexedAuthNode[]) {
      const args = Array.isArray(raw?.args)
        ? raw.args.map((arg) =>
            arg && typeof arg === 'object' && 'type' in arg && 'value' in arg
              ? `${String((arg as { type: unknown }).type)}:${String((arg as { value: unknown }).value)}`
              : JSON.stringify(arg, (_, item) => (typeof item === 'bigint' ? item.toString() : item))
          )
        : [];
      lines.push(
        `${'  '.repeat(depth)}${String(raw?.contract)}.${String(raw?.fn_name ?? raw?.fnName)}(${args.join(', ')})`
      );
      walk(raw?.sub, depth + 1);
    }
  };
  walk(nodes, 0);
  return lines.map((value, index) => ({ label: `Authorized call ${index + 1}`, value }));
}
