// New simplified proposals/create page using the new architecture

'use client';

import { Client as GovernorClient, GovernorError } from '@builder-stellar/governor-bindings';
import { StellarWalletsKit } from '@creit.tech/stellar-wallets-kit/sdk';
import { BookOpen, ChevronLeft, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useRef, useState } from 'react';
import { css } from 'styled-system/css';

import { DiscardDraftDialog } from '@/components/drafts/discard-draft-dialog';
import { ProposalActionConfirmDialog } from '@/components/proposal/proposal-action-confirm-dialog';
import { ProposalContextRail } from '@/components/proposal/proposal-context-rail';
import { UrgentChoice, urgentTerms } from '@/components/proposal/urgent-choice';
import { SettingValuesContext } from '@/components/proposal-actions/setting-forms';
import {
  ActionBar,
  Button,
  ButtonLink,
  Callout,
  Field,
  FieldHelperText,
  FieldLabel,
  Input,
  Markdown,
  MarkdownField,
  PageHeader,
  ProgressSteps,
  Section,
  Skeleton
} from '@/components/ui';
import { UnconfirmedTransaction } from '@/components/unconfirmed-transaction';
import { useDaoContext } from '@/contexts/dao-context';
import { daoRoute } from '@/lib/dao-routes';
import { MAX_PROPOSAL_ACTIONS, validateProposalActionCount } from '@/lib/governance-limits';
import { createCallsIn, resolvePendingModules } from '@/lib/modules/pending';
import { ActionFormProvider, ActionPickerSheet, ProposalActionQueue } from '@/lib/proposal-actions';
import { applyWhatThisDoes, suggestTitle, WHAT_THIS_DOES_HEADING } from '@/lib/proposal-actions/compose-metadata';
import { actionCountText } from '@/lib/proposal-actions/queue';
import { analyzeDraft } from '@/lib/proposal-actions/review';
import { reviewGapText, reviewReadiness } from '@/lib/proposal-actions/review-readiness';
import { useSettingValues } from '@/lib/proposal-actions/use-setting-values';
import { buildProposalCallVectors, encodeProposalCallArgs } from '@/lib/proposal-call';
import { useProposalEligibility } from '@/lib/proposal-eligibility';
import { simulatedProposalId } from '@/lib/proposal-id';
import {
  encodeProposalMetadata,
  normalizeUrl,
  PROPOSAL_DESCRIPTION_MAX_BYTES,
  proposalDescriptionBytes,
  validateProposalMetadataDraft
} from '@/lib/proposal-metadata';
import { markRecentProposal } from '@/lib/recent-proposal';
import { restoreArchivedState } from '@/lib/restore-archived-client';
import { isConfirmationUnknown, waitForConfirmation } from '@/lib/transaction-confirmation';
import { useTransactionFeedback } from '@/lib/transaction-feedback';
import { useWithNqgAdapter } from '@/lib/vote-source';
import { signWithWallet } from '@/lib/wallet-sign';
import { useAuthSessionStore } from '@/stores/auth-session-store';
import {
  selectDraft,
  selectHasDraft,
  selectSetAsideDraft,
  useProposalComposerStore
} from '@/stores/proposal-composer-store';

const layout = css({
  display: 'grid',
  gap: '8',
  lg: { gridTemplateColumns: 'minmax(0, 1fr) 340px', alignItems: 'start' },
  xl: { gridTemplateColumns: 'minmax(0, 1fr) 380px' }
});
const mainColumn = css({ display: 'grid', gap: '2', minW: '0', maxW: '720px' });
const back = css({ ml: '-3' });
const topRow = css({ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '2' });
const stack = css({ display: 'grid', gap: '5' });
const actions = css({ display: 'flex', justifyContent: 'space-between', gap: '2', pt: '2' });
const review = css({ display: 'grid', gap: '3', p: '5', borderRadius: 'card', bg: 'surface', boxShadow: 'raised' });
const reviewTitle = css({ textStyle: 'title', fontSize: '1.375rem', m: '0' });
const reviewLink = css({ textStyle: 'label', color: 'signal', overflowWrap: 'anywhere' });
const reviewHeading = css({ textStyle: 'label', color: 'ink.muted', m: '0', mt: '2' });
// A suggested title can hold an address; let it wrap anywhere so it can't widen the page on phones (BUG-W02-7).
const suggestion = css({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '2',
  minW: '0',
  '& > *': { minW: '0', overflowWrap: 'anywhere' }
});
const wideOnly = css({ display: { base: 'none', md: 'block' } });
const gap = css({ textStyle: 'caption', color: 'ink.muted', m: '0', textAlign: { md: 'right' } });
// Below lg the reference rail opens as a sheet. On the review step its trigger sits in the action
// row: a floating one covered Submit proposal at tablet width (BUG-W07-3).
const reviewEnd = css({ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '2' });
const referenceInline = css({ lg: { display: 'none' } });

export default function ProposalCreatePage() {
  const { daoId, routeId } = useDaoContext();
  const router = useRouter();
  const [openingProposal, setOpeningProposal] = useState(false);
  const [confirmedProposalHref, setConfirmedProposalHref] = useState<ReturnType<typeof daoRoute> | null>(null);
  // Sent, but not confirmed within the wait: a recovery state, not a failure. The draft is kept.
  const [unconfirmed, setUnconfirmed] = useState<{ hash: string; proposalId: string } | null>(null);
  const [checkingUnconfirmed, setCheckingUnconfirmed] = useState(false);
  const session = useAuthSessionStore();
  const { daoConfig: indexedConfig } = useDaoContext();
  // With the tribe's NQG vote source, once read, so its actions can be offered, checked and encoded.
  const config = useWithNqgAdapter(indexedConfig);

  // Zustand store hooks
  const draft = useProposalComposerStore(selectDraft(session.address || null, daoId));
  const { step, metadata, queuedActions, editingState } = draft;
  const hasDraft = useProposalComposerStore(selectHasDraft(session.address || null, daoId));

  const setStep = useProposalComposerStore((s) => s.setStep);
  const updateMetadata = useProposalComposerStore((s) => s.updateMetadata);
  const reset = useProposalComposerStore((s) => s.reset);
  const setUrgent = useProposalComposerStore((s) => s.setUrgent);
  // GOV-01: a proposal started separately sets the earlier draft aside, one switch away.
  const setAside = useProposalComposerStore(selectSetAsideDraft(session.address || null, daoId));
  const switchToSetAside = useProposalComposerStore((s) => s.switchToSetAside);
  const settingValues = useSettingValues();
  // The fast track as proposals made now use it; null when it is off or the Governor predates it.
  const fastTrack = settingValues.values.fastTrack?.effective ?? null;
  // Cancelling another proposal or naming a vetoer by vote needs the threshold while the fast track is
  // on, so either makes the proposal urgent.
  const vetoesAnother = queuedActions.some(
    (action) => action.type === 'veto-proposal' || (action.type === 'set-vetoer' && action.mode !== 'remove')
  );
  const urgent = Boolean(fastTrack && (draft.urgent || vetoesAnother));
  const [pickerOpen, setPickerOpen] = useState(false);

  // Queries
  const eligibility = useProposalEligibility(config, session.address);

  // Transaction feedback
  const txFeedback = useTransactionFeedback(config.name);
  const [transactionBusy, setTransactionBusy] = useState(false);

  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [contextRailOpen, setContextRailOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const contextTriggerRef = useRef<HTMLButtonElement>(null);
  const closeContextRail = useCallback(() => setContextRailOpen(false), []);

  const proposalCreationError = eligibility.error?.message;
  // Governor propose fails with NotLive until the DAO is launched.
  const isPendingLaunch = config.status === 'pending';
  const proposalCreationLocked = !eligibility.eligible || isPendingLaunch;
  const proposalCreationDisabledMessage = isPendingLaunch
    ? 'Proposals open once your tribe launches.'
    : eligibility.message;
  // The Governor accepts at most MAX_PROPOSAL_ACTIONS (20) actions per proposal.
  const actionCountError = validateProposalActionCount(queuedActions.length);
  const allDraftFindings = analyzeDraft(queuedActions, config);
  const draftFindings = allDraftFindings.filter((finding) => finding.severity === 'error');
  const hasBlockingDraftFindings = draftFindings.length > 0;
  // Ordering problems still submit, but the vote would fail at execution, so say so before signing.
  const orderWarnings = [...new Set(allDraftFindings.filter((f) => f.kind === 'order').map((f) => f.message))];

  // Metadata validation
  const metadataValidation = validateProposalMetadataDraft(metadata);
  // The link exactly as it will be submitted (a bare address gains https://; unsafe schemes drop).
  const proposalLink = normalizeUrl(metadata.url);
  const descriptionBytes = proposalDescriptionBytes(metadata);

  const readiness = reviewReadiness(metadata, queuedActions);
  const readinessText = reviewGapText(readiness);

  const suggestedTitle = suggestTitle(queuedActions);
  const whatItDoes = applyWhatThisDoes(queuedActions, metadata);
  const hasWhatItDoes = metadata.description.includes(WHAT_THIS_DOES_HEADING);

  // The why and the changes are one page, written in either order. Nothing is filled in for the member.
  const handleReview = () => {
    if (readiness.ready) setStep(session.address, daoId, 2);
  };

  const handleOpenConfirmDialog = () => {
    setConfirmDialogOpen(true);
  };

  /** The proposal is confirmed: clear the draft and open it. */
  const openConfirmedProposal = (proposalId: string, hash: string) => {
    const href = proposalId ? daoRoute(routeId, `proposals/${proposalId}`) : daoRoute(routeId, 'proposals');
    setConfirmedProposalHref(href);
    txFeedback.success('Proposal created', hash);
    // Keep a loading surface mounted while clearing the draft and navigating.
    setOpeningProposal(true);
    if (proposalId) markRecentProposal(daoId, proposalId);
    reset(session.address, daoId);
    router.push(href);
    return href;
  };

  const checkUnconfirmed = async () => {
    if (!unconfirmed || checkingUnconfirmed) return;
    const sent = unconfirmed;
    setCheckingUnconfirmed(true);
    try {
      await waitForConfirmation(sent.hash, config.rpcUrl, { timeout: 15_000 });
      setUnconfirmed(null);
      openConfirmedProposal(sent.proposalId, sent.hash);
    } catch (err) {
      if (isConfirmationUnknown(err)) txFeedback.unconfirmed(sent.hash);
      else {
        setUnconfirmed(null);
        setOpeningProposal(false);
        txFeedback.fail(err, 'Proposal failed', 'governor');
      }
    } finally {
      setCheckingUnconfirmed(false);
    }
  };

  const handleConfirmSubmit = async () => {
    if (!session.address) return;
    let confirmedHref: ReturnType<typeof daoRoute> | null = null;
    let submitted: { hash: string; proposalId: string } | null = null;

    try {
      setTransactionBusy(true);
      setConfirmDialogOpen(false);
      txFeedback.start('Submitting your proposal');

      // Build call vectors
      const { targets, functions, args } = buildProposalCallVectors(
        queuedActions,
        config.tokenContractId,
        config.treasuryContractId,
        config
      );

      // A module this proposal adds is called before it exists. Its address is the Manager's own
      // prediction, read now, and the draft's address must match it or the later steps would
      // call somewhere else.
      const pendingModules = await resolvePendingModules(
        config,
        createCallsIn(targets, functions, args, config.tokenContractId)
      );
      for (const queued of queuedActions)
        if (queued.type === 'create-module' && !pendingModules[String(queued.address)])
          throw new Error(
            'The new module’s address no longer matches what the Manager predicts. Add it again from Manage → Membership.'
          );

      // Encode args and metadata
      const encodedArgs = encodeProposalCallArgs(targets, functions, args, { ...config, pendingModules });
      // Ends `#proposer=<address>`: the Governor accepts this description only from this proposer,
      // so no one else can submit the same proposal first.
      const description = encodeProposalMetadata(metadata, session.address);

      // Create governor client
      const governor = new GovernorClient({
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

      // Submit proposal: urgent ones need the `#proposer=` suffix too (UrgentNeedsProposer), which
      // `description` always carries.
      const call = { targets, functions, args: encodedArgs, description, proposer: session.address };
      const assembled = urgent ? await governor.propose_urgent(call) : await governor.propose(call);

      // A proposal the Governor would refuse (already exists, too few votes) fails here, before signing.
      const proposalId = simulatedProposalId(assembled.result, GovernorError);
      const sent = await assembled.signAndSend();
      const hash = sent.sendTransactionResponse?.hash ?? '';

      txFeedback.submitted('Proposal sent', hash);
      submitted = { hash, proposalId };
      await waitForConfirmation(hash, config.rpcUrl);
      confirmedHref = openConfirmedProposal(proposalId, hash);
    } catch (err: any) {
      setOpeningProposal(false);
      if (submitted && !confirmedHref && isConfirmationUnknown(err)) {
        setUnconfirmed(submitted);
        txFeedback.unconfirmed(submitted.hash);
        return;
      }
      console.error('Proposal creation error:', err);
      if (!confirmedHref) txFeedback.fail(err, 'Proposal failed', 'governor');
    } finally {
      setTransactionBusy(false);
    }
  };

  const steps = [
    { id: 'write', label: 'Write' },
    { id: 'review', label: 'Review' }
  ];

  if (openingProposal)
    return (
      <div role="status" aria-busy="true" className={stack}>
        <PageHeader title="Opening your proposal" />
        <Skeleton className={css({ height: '40', borderRadius: 'card' })} />
        <p>Your proposal is confirmed. Loading its details…</p>
        {confirmedProposalHref ? <ButtonLink href={confirmedProposalHref}>Open proposal</ButtonLink> : null}
      </div>
    );

  if (unconfirmed)
    return (
      <div className={stack}>
        <PageHeader title="Your proposal was sent" />
        <UnconfirmedTransaction
          network={config.name}
          pending={{ hash: unconfirmed.hash, subject: 'Your proposal' }}
          checking={checkingUnconfirmed}
          onCheck={() => void checkUnconfirmed()}
        />
        <p className={css({ textStyle: 'body', color: 'ink.muted', m: '0' })}>
          Your draft is kept on this browser until the proposal is confirmed. Don&apos;t submit it again before you
          check: the same proposal can only be created once.
        </p>
        <div>
          <ButtonLink href={daoRoute(routeId, 'proposals')} variant="ghost">
            All proposals
          </ButtonLink>
        </div>
      </div>
    );

  if (confirmedProposalHref)
    return (
      <div className={stack}>
        <PageHeader title="Your proposal was created" />
        <Callout
          variant="warning"
          title="We couldn't open it automatically"
          description="Your transaction is confirmed. Open the proposal below; its details may take a moment to appear."
        />
        <ButtonLink href={confirmedProposalHref}>Open proposal</ButtonLink>
      </div>
    );

  return (
    <>
      <div className={layout}>
        <div className={mainColumn}>
          <div className={topRow}>
            <ButtonLink href={daoRoute(routeId, 'proposals')} variant="ghost" size="sm" className={back}>
              <ChevronLeft aria-hidden="true" />
              All proposals
            </ButtonLink>
            {hasDraft && session.address ? (
              <Button variant="ghost" size="sm" disabled={transactionBusy} onClick={() => setDiscardOpen(true)}>
                <Trash2 aria-hidden="true" />
                Discard draft
              </Button>
            ) : null}
          </div>
          <DiscardDraftDialog
            open={discardOpen}
            title={draft.metadata.title.trim() || 'Untitled proposal'}
            onCancel={() => setDiscardOpen(false)}
            onDiscard={() => {
              setDiscardOpen(false);
              reset(session.address, daoId);
              router.push(daoRoute(routeId, 'proposals'));
            }}
          />
          <PageHeader
            guide="guides/proposals/write"
            title={hasDraft ? 'Your proposal' : 'New proposal'}
            meta="Explain the reason, add the actions, then sign. Actions you add from Manage, Treasury or Claims are added here too. Drafts are saved on this browser."
          />
          <div className={stack}>
            {setAside && session.address ? (
              <Callout
                title="You have another proposal saved"
                description={`${setAside.metadata.title.trim() || 'Untitled proposal'}: ${actionCountText(setAside.queuedActions)}. ${
                  hasDraft
                    ? 'Switching keeps this proposal saved in its place.'
                    : 'Switch to it to carry on where you left off.'
                }`}
              >
                <div>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={transactionBusy}
                    onClick={() => switchToSetAside(session.address, daoId)}
                  >
                    Switch to it
                  </Button>
                </div>
              </Callout>
            ) : null}
            {session.address && eligibility.loading ? (
              <div role="status" aria-live="polite" aria-busy="true" className={stack}>
                <span className="sr-only">Checking whether you can propose</span>
                <Skeleton className={css({ height: '16', borderRadius: 'card' })} />
              </div>
            ) : proposalCreationError && !hasDraft ? (
              <Callout
                variant="error"
                title="We couldn't check whether you can propose"
                description={proposalCreationError}
              />
            ) : proposalCreationLocked && !hasDraft ? (
              <Callout variant="warning" title="You can't propose yet" description={proposalCreationDisabledMessage} />
            ) : (
              <>
                {proposalCreationError ? (
                  <Callout
                    variant="warning"
                    title="We couldn't check whether you can propose"
                    description={proposalCreationError}
                  />
                ) : null}
                {proposalCreationLocked && !proposalCreationError ? (
                  <Callout
                    variant="warning"
                    title="You can keep drafting, but can't submit yet"
                    description={proposalCreationDisabledMessage}
                  />
                ) : null}

                <ProgressSteps
                  steps={steps}
                  current={step - 1}
                  onSelect={(index) => setStep(session.address, daoId, (index + 1) as 1 | 2)}
                  canSelect={(index) => index === 0 || readiness.ready}
                />

                {step === 1 && (
                  <div className={stack}>
                    <Field>
                      <FieldLabel htmlFor="title">Title (required)</FieldLabel>
                      <Input
                        id="title"
                        required
                        value={metadata.title}
                        onChange={(e) => updateMetadata(session.address, daoId, { title: e.target.value })}
                        placeholder={suggestedTitle || 'Fund a shared tool library'}
                      />
                      {suggestedTitle && metadata.title.trim() !== suggestedTitle ? (
                        <div className={suggestion}>
                          <FieldHelperText>Suggested from the actions: {suggestedTitle}</FieldHelperText>
                          <Button
                            variant="link"
                            size="sm"
                            onClick={() => updateMetadata(session.address, daoId, { title: suggestedTitle })}
                          >
                            Use it
                          </Button>
                        </div>
                      ) : null}
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="description">Why</FieldLabel>
                      <MarkdownField
                        id="description"
                        value={metadata.description}
                        onChange={(description) => updateMetadata(session.address, daoId, { description })}
                        placeholder="The problem, who it helps, and what it costs"
                        rows={9}
                        canUpload={session.authStatus === 'authenticated'}
                        invalid={descriptionBytes > PROPOSAL_DESCRIPTION_MAX_BYTES}
                        describedBy="description-budget"
                      />
                      <FieldHelperText
                        id="description-budget"
                        tone={descriptionBytes > PROPOSAL_DESCRIPTION_MAX_BYTES ? 'error' : undefined}
                      >
                        {/* The budget covers the title and links too, plus fixed framing, so a count on an
                            empty box read "46 used". The count shows only once it matters. */}
                        Required. The title, the reason and the links share{' '}
                        {PROPOSAL_DESCRIPTION_MAX_BYTES.toLocaleString()} bytes
                        {descriptionBytes > PROPOSAL_DESCRIPTION_MAX_BYTES
                          ? ` (${(descriptionBytes - PROPOSAL_DESCRIPTION_MAX_BYTES).toLocaleString()} over)`
                          : descriptionBytes > PROPOSAL_DESCRIPTION_MAX_BYTES * 0.75
                            ? ` (${(PROPOSAL_DESCRIPTION_MAX_BYTES - descriptionBytes).toLocaleString()} left)`
                            : ''}
                        .
                      </FieldHelperText>
                      {queuedActions.length && whatItDoes !== metadata.description ? (
                        <div>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => updateMetadata(session.address, daoId, { description: whatItDoes })}
                          >
                            <Sparkles aria-hidden="true" />
                            {hasWhatItDoes ? 'Update “What this does”' : 'Add “What this does” from the actions'}
                          </Button>
                        </div>
                      ) : null}
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="url">Discussion link (optional)</FieldLabel>
                      <Input
                        id="url"
                        value={metadata.url}
                        onChange={(e) => updateMetadata(session.address, daoId, { url: e.target.value })}
                        placeholder="https://forum.example.com/winter-tools"
                        inputMode="url"
                      />
                    </Field>
                    <ActionFormProvider config={config} session={{ address: session.address, kit: StellarWalletsKit }}>
                      <SettingValuesContext.Provider value={settingValues.values}>
                        <Section
                          title={
                            queuedActions.length
                              ? `In this proposal (${actionCountText(queuedActions)})`
                              : 'In this proposal'
                          }
                          description={`Up to ${MAX_PROPOSAL_ACTIONS} actions. They run in order, all together, only if the vote passes.`}
                          level={3}
                        >
                          <div className={stack}>
                            {actionCountError ? <Callout variant="error" title={actionCountError} /> : null}
                            <ProposalActionQueue daoId={daoId} />
                            <div>
                              <Button
                                variant="secondary"
                                onClick={() => setPickerOpen(true)}
                                disabled={queuedActions.length >= MAX_PROPOSAL_ACTIONS || Boolean(editingState)}
                              >
                                <Plus aria-hidden="true" />
                                Add an action
                              </Button>
                            </div>
                          </div>
                        </Section>
                        <ActionPickerSheet daoId={daoId} open={pickerOpen} onOpenChange={setPickerOpen} />
                        {fastTrack ? (
                          <UrgentChoice
                            fast={fastTrack}
                            urgent={Boolean(draft.urgent)}
                            locked={vetoesAnother}
                            onChange={(next) => setUrgent(session.address, daoId, next)}
                          />
                        ) : null}
                      </SettingValuesContext.Provider>
                    </ActionFormProvider>
                    <div className={actions}>
                      <Button variant="ghost" onClick={() => router.back()}>
                        Cancel
                      </Button>
                      <div className={wideOnly}>
                        <Button onClick={handleReview} disabled={!readiness.ready}>
                          Next: review
                        </Button>
                      </div>
                    </div>
                    {readinessText ? (
                      <p className={gap} role="status">
                        {readinessText}
                      </p>
                    ) : null}
                    <ActionBar mobileOnly>
                      <Button
                        variant="secondary"
                        onClick={() => setContextRailOpen(true)}
                        ref={contextTriggerRef}
                        aria-haspopup="dialog"
                      >
                        <BookOpen aria-hidden="true" />
                        Reference
                      </Button>
                      <Button onClick={handleReview} disabled={!readiness.ready}>
                        Next: review
                      </Button>
                    </ActionBar>
                  </div>
                )}

                {step === 2 && (
                  <div className={stack}>
                    {actionCountError ? (
                      <Callout variant="error" badge="Fix before submitting" title={actionCountError} />
                    ) : null}
                    {!metadataValidation.valid ? (
                      <Callout variant="error" badge="Fix before submitting" title={metadataValidation.message} />
                    ) : null}
                    {hasBlockingDraftFindings ? (
                      <Callout
                        variant="error"
                        badge="Fix before submitting"
                        title="Some actions can’t go in this proposal as they are"
                        description="Go back and fix the actions marked in red."
                      />
                    ) : null}
                    {orderWarnings.map((message) => (
                      <Callout
                        key={message}
                        variant="warning"
                        title="Check the order of actions"
                        description={message}
                      />
                    ))}
                    <section className={review} aria-label="Proposal preview">
                      <h2 className={reviewTitle}>{metadata.title}</h2>
                      <Markdown source={metadata.description} variant="rich" />
                      {proposalLink ? (
                        <a href={proposalLink} target="_blank" rel="noreferrer" className={reviewLink}>
                          {proposalLink}
                        </a>
                      ) : null}
                      <h3 className={reviewHeading}>
                        {queuedActions.length === 1 ? 'If it passes, this runs' : 'If it passes, these run in order'}
                      </h3>
                      <ProposalActionQueue daoId={daoId} variant="review" />
                    </section>
                    {urgent && fastTrack ? (
                      <Callout variant="warning" title="Urgent proposal" description={urgentTerms(fastTrack)} />
                    ) : null}
                    <Callout
                      title="Your wallet shows the exact transaction"
                      description="Check the contracts, recipients and amounts there before you sign. Proposing is free; your wallet pays a small network fee."
                    />
                    <div className={actions}>
                      <Button variant="ghost" onClick={() => setStep(session.address, daoId, 1)}>
                        Back
                      </Button>
                      <div className={reviewEnd}>
                        <Button
                          variant="secondary"
                          className={referenceInline}
                          onClick={() => setContextRailOpen(true)}
                          ref={contextTriggerRef}
                          aria-haspopup="dialog"
                        >
                          <BookOpen aria-hidden="true" />
                          Reference
                        </Button>
                        <Button
                          onClick={handleOpenConfirmDialog}
                          disabled={
                            proposalCreationLocked ||
                            hasBlockingDraftFindings ||
                            Boolean(actionCountError) ||
                            !metadataValidation.valid
                          }
                          loading={transactionBusy}
                        >
                          {transactionBusy ? 'Submitting' : 'Submit proposal'}
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
        <ProposalContextRail
          key={editingState?.actionType ?? 'no-action'}
          activeActionType={editingState?.actionType}
          mobileOpen={contextRailOpen}
          onMobileClose={closeContextRail}
          mobileTriggerRef={contextTriggerRef}
        />
      </div>

      <ProposalActionConfirmDialog
        open={confirmDialogOpen}
        onConfirm={handleConfirmSubmit}
        onCancel={() => setConfirmDialogOpen(false)}
        title="Submit this proposal?"
        message={`It goes to ${urgent ? 'an urgent vote' : 'a vote'} with ${queuedActions.length === 1 ? 'one action' : `${queuedActions.length} actions`}. Your wallet shows the final transaction before you sign.`}
        confirmLabel="Submit proposal"
        busy={transactionBusy}
      />
    </>
  );
}
