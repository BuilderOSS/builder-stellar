'use client';

import { Download, FileText, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { css } from 'styled-system/css';

import {
  Address,
  Button,
  Callout,
  Chip,
  ChoiceGroup,
  Disclosure,
  FieldHelperText,
  FieldLabel,
  IconButton,
  Input,
  ListRow,
  Markdown,
  ProgressSteps,
  Section,
  Skeleton,
  Textarea
} from '@/components/ui';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { downloadText } from '@/lib/download-text';
import { getExplorerAccountUrl } from '@/lib/explorer-links';
import {
  BENEFICIAL_OWNER_BPS,
  buildBundle,
  bundleFileStem,
  bundleToMarkdown,
  type ChainFacts,
  DAOBOX_KYC_TEXT,
  type DraftErrors,
  emptyDraft,
  type EntityDraft,
  type EntityType,
  hasErrors,
  HOLDER_KIND_TEXT,
  isDaoLlc,
  type Jurisdiction,
  JURISDICTION_LABELS,
  KYC_CATEGORY_TEXT,
  kycAssessment,
  kycCategoryTitle,
  type ManagementType,
  MAX_ANSWER_LENGTH,
  MAX_MANAGERS,
  MAX_PURPOSE_LENGTH,
  NON_PROFIT_PURPOSE_LABELS,
  type NonProfitPurpose,
  OPERATING_MODEL_LABELS,
  type OperatingModel,
  type Recipient,
  RECIPIENTS,
  type UsMembers,
  validateDraft
} from '@/lib/legal-export/bundle';
import { contractList, useLegalFacts } from '@/lib/legal-export/facts';

const stack = css({ display: 'grid', gap: '5' });
const field = css({ display: 'grid', gap: '1.5' });
const twoCol = css({ display: 'grid', gap: '4', gridTemplateColumns: { base: '1fr', md: '1fr 1fr' } });
const rows = css({ display: 'grid' });
const error = css({ textStyle: 'caption', color: 'danger', m: '0', fontWeight: '600' });
const muted = css({ textStyle: 'caption', color: 'ink.muted', m: '0' });
const managerRow = css({
  display: 'grid',
  gap: '2',
  gridTemplateColumns: { base: '1fr auto', md: '1fr 1fr 1.4fr auto' },
  alignItems: 'start'
});
const nav = css({ display: 'flex', gap: '3', justifyContent: 'space-between', flexWrap: 'wrap' });
const actions = css({ display: 'flex', gap: '3', flexWrap: 'wrap' });
// A real height: '120' isn't a size token, so the box clipped the summary to two lines (BUG-CAP-18).
const preview = css({
  border: '1px solid',
  borderColor: 'rule',
  borderRadius: 'card',
  p: { base: '4', md: '6' },
  maxH: 'min(36rem, 70vh)',
  overflowY: 'auto',
  _focusVisible: { outline: '2px solid', outlineColor: 'signal', outlineOffset: '2px' }
});

const STEPS = [
  { id: 'entity', label: 'Entity' },
  { id: 'people', label: 'People' },
  { id: 'review', label: 'Review' },
  { id: 'export', label: 'Export' }
];

const RECIPIENT_OPTIONS = [
  {
    value: 'midao',
    label: 'MIDAO',
    description: 'Registers Marshall Islands DAO LLCs. You work with them directly through their portal.'
  },
  {
    value: 'daobox',
    label: 'DAObox',
    description: 'Designs and forms legal wrappers in several places, including Marshall Islands DAO LLCs.'
  }
];

const JURISDICTION_OPTIONS = (Object.keys(JURISDICTION_LABELS) as Jurisdiction[]).map((value) => ({
  value,
  label: JURISDICTION_LABELS[value]
}));

const MANAGEMENT_OPTIONS = [
  {
    value: 'algorithmic',
    label: 'Algorithmically managed',
    description: 'The Governor contract takes proposals and counts votes, and the Treasury runs what passes.'
  },
  {
    value: 'member',
    label: 'Member-managed',
    description: 'Members decide by a voting process the operating agreement describes.'
  }
];

const OPERATING_MODEL_OPTIONS = Object.entries(OPERATING_MODEL_LABELS).map(([value, label]) => ({ value, label }));

const ENTITY_OPTIONS = [
  {
    value: 'non-profit',
    label: 'Non-profit',
    description: 'No profits distributed to members. Tax-exempt in the Marshall Islands.'
  },
  {
    value: 'for-profit',
    label: 'For-profit',
    description: 'May distribute profits. Taxed in the Marshall Islands: confirm the current rules with the provider.'
  },
  { value: 'undecided', label: 'Not decided yet', description: 'Discuss this with the provider first.' }
];

const NON_PROFIT_OPTIONS = Object.entries(NON_PROFIT_PURPOSE_LABELS).map(([value, label]) => ({ value, label }));

const US_MEMBER_OPTIONS = [
  { value: 'no', label: 'No' },
  { value: 'yes', label: 'Yes' },
  { value: 'unknown', label: 'Not known yet' }
];

const pct = (bps: number) => `${(bps / 100).toLocaleString('en-GB', { maximumFractionDigits: 2 })}%`;

/** Which steps a set of errors belongs to, so Continue stops on the step that needs fixing. */
function stepErrors(errors: DraftErrors, step: number) {
  if (step === 0)
    return Boolean(errors.legalName || errors.purpose || errors.nonProfitPurpose || errors.fundingUsdEstimate);
  if (step === 1) return Boolean(errors.contactName || errors.contactEmail || errors.managers);
  return false;
}

export function LegalExport({ config, daoId }: { config: DaoNetworkConfig; daoId: string }) {
  const tribeName = config.label || config.tokenName;
  const [draft, setDraft] = useState<EntityDraft>(() => emptyDraft(tribeName, config.profile.description));
  const [step, setStep] = useState(0);
  const [showErrors, setShowErrors] = useState(false);
  const [exported, setExported] = useState<string | null>(null);
  // The facts as of opening Export, so both files and the preview carry the same moment.
  const [frozen, setFrozen] = useState<ChainFacts | null>(null);
  const facts = useLegalFacts(config, daoId);

  const errors = validateDraft(draft);
  const daoLlc = isDaoLlc(draft);
  const provider = RECIPIENTS[draft.recipient].name;
  const shown = showErrors ? errors : {};
  const set = (patch: Partial<EntityDraft>) => {
    setExported(null);
    setDraft((current) => ({ ...current, ...patch }));
  };
  const setContact = (patch: Partial<EntityDraft['contact']>) => set({ contact: { ...draft.contact, ...patch } });
  const setAgent = (patch: Partial<EntityDraft['representativeAgent']>) =>
    set({ representativeAgent: { ...draft.representativeAgent, ...patch } });

  const tribeContracts = useMemo(() => contractList(config).map((c) => c.address), [config]);
  const kyc = useMemo(
    () =>
      kycAssessment(
        facts.holders,
        {
          minted: facts.totalSupply === null ? null : BigInt(facts.totalSupply),
          voting: facts.votingSupply === null ? null : BigInt(facts.votingSupply)
        },
        draft.managers,
        tribeContracts
      ),
    [facts.holders, facts.totalSupply, facts.votingSupply, draft.managers, tribeContracts]
  );

  const bundle = step === 3 && frozen && !hasErrors(errors) ? buildBundle(draft, frozen) : null;
  const markdown = bundle ? bundleToMarkdown(bundle) : '';

  function next() {
    if (stepErrors(errors, step)) {
      setShowErrors(true);
      return;
    }
    setShowErrors(false);
    goTo(Math.min(step + 1, STEPS.length - 1));
  }

  function goTo(index: number) {
    if (index === STEPS.length - 1) setFrozen(facts.snapshot());
    setStep(index);
  }

  function exportFiles(kind: 'json' | 'md') {
    if (!bundle) return;
    const stem = bundleFileStem(bundle);
    if (kind === 'json') downloadText(`${stem}.json`, 'application/json', `${JSON.stringify(bundle, null, 2)}\n`);
    else downloadText(`${stem}.md`, 'text/markdown', markdown);
    setExported(kind === 'json' ? 'The JSON bundle downloaded.' : 'The summary downloaded.');
  }

  return (
    <div className={stack}>
      <Callout
        variant="info"
        title="This helps a provider's intake. It isn't legal advice."
        description="The export collects what a DAO legal-wrapper provider, MIDAO or DAObox, asks for first: your tribe's contracts, voting rules, treasury and who holds voting power, plus a few answers only you can give. Nothing is sent anywhere: the files download to this device, and you decide who gets them. Talk to a qualified lawyer before you form an entity."
      />
      <ProgressSteps steps={STEPS} current={step} onSelect={goTo} />

      {step === 0 ? (
        <Section
          title="The entity"
          description="Who the export is for, how the entity would be named and what it is for."
        >
          <div className={stack}>
            <ChoiceGroup
              label="Who will you send this to?"
              variant="card"
              options={RECIPIENT_OPTIONS}
              value={draft.recipient}
              onValueChange={(value) => set({ recipient: value as Recipient })}
            />
            {draft.recipient === 'daobox' ? (
              <div className={field}>
                <ChoiceGroup
                  label="Legal form"
                  options={JURISDICTION_OPTIONS}
                  value={draft.jurisdiction}
                  onValueChange={(value) => set({ jurisdiction: value as Jurisdiction })}
                />
                <FieldHelperText>
                  DAObox&apos;s own framework prefers a Marshall Islands DAO LLC for a DAO with no US connection. If you
                  aren&apos;t sure, choose &ldquo;Not decided yet&rdquo; and ask them.
                </FieldHelperText>
              </div>
            ) : null}
            <div className={twoCol}>
              <div className={field}>
                <FieldLabel htmlFor="legal-name">Proposed legal name</FieldLabel>
                <Input
                  id="legal-name"
                  value={draft.legalName}
                  aria-invalid={Boolean(shown.legalName) || undefined}
                  aria-describedby="legal-name-help"
                  onChange={(e) => set({ legalName: e.target.value })}
                />
                {shown.legalName ? (
                  <p className={error} role="alert">
                    {shown.legalName}
                  </p>
                ) : (
                  <FieldHelperText id="legal-name-help">
                    {daoLlc
                      ? 'Ends with “DAO LLC”, for example Lantern DAO LLC or LanternDAO LLC.'
                      : 'The name you want to register. DAObox checks it against the rules of the legal form.'}
                  </FieldHelperText>
                )}
              </div>
              <div className={field}>
                <FieldLabel htmlFor="trade-name">Trading name</FieldLabel>
                <Input id="trade-name" value={draft.tradeName} onChange={(e) => set({ tradeName: e.target.value })} />
                <FieldHelperText>The name people know you by, if it differs.</FieldHelperText>
              </div>
            </div>
            {daoLlc ? (
              <>
                <ChoiceGroup
                  label="Entity type"
                  variant="card"
                  options={ENTITY_OPTIONS}
                  value={draft.entityType}
                  onValueChange={(value) => set({ entityType: value as EntityType })}
                />
                <p className={muted}>
                  This can&apos;t be converted later: changing between non-profit and for-profit means forming a new
                  entity.
                </p>
                {draft.entityType === 'non-profit' ? (
                  <div className={field}>
                    <ChoiceGroup
                      label="What is the non-profit purpose?"
                      options={NON_PROFIT_OPTIONS}
                      value={draft.nonProfitPurpose}
                      onValueChange={(value) => set({ nonProfitPurpose: value as NonProfitPurpose })}
                    />
                    {shown.nonProfitPurpose ? (
                      <p className={error} role="alert">
                        {shown.nonProfitPurpose}
                      </p>
                    ) : (
                      <FieldHelperText>
                        A non-profit DAO LLC can&apos;t distribute earnings to its members.
                      </FieldHelperText>
                    )}
                  </div>
                ) : null}
                {draft.entityType === 'for-profit' ? (
                  <div className={stack}>
                    <div className={field}>
                      <FieldLabel htmlFor="profit-allocation">How profits are shared (optional)</FieldLabel>
                      <Textarea
                        id="profit-allocation"
                        rows={3}
                        value={draft.profitAllocation}
                        onChange={(e) => set({ profitAllocation: e.target.value })}
                      />
                      <FieldHelperText>In your own words, for example by tokens held.</FieldHelperText>
                    </div>
                    <ChoiceGroup
                      label="Are any members US persons?"
                      options={US_MEMBER_OPTIONS}
                      value={draft.usMembers}
                      onValueChange={(value) => set({ usMembers: value as UsMembers })}
                    />
                  </div>
                ) : null}
                <ChoiceGroup
                  label="Management"
                  variant="card"
                  options={MANAGEMENT_OPTIONS}
                  value={draft.managementType}
                  onValueChange={(value) => set({ managementType: value as ManagementType })}
                />
                <p className={muted}>
                  The certificate of formation says which. If it doesn&apos;t, the law treats the DAO LLC as
                  member-managed.
                </p>
              </>
            ) : null}
            <div className={field}>
              <FieldLabel htmlFor="legal-purpose">Purpose</FieldLabel>
              <Textarea
                id="legal-purpose"
                rows={5}
                value={draft.purpose}
                maxLength={MAX_PURPOSE_LENGTH}
                aria-invalid={Boolean(shown.purpose) || undefined}
                onChange={(e) => set({ purpose: e.target.value })}
              />
              {shown.purpose ? (
                <p className={error} role="alert">
                  {shown.purpose}
                </p>
              ) : (
                <FieldHelperText>What the tribe does and why. Starts from your tribe description.</FieldHelperText>
              )}
            </div>
            <Disclosure title="More for the provider (optional)">
              <div className={stack}>
                <div className={field}>
                  <FieldLabel htmlFor="funding-usd">Treasury plus funding, in US dollars</FieldLabel>
                  <Input
                    id="funding-usd"
                    inputMode="decimal"
                    value={draft.fundingUsdEstimate}
                    aria-invalid={Boolean(shown.fundingUsdEstimate) || undefined}
                    onChange={(e) => set({ fundingUsdEstimate: e.target.value })}
                  />
                  {shown.fundingUsdEstimate ? (
                    <p className={error} role="alert">
                      {shown.fundingUsdEstimate}
                    </p>
                  ) : (
                    <FieldHelperText>An estimate. Both providers price a DAO LLC by it.</FieldHelperText>
                  )}
                </div>
                <div className={field}>
                  <FieldLabel htmlFor="contributions">Other initial contributions</FieldLabel>
                  <Textarea
                    id="contributions"
                    rows={3}
                    value={draft.contributions}
                    onChange={(e) => set({ contributions: e.target.value })}
                  />
                  <FieldHelperText>
                    One per line, such as a domain, a social account or code. The Treasury is included already.
                  </FieldHelperText>
                </div>
              </div>
            </Disclosure>
            {draft.recipient === 'daobox' ? (
              <Disclosure title="For DAObox's formation checklist (optional)">
                <div className={stack}>
                  <ChoiceGroup
                    label="What is the entity for?"
                    options={OPERATING_MODEL_OPTIONS}
                    value={draft.operatingModel}
                    onValueChange={(value) => set({ operatingModel: value as OperatingModel })}
                  />
                  <div className={field}>
                    <FieldLabel htmlFor="emergency-path">What happens in an emergency?</FieldLabel>
                    <Textarea
                      id="emergency-path"
                      rows={3}
                      maxLength={MAX_ANSWER_LENGTH}
                      value={draft.emergencyPath}
                      onChange={(e) => set({ emergencyPath: e.target.value })}
                    />
                    <FieldHelperText>
                      For example, who members contact and how fast the tribe can vote. The export already explains that
                      only a passed proposal can move funds.
                    </FieldHelperText>
                  </div>
                  <div className={field}>
                    <FieldLabel htmlFor="counterparties">Who will the entity deal with?</FieldLabel>
                    <Textarea
                      id="counterparties"
                      rows={3}
                      maxLength={MAX_ANSWER_LENGTH}
                      value={draft.counterparties}
                      onChange={(e) => set({ counterparties: e.target.value })}
                    />
                    <FieldHelperText>Such as banks, service providers, grant recipients or partners.</FieldHelperText>
                  </div>
                </div>
              </Disclosure>
            ) : null}
          </div>
        </Section>
      ) : null}

      {step === 1 ? (
        <Section
          title="People"
          description="Who the provider talks to, and anyone who manages the tribe on its behalf."
        >
          <div className={stack}>
            <div className={twoCol}>
              <div className={field}>
                <FieldLabel htmlFor="contact-name">Contact name</FieldLabel>
                <Input
                  id="contact-name"
                  autoComplete="name"
                  value={draft.contact.name}
                  aria-invalid={Boolean(shown.contactName) || undefined}
                  onChange={(e) => setContact({ name: e.target.value })}
                />
                {shown.contactName ? (
                  <p className={error} role="alert">
                    {shown.contactName}
                  </p>
                ) : null}
              </div>
              <div className={field}>
                <FieldLabel htmlFor="contact-email">Contact email (optional)</FieldLabel>
                <Input
                  id="contact-email"
                  type="email"
                  autoComplete="email"
                  value={draft.contact.email}
                  aria-invalid={Boolean(shown.contactEmail) || undefined}
                  onChange={(e) => setContact({ email: e.target.value })}
                />
                {shown.contactEmail ? (
                  <p className={error} role="alert">
                    {shown.contactEmail}
                  </p>
                ) : null}
              </div>
              <div className={field}>
                <FieldLabel htmlFor="contact-role">Contact role (optional)</FieldLabel>
                <Input
                  id="contact-role"
                  placeholder="Founder"
                  value={draft.contact.role}
                  onChange={(e) => setContact({ role: e.target.value })}
                />
              </div>
            </div>

            <div className={field}>
              <FieldLabel htmlFor="manager-0-name">Managers (optional)</FieldLabel>
              <p className={muted}>
                A DAO LLC can be run entirely by its contracts. List anyone who acts for the tribe off chain, such as
                signing agreements. Managers complete identity checks (KYC).
              </p>
              {draft.managers.map((manager, i) => (
                <div key={i} className={managerRow}>
                  <Input
                    id={`manager-${i}-name`}
                    aria-label={`Manager ${i + 1} name`}
                    placeholder="Name"
                    value={manager.name}
                    aria-invalid={Boolean(shown.managers?.[i]) || undefined}
                    onChange={(e) =>
                      set({ managers: draft.managers.map((m, j) => (j === i ? { ...m, name: e.target.value } : m)) })
                    }
                  />
                  <Input
                    aria-label={`Manager ${i + 1} role`}
                    placeholder="Role"
                    value={manager.role}
                    onChange={(e) =>
                      set({ managers: draft.managers.map((m, j) => (j === i ? { ...m, role: e.target.value } : m)) })
                    }
                  />
                  <Input
                    aria-label={`Manager ${i + 1} Stellar address`}
                    placeholder="Stellar address (optional)"
                    spellCheck={false}
                    autoCapitalize="none"
                    value={manager.wallet}
                    aria-invalid={Boolean(shown.managers?.[i]) || undefined}
                    onChange={(e) =>
                      set({ managers: draft.managers.map((m, j) => (j === i ? { ...m, wallet: e.target.value } : m)) })
                    }
                  />
                  <IconButton
                    label={`Remove manager ${i + 1}`}
                    onClick={() => set({ managers: draft.managers.filter((_, j) => j !== i) })}
                  >
                    <Trash2 aria-hidden="true" />
                  </IconButton>
                  {shown.managers?.[i] ? (
                    <p className={error} role="alert">
                      {shown.managers[i]}
                    </p>
                  ) : null}
                </div>
              ))}
              <div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={draft.managers.length >= MAX_MANAGERS}
                  onClick={() => set({ managers: [...draft.managers, { name: '', role: '', wallet: '' }] })}
                >
                  <Plus aria-hidden="true" />
                  Add a manager
                </Button>
              </div>
            </div>

            {daoLlc ? (
              <div className={field}>
                <FieldLabel htmlFor="agent-name">Representative Agent (optional)</FieldLabel>
                <p className={muted}>
                  A Marshall Islands DAO LLC files the consent of a Representative Agent (Form 1) with its formation
                  documents. Name them if you know who it will be.
                </p>
                <div className={twoCol}>
                  <Input
                    id="agent-name"
                    aria-label="Representative Agent name"
                    placeholder="Name"
                    value={draft.representativeAgent.name}
                    onChange={(e) => setAgent({ name: e.target.value })}
                  />
                  <Input
                    aria-label="Representative Agent role"
                    placeholder="Role"
                    value={draft.representativeAgent.role}
                    onChange={(e) => setAgent({ role: e.target.value })}
                  />
                </div>
              </div>
            ) : null}

            <div className={field}>
              <FieldLabel htmlFor="legal-notes">Notes for {provider} (optional)</FieldLabel>
              <Textarea
                id="legal-notes"
                rows={3}
                value={draft.notes}
                onChange={(e) => set({ notes: e.target.value })}
              />
            </div>
          </div>
        </Section>
      ) : null}

      {step === 2 ? (
        <>
          {facts.problems.length ? (
            <Callout
              variant="warning"
              title={`Some details didn't load: ${facts.problems.join(', ')}`}
              description="The export still works and marks those parts unknown. Refresh to try again."
            />
          ) : null}
          <Section
            title={`Who ${provider} would verify`}
            description={
              draft.recipient === 'midao'
                ? `MIDAO asks anyone who owns ${pct(BENEFICIAL_OWNER_BPS)} or more of the governance rights to complete KYC. This counts membership tokens owned, of all tokens minted, as of now.`
                : `DAObox asks anyone with ${pct(BENEFICIAL_OWNER_BPS)} or more of the voting power or the tokens, and every manager, to complete KYC. This counts both, as of now.`
            }
          >
            {facts.loading ? (
              <Skeleton className={css({ height: '14', borderRadius: 'control' })} />
            ) : (
              <div className={rows}>
                <ListRow
                  title={
                    draft.recipient === 'daobox' && kyc.category !== 'unknown'
                      ? 'People to verify'
                      : kycCategoryTitle(kyc.category)
                  }
                  meta={
                    draft.recipient === 'daobox' && kyc.category !== 'unknown'
                      ? DAOBOX_KYC_TEXT
                      : KYC_CATEGORY_TEXT[kyc.category]
                  }
                  wrap
                  trailing={
                    kyc.category === 'unknown' ? (
                      <Chip tone="danger">Not read</Chip>
                    ) : (
                      <Chip tone={kyc.category === 'A' ? 'warning' : 'neutral'}>{kyc.owners.length} own 25%+</Chip>
                    )
                  }
                />
                {[...kyc.owners, ...kyc.votingOnly, ...kyc.tribeHeld].map((holder) => {
                  const owner = kyc.owners.includes(holder);
                  return (
                    <ListRow
                      key={holder.address}
                      title={
                        <Address
                          value={holder.address}
                          compact
                          explorerUrl={getExplorerAccountUrl(config.name, holder.address)}
                        />
                      }
                      meta={`${owner ? 'Owns' : holder.kind === 'tribe-contract' ? 'Holds' : 'Votes with'} ${owner || holder.kind === 'tribe-contract' ? `${holder.ownedTokens.toString()} tokens` : `${holder.votingPower.toString()} votes`} · ${HOLDER_KIND_TEXT[holder.kind]}`}
                      wrap
                      trailing={
                        <Chip tone={owner ? 'warning' : 'neutral'}>
                          {owner || holder.kind === 'tribe-contract'
                            ? pct(holder.ownershipBps)
                            : `${pct(holder.votingBps)} of votes`}
                        </Chip>
                      }
                    />
                  );
                })}
              </div>
            )}
          </Section>
          <Section title="From the chain" description="Included as they are now. Nothing here needs filling in.">
            <div className={rows}>
              <ListRow
                title="Membership"
                meta={`${config.tokenName} (${config.tokenSymbol}) · one token, one vote${config.tokenSettings.transfersLocked ? ' · transfers locked' : ''}`}
                wrap
              />
              <ListRow
                title="Voting rules, treasury and balances"
                meta="Voting delay and period, quorum, the safety delay, and what the Treasury holds."
                wrap
              />
              <ListRow
                title="Smart contracts"
                meta={`${facts.snapshot().contracts.length} contracts, with explorer links`}
              />
            </div>
          </Section>
        </>
      ) : null}

      {step === 3 ? (
        <Section
          title="Export"
          description={`Two files with the same content, prepared for ${provider}: JSON for their intake, Markdown for people to read.`}
        >
          {bundle ? (
            <div className={stack}>
              <div className={actions}>
                <Button onClick={() => exportFiles('json')}>
                  <Download aria-hidden="true" />
                  Download bundle (JSON)
                </Button>
                <Button variant="secondary" onClick={() => exportFiles('md')}>
                  <FileText aria-hidden="true" />
                  Download summary (Markdown)
                </Button>
              </div>
              <p className={muted} aria-live="polite">
                {exported ?? 'Check the summary below before you send it.'}
              </p>
              <div className={preview} role="region" aria-label="Summary preview" tabIndex={0}>
                <Markdown source={markdown} />
              </div>
            </div>
          ) : (
            <Callout
              variant="warning"
              title="Some answers need fixing first"
              description="Go back to Entity and People: the highlighted fields explain what's missing."
            />
          )}
        </Section>
      ) : null}

      <div className={nav}>
        <Button variant="ghost" disabled={step === 0} onClick={() => setStep((s) => Math.max(s - 1, 0))}>
          Back
        </Button>
        {step < STEPS.length - 1 ? <Button onClick={next}>Continue</Button> : null}
      </div>
    </div>
  );
}
