/**
 * The legal wrapper export (docs/LEGAL_EXPORT.md): a structured bundle a tribe sends to a DAO
 * legal-wrapper provider, MIDAO or DAObox, for their intake. It combines what the chain and index
 * already say about the tribe (contracts, voting rules, treasury, who owns and who votes with the
 * membership tokens) with the things only the founders can state (the proposed legal name, purpose,
 * entity type, managers, a Representative Agent and a contact).
 *
 * One bundle and one schema serve both providers. The founders choose who they send it to, because
 * the two differ in ways the bundle has to follow: DAObox also forms entities outside the Marshall
 * Islands, where the "DAO LLC" rules don't apply, and it counts identity checks by voting power
 * where MIDAO counts ownership. Neither publishes an API or import format (both read 2026-12-04),
 * so the bundle follows their published forms: MIDAO's Certificate of Formation, operating agreement
 * template, BOIR and Form 1, and DAObox's formation checklist.
 *
 * Nothing here is legal advice and nothing leaves the browser: the bundle is built client-side and
 * downloaded. The bundle links the page behind each rule in `sources`, so a provider can correct our
 * reading.
 */

import { formatDuration } from '@/lib/duration';
import { formatVoteCount, unitsToVotesText, votesWord } from '@/lib/vote-format';

export const LEGAL_EXPORT_SCHEMA = 'https://tribes.build/schemas/legal-export/v3';

/** MIDAO and DAObox: anyone with 25% or more of the governance rights completes KYC. */
export const BENEFICIAL_OWNER_BPS = 2_500;

export type Recipient = 'midao' | 'daobox';

export const RECIPIENTS: Record<Recipient, { name: string; url: string }> = {
  midao: { name: 'MIDAO', url: 'https://midao.org' },
  daobox: { name: 'DAObox', url: 'https://daobox.io' }
};

/** The legal forms DAObox offers with their own published pages. MIDAO forms only the first. */
export type Jurisdiction = 'rmi-dao-llc' | 'wyoming-duna' | 'cayman-foundation' | 'swiss-association' | 'undecided';

export const JURISDICTION_LABELS: Record<Jurisdiction, string> = {
  'rmi-dao-llc': 'Marshall Islands DAO LLC',
  'wyoming-duna': 'Wyoming DUNA (decentralized unincorporated nonprofit association)',
  'cayman-foundation': 'Cayman Islands foundation company',
  'swiss-association': 'Swiss association (Verein)',
  undecided: 'Not decided yet: the provider advises'
};

/** The MIDAO pages and forms each rule in the bundle comes from (read 2026-12-04). */
export const MIDAO_SOURCES = {
  registration: 'https://docs.midao.org/rmi-dao-llc-registration-and-compliance/registration-process',
  naming:
    'https://docs.midao.org/rmi-dao-llc-registration-and-compliance/naming-your-dao-llc-and-dba-doing-business-as',
  certificateOfFormation:
    'https://docs.midao.org/docs-assets/For-Profit%20DAO%20LLC%20Certificate%20of%20Formation%20Template.docx',
  beneficialOwnership:
    'https://docs.midao.org/rmi-dao-llc-registration-and-compliance/kyc-kyb-and-beneficial-ownership-reporting',
  representativeAgent:
    'https://docs.midao.org/docs-assets/Form%201%20Consent%20to%20Act%20as%20Representative%20Agent.pdf',
  entityType: 'https://docs.midao.org/dao-llc-structuring/non-profit-vs.-for-profit',
  operatingAgreement: 'https://docs.midao.org/dao-llc-structuring/dao-llc-operating-agreements-and-amendments',
  smartContracts: 'https://docs.midao.org/dao-llc-structuring/use-of-smart-contracts',
  members: 'https://docs.midao.org/dao-llc-structuring/members-membership-interests-managing-members',
  annualFilings: 'https://docs.midao.org/rmi-dao-llc-registration-and-compliance/annual-filings',
  fees: 'https://docs.midao.org/midao-pricing-and-services/pricing-cost-comparison-and-payments'
} as const;

/** The DAObox pages each rule in the bundle comes from (read 2026-12-04). */
export const DAOBOX_SOURCES = {
  services: 'https://docs.daobox.io/overview/welcome-to-daobox-dao-legal-wrappers-and-governance-solutions',
  process: 'https://docs.daobox.io/educational/marshall-islands-dao-llc-as-a-dao-legal-wrapper-comprehensive-guide',
  formationChecklist:
    'https://daobox.io/blog/dao-formation-2026-2027-legal-wrapper-guide-how-to-choose-the-right-legal-setup',
  beneficialOwnership: 'https://daobox.io/faq'
} as const;

const DAOBOX_JURISDICTION_PAGES: Partial<Record<Jurisdiction, string>> = {
  'rmi-dao-llc': 'https://daobox.io/legal-wrapper/mashall-dao-llc',
  'wyoming-duna': 'https://daobox.io/legal-wrapper/duna',
  'cayman-foundation': 'https://daobox.io/legal-wrapper/cayman-foundation',
  'swiss-association': 'https://daobox.io/legal-wrapper/swiss-association'
};

/**
 * MIDAO: the name ends in "DAO LLC". The optional space is between the project name and "DAO LLC"
 * ("MIDAO LLC" or "MI DAO LLC"), so the check is only that the name ends with that phrase; the
 * phrase itself keeps its space ("DAOLLC" is not a DAO LLC name).
 */
const LEGAL_NAME_RE = /DAO LLC$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ACCOUNT_RE = /^[GC][A-Z2-7]{55}$/;
const USD_RE = /^\d{1,13}(\.\d{1,2})?$/;

export const MIN_PURPOSE_LENGTH = 20;
export const MAX_PURPOSE_LENGTH = 2_000;
export const MAX_MANAGERS = 10;
export const MAX_CONTRIBUTIONS = 20;
export const MAX_ANSWER_LENGTH = 2_000;

export type EntityType = 'non-profit' | 'for-profit' | 'undecided';

export const ENTITY_TYPE_LABELS: Record<EntityType, string> = {
  'non-profit': 'Non-profit',
  'for-profit': 'For-profit',
  undecided: 'Not decided yet'
};

/** MIDAO: a non-profit DAO LLC's purpose is charitable, educational, scientific or similar good works. */
export type NonProfitPurpose = '' | 'charitable' | 'educational' | 'scientific' | 'religious' | 'other-good-works';

export const NON_PROFIT_PURPOSE_LABELS: Record<Exclude<NonProfitPurpose, ''>, string> = {
  charitable: 'Charitable',
  educational: 'Educational',
  scientific: 'Scientific',
  religious: 'Religious',
  'other-good-works': 'Other good works'
};

/**
 * The DAO Act presumes a DAO LLC is member-managed unless its certificate says otherwise, and
 * MIDAO's operating agreement template has an article for each. A tribe's Governor takes proposals
 * and counts votes, so "algorithmic" is the usual answer.
 */
export type ManagementType = 'algorithmic' | 'member';

export const MANAGEMENT_LABELS: Record<ManagementType, string> = {
  algorithmic: 'Algorithmically managed',
  member: 'Member-managed'
};

/** DAObox's checklist starts with what the entity is for. */
export type OperatingModel = '' | 'protocol-stewardship' | 'grants' | 'services' | 'treasury' | 'ecosystem' | 'other';

export const OPERATING_MODEL_LABELS: Record<Exclude<OperatingModel, ''>, string> = {
  'protocol-stewardship': 'Stewarding a protocol or project',
  grants: 'Giving grants',
  services: 'Providing services',
  treasury: 'Holding a treasury or other assets',
  ecosystem: 'Supporting an ecosystem or community',
  other: 'Something else'
};

export type UsMembers = 'yes' | 'no' | 'unknown';

export type Manager = { name: string; role: string; wallet: string };

/** What the founders fill in. */
export type EntityDraft = {
  recipient: Recipient;
  /** Only DAObox offers a choice; MIDAO always forms a Marshall Islands DAO LLC. */
  jurisdiction: Jurisdiction;
  legalName: string;
  tradeName: string;
  entityType: EntityType;
  nonProfitPurpose: NonProfitPurpose;
  managementType: ManagementType;
  purpose: string;
  /** For-profit only: how profits are allocated, in the founders' words. */
  profitAllocation: string;
  /** For-profit only: whether any member is a US person (MIDAO notes the IRS Form 8832 election). */
  usMembers: UsMembers;
  managers: Manager[];
  /** MIDAO files Form 1 with the consent of a Representative Agent. */
  representativeAgent: { name: string; role: string };
  contact: { name: string; email: string; role: string };
  /** Initial contributions beyond the Treasury, one per line: domains, accounts, IP. */
  contributions: string;
  /** Treasury plus funding in USD, an estimate: both providers price a DAO LLC by it. */
  fundingUsdEstimate: string;
  /** DAObox's formation checklist: what the entity is for. */
  operatingModel: OperatingModel;
  /** DAObox's formation checklist: what happens in an emergency. */
  emergencyPath: string;
  /** DAObox's formation checklist: who the entity will deal with. */
  counterparties: string;
  notes: string;
};

export type DraftField =
  'legalName' | 'purpose' | 'nonProfitPurpose' | 'contactName' | 'contactEmail' | 'fundingUsdEstimate';

export type DraftErrors = Partial<Record<DraftField, string>> & { managers?: Record<number, string> };

/** The legal form the draft asks for: MIDAO forms only Marshall Islands DAO LLCs. */
export function draftJurisdiction(draft: Pick<EntityDraft, 'recipient' | 'jurisdiction'>): Jurisdiction {
  return draft.recipient === 'midao' ? 'rmi-dao-llc' : draft.jurisdiction;
}

/** The Marshall Islands rules (name, entity type, management, filings) apply. */
export function isDaoLlc(draft: Pick<EntityDraft, 'recipient' | 'jurisdiction'>) {
  return draftJurisdiction(draft) === 'rmi-dao-llc';
}

export function suggestLegalName(tribeName: string) {
  const name = tribeName.trim().replace(/\s+/g, ' ');
  if (!name) return '';
  if (LEGAL_NAME_RE.test(name)) return name;
  // "Lantern DAO" and "MIDAO" become "Lantern DAO LLC" and "MIDAO LLC"; anything else gains " DAO LLC".
  return /DAO$/i.test(name) ? `${name} LLC` : `${name} DAO LLC`;
}

export function emptyDraft(tribeName: string, description: string): EntityDraft {
  return {
    recipient: 'midao',
    jurisdiction: 'rmi-dao-llc',
    legalName: suggestLegalName(tribeName),
    tradeName: tribeName.trim(),
    entityType: 'undecided',
    nonProfitPurpose: '',
    managementType: 'algorithmic',
    purpose: description.trim().slice(0, MAX_PURPOSE_LENGTH),
    profitAllocation: '',
    usMembers: 'unknown',
    managers: [],
    representativeAgent: { name: '', role: '' },
    contact: { name: '', email: '', role: '' },
    contributions: '',
    fundingUsdEstimate: '',
    operatingModel: '',
    emergencyPath: '',
    counterparties: '',
    notes: ''
  };
}

export function validateDraft(draft: EntityDraft): DraftErrors {
  const errors: DraftErrors = {};
  const daoLlc = isDaoLlc(draft);
  const legalName = draft.legalName.trim();
  if (!legalName) errors.legalName = 'Enter the name you want to register.';
  else if (daoLlc && !LEGAL_NAME_RE.test(legalName))
    errors.legalName = 'A Marshall Islands DAO LLC name ends with “DAO LLC”.';

  const purpose = draft.purpose.trim();
  if (purpose.length < MIN_PURPOSE_LENGTH) errors.purpose = 'Describe what the tribe does in one or two sentences.';
  else if (purpose.length > MAX_PURPOSE_LENGTH) errors.purpose = `At most ${MAX_PURPOSE_LENGTH} characters.`;

  if (daoLlc && draft.entityType === 'non-profit' && !draft.nonProfitPurpose)
    errors.nonProfitPurpose = 'Choose the kind of good works the tribe does.';

  if (!draft.contact.name.trim()) errors.contactName = 'Who should the provider contact?';
  const email = draft.contact.email.trim();
  if (email && !EMAIL_RE.test(email)) errors.contactEmail = 'Enter a valid email address, or leave it empty.';

  const usd = draft.fundingUsdEstimate.trim().replace(/,/g, '');
  if (usd && !USD_RE.test(usd)) errors.fundingUsdEstimate = 'Enter an amount in US dollars, such as 45000.';

  const managers: Record<number, string> = {};
  draft.managers.forEach((manager, i) => {
    if (!manager.name.trim()) managers[i] = 'Enter a name, or remove this manager.';
    else if (manager.wallet.trim() && !ACCOUNT_RE.test(manager.wallet.trim()))
      managers[i] = 'A Stellar address starts with G or C and has 56 characters.';
  });
  if (Object.keys(managers).length) errors.managers = managers;
  return errors;
}

export function hasErrors(errors: DraftErrors) {
  return Object.keys(errors).length > 0;
}

/** A part's share of a whole, in basis points, rounded down. */
export function shareBps(part: bigint, whole: bigint) {
  if (whole <= 0n || part <= 0n) return 0;
  return Number((part * 10_000n) / whole);
}

export type Holder = { address: string; ownedTokens: bigint; votingPower: bigint };

/** A Stellar account (G…) is a person or company; a contract (C…) needs a look-through. */
export type HolderKind = 'account' | 'contract' | 'tribe-contract';

export const HOLDER_KIND_TEXT: Record<HolderKind, string> = {
  account: 'Stellar account',
  contract: 'Smart contract or multisig: confirm KYB and who controls it',
  'tribe-contract': "The tribe's own contract: not a beneficial owner"
};

export function holderKind(address: string, tribeContracts: readonly string[]): HolderKind {
  if (tribeContracts.includes(address)) return 'tribe-contract';
  return address.startsWith('C') ? 'contract' : 'account';
}

/** `unknown` when the holders or the minted supply couldn't be read: never guess a category. */
export type KycCategory = 'A' | 'B' | 'C' | 'unknown';

export type AssessedHolder = Holder & { kind: HolderKind; ownershipBps: number; votingBps: number };

/**
 * Who a provider would ask to verify, under MIDAO's three categories (the categories of the
 * Marshall Islands BOIR).
 *
 * MIDAO counts who *owns* 25% or more of the governance rights, so the main basis here is
 * membership tokens owned, of all tokens minted. Voting power (which includes delegated votes) is
 * reported beside it: MIDAO's registrar can weigh it, and DAObox counts it. Tokens held by the
 * tribe's own contracts (Treasury, Auction, Marketplace) are listed but are not a beneficial owner.
 *
 * Category A: anyone owning 25% or more. If none, B: every manager. If none, C: any member.
 */
export function kycAssessment(
  holders: Holder[] | null,
  supply: { minted: bigint | null; voting: bigint | null },
  managers: Manager[],
  tribeContracts: readonly string[]
): { category: KycCategory; owners: AssessedHolder[]; votingOnly: AssessedHolder[]; tribeHeld: AssessedHolder[] } {
  // Without the holders or the minted supply, "no one owns 25%" would be a guess.
  if (holders === null || supply.minted === null)
    return { category: 'unknown', owners: [], votingOnly: [], tribeHeld: [] };
  const minted = supply.minted;
  const assessed: AssessedHolder[] = holders.map((holder) => ({
    ...holder,
    kind: holderKind(holder.address, tribeContracts),
    ownershipBps: shareBps(holder.ownedTokens, minted),
    votingBps: shareBps(holder.votingPower, supply.voting ?? 0n)
  }));
  const byOwnership = assessed
    .filter((h) => h.ownershipBps >= BENEFICIAL_OWNER_BPS)
    .sort((a, b) => b.ownershipBps - a.ownershipBps);
  const owners = byOwnership.filter((h) => h.kind !== 'tribe-contract');
  const tribeHeld = byOwnership.filter((h) => h.kind === 'tribe-contract');
  const votingOnly = assessed
    .filter(
      (h) =>
        h.kind !== 'tribe-contract' &&
        h.votingBps >= BENEFICIAL_OWNER_BPS &&
        !owners.some((o) => o.address === h.address)
    )
    .sort((a, b) => b.votingBps - a.votingBps);
  const category: KycCategory = owners.length ? 'A' : managers.length ? 'B' : 'C';
  return { category, owners, votingOnly, tribeHeld };
}

export const KYC_CATEGORY_TEXT: Record<KycCategory, string> = {
  A: 'Members who own 25% or more of the membership tokens are beneficial owners and complete KYC.',
  B: 'No member owns 25% or more of the membership tokens, so every listed manager is a beneficial owner and completes KYC.',
  C: 'No member owns 25% or more of the membership tokens and no managers are listed, so the registrar asks any member to complete KYC. MIDAO does not treat a category C member as a beneficial owner, but still reports them.',
  unknown:
    "The token holders or the number of tokens minted couldn't be read, so the category isn't known. Export again once they load, before sending this to a provider."
};

/**
 * DAObox's rule: everyone at 25% or more of the voting power or tokens, every manager or director,
 * and always at least one person.
 */
export const DAOBOX_KYC_TEXT =
  'DAObox asks everyone with 25% or more of the voting power or the membership tokens, and every manager, to complete KYC. At least one person always completes it, even if no one qualifies. DAObox can act as the manager itself.';

/** "Category A", or "Category not known" when it couldn't be worked out. */
export function kycCategoryTitle(category: KycCategory) {
  return category === 'unknown' ? 'Category not known' : `Category ${category}`;
}

/** The kinds of contract MIDAO's Exhibit A asks for: "Token, Treasury, Governance, etc…". */
export type ContractType = 'Token' | 'Governance' | 'Treasury' | 'Metadata' | 'Auction' | 'Marketplace' | 'Claims';

export type ChainFacts = {
  generatedAt: string;
  network: string;
  networkPassphrase: string;
  tribe: {
    name: string;
    daoId: string;
    url: string;
    status: 'pending' | 'operational';
    links: Array<{ label: string; url: string }>;
  };
  token: {
    name: string;
    symbol: string;
    /** Tokens minted, from the index. */
    totalSupply: string | null;
    /** Tokens that carry votes: the Treasury, Auction and Marketplace hold the rest. */
    votingSupply: string | null;
    transfersLocked: boolean;
    membersOnlyDelegation: boolean;
    daoRecovery: boolean;
  };
  /** Where voting power comes from (docs/designs/governance-adapter.md); null when unread. */
  /** `decimals` of the source's votes: the proposal threshold is in its units (9 for NQG scores). */
  voteSource: { address: string; isToken: boolean; decimals?: number } | null;
  launchModes: { auction: boolean; claims: boolean; marketplace: boolean };
  contracts: Array<{ type: ContractType; role: string; address: string; explorerUrl: string }>;
  governance: {
    votingDelaySeconds: number | null;
    votingPeriodSeconds: number | null;
    proposalThreshold: string | null;
    quorumBps: number | null;
    safetyDelaySeconds: number | null;
  } | null;
  treasury: { address: string; balances: Array<{ asset: string; amount: string }> | null };
  /** Null when the holder rankings couldn't be read. */
  members: { count: number | null; holders: Holder[] | null };
};

/** The blockchain name for a filing: MIDAO writes chains by name ("Ethereum, Solana, etc…"). */
export function blockchainName(network: string) {
  if (network === 'public') return 'Stellar';
  if (network === 'testnet') return 'Stellar Testnet';
  return `Stellar (${network} network)`;
}

const lines = (text: string, max: number) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, max);

const answer = (text: string) => text.trim().slice(0, MAX_ANSWER_LENGTH) || null;

const percent = (bps: number | null) =>
  bps === null ? 'unknown' : `${(bps / 100).toLocaleString('en-GB', { maximumFractionDigits: 2 })}%`;
const duration = (seconds: number | null) =>
  seconds === null ? 'unknown' : formatDuration(seconds, { style: 'long' });

function votingModel(facts: ChainFacts) {
  if (!facts.voteSource || facts.voteSource.isToken) return 'One token, one vote, with delegation';
  return `Weighted by an approved vote source (${facts.voteSource.address}); membership is still the token`;
}

/** Who can propose. The threshold is in the vote source's units: 9 decimal places for NQG scores. */
function proposeLine(threshold: string | null, decimals: number) {
  if (threshold === null || !/^\d+$/.test(threshold))
    return `A member with at least ${threshold ?? 'an unknown number of'} votes can propose.`;
  // A legal record states the threshold exactly: every decimal place, in a fixed locale.
  const votes = formatVoteCount(BigInt(threshold), decimals, { locale: 'en-GB', fullPrecision: true });
  return `A member with at least ${votes} ${votesWord(votes)} can propose.`;
}

/** The voting rules in one paragraph, for a member-managed agreement or a governance exhibit. */
function votingProcess(facts: ChainFacts) {
  const g = facts.governance;
  if (!g) return 'The voting rules could not be read when this was generated.';
  return [
    proposeLine(g.proposalThreshold, facts.voteSource?.decimals ?? 0),
    `Voting opens after ${duration(g.votingDelaySeconds)} and lasts ${duration(g.votingPeriodSeconds)}.`,
    `A proposal passes with more votes for than against and a quorum of ${percent(g.quorumBps)} of the tokens with votes.`,
    `A passed proposal waits a safety delay of ${duration(g.safetyDelaySeconds)}, then the Treasury contract runs its actions.`
  ].join(' ');
}

function sourcesFor(recipient: Recipient, jurisdiction: Jurisdiction) {
  const list: Array<{ topic: string; url: string }> = [];
  const add = (prefix: string, sources: Record<string, string>) => {
    for (const [topic, url] of Object.entries(sources)) list.push({ topic: `${prefix}: ${topic}`, url });
  };
  if (recipient === 'daobox') {
    add('DAObox', DAOBOX_SOURCES);
    const page = DAOBOX_JURISDICTION_PAGES[jurisdiction];
    if (page) list.push({ topic: `DAObox: ${JURISDICTION_LABELS[jurisdiction]}`, url: page });
  }
  // A Marshall Islands DAO LLC files MIDAO's forms whoever prepares them.
  if (jurisdiction === 'rmi-dao-llc') add('MIDAO', MIDAO_SOURCES);
  return list;
}

/** The JSON bundle. Bigints become strings; every derived figure says where it came from. */
export function buildBundle(draft: EntityDraft, facts: ChainFacts) {
  const recipient = draft.recipient;
  const jurisdiction = draftJurisdiction(draft);
  const daoLlc = jurisdiction === 'rmi-dao-llc';
  const chain = blockchainName(facts.network);
  const managers = draft.managers.map((m) => ({
    name: m.name.trim(),
    role: m.role.trim(),
    wallet: m.wallet.trim() || null,
    blockchain: m.wallet.trim() ? chain : null
  }));
  const tribeContracts = facts.contracts.map((c) => c.address);
  const kyc = kycAssessment(
    facts.members.holders,
    {
      minted: facts.token.totalSupply === null ? null : BigInt(facts.token.totalSupply),
      voting: facts.token.votingSupply === null ? null : BigInt(facts.token.votingSupply)
    },
    draft.managers,
    tribeContracts
  );
  const live = facts.tribe.status === 'operational';
  const contractStatus = live ? 'live' : 'deployed, not yet live';
  const agent = { name: draft.representativeAgent.name.trim(), role: draft.representativeAgent.role.trim() };
  const governedByToken = !facts.voteSource || facts.voteSource.isToken;
  const contractOf = (type: ContractType) => facts.contracts.find((c) => c.type === type)?.address ?? null;
  const tokenAddress = contractOf('Token') ?? facts.tribe.daoId;
  const contributions = lines(draft.contributions, MAX_CONTRIBUTIONS);
  const management = daoLlc ? draft.managementType : null;
  const holderRow = (h: AssessedHolder) => ({
    address: h.address,
    blockchain: chain,
    kind: h.kind,
    kindNote: HOLDER_KIND_TEXT[h.kind],
    tokensOwned: h.ownedTokens.toString(),
    ownershipShareBps: h.ownershipBps,
    votingPower: h.votingPower.toString(),
    votingShareBps: h.votingBps
  });
  const offChain = managers.length ? ', with listed managers acting off chain' : '';

  return {
    $schema: LEGAL_EXPORT_SCHEMA,
    generatedAt: facts.generatedAt,
    generatedBy: 'Tribe Builder (tribes.build)',
    disclaimer:
      'Prepared from public on-chain data and the founders’ own answers to help a DAO legal-wrapper provider’s intake. It is not legal advice and does not replace independent legal counsel.',
    recipient: { id: recipient, ...RECIPIENTS[recipient] },
    entity: {
      proposedLegalName: draft.legalName.trim(),
      tradeName: draft.tradeName.trim() || null,
      jurisdiction,
      jurisdictionLabel: JURISDICTION_LABELS[jurisdiction],
      entityType: daoLlc ? draft.entityType : null,
      entityTypeNote: daoLlc
        ? 'MIDAO: the choice between non-profit and for-profit cannot be converted later; changing it means forming a new entity.'
        : null,
      nonProfitPurposeCategory: daoLlc && draft.entityType === 'non-profit' ? draft.nonProfitPurpose || null : null,
      purpose: draft.purpose.trim(),
      forProfit:
        daoLlc && draft.entityType === 'for-profit'
          ? { profitAllocation: draft.profitAllocation.trim() || null, usMembers: draft.usMembers }
          : null,
      managementType:
        management === null ? null : management === 'algorithmic' ? 'algorithmically-managed' : 'member-managed',
      management:
        management === 'member'
          ? `Member-managed: members decide by the voting process below, recorded by the Governor contract${offChain}`
          : `Governance delegated to the smart contracts below under the operating agreement${offChain}`,
      managers,
      representativeAgent: agent.name ? agent : null,
      representativeAgentNote: daoLlc
        ? 'A Marshall Islands DAO LLC files Form 1, the consent of a Representative Agent, with its formation documents.'
        : null
    },
    contact: {
      name: draft.contact.name.trim(),
      email: draft.contact.email.trim() || null,
      role: draft.contact.role.trim() || null
    },
    tribe: facts.tribe,
    blockchain: {
      network: 'Stellar',
      name: chain,
      environment: facts.network,
      networkPassphrase: facts.networkPassphrase
    },
    membership: {
      record: 'On chain: membership tokens of the token contract below',
      tokenName: facts.token.name,
      tokenSymbol: facts.token.symbol,
      votingModel: votingModel(facts),
      voteSource: facts.voteSource && !facts.voteSource.isToken ? facts.voteSource.address : null,
      totalSupply: facts.token.totalSupply,
      votingSupply: facts.token.votingSupply,
      memberCount: facts.members.count,
      transfersLocked: facts.token.transfersLocked,
      membersOnlyDelegation: facts.token.membersOnlyDelegation,
      daoRecovery: facts.token.daoRecovery,
      issuance: {
        auctions: facts.launchModes.auction,
        claimLists: facts.launchModes.claims,
        marketplace: facts.launchModes.marketplace
      }
    },
    governance: facts.governance
      ? {
          executor: 'Treasury contract, only after a proposal passes and its safety delay ends',
          votingDelaySeconds: facts.governance.votingDelaySeconds,
          votingPeriodSeconds: facts.governance.votingPeriodSeconds,
          // In votes, as members read it: an NQG tribe stores scores in units with 9 decimal places.
          proposalThreshold:
            facts.governance.proposalThreshold === null
              ? null
              : unitsToVotesText(facts.governance.proposalThreshold, facts.voteSource?.decimals ?? 0),
          quorumBps: facts.governance.quorumBps,
          safetyDelaySeconds: facts.governance.safetyDelaySeconds,
          upgrades:
            'Each contract upgrades in place, keeping its address, only by a passed proposal, to a version the Tribe Builder registry has published and approved'
        }
      : null,
    smartContracts: facts.contracts.map((c) => ({ ...c, blockchain: chain, status: contractStatus })),
    treasury: facts.treasury,
    initialContributions: {
      treasuryAddress: facts.treasury.address,
      items: contributions
    },
    fees: {
      treasuryAndFundingUsdEstimate: draft.fundingUsdEstimate.trim().replace(/,/g, '') || null,
      note:
        recipient === 'midao'
          ? 'An estimate from the founders. MIDAO tiers its registration and annual fees by treasury plus funding in US dollars.'
          : 'An estimate from the founders. DAObox prices a formation by legal form; for a Marshall Islands DAO LLC the fee also depends on the treasury plus funding raised before formation.'
    },
    beneficialOwnership: {
      basis:
        'Anyone with 25% or more of the governance rights. Measured here as membership tokens owned, of all tokens minted (MIDAO’s test is ownership); voting power, which includes delegated votes, is shown beside it (DAObox counts voting power). Confirm the measure with the provider.',
      rule:
        recipient === 'midao'
          ? 'MIDAO categories A, B and C'
          : 'DAObox: 25% or more of votes or tokens, plus every manager',
      thresholdBps: BENEFICIAL_OWNER_BPS,
      thresholdNote: daoLlc
        ? 'MIDAO’s guidance and the DAO Act say “25% or more”; the BOIR form says “more than 25%”. The export lists 25% or more, which covers both.'
        : null,
      /** The BOIR's category column; only a Marshall Islands DAO LLC files a BOIR. */
      category: daoLlc ? kyc.category : null,
      explanation:
        kyc.category === 'unknown'
          ? KYC_CATEGORY_TEXT.unknown
          : recipient === 'daobox'
            ? DAOBOX_KYC_TEXT
            : KYC_CATEGORY_TEXT[kyc.category],
      ownershipDenominator: { tokensMinted: facts.token.totalSupply },
      votingDenominator: { tokensWithVotes: facts.token.votingSupply },
      owners: kyc.owners.map(holderRow),
      votingPowerAtOrAboveThreshold: kyc.votingOnly.map(holderRow),
      heldByTribeContracts: kyc.tribeHeld.map(holderRow),
      measuredAt: facts.generatedAt
    },
    /** What MIDAO's Marshall Islands forms ask for, ready to copy across. Null for other legal forms. */
    daoLlcFiling: daoLlc
      ? {
          certificateOfFormationExhibitA: facts.contracts.map((c) => ({
            contractType: c.type,
            blockchain: chain,
            address: c.address,
            status: contractStatus
          })),
          exhibitANote:
            'Exhibit A of the Certificate of Formation lists every smart contract that runs the DAO LLC, including the treasury, and item 7 of the annual filing (Form 4) asks for the same list. A tribe’s contracts upgrade in place: a passed upgrade changes the code but keeps the address. Ask the registrar whether an upgrade needs an amended Exhibit A.',
          operatingAgreement: {
            templateChoices: {
              entityType: draft.entityType,
              membershipTracking: 'blockchain',
              voting: governedByToken ? 'one-token-one-vote' : 'vote-source-weighted',
              governance: 'smart-contract',
              treasuryCommittee: 'none: the Treasury executes only proposals that passed'
            },
            name: draft.legalName.trim(),
            status: draft.entityType,
            management: management === 'member' ? 'member-managed' : 'algorithmically-managed',
            officialOnlineVenues: [facts.tribe.url, ...facts.tribe.links.map((l) => l.url)],
            purpose: draft.purpose.trim(),
            membership: {
              minimumTokens: 1,
              tokenTicker: facts.token.symbol,
              votingTokenSmartContract: { address: tokenAddress, blockchain: chain },
              members:
                'Members are the holders of the membership token, read from the Voting Token Smart Contract. They are defined by that rule, not named.'
            },
            votingWeight: governedByToken
              ? 'One (1) Token equals one (1) vote'
              : `Weighted by the approved vote source at ${facts.voteSource?.address ?? 'an unknown address'}; membership still needs one Token`,
            votingSmartContract: { address: contractOf('Governance'), blockchain: chain },
            votingProcess: votingProcess(facts),
            initialContributionsExhibitB: [`Treasury contract: ${facts.treasury.address}`, ...contributions],
            note: 'MIDAO matches its operating agreement template to the four template choices. The agreement prevails over the smart contracts where they conflict, and may delegate governance to them.'
          },
          beneficialOwnerReport: {
            form: 'Beneficial Owner Information Report (BOIR, Form 2)',
            filledHere: [
              'Wallet addresses and their blockchain',
              'Share of membership interest',
              'Category (A, B or C)'
            ],
            fromEachPerson: ['Full name', 'Date of birth', 'Residential address', 'Passport number and citizenship'],
            note: 'The export never collects personal identity details. Each person gives them to the registrar during KYC.'
          },
          representativeAgentForm: {
            form: 'Consent to act as Representative Agent (Form 1)',
            asks: [
              'Name',
              'Full mailing address',
              'Daytime telephone',
              'Email',
              'The DAO LLC’s official name, matching the Registrar’s records'
            ],
            note: 'The Representative Agent fills in Form 1 directly. A change of agent is filed within 30 days.'
          },
          annualFiling: {
            due: '31 January each year',
            note: 'The annual filing repeats the smart contract list (Exhibit A above), the BOIR, the operating agreement if amended, and Form 1 if the agent changed. A for-profit DAO LLC also reports gross revenue.'
          }
        }
      : null,
    /** DAObox's formation checklist, answered from the chain and the founders. Null for MIDAO. */
    formationChecklist:
      recipient === 'daobox'
        ? {
            operatingModel: draft.operatingModel ? OPERATING_MODEL_LABELS[draft.operatingModel] : null,
            governanceAuthority: {
              decidedOnChain: 'Every decision is a proposal on the Governor contract that members vote on.',
              executedBy: 'The Treasury contract runs a passed proposal’s actions on chain after the safety delay.',
              offChain: managers.length
                ? 'The listed managers act off chain, such as signing agreements, under the operating agreement.'
                : 'No one is listed to act off chain yet.',
              whereAuthorityLives:
                'In a proposal that passed and was executed. After launch no person, key or multisig can move the Treasury’s funds or change the tribe’s settings alone.'
            },
            treasuryAndControls: {
              treasuryAddress: facts.treasury.address,
              balances: facts.treasury.balances,
              controls: [
                'Funds move only when a passed proposal is executed.',
                `A safety delay of ${duration(facts.governance?.safetyDelaySeconds ?? null)} between a vote passing and its execution.`,
                'No multisig, spending committee or admin key over the Treasury after launch.'
              ],
              emergencyPath: answer(draft.emergencyPath)
            },
            counterparties: answer(draft.counterparties),
            maintenance: {
              records:
                'Proposals, votes and their execution are recorded on the Stellar network and shown on the tribe’s page.',
              renewals:
                'Contract storage on Stellar is renewed from time to time; anyone can renew it from the tribe’s Manage page, and the network fee goes to the network.'
            },
            engagement:
              'DAObox usually starts once the DAO approves the engagement and its budget by vote. A tribe can do this with a proposal.'
          }
        : null,
    sources: sourcesFor(recipient, jurisdiction),
    notes: draft.notes.trim() || null
  };
}

export type LegalBundle = ReturnType<typeof buildBundle>;

const orDash = (value: string | number | null | undefined) =>
  value === null || value === undefined || value === '' ? '—' : String(value);
const yesNo = (value: boolean) => (value ? 'Yes' : 'No');
const US_MEMBERS_TEXT: Record<UsMembers, string> = { yes: 'Yes', no: 'No', unknown: 'Not known yet' };

type HolderRow = LegalBundle['beneficialOwnership']['owners'][number];

function holderTable(rows: HolderRow[]) {
  const out = [
    '| Address | Kind | Tokens owned | Share owned | Voting power | Share of votes |',
    '| --- | --- | --- | --- | --- | --- |'
  ];
  for (const h of rows)
    out.push(
      `| ${h.address} | ${h.kindNote} | ${h.tokensOwned} | ${percent(h.ownershipShareBps)} | ${h.votingPower} | ${percent(h.votingShareBps)} |`
    );
  return [...out, ''];
}

function daoLlcMarkdown(filing: NonNullable<LegalBundle['daoLlcFiling']>) {
  const oa = filing.operatingAgreement;
  const out = [
    '## Marshall Islands DAO LLC filings',
    '',
    '### Certificate of Formation, Exhibit A',
    '',
    '| Smart contract type | Blockchain | Address | Status |',
    '| --- | --- | --- | --- |',
    ...filing.certificateOfFormationExhibitA.map(
      (r) => `| ${r.contractType} | ${r.blockchain} | ${r.address} | ${r.status} |`
    ),
    '',
    filing.exhibitANote,
    '',
    '### Operating agreement',
    '',
    `- **Name:** ${oa.name}`,
    `- **Status:** ${oa.status === 'undecided' ? 'not decided yet' : oa.status}`,
    `- **Management:** ${oa.management}`,
    `- **Official online venues:** ${oa.officialOnlineVenues.join(', ')}`,
    `- **Membership:** at least ${oa.membership.minimumTokens} ${oa.membership.tokenTicker} token, from the Voting Token Smart Contract at ${oa.membership.votingTokenSmartContract.address} on ${oa.membership.votingTokenSmartContract.blockchain}. ${oa.membership.members}`,
    `- **Voting weight:** ${oa.votingWeight}`,
    `- **Voting Smart Contract:** ${orDash(oa.votingSmartContract.address)} on ${oa.votingSmartContract.blockchain}`,
    `- **Voting process:** ${oa.votingProcess}`,
    `- **Membership tracked on a blockchain; voting ${oa.templateChoices.voting === 'one-token-one-vote' ? 'one token, one vote' : 'weighted by an approved vote source'}; governance by smart contract; treasury committee:** ${oa.templateChoices.treasuryCommittee}`,
    '',
    oa.note,
    '',
    '#### Exhibit B: initial contributions',
    '',
    ...oa.initialContributionsExhibitB.map((item) => `- ${item}`),
    '',
    `### ${filing.beneficialOwnerReport.form}`,
    '',
    `- **Filled in from this export:** ${filing.beneficialOwnerReport.filledHere.join('; ')}`,
    `- **From each person, during KYC:** ${filing.beneficialOwnerReport.fromEachPerson.join('; ')}`,
    `- ${filing.beneficialOwnerReport.note}`,
    '',
    `### ${filing.representativeAgentForm.form}`,
    '',
    `Asks for: ${filing.representativeAgentForm.asks.join('; ')}. ${filing.representativeAgentForm.note}`,
    '',
    '### Annual filing',
    '',
    `Due ${filing.annualFiling.due}. ${filing.annualFiling.note}`,
    ''
  ];
  return out;
}

function checklistMarkdown(list: NonNullable<LegalBundle['formationChecklist']>) {
  const g = list.governanceAuthority;
  const t = list.treasuryAndControls;
  return [
    "## DAObox's formation checklist",
    '',
    `- **What the entity is for:** ${orDash(list.operatingModel)}`,
    '',
    '### Where authority lives',
    '',
    `- **Decided on chain:** ${g.decidedOnChain}`,
    `- **Executed by:** ${g.executedBy}`,
    `- **Off chain:** ${g.offChain}`,
    `- **Authority:** ${g.whereAuthorityLives}`,
    '',
    '### Treasury and controls',
    '',
    `- **Treasury:** ${t.treasuryAddress}`,
    ...t.controls.map((c) => `- ${c}`),
    `- **Emergency path:** ${orDash(t.emergencyPath)}`,
    '',
    '### Counterparties',
    '',
    orDash(list.counterparties),
    '',
    '### Maintenance',
    '',
    `- **Records:** ${list.maintenance.records}`,
    `- **Renewals:** ${list.maintenance.renewals}`,
    '',
    list.engagement,
    ''
  ];
}

/** A readable summary of the same bundle, for people rather than intake systems. */
export function bundleToMarkdown(bundle: LegalBundle) {
  const out: string[] = [
    `# ${bundle.entity.proposedLegalName}: intake summary for ${bundle.recipient.name}`,
    '',
    `> ${bundle.disclaimer}`,
    '',
    `Generated ${bundle.generatedAt} by ${bundle.generatedBy}. Machine-readable version: the accompanying JSON (${bundle.$schema}).`,
    '',
    '## Entity',
    '',
    `- **Proposed legal name:** ${bundle.entity.proposedLegalName}`,
    `- **Trading name:** ${orDash(bundle.entity.tradeName)}`,
    `- **Legal form:** ${bundle.entity.jurisdictionLabel}`
  ];
  if (bundle.entity.entityType)
    out.push(`- **Entity type:** ${ENTITY_TYPE_LABELS[bundle.entity.entityType]}. ${bundle.entity.entityTypeNote}`);
  if (bundle.entity.nonProfitPurposeCategory)
    out.push(`- **Non-profit purpose:** ${NON_PROFIT_PURPOSE_LABELS[bundle.entity.nonProfitPurposeCategory]}`);
  if (bundle.entity.forProfit) {
    out.push(`- **Profit allocation:** ${orDash(bundle.entity.forProfit.profitAllocation)}`);
    out.push(`- **Any US members:** ${US_MEMBERS_TEXT[bundle.entity.forProfit.usMembers]}`);
  }
  if (bundle.entity.managementType) out.push(`- **Management type:** ${bundle.entity.managementType}`);
  out.push(`- **Management:** ${bundle.entity.management}`, '', '### Purpose', '', bundle.entity.purpose, '');
  if (bundle.entity.managers.length) {
    out.push('### Managers', '', '| Name | Role | Wallet |', '| --- | --- | --- |');
    for (const m of bundle.entity.managers) out.push(`| ${m.name} | ${orDash(m.role)} | ${orDash(m.wallet)} |`);
    out.push('');
  }
  const agent = bundle.entity.representativeAgent;
  if (agent || bundle.entity.representativeAgentNote) {
    out.push(
      '### Representative Agent',
      '',
      agent ? `${agent.name}${agent.role ? `, ${agent.role}` : ''}.` : 'Not named yet.'
    );
    if (bundle.entity.representativeAgentNote) out.push(bundle.entity.representativeAgentNote);
    out.push('');
  }
  out.push(
    '## Contact',
    '',
    `- **Name:** ${bundle.contact.name}`,
    `- **Email:** ${orDash(bundle.contact.email)}`,
    `- **Role:** ${orDash(bundle.contact.role)}`,
    ''
  );
  if (bundle.daoLlcFiling) out.push(...daoLlcMarkdown(bundle.daoLlcFiling));
  if (bundle.formationChecklist) out.push(...checklistMarkdown(bundle.formationChecklist));
  out.push(
    '## Tribe',
    '',
    `- **Name:** ${bundle.tribe.name}`,
    `- **Page:** ${bundle.tribe.url}`,
    `- **Status:** ${bundle.tribe.status === 'operational' ? 'Live' : 'In setup'}`,
    `- **Blockchain:** ${bundle.blockchain.name}`
  );
  for (const link of bundle.tribe.links) out.push(`- **${link.label}:** ${link.url}`);
  out.push(
    '',
    '## Membership',
    '',
    `- **Record:** ${bundle.membership.record}`,
    `- **Token:** ${bundle.membership.tokenName} (${bundle.membership.tokenSymbol})`,
    `- **Voting model:** ${bundle.membership.votingModel}`,
    `- **Tokens minted:** ${orDash(bundle.membership.totalSupply)}`,
    `- **Tokens with votes:** ${orDash(bundle.membership.votingSupply)}`,
    `- **Members:** ${orDash(bundle.membership.memberCount)}`,
    `- **Transfers locked:** ${yesNo(bundle.membership.transfersLocked)}`,
    `- **Issued by auction / claim list / market:** ${yesNo(bundle.membership.issuance.auctions)} / ${yesNo(bundle.membership.issuance.claimLists)} / ${yesNo(bundle.membership.issuance.marketplace)}`,
    ''
  );
  if (bundle.governance) {
    const g = bundle.governance;
    out.push(
      '## Governance',
      '',
      `- **Executor:** ${g.executor}`,
      `- **Wait before voting opens:** ${duration(g.votingDelaySeconds)}`,
      `- **Voting period:** ${duration(g.votingPeriodSeconds)}`,
      `- **Votes needed to propose:** ${orDash(g.proposalThreshold)}`,
      `- **Quorum:** ${percent(g.quorumBps)} of tokens with votes`,
      `- **Safety delay before execution:** ${duration(g.safetyDelaySeconds)}`,
      `- **Upgrades:** ${g.upgrades}`,
      ''
    );
  }
  out.push('## Smart contracts', '', '| Role | Address | Status |', '| --- | --- | --- |');
  for (const c of bundle.smartContracts) out.push(`| ${c.role} | [${c.address}](${c.explorerUrl}) | ${c.status} |`);
  out.push('', '## Treasury', '', `- **Address:** ${bundle.treasury.address}`);
  if (bundle.treasury.balances === null) out.push('- **Balances:** could not be read when this was generated');
  else if (!bundle.treasury.balances.length) out.push('- **Balances:** empty');
  else for (const b of bundle.treasury.balances) out.push(`- **${b.asset}:** ${b.amount}`);
  out.push(
    '',
    '## Initial contributions',
    '',
    `- The Treasury contract: ${bundle.initialContributions.treasuryAddress}`
  );
  for (const item of bundle.initialContributions.items) out.push(`- ${item}`);
  out.push(
    '',
    '## Fees',
    '',
    `- **Treasury plus funding, estimated:** ${bundle.fees.treasuryAndFundingUsdEstimate ? `US$${bundle.fees.treasuryAndFundingUsdEstimate}` : 'not given'}`,
    `- ${bundle.fees.note}`
  );
  const bo = bundle.beneficialOwnership;
  out.push('', '## Beneficial ownership', '');
  out.push(bo.category ? `**${kycCategoryTitle(bo.category)}.** ${bo.explanation}` : bo.explanation, '', bo.basis, '');
  if (bo.thresholdNote) out.push(bo.thresholdNote, '');
  if (bo.owners.length) out.push('### Beneficial owners', '', ...holderTable(bo.owners));
  if (bo.votingPowerAtOrAboveThreshold.length)
    out.push(
      '### Voting power at 25% or more without owning it',
      '',
      bundle.recipient.id === 'daobox'
        ? 'Delegates casting votes for others. DAObox counts voting power, so they are in scope for KYC.'
        : 'Delegates casting votes for others. Listed for the registrar to weigh; they are not counted as owners here.',
      '',
      ...holderTable(bo.votingPowerAtOrAboveThreshold)
    );
  if (bo.heldByTribeContracts.length)
    out.push("### Held by the tribe's own contracts", '', ...holderTable(bo.heldByTribeContracts));
  out.push(`Measured at ${bo.measuredAt}; ownership and voting power change as tokens move.`, '', '## Sources', '');
  for (const source of bundle.sources) out.push(`- ${source.topic}: ${source.url}`);
  if (bundle.notes) out.push('', '## Notes', '', bundle.notes);
  return `${out.join('\n')}\n`;
}

/** `acme-dao-llc-midao-2026-12-04`, from the proposed legal name and the recipient. */
export function bundleFileStem(bundle: LegalBundle) {
  const slug = bundle.entity.proposedLegalName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return `${slug || 'tribe'}-${bundle.recipient.id}-${bundle.generatedAt.slice(0, 10)}`;
}
