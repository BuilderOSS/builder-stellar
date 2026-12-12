'use client';

import { Client as GovernorClient } from '@builder-stellar/governor-bindings';
import { Client as TreasuryClient } from '@builder-stellar/treasury-bindings';
import { Buffer } from 'buffer';
import { ChevronLeft, RefreshCw } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { css } from 'styled-system/css';
import useSWR from 'swr';

import { CommentThread } from '@/components/comments/comment-thread';
import { NqgResyncNotice } from '@/components/proposal/nqg-resync-notice';
import { ProposalActionPreview } from '@/components/proposal/proposal-action-preview';
import { ProposalExecutePanel, ready as executionReady } from '@/components/proposal/proposal-execute-panel';
import { ProposalExecutionReceipt } from '@/components/proposal/proposal-execution-receipt';
import { ProposalLifecyclePanel, ProposalOverview } from '@/components/proposal/proposal-overview';
import { ProposalQueuePanel } from '@/components/proposal/proposal-queue-panel';
import { ProposalStateBadge } from '@/components/proposal/proposal-state-badge';
import { ProposalVoteHistory } from '@/components/proposal/proposal-vote-history';
import { ProposalVotePanel } from '@/components/proposal/proposal-vote-panel';
import { ProposalVoteSummary } from '@/components/proposal/proposal-vote-summary';
import type { ProposalDetail, ProposalVoteItem } from '@/components/proposal/types';
import { Avatar, Badge, Button, ButtonLink, Callout, ConfirmAction, Skeleton } from '@/components/ui';
import { type PendingConfirmation, UnconfirmedTransaction } from '@/components/unconfirmed-transaction';
import { DEPLOYMENT_ID } from '@/config/deployments.generated';
import { useDaoContext } from '@/contexts/dao-context';
import { shortAddress } from '@/lib/activity-feed';
import { commentBytes, type CommentItem, MAX_PROPOSAL_COMMENT_BYTES } from '@/lib/comments';
import type { ContractName } from '@/lib/contract-errors';
import { daoRoute } from '@/lib/dao-routes';
import { formatDateTime } from '@/lib/dates';
import { callsFastTrackGate } from '@/lib/fast-track';
import { keccak256Bytes } from '@/lib/keccak';
import { usePendingModules } from '@/lib/modules/pending';
import { hasVotes, proposalActionAvailability } from '@/lib/proposal-availability';
import { encodeIndexedProposalCallArgs, proposalCallId } from '@/lib/proposal-call';
import { useExecutionCheck } from '@/lib/proposal-execution-check';
import {
  decodeExecutionReceipt,
  type ProposalExecutionReceipt as ExecutionReceipt
} from '@/lib/proposal-execution-receipt';
import { proposalIdToBuffer } from '@/lib/proposal-id';
import { proposalActionMode, ProposalState } from '@/lib/proposal-state';
import { isRecentProposal } from '@/lib/recent-proposal';
import { restoreArchivedState } from '@/lib/restore-archived-client';
import { isConfirmationUnknown, waitForConfirmation } from '@/lib/transaction-confirmation';
import { useTransactionFeedback } from '@/lib/transaction-feedback';
import { useFastTrack } from '@/lib/use-fast-track';
import { useVetoer } from '@/lib/use-vetoer';
import { canVeto } from '@/lib/vetoer';
import { formatVoteCount } from '@/lib/vote-format';
import { useVoteDecimals, useWithNqgAdapter } from '@/lib/vote-source';
import { useVotingPower } from '@/lib/voting-power';
import { signWithWallet } from '@/lib/wallet-sign';
import { useAuthSessionStore } from '@/stores/auth-session-store';

type ProposalPageData = {
  detail: ProposalDetail;
  votes: ProposalVoteItem[];
  votesError: string;
  comments: CommentItem[];
  commentsError: boolean;
};

type Confirmed = Awaited<ReturnType<typeof waitForConfirmation>>;
/** A sent action: what it was, the toast once it confirms, and what to refresh then. */
type SentAction = PendingConfirmation & {
  success: string;
  failure: string;
  contract: ContractName;
  /** A vote, queue, execute or cancel: no other proposal action is offered until it's checked. */
  blocking: boolean;
  after: (confirmed: Confirmed) => Promise<unknown> | void;
};

/** The states the Governor's `veto` accepts. */
const VETOABLE: number[] = [ProposalState.Pending, ProposalState.Active, ProposalState.Succeeded, ProposalState.Queued];

const VOTE_FOR = 1;
const VOTE_AGAINST = 0;
// const VOTE_ABSTAIN = 2;

function descriptionHash(description: string) {
  return keccak256Bytes(description);
}

function formatTimestamp(timestamp: number) {
  if (!timestamp) return '—';
  try {
    return formatDateTime(new Date(timestamp * 1000));
  } catch {
    return String(timestamp);
  }
}

function shortenProposalId(value: string) {
  if (value.length <= 16) return value;
  return `${value.slice(0, 6)}…${value.slice(-6)}`;
}

async function fetchProposalPageData([, , daoId, proposalId]: readonly [
  'proposal-detail',
  string,
  string,
  string
]): Promise<ProposalPageData> {
  const [detailResponse, votesResponse, commentsResponse] = await Promise.all([
    fetch(`/api/dao/${encodeURIComponent(daoId)}/proposals/${proposalId}`, { cache: 'no-store' }),
    fetch(`/api/dao/${encodeURIComponent(daoId)}/proposals/${proposalId}/votes`, { cache: 'no-store' }).catch(
      () => null
    ),
    fetch(`/api/dao/${encodeURIComponent(daoId)}/proposals/${proposalId}/comments`, { cache: 'no-store' }).catch(
      () => null
    )
  ]);

  if (!detailResponse.ok) {
    const error = new Error((await detailResponse.json()).message || 'Proposal lookup failed');
    Object.assign(error, { status: detailResponse.status });
    throw error;
  }

  const detail = (await detailResponse.json()) as ProposalDetail;
  const votesPayload = votesResponse
    ? ((await votesResponse.json().catch(() => null)) as { items?: ProposalVoteItem[] } | null)
    : null;

  const commentsPayload = commentsResponse
    ? ((await commentsResponse.json().catch(() => null)) as { items?: CommentItem[] } | null)
    : null;

  return {
    detail,
    votes: votesResponse?.ok ? (votesPayload?.items ?? []) : [],
    votesError: votesResponse?.ok && votesPayload ? '' : 'Vote history is unavailable.',
    comments: commentsResponse?.ok ? (commentsPayload?.items ?? []) : [],
    commentsError: !(commentsResponse?.ok && commentsPayload)
  };
}

const page = css({ display: 'grid', gap: '5' });
const back = css({ justifySelf: 'start', ml: '-3' });
const loading = css({ display: 'grid', gap: '4' });
const header = css({ display: 'grid', gap: '3' });
const title = css({ textStyle: 'title', fontSize: { base: '1.5rem', md: '2rem' }, m: '0', textWrap: 'balance' });
const byline = css({
  display: 'flex',
  alignItems: 'center',
  gap: '2',
  textStyle: 'caption',
  color: 'ink.muted',
  m: '0'
});
const layout = css({
  display: 'grid',
  gap: '8',
  mt: '2',
  lg: { gridTemplateColumns: 'minmax(0, 1fr) 360px', gridTemplateAreas: '"main side"', alignItems: 'start' }
});
const side = css({
  display: 'grid',
  gap: '4',
  minW: '0',
  lg: { gridArea: 'side', position: 'sticky', top: '20' }
});
const main = css({ display: 'grid', gap: '8', minW: '0', lg: { gridArea: 'main' } });
const vetoNote = css({ textStyle: 'caption', color: 'ink.muted', m: '0' });
const summaryCard = css({ p: '5', borderRadius: 'card', bg: 'surface', boxShadow: 'raised' });

/** How often a just-submitted proposal is looked for while the indexer catches up. */
const INDEX_POLL_MS = 3000;

export default function ProposalDetailPage() {
  const { daoId, daoConfig: config, routeId } = useDaoContext();
  const params = useParams<{ proposalId: string }>();
  const proposalId = params.proposalId;
  const session = useAuthSessionStore();
  const [voteReason, setVoteReason] = useState('');
  const [selectedVoteType, setSelectedVoteType] = useState<number | null>(null);
  const [formMessage, setFormMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [justVoted, setJustVoted] = useState(false);
  const [commenting, setCommenting] = useState(false);
  // A sent action the network has not confirmed yet: shown as a recovery state, not a failure.
  const [unconfirmed, setUnconfirmed] = useState<SentAction | null>(null);
  const [checkingUnconfirmed, setCheckingUnconfirmed] = useState(false);
  const tx = useTransactionFeedback(config.name);
  const [now, setNow] = useState(() => Date.now());
  const [executionResult, setExecutionResult] = useState<{
    key: string;
    receipt: ExecutionReceipt | null;
    error: string;
  } | null>(null);
  const receiptKey = [
    DEPLOYMENT_ID,
    daoId,
    proposalId,
    config.treasuryContractId,
    config.rpcUrl,
    config.passphrase
  ].join(':');

  const { data, error, isLoading, mutate } = useSWR<ProposalPageData, Error & { status?: number }>(
    proposalId ? (['proposal-detail', DEPLOYMENT_ID, daoId, proposalId] as const) : null,
    fetchProposalPageData,
    { shouldRetryOnError: false, revalidateOnFocus: true, refreshInterval: 5000 }
  );

  const detail = data?.detail ?? null;
  const recentlySubmitted = useSyncExternalStore(
    () => () => {},
    () => isRecentProposal(daoId, proposalId),
    () => false
  );
  const waitingForIndex = !detail && recentlySubmitted && (!error || error.status === 404);
  // SWR stops its refresh interval once a fetch has failed, and a proposal the indexer hasn't seen yet
  // is a 404, so poll by hand until it appears (BUG-W02-4: "Loading your proposal" never went away).
  useEffect(() => {
    if (!waitingForIndex) return;
    const timer = setInterval(() => void mutate(), INDEX_POLL_MS);
    return () => clearInterval(timer);
  }, [waitingForIndex, mutate]);
  const receipt =
    (executionResult?.key === receiptKey ? executionResult.receipt : null) ?? detail?.executionReceipt ?? null;
  const receiptError = executionResult?.key === receiptKey ? executionResult.error : '';
  const votes = data?.votes ?? [];
  const {
    data: hasVoted,
    error: hasVotedError,
    mutate: refreshHasVoted
  } = useSWR(
    detail && session.address
      ? ([
          'proposal-has-voted',
          daoId,
          config.governorContractId,
          config.rpcUrl,
          config.passphrase,
          detail.proposalId,
          session.address
        ] as const)
      : null,
    async ([, , governorId, rpcUrl, passphrase, id, address]) => {
      const governor = new GovernorClient({
        contractId: governorId,
        rpcUrl,
        networkPassphrase: passphrase,
        publicKey: address
      });
      return (await governor.has_voted({ proposal_id: proposalIdToBuffer(id), account: address })).result;
    },
    { refreshInterval: 5000, revalidateOnFocus: true }
  );
  // A proposal that adds a module calls it before it exists: its address is the Manager's prediction.
  const pending = usePendingModules(config, detail?.targets ?? [], detail?.functions ?? [], detail?.args ?? []);
  // A call to the tribe's NQG vote source re-encodes once the browser has read that address.
  const nqgConfig = useWithNqgAdapter(config);
  // NQG scores have decimals: tallies, the quorum, and each vote show in score units.
  const voteDecimals = useVoteDecimals(config);
  const encodingConfig = useMemo(
    () => ({ ...nqgConfig, pendingModules: pending.pendingModules }),
    [nqgConfig, pending.pendingModules]
  );
  // With typed arguments (migration 0019) every call is rebuilt from the index, so the new modules'
  // addresses are only needed for the fallback that encodes from known signatures.
  const typedArgs = detail?.argsTyped !== null && detail?.argsTyped !== undefined;
  const encodingError = useMemo(() => {
    if (!detail) return '';
    if (!typedArgs && pending.loading) return '';
    if (!typedArgs && pending.error)
      return 'The new module’s address could not be checked right now. Reload to try again.';
    try {
      const encoded = encodeIndexedProposalCallArgs(detail, encodingConfig);
      const hash = proposalCallId(detail.targets, detail.functions, encoded, descriptionHash(detail.description));
      if (hash !== proposalIdToBuffer(detail.proposalId).toString('hex'))
        throw new Error(
          'This proposal’s actions couldn’t be checked, so voting actions are turned off. Reload to try again.'
        );
      return '';
    } catch (error) {
      return error instanceof Error ? error.message : 'Unsupported proposal calls.';
    }
  }, [detail, typedArgs, encodingConfig, pending.loading, pending.error]);
  // A test run of Execute once it can run, so a failing action shows before anyone signs.
  const executionInput = useMemo(() => {
    if (!detail || encodingError || (!typedArgs && pending.loading)) return null;
    try {
      return {
        proposalId: detail.proposalId,
        targets: detail.targets,
        functions: detail.functions,
        args: encodeIndexedProposalCallArgs(detail, encodingConfig),
        descriptionHash: descriptionHash(detail.description)
      };
    } catch {
      return null;
    }
  }, [detail, encodingError, typedArgs, pending.loading, encodingConfig]);
  const executionCheck = useExecutionCheck(
    config,
    executionInput,
    detail?.state === ProposalState.Queued && executionReady(detail.eta, detail.expiresAt, now)
  );
  const actionsDisabled =
    !session.address ||
    detail?.stateSource !== 'chain' ||
    !!encodingError ||
    (!typedArgs && pending.loading) ||
    Boolean(unconfirmed?.blocking);
  const availability = detail
    ? proposalActionAvailability(detail, now, session.address)
    : { vote: false, cancel: false, queue: false, execute: false };
  const { data: vetoerState, mutate: refreshVetoer } = useVetoer(config);
  // A veto or a vetoer nomination made without the fast track fails when it runs while the fast
  // track is on (VetoNotFastTrack, 7529): say so before anyone queues or runs it.
  const fastTrackOn = Boolean(useFastTrack(config).data?.config);
  const failsFastTrackGate =
    Boolean(detail) &&
    fastTrackOn &&
    !detail?.fastTrack &&
    detail?.state !== null &&
    detail?.state !== undefined &&
    VETOABLE.includes(detail.state) &&
    callsFastTrackGate(detail, config.governorContractId);
  const vetoable = detail?.state !== null && detail?.state !== undefined && VETOABLE.includes(detail.state);
  const vetoerActive = Boolean(vetoerState?.vetoer && canVeto(vetoerState, vetoerState.vetoer, now));
  const viewerCanVeto = vetoable && canVeto(vetoerState, session.address, now);
  const {
    data: votingPower,
    error: votingPowerError,
    isLoading: votingPowerLoading
  } = useVotingPower(config, detail ? session.address : '', detail?.vote_snapshot);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!detail) return;
    const boundaries = [detail.vote_start, detail.vote_end, detail.eta, detail.expiresAt ?? 0]
      .map((seconds) => seconds * 1000)
      .filter((time) => time > Date.now());
    if (!boundaries.length) return;
    // A timer refreshes the real chain state; the wall-clock countdown is not a
    // substitute for Governor.proposal_state. Polling handles ledger-close lag.
    const timer = setTimeout(() => void mutate(), Math.min(2_147_483_647, Math.min(...boundaries) - Date.now() + 1000));
    return () => clearTimeout(timer);
  }, [detail, mutate]);

  async function requireCurrentState(expected: number[]) {
    if (!detail) throw new Error('Proposal unavailable.');
    const governor = await getGovernor();
    const state = (await governor.proposal_state({ proposal_id: proposalIdToBuffer(detail.proposalId) })).result;
    if (!expected.includes(state)) {
      void mutate();
      throw new Error('This proposal changed since you opened it. Refresh and try again.');
    }
    return governor;
  }

  async function verifiedCallPayload(governor: GovernorClient) {
    if (!detail) throw new Error('Proposal unavailable.');
    const payload = {
      targets: detail.targets,
      functions: detail.functions,
      args: encodeIndexedProposalCallArgs(detail, encodingConfig),
      description_hash: descriptionHash(detail.description)
    };
    const computed = (await governor.get_proposal_id(payload)).result;
    if (!proposalIdToBuffer(detail.proposalId).equals(Buffer.from(computed)))
      throw new Error(
        'This proposal’s actions couldn’t be checked, so voting actions are turned off. Reload to try again.'
      );
    return payload;
  }

  async function getGovernor() {
    if (!session.address) throw new Error('Connect a wallet first.');
    if (!config.governorContractId) throw new Error('This tribe’s voting contract couldn’t be found. Try again later.');

    return new GovernorClient({
      contractId: config.governorContractId,
      rpcUrl: config.rpcUrl,
      networkPassphrase: config.passphrase,
      publicKey: session.address,
      ...restoreArchivedState,
      signTransaction: async (xdr: string, opts?: { networkPassphrase?: string; address?: string }) =>
        signWithWallet(xdr, {
          networkPassphrase: opts?.networkPassphrase ?? config.passphrase,
          address: opts?.address ?? session.address
        })
    });
  }

  /** Waits for a sent action, then refreshes and says it's done. */
  async function settle(action: SentAction, timeout?: number) {
    const confirmed = await waitForConfirmation(action.hash, config.rpcUrl, timeout ? { timeout } : undefined);
    await action.after(confirmed);
    tx.success(action.success, action.hash);
  }

  /** An unknown confirmation keeps the action as a recovery state; anything else is a failure. */
  function actionFailed(error: unknown, action: SentAction | null, fallback: string, contract: ContractName) {
    if (action && isConfirmationUnknown(error)) {
      setUnconfirmed(action);
      tx.unconfirmed(action.hash);
      return;
    }
    tx.fail(error, fallback, contract);
  }

  async function checkUnconfirmed() {
    if (!unconfirmed || checkingUnconfirmed) return;
    const action = unconfirmed;
    setCheckingUnconfirmed(true);
    try {
      await settle(action, 15_000);
      setUnconfirmed(null);
    } catch (error) {
      if (isConfirmationUnknown(error)) tx.unconfirmed(action.hash);
      else {
        setUnconfirmed(null);
        tx.fail(error, action.failure, action.contract);
      }
    } finally {
      setCheckingUnconfirmed(false);
      void mutate();
    }
  }

  async function submitVote(voteType: number) {
    if (!detail) return;
    if (!session.address) {
      setFormMessage('Connect a wallet first.');
      return;
    }
    if (!config.governorContractId) {
      setFormMessage('This tribe’s voting contract couldn’t be found. Try again later.');
      return;
    }

    if (commentBytes(voteReason) > MAX_PROPOSAL_COMMENT_BYTES) {
      setFormMessage('Your reason is too long. Shorten it, or post the rest as a comment.');
      return;
    }

    setBusy(true);
    setFormMessage('');
    tx.start('Casting your vote');
    let sentAction: SentAction | null = null;

    try {
      const governor = await requireCurrentState([ProposalState.Active]);
      if (
        (await governor.has_voted({ proposal_id: proposalIdToBuffer(detail.proposalId), account: session.address }))
          .result
      )
        throw new Error('You’ve already voted on this proposal.');
      const assembled = await governor.cast_vote({
        proposal_id: proposalIdToBuffer(detail.proposalId),
        vote_type: voteType,
        reason: voteReason,
        voter: session.address
      });
      const sent = await assembled.signAndSend();
      const hash = sent.sendTransactionResponse?.hash ?? '';
      tx.submitted('Vote sent', hash);
      sentAction = {
        hash,
        subject: 'Your vote',
        success: 'Vote cast',
        failure: 'Vote failed',
        contract: 'governor',
        blocking: true,
        after: async () => {
          setVoteReason('');
          setSelectedVoteType(null);
          await Promise.all([mutate(), refreshHasVoted()]);
          setJustVoted(true);
        }
      };
      await settle(sentAction);
    } catch (err) {
      actionFailed(err, sentAction, 'Vote failed', 'governor');
    } finally {
      setBusy(false);
    }
  }

  // Comments are event-only: the governor emits ProposalCommented and stores nothing.
  async function postComment(body: string) {
    if (!detail) return false;
    setCommenting(true);
    tx.start('Posting your comment');
    let sentAction: SentAction | null = null;
    try {
      const governor = await getGovernor();
      const assembled = await governor.comment({
        proposal_id: proposalIdToBuffer(detail.proposalId),
        body,
        author: session.address
      });
      const sent = await assembled.signAndSend();
      const hash = sent.sendTransactionResponse?.hash ?? '';
      tx.submitted('Comment sent', hash);
      sentAction = {
        hash,
        subject: 'Your comment',
        success: 'Comment posted',
        failure: 'Comment failed',
        contract: 'governor',
        blocking: false,
        after: () => mutate()
      };
      await settle(sentAction);
      return true;
    } catch (err) {
      actionFailed(err, sentAction, 'Comment failed', 'governor');
      return false;
    } finally {
      setCommenting(false);
    }
  }

  async function queueProposal() {
    if (!detail) return;
    if (!session.address) {
      setFormMessage('Connect a wallet first.');
      return;
    }
    if (!config.governorContractId) {
      setFormMessage('This tribe’s voting contract couldn’t be found. Try again later.');
      return;
    }
    if (!config.treasuryContractId) {
      setFormMessage('This tribe’s treasury couldn’t be found. Try again later.');
      return;
    }

    setBusy(true);
    setFormMessage('');
    tx.start('Queueing proposal');
    let sentAction: SentAction | null = null;

    try {
      const governor = await requireCurrentState([ProposalState.Succeeded]);
      const payload = {
        ...(await verifiedCallPayload(governor)),
        // The governor derives ETA from queue delay; this binding argument is ignored.
        eta: 0,
        operator: session.address
      };

      const assembled = await governor.queue(payload);
      const sent = await assembled.signAndSend();
      const hash = sent.sendTransactionResponse?.hash ?? '';
      tx.submitted('Queueing proposal', hash);
      sentAction = {
        hash,
        subject: 'Your request to queue this proposal',
        success: 'Proposal queued',
        failure: 'Queue failed',
        contract: 'governor',
        blocking: true,
        after: () => mutate()
      };
      await settle(sentAction);
    } catch (err) {
      actionFailed(err, sentAction, 'Queue failed', 'governor');
    } finally {
      setBusy(false);
    }
  }

  // Execution goes through Treasury.execute (callable by anyone). Governor.execute always fails with
  // UseTreasuryExecute (7507, contracts/governor/src/error.rs). If any call fails the whole transaction reverts and the proposal stays
  // Queued, so the same action can be retried until the proposal expires.
  async function executeProposal() {
    if (!detail) return;
    if (!session.address) {
      setFormMessage('Connect a wallet first.');
      return;
    }
    if (!config.treasuryContractId || !config.tokenContractId) {
      setFormMessage('This tribe’s contracts couldn’t be found. Try again later.');
      return;
    }
    if (detail.eta && Date.now() < detail.eta * 1000) {
      setFormMessage('The safety delay isn’t over yet.');
      return;
    }

    setBusy(true);
    setFormMessage('');
    tx.start('Executing proposal');
    let sentAction: SentAction | null = null;

    try {
      const governor = await requireCurrentState([ProposalState.Queued]);
      const payload = await verifiedCallPayload(governor);
      const treasury = new TreasuryClient({
        contractId: config.treasuryContractId,
        rpcUrl: config.rpcUrl,
        networkPassphrase: config.passphrase,
        publicKey: session.address,
        ...restoreArchivedState,
        signTransaction: async (xdr: string, opts?: { networkPassphrase?: string; address?: string }) =>
          signWithWallet(xdr, {
            networkPassphrase: opts?.networkPassphrase ?? config.passphrase,
            address: opts?.address ?? session.address
          })
      });

      const assembled = await treasury.execute(payload);

      const sent = await assembled.signAndSend();

      const hash = sent.sendTransactionResponse?.hash ?? '';

      if (!hash) {
        throw new Error('No transaction hash received from response');
      }

      tx.submitted('Executing proposal', hash);

      const executed = detail;
      sentAction = {
        hash,
        subject: 'Your request to execute this proposal',
        success: 'Proposal executed',
        failure: 'Execute failed',
        contract: 'treasury',
        blocking: true,
        after: async (confirmed) => {
          try {
            setExecutionResult({
              key: receiptKey,
              receipt: decodeExecutionReceipt(confirmed, config, executed),
              error: ''
            });
          } catch (error) {
            setExecutionResult({
              key: receiptKey,
              receipt: null,
              error: error instanceof Error ? error.message : 'Receipt unavailable.'
            });
          }
          await mutate();
        }
      };
      await settle(sentAction);
    } catch (err) {
      actionFailed(err, sentAction, 'Execute failed', 'treasury');
    } finally {
      setBusy(false);
    }
  }

  // The Governor's vetoer may stop any proposal that has not run (docs/SECURITY_MODEL.md, "Vetoer").
  async function vetoProposal() {
    if (!detail) return;
    setBusy(true);
    tx.start('Vetoing proposal');
    let sentAction: SentAction | null = null;
    try {
      const governor = await requireCurrentState(VETOABLE);
      const sent = await (
        await governor.veto({ proposal_id: proposalIdToBuffer(detail.proposalId), caller: session.address })
      ).signAndSend();
      const hash = sent.sendTransactionResponse?.hash ?? '';
      tx.submitted('Vetoing proposal', hash);
      sentAction = {
        hash,
        subject: 'Your veto',
        success: 'Proposal vetoed',
        failure: 'Veto failed',
        contract: 'governor',
        blocking: true,
        after: () => Promise.all([mutate(), refreshVetoer()])
      };
      await settle(sentAction);
    } catch (error) {
      actionFailed(error, sentAction, 'Veto failed', 'governor');
    } finally {
      setBusy(false);
    }
  }

  async function cancelProposal() {
    if (!detail || detail.proposer !== session.address) return;
    setBusy(true);
    tx.start('Cancelling proposal');
    let sentAction: SentAction | null = null;
    try {
      const governor = await requireCurrentState([ProposalState.Pending, ProposalState.Active]);
      const payload = await verifiedCallPayload(governor);
      const sent = await (await governor.cancel({ ...payload, operator: session.address })).signAndSend();
      const hash = sent.sendTransactionResponse?.hash ?? '';
      tx.submitted('Cancelling proposal', hash);
      sentAction = {
        hash,
        subject: 'Your request to cancel this proposal',
        success: 'Proposal cancelled',
        failure: 'Cancel failed',
        contract: 'governor',
        blocking: true,
        after: () => mutate()
      };
      await settle(sentAction);
    } catch (error) {
      actionFailed(error, sentAction, 'Cancel failed', 'governor');
    } finally {
      setBusy(false);
    }
  }

  const currentVote = session.address ? (votes.find((vote) => vote.voter === session.address) ?? null) : null;
  const actionMode = proposalActionMode(detail?.state);
  const errorMessage = error instanceof Error ? error.message : '';
  const voteUnavailableReason =
    actionMode !== 'vote'
      ? ''
      : !session.address
        ? 'Connect a wallet to vote.'
        : votingPowerLoading
          ? 'Checking your votes…'
          : votingPowerError
            ? `Your votes didn't load: ${votingPowerError.message}`
            : votingPower && votingPower.votes > 0n
              ? ''
              : votingPower?.snapshotVotes && votingPower.snapshotVotes > 0n
                ? "You've given up the votes you held when this proposal was made, so you can't vote on it. Votes count only if you still hold them when you vote."
                : "You didn't hold any votes when this proposal was made, so you can't vote on it.";
  const canVote = Boolean(availability.vote && hasVoted === false && !voteUnavailableReason && !unconfirmed?.blocking);

  function voteLabelForSupport(support: number) {
    if (support === VOTE_FOR) return 'For';
    if (support === VOTE_AGAINST) return 'Against';
    return 'Abstain';
  }

  const actionPanel =
    detail && actionMode === 'vote' ? (
      <ProposalVotePanel
        canVote={canVote}
        busy={busy}
        voteReason={voteReason}
        selectedVoteType={selectedVoteType}
        votingPower={votingPower ? formatVoteCount(votingPower.votes, votingPower.decimals) : null}
        votingPowerLoading={votingPowerLoading}
        votingPowerError={votingPowerError?.message ?? ''}
        unavailableReason={
          hasVotedError
            ? "Couldn't check whether you've already voted."
            : hasVoted === undefined && session.address
              ? 'Checking whether you’ve already voted…'
              : hasVoted
                ? 'You’ve already voted. Your vote shows here once it’s indexed.'
                : voteUnavailableReason
        }
        onVoteReasonChange={setVoteReason}
        onSelectedVoteTypeChange={setSelectedVoteType}
        onVote={(voteType) => void submitVote(voteType)}
        currentVote={
          currentVote ? { label: voteLabelForSupport(currentVote.support), reason: currentVote.reason } : null
        }
      />
    ) : detail && actionMode === 'queue' ? (
      <ProposalQueuePanel
        busy={busy}
        disabled={actionsDisabled || !availability.queue}
        reason={session.address ? undefined : 'Connect a wallet to queue it.'}
        onQueue={() => void queueProposal()}
      />
    ) : detail && actionMode === 'execute' ? (
      <ProposalExecutePanel
        busy={busy}
        disabled={actionsDisabled || !availability.execute}
        reason={session.address ? undefined : 'Connect a wallet to run it.'}
        now={now}
        eta={detail.eta}
        expiresAt={detail.expiresAt}
        actionCount={detail.functions.length}
        check={executionCheck.data}
        onExecute={() => void executeProposal()}
      />
    ) : null;

  const voters = votes.map((vote) => vote.voter);
  const votePhase =
    detail?.state === ProposalState.Pending ? 'upcoming' : detail?.state === ProposalState.Active ? 'open' : 'closed';
  const pendingVote = detail?.state === ProposalState.Pending;

  return (
    <div className={page}>
      <ButtonLink href={daoRoute(routeId, 'proposals')} variant="ghost" size="sm" className={back}>
        <ChevronLeft aria-hidden="true" />
        All proposals
      </ButtonLink>

      {errorMessage && !waitingForIndex ? (
        <Callout variant="error" title="This proposal didn't load" description={errorMessage} />
      ) : null}
      {waitingForIndex ? (
        <div role="status" aria-busy="true" className={loading}>
          <h1 className={title}>Loading your proposal</h1>
          <p>The transaction is confirmed. Waiting for the proposal details…</p>
          <Skeleton className={css({ height: '40', borderRadius: 'card' })} />
        </div>
      ) : null}

      {isLoading && !detail && !waitingForIndex ? (
        <div className={loading} role="status" aria-busy="true">
          <span className="sr-only">Loading proposal</span>
          <Skeleton className={css({ width: '28', height: '6' })} />
          <Skeleton className={css({ width: '80%', height: '9' })} />
          <Skeleton className={css({ height: '40', borderRadius: 'card' })} />
          <Skeleton className={css({ height: '24' })} />
        </div>
      ) : null}

      {detail ? (
        <>
          <header className={header}>
            <div className={css({ display: 'flex', flexWrap: 'wrap', gap: '2', alignItems: 'center' })}>
              <ProposalStateBadge label={detail.label} />
              {detail.fastTrack?.urgent ? (
                <Badge tone="warning">Urgent</Badge>
              ) : detail.fastTrack &&
                (detail.state === ProposalState.Pending || detail.state === ProposalState.Active) ? (
                <Badge tone="outline">Can pass early</Badge>
              ) : null}
              <span className={css({ textStyle: 'mono', color: 'ink.muted' })}>Proposal {detail.proposalNumber}</span>
            </div>
            <h1
              className={title}
            >{`Proposal ${detail.proposalNumber}: ${detail.metadata.title || shortenProposalId(proposalId)}`}</h1>
            <p className={byline}>
              <Avatar address={detail.proposer} size="xs" />
              {detail.proposer === session.address
                ? 'You proposed this'
                : `Proposed by ${shortAddress(detail.proposer)}`}
            </p>
          </header>

          <div className={layout}>
            <aside className={side} aria-label="Status and voting">
              {formMessage ? <Callout variant="warning" title={formMessage} /> : null}
              {failsFastTrackGate ? (
                <Callout
                  variant="warning"
                  title="This proposal can’t run while the fast track is on"
                  description="It vetoes a proposal or names a vetoer, and it isn’t an urgent proposal. While the fast track is on, that needs an urgent proposal that reaches the fast-track threshold, so running it will fail. To try again, make a new urgent proposal."
                />
              ) : null}
              {unconfirmed ? (
                <UnconfirmedTransaction
                  network={config.name}
                  pending={unconfirmed}
                  checking={checkingUnconfirmed}
                  onCheck={() => void checkUnconfirmed()}
                />
              ) : null}
              <ProposalLifecyclePanel detail={detail} now={now} actionSlot={actionPanel} />
              <section
                className={summaryCard}
                aria-label={
                  votePhase === 'closed' ? 'Results' : votePhase === 'open' ? 'Results so far' : 'What it needs to pass'
                }
              >
                <ProposalVoteSummary
                  totals={{ for: detail.for_votes, against: detail.against_votes, abstain: detail.abstain_votes }}
                  quorumVotes={detail.quorumVotes}
                  voters={voters}
                  viewer={session.address}
                  celebrateViewer={justVoted}
                  phase={votePhase}
                  voteDecimals={voteDecimals}
                  fastTrack={detail.fastTrack ?? null}
                />
              </section>
              {detail.proposer === session.address &&
              (detail.state === ProposalState.Pending || detail.state === ProposalState.Active) ? (
                <ConfirmAction
                  trigger={
                    <Button variant="danger" block disabled={busy || actionsDisabled || !availability.cancel}>
                      Cancel proposal
                    </Button>
                  }
                  title="Cancel this proposal?"
                  description={
                    pendingVote
                      ? "It won't go to a vote and can't be reopened. You'd need to propose it again."
                      : "Voting stops and it can't be reopened. You'd need to propose it again."
                  }
                  confirmLabel="Cancel proposal"
                  busy={busy}
                  onConfirm={() => cancelProposal()}
                />
              ) : null}
              {detail.proposer === session.address &&
              (detail.state === ProposalState.Pending || detail.state === ProposalState.Active) &&
              hasVotes(detail) ? (
                <p className={vetoNote}>You can’t cancel after someone has voted.</p>
              ) : null}
              {vetoable && vetoerActive && vetoerState?.vetoer ? (
                <p className={vetoNote}>
                  {viewerCanVeto ? 'You are' : `${shortAddress(vetoerState.vetoer)} is`} this tribe’s vetoer and can
                  stop this proposal before it runs
                  {vetoerState.until ? `, until ${formatTimestamp(vetoerState.until)}` : ''}.
                </p>
              ) : null}
              {viewerCanVeto ? (
                <ConfirmAction
                  trigger={
                    <Button
                      variant="danger"
                      block
                      disabled={busy || !session.address || Boolean(unconfirmed?.blocking)}
                    >
                      Veto proposal
                    </Button>
                  }
                  title="Veto this proposal?"
                  description="It stops permanently and nothing in it runs. Members would need to propose it again. Everyone can see that you vetoed it."
                  confirmLabel="Veto proposal"
                  busy={busy}
                  onConfirm={() => vetoProposal()}
                />
              ) : null}
            </aside>

            <div className={main}>
              {encodingError ? <Callout variant="warning" title={encodingError} /> : null}
              {receipt ? <ProposalExecutionReceipt receipt={receipt} /> : null}
              {receiptError ? <Callout variant="warning" title={`Executed. ${receiptError}`} /> : null}
              {!receipt && detail.executionReceiptStatus === 'pending' ? (
                <Callout title="Executed. The receipt will show here once it's indexed." />
              ) : null}
              {!receipt && detail.executionReceiptStatus === 'unavailable' ? (
                <Callout variant="warning" title="Executed. The receipt isn't available from the indexer." />
              ) : null}
              <ProposalOverview detail={detail} network={config.name} />
              <NqgResyncNotice
                targets={detail.targets}
                functions={detail.functions}
                state={detail.state ?? undefined}
              />
              <ProposalActionPreview
                targets={detail.targets}
                functions={detail.functions}
                args={detail.args}
                typedArgs={typedArgs}
                tokenContractId={config.tokenContractId}
                state={detail.state ?? undefined}
              />
              <ProposalVoteHistory
                votes={votes}
                voteLabelForSupport={voteLabelForSupport}
                formatTimestamp={formatTimestamp}
                viewer={session.address}
                state={detail.state ?? undefined}
                voteStart={detail.vote_start}
                voteDecimals={voteDecimals}
              />
              {data?.votesError ? <Callout variant="warning" title="Vote history didn't load" /> : null}
              <CommentThread
                id="proposal"
                title="Discussion"
                format="markdown"
                comments={data?.comments ?? []}
                loadError={data?.commentsError}
                viewer={session.address}
                emptyText="Updates and questions about this proposal show up here."
                composer={{
                  unavailableReason: session.address ? '' : 'Connect a wallet to comment.',
                  maxBytes: MAX_PROPOSAL_COMMENT_BYTES,
                  busy: commenting,
                  onPost: postComment
                }}
              />
              <div>
                <Button variant="ghost" size="sm" onClick={() => void mutate()} loading={isLoading}>
                  {isLoading ? null : <RefreshCw aria-hidden="true" />}
                  Refresh
                </Button>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
