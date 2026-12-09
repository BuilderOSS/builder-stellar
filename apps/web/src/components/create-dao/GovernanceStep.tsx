'use client';
import { BrainCircuit, CircleOff, Coins, FastForward, Hourglass, Plug, Scale, ShieldX, Zap } from 'lucide-react';
import { useState } from 'react';

import { FastTrackFields } from '@/components/proposal-actions/fast-track-fields';
import {
  AddressInput,
  Callout,
  Chip,
  ChoiceGroup,
  Disclosure,
  DurationInput,
  Input,
  OptionSelect
} from '@/components/ui';
import { applyVotingPace, votingPaceOf, votingPaces } from '@/lib/create-dao-presets';
import { NQG_NEEDS_LOCK } from '@/lib/create-dao-schema';
import { formatDuration } from '@/lib/duration';
import { expiryInputValue, expiryToUnixSeconds } from '@/lib/expiry-time';
import { DEFAULT_FAST_TRACK, type FastTrackConfig, VETO_BY_VOTE } from '@/lib/fast-track';
import {
  MAX_NQG_ACTIVATION_DELAY,
  minNqgActivationDelay,
  NOT_NQG_CONTRACT,
  NQG_CYCLE_TOO_LONG,
  nqgCycleTooLong,
  nqgDelayForTimings
} from '@/lib/nqg';
import { type ApprovedVoteSource, useApprovedVoteSources, useNqgAvailable, useNqgSource } from '@/lib/vote-source';
import { useCreateDaoStore } from '@/stores/create-dao-store';

import { CreationField, fieldAccessibility } from './CreationField';
import { PercentField } from './PercentField';
import styles from './workspace-styles';

const PACE_ICONS: Record<string, typeof Zap> = {
  'super-fast': Zap,
  fast: FastForward,
  balanced: Scale,
  deliberate: Hourglass
};
const GOVERNANCE_FIELDS = ['votingDelay', 'votingPeriod', 'queueDelay', 'quorumBps', 'proposalThreshold'] as const;
const TOKEN_SOURCE = 'token';
const NQG_SOURCE = 'nqg';

/** Whether NQG can be chosen, and the line under its option. */
export type NqgChoice = { available: boolean; locked: boolean; chosen: boolean };

/**
 * How votes are counted (docs/designs/governance-adapter.md): the tribe's token by default; NQG,
 * once the platform registered the NQG vote source code, for tribes with locked memberships; or a
 * vote source the platform approved, chosen under Advanced.
 */
export function voteTypeOptions(voteSource: string, approved: ApprovedVoteSource[], nqg: NqgChoice) {
  const chosen = approved.find((entry) => entry.source === voteSource);
  const nqgOpen = nqg.chosen || (nqg.available && nqg.locked);
  return [
    {
      value: TOKEN_SOURCE,
      label: 'Token-weighted',
      description: 'One membership, one vote. Members can delegate their votes.',
      icon: <Coins aria-hidden="true" strokeWidth={1.75} />,
      badge: 'Default'
    },
    {
      value: NQG_SOURCE,
      label: 'Neural Quorum Governance (NQG)',
      description:
        !nqg.available && !nqg.chosen
          ? 'Coming once NQG is available on this network.'
          : nqgOpen
            ? 'Voting power comes from NQG scores. Only members have voting power.'
            : 'Needs memberships that change hands only with the tribe’s approval. Choose that on the Membership step.',
      icon: <BrainCircuit aria-hidden="true" strokeWidth={1.75} />,
      badge: nqg.available || nqg.chosen ? undefined : 'Soon',
      disabled: !nqgOpen
    },
    ...(voteSource
      ? [
          {
            value: voteSource,
            label: chosen?.name ?? 'Approved vote source',
            description: 'Votes come from this approved contract. Change it under Advanced settings.',
            icon: <Plug aria-hidden="true" strokeWidth={1.75} />
          }
        ]
      : [])
  ];
}

export function GovernanceStep() {
  const governance = useCreateDaoStore((s) => s.governance);
  const auction = useCreateDaoStore((s) => s.auction);
  const errors = useCreateDaoStore((s) => s.validationErrors);
  const update = useCreateDaoStore((s) => s.updateGovernance);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const paces = votingPaces();
  const pace = votingPaceOf(governance);
  const transfersLocked = useCreateDaoStore((s) => s.tokenSettings.transfersLocked);
  const hasErrors = GOVERNANCE_FIELDS.some((field) => errors[field]) || Boolean(errors.voteSource);
  const approved = useApprovedVoteSources().data ?? [];
  const nqgAvailable = useNqgAvailable().data ?? false;
  const voteSource = governance.voteSource ?? '';
  const nqgEnabled = governance.nqgEnabled ?? false;
  const clearSourceErrors = () => {
    const store = useCreateDaoStore.getState();
    store.clearValidationError('voteSource');
    store.clearValidationError('nqgSource');
  };
  return (
    <div className={styles.stack}>
      <ChoiceGroup
        variant="card"
        label="How are votes counted?"
        value={nqgEnabled ? NQG_SOURCE : voteSource || TOKEN_SOURCE}
        onValueChange={(value) => {
          if (value === TOKEN_SOURCE) update({ voteSource: '', voteSourceDecimals: 0, nqgEnabled: false });
          else if (value === NQG_SOURCE) update({ voteSource: '', voteSourceDecimals: 0, nqgEnabled: true });
          else return;
          clearSourceErrors();
        }}
        options={voteTypeOptions(voteSource, approved, {
          available: nqgAvailable,
          locked: transfersLocked,
          chosen: nqgEnabled
        })}
      />
      {nqgEnabled ? <NqgSettings /> : null}
      {voteSource ? (
        <Callout variant="warning" title="This contract decides every member's voting power">
          It is fixed when your tribe is created and can&apos;t be changed later, even by a vote. Memberships still come
          from your tribe&apos;s token.
        </Callout>
      ) : null}
      <ChoiceGroup
        variant="card"
        label="How fast should decisions happen?"
        value={pace?.id ?? null}
        onValueChange={(id) => {
          const next = paces.find((option) => option.id === id);
          if (!next) return;
          const patch = applyVotingPace(next, auction);
          const store = useCreateDaoStore.getState();
          const before = store.governance;
          update(patch.governance);
          GOVERNANCE_FIELDS.forEach((field) => store.clearValidationError(field));
          // The NQG wait depends on these timings: keep it at least their minimum.
          if (before.nqgEnabled) {
            const delay = nqgDelayForTimings(before.nqgActivationDelay, before, { ...before, ...patch.governance });
            if (delay !== null) update({ nqgActivationDelay: delay });
            store.clearValidationError('nqgActivationDelay');
          }
          if (patch.auction) {
            store.updateAuction(patch.auction);
            store.clearValidationError('auction.duration');
            store.clearValidationError('auction.timeBuffer');
          }
        }}
        options={paces.map((option) => {
          const Icon = PACE_ICONS[option.id] ?? Scale;
          return {
            value: option.id,
            label: option.title,
            description: option.description,
            icon: <Icon aria-hidden="true" strokeWidth={1.75} />,
            badge: option.recommended ? 'Recommended' : option.testnetOnly ? 'Testnet' : undefined
          };
        })}
      />
      <div className={styles.links}>
        {pace ? null : <Chip tone="outline">Custom</Chip>}
        <span className={styles.muted}>
          {pace
            ? 'You can change any of this later by a vote.'
            : 'Your own timings, set below. You can change them later by a vote.'}
        </span>
      </div>
      <VetoSettings />
      <FastTrackSettings />
      <Disclosure title="Advanced settings" open={advancedOpen || hasErrors || !pace} onOpenChange={setAdvancedOpen}>
        <div className={styles.stack}>
          {(['votingDelay', 'votingPeriod', 'queueDelay'] as const).map((field) => (
            <div key={field} className={styles.field}>
              <DurationInput
                id={field}
                label={
                  field === 'votingDelay'
                    ? 'Wait before voting opens'
                    : field === 'votingPeriod'
                      ? 'Voting period'
                      : 'Safety delay before a passed vote runs'
                }
                value={Number.isFinite(governance[field]) ? governance[field] : ''}
                onChange={(seconds) => update({ [field]: seconds })}
                invalid={Boolean(errors[field])}
                showSeconds={false}
                helperText="Between 5 minutes and 30 days."
              />
              {errors[field] ? (
                <p className={styles.error} id={`${field}-error`}>
                  {errors[field]}
                </p>
              ) : null}
            </div>
          ))}
          <div className={styles.columns}>
            <CreationField
              id="quorumBps"
              label="Quorum: share of votes that must take part"
              hint="For and Abstain votes count toward it. At most 50%."
            >
              <PercentField
                id="quorumBps"
                bps={governance.quorumBps}
                onChange={(quorumBps) => update({ quorumBps })}
                {...fieldAccessibility('quorumBps', errors)}
              />
            </CreationField>
            <CreationField
              id="proposalThreshold"
              label="Votes needed to propose"
              hint={
                nqgEnabled
                  ? 'Whole votes from NQG scores, not a percentage.'
                  : voteSource
                    ? 'Whole votes from the vote source, not a percentage.'
                    : 'A number of tokens, not a percentage.'
              }
            >
              <Input
                id="proposalThreshold"
                type="number"
                inputMode="numeric"
                min={1}
                max={Number.MAX_SAFE_INTEGER}
                step={1}
                value={Number.isFinite(governance.proposalThreshold) ? governance.proposalThreshold : ''}
                {...fieldAccessibility('proposalThreshold', errors)}
                onChange={(e) => update({ proposalThreshold: e.target.valueAsNumber })}
              />
            </CreationField>
          </div>
          {/* NQG is its own choice above; this lists the platform's approved sources only. */}
          {!nqgEnabled && (approved.length > 0 || voteSource) ? (
            <div className={styles.stack}>
              <CreationField
                id="voteSource"
                label="Vote source"
                hint="The contract your tribe's Governor reads voting power from. Only sources the platform approved are listed."
              >
                <OptionSelect
                  id="voteSource"
                  label="Vote source"
                  value={voteSource || TOKEN_SOURCE}
                  options={[
                    { value: TOKEN_SOURCE, label: "The tribe's token (token-weighted)" },
                    ...approved.map((entry) => ({ value: entry.source, label: entry.name })),
                    ...(voteSource && !approved.some((entry) => entry.source === voteSource)
                      ? [{ value: voteSource, label: 'No longer approved' }]
                      : [])
                  ]}
                  onValueChange={(value) => {
                    const entry = approved.find((source) => source.source === value);
                    if (entry)
                      update({ voteSource: entry.source, voteSourceDecimals: entry.decimals, nqgEnabled: false });
                    else if (value === TOKEN_SOURCE)
                      update({ voteSource: '', voteSourceDecimals: 0, nqgEnabled: false });
                    clearSourceErrors();
                  }}
                />
              </CreationField>
              {errors.voteSource ? (
                <p className={styles.error} id="voteSource-error">
                  {errors.voteSource}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </Disclosure>
    </div>
  );
}

/** The NQG contract and the activation delay, with what the founder is trusting (governance-adapter.md §4a). */
function NqgSettings() {
  const governance = useCreateDaoStore((s) => s.governance);
  const errors = useCreateDaoStore((s) => s.validationErrors);
  const update = useCreateDaoStore((s) => s.updateGovernance);
  const transfersLocked = useCreateDaoStore((s) => s.tokenSettings.transfersLocked);
  const source = governance.nqgSource ?? '';
  const nqg = useNqgSource(source);
  // Shown as soon as memberships are unlocked, not only once the section is checked.
  const problem = errors.nqgSource ?? (transfersLocked ? undefined : NQG_NEEDS_LOCK);
  const delay = governance.nqgActivationDelay;
  const shortest = formatDuration(minNqgActivationDelay(governance), { style: 'long', maxUnits: 4 });
  // Shown at once: with these timings no wait fits under the 30-day cap.
  const cycleTooLong = nqgCycleTooLong(governance);
  const delayProblem = errors.nqgActivationDelay ?? (cycleTooLong ? NQG_CYCLE_TOO_LONG : undefined);
  return (
    <div className={styles.stack}>
      <div className={styles.stack}>
        <CreationField
          id="nqgSource"
          label="NQG contract"
          hint="The NQG governance contract that publishes the scores."
        >
          <Input
            id="nqgSource"
            value={source}
            placeholder="C…"
            spellCheck={false}
            autoComplete="off"
            {...fieldAccessibility('nqgSource', errors)}
            aria-invalid={Boolean(problem || nqg.error) || undefined}
            aria-describedby={problem || nqg.error ? 'nqgSource-error' : undefined}
            onChange={(e) => {
              update({ nqgSource: e.target.value.trim() });
              useCreateDaoStore.getState().clearValidationError('nqgSource');
            }}
          />
        </CreationField>
        {problem ? (
          <p className={styles.error} id="nqgSource-error">
            {problem}
          </p>
        ) : nqg.isLoading ? (
          <p className={styles.muted}>Checking the contract…</p>
        ) : nqg.error ? (
          <p className={styles.error} id="nqgSource-error">
            {nqg.error instanceof Error && nqg.error.message === NOT_NQG_CONTRACT
              ? 'This address doesn’t answer as an NQG contract. Check it and try again.'
              : 'We couldn’t read this contract. Check the address, or try again in a moment.'}
          </p>
        ) : nqg.data ? (
          <p className={styles.muted}>
            {nqg.data.scored === null
              ? `Round ${nqg.data.round}. Scores for this round aren't published yet.`
              : `Round ${nqg.data.round}. ${nqg.data.scored} ${nqg.data.scored === 1 ? 'account has' : 'accounts have'} a score.`}
          </p>
        ) : null}
      </div>
      <div className={styles.field}>
        <DurationInput
          id="nqgActivationDelay"
          label="Wait before new scores count"
          value={Number.isFinite(delay) ? delay : ''}
          onChange={(seconds) => {
            update({ nqgActivationDelay: Math.min(seconds, MAX_NQG_ACTIVATION_DELAY) });
            useCreateDaoStore.getState().clearValidationError('nqgActivationDelay');
          }}
          invalid={Boolean(delayProblem)}
          showSeconds={false}
          helperText={
            cycleTooLong
              ? 'Members can check each new round during this wait, and vote to drop it. A vote can change it later.'
              : `Members can check each new round during this wait, and vote to drop it. At least ${shortest}: the wait before voting opens, the voting period, and the safety delay together, plus 1 day. Up to 30 days. A vote can change it later.`
          }
        />
        {delayProblem ? (
          <p className={styles.error} id="nqgActivationDelay-error">
            {delayProblem}
          </p>
        ) : null}
      </div>
      <Callout variant="warning" title="The NQG contract's administrator decides every score">
        Whoever runs the NQG contract sets each member&apos;s score, so members trust them with their voting power. Only
        members get voting power: an account with a score but no membership has none. Your tribe can switch to another
        NQG contract by a vote.
      </Callout>
      <Callout variant="info" title="Scores are copied before they count">
        In setup, mint founder tokens first: only accounts that hold a membership when scores are copied get voting
        power. Then bring NQG&apos;s current scores in from the launch checklist. They count once the wait above has
        passed, and your tribe can launch after that. A proposal always counts votes with the scores that counted when
        it was made.
      </Callout>
    </div>
  );
}

/**
 * An optional vetoer (docs/SECURITY_MODEL.md, "Vetoer"), off by default. `create_dao` doesn't take
 * it: the launch checklist names it in Setup, and the named address accepts before it can veto.
 */
function VetoSettings() {
  const governance = useCreateDaoStore((s) => s.governance);
  const errors = useCreateDaoStore((s) => s.validationErrors);
  const update = useCreateDaoStore((s) => s.updateGovernance);
  const enabled = governance.vetoerEnabled ?? false;
  const until = governance.vetoerUntil ?? null;
  const clear = () => {
    const store = useCreateDaoStore.getState();
    store.clearValidationError('vetoer');
    store.clearValidationError('vetoerUntil');
  };
  return (
    <div className={styles.stack}>
      <ChoiceGroup
        variant="card"
        label="Who can stop a proposal before it runs?"
        value={enabled ? 'on' : 'off'}
        onValueChange={(value) => {
          update({ vetoerEnabled: value === 'on' });
          clear();
        }}
        options={[
          {
            value: 'off',
            label: 'No vetoer',
            description: `No single address can stop a proposal on its own. ${VETO_BY_VOTE}`,
            icon: <CircleOff aria-hidden="true" strokeWidth={1.75} />,
            badge: 'Default'
          },
          {
            value: 'on',
            label: 'Name a vetoer',
            description:
              'One address, such as a council account with several signers, can also stop any proposal before it runs, until an end date. Members can still veto by vote.',
            icon: <ShieldX aria-hidden="true" strokeWidth={1.75} />
          }
        ]}
      />
      {enabled ? (
        <div className={styles.columns}>
          <CreationField
            id="vetoer"
            label="Vetoer"
            hint="An account (G…) or a contract account (C…). It accepts the role in Manage → Voting rules, with that wallet, before launch."
          >
            <AddressInput
              id="vetoer"
              value={governance.vetoer ?? ''}
              placeholder="G… or C…"
              {...fieldAccessibility('vetoer', errors)}
              onChange={(vetoer) => {
                update({ vetoer: vetoer.trim() });
                useCreateDaoStore.getState().clearValidationError('vetoer');
              }}
            />
          </CreationField>
          <CreationField
            id="vetoerUntil"
            label="Can veto until"
            hint="In your local time. Required, at most a year away. The vetoer can stop its own removal, so this date is what ends its power. A vote can renew it."
          >
            <Input
              id="vetoerUntil"
              type="datetime-local"
              value={until === null ? '' : expiryInputValue(String(until))}
              {...fieldAccessibility('vetoerUntil', errors)}
              onChange={(event) => {
                update({ vetoerUntil: expiryToUnixSeconds(event.target.value) });
                useCreateDaoStore.getState().clearValidationError('vetoerUntil');
              }}
            />
          </CreationField>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The supermajority fast track (docs/designs/supermajority-fast-track.md), off by default. Part of
 * `create_dao`: the Manager passes it to the Governor. It can be changed or turned off later by a
 * vote, and it is reviewed again on the launch checklist.
 */
function FastTrackSettings() {
  const governance = useCreateDaoStore((s) => s.governance);
  const errors = useCreateDaoStore((s) => s.validationErrors);
  const update = useCreateDaoStore((s) => s.updateGovernance);
  const enabled = governance.fastTrackEnabled ?? false;
  const value: FastTrackConfig = governance.fastTrack ?? DEFAULT_FAST_TRACK;
  const fieldErrors = Object.fromEntries(
    (['thresholdBps', 'votingDelay', 'votingPeriod', 'queueDelay'] as const)
      .filter((field) => errors[`fastTrack.${field}`])
      .map((field) => [field, errors[`fastTrack.${field}`]!])
  );
  const clear = () => {
    const store = useCreateDaoStore.getState();
    for (const field of ['thresholdBps', 'votingDelay', 'votingPeriod', 'queueDelay'])
      store.clearValidationError(`fastTrack.${field}`);
  };
  return (
    <div className={styles.stack}>
      <ChoiceGroup
        variant="card"
        label="Fast track"
        value={enabled ? 'on' : 'off'}
        onValueChange={(next) => {
          update({ fastTrackEnabled: next === 'on' });
          clear();
        }}
        options={[
          {
            value: 'off',
            label: 'Off',
            description: 'Every proposal takes the full voting and queue times.',
            icon: <CircleOff aria-hidden="true" strokeWidth={1.75} />,
            badge: 'Default'
          },
          {
            value: 'on',
            label: 'On',
            description:
              'Urgent proposals can pass within hours when enough of all votes are For. A supermajority rule.',
            icon: <FastForward aria-hidden="true" strokeWidth={1.75} />
          }
        ]}
      />
      {enabled ? (
        <>
          <FastTrackFields
            id="fastTrack"
            value={value}
            errors={fieldErrors}
            normal={{
              votingDelay: governance.votingDelay,
              votingPeriod: governance.votingPeriod,
              queueDelay: governance.queueDelay
            }}
            onChange={(fastTrack) => {
              update({ fastTrack });
              clear();
            }}
          />
          <Callout
            variant="warning"
            title="Members who don’t vote count against the threshold"
            description={`If more than ${(10_000 - value.thresholdBps) / 100}% of votes are never cast, no urgent proposal can pass, and vetoing a proposal by vote is out of reach. Founders who hold more than the threshold can pass urgent proposals on their own.`}
          />
        </>
      ) : null}
    </div>
  );
}
