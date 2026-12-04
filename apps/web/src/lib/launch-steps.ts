import type { LaunchReadiness } from '@/components/create-dao/launch-readiness';
import { proposalThresholdWarning } from '@/lib/proposal-threshold-warning';

export type StepStatus = 'done' | 'todo' | 'blocked' | 'loading';

export type LaunchStep = {
  id: 'artwork' | 'founders' | 'votes' | 'slug' | 'contracts' | 'gates';
  title: string;
  status: StepStatus;
  /** One line under the title: what's there, or what to do. */
  detail: string;
  /** A softer hint when the step can be done but shouldn't be yet. */
  caution?: string;
};

export type LaunchBlocker = { id: 'admin' | 'token-admin' | 'assets'; title: string; detail: string };

export type LaunchPlan = {
  live: boolean;
  required: LaunchStep[];
  blockers: LaunchBlocker[];
  doneCount: number;
  /** Required steps that count toward progress (the slug step only appears when it is a problem). */
  totalCount: number;
  canLaunch: boolean;
  /** Why the launch button is disabled, in one short sentence. */
  launchHint: string;
  /**
   * Launch would succeed, but members would hold fewer votes than a proposal needs, so no one
   * could propose afterwards. Null when there is nothing to warn about.
   */
  proposalWarning: string | null;
};

type ArtworkState = { properties: Array<{ id: number; count: number }> } | undefined;

const plural = (n: number | bigint, one: string, many: string) => `${n} ${n === 1 || n === 1n ? one : many}`;

/**
 * What a launch admin still has to do, in order, from live chain reads. Required steps are the ones
 * the Manager checks at launch (founder supply, a free slug) plus artwork, which must come before the
 * founder mint because traits are assigned at mint time. System checks that the admin can't fix from
 * a step (admin rights, payment assets) are blockers.
 */
export function buildLaunchPlan({
  readiness,
  artwork,
  launchAdmin,
  withdrawnContracts = 0,
  privateGates = []
}: {
  readiness: LaunchReadiness | undefined;
  artwork: ArtworkState;
  launchAdmin: string;
  /** Modules still on a revoked release: the Manager refuses to launch until they're updated. */
  withdrawnContracts?: number;
  /**
   * Gates the creator chose to keep for approved wallets that are still open (null while they are
   * read): launch is blocked until they are set (docs/designs/private-sales.md § 4).
   */
  privateGates?: Array<'bid' | 'resale'> | null;
}): LaunchPlan {
  if (readiness?.live)
    return {
      live: true,
      required: [],
      blockers: [],
      doneCount: 0,
      totalCount: 0,
      canLaunch: false,
      launchHint: 'This tribe is already live.',
      proposalWarning: null
    };

  const layers = artwork?.properties.length ?? 0;
  const traits = artwork?.properties.reduce((sum, property) => sum + property.count, 0) ?? 0;
  const artworkDone = layers > 0;
  const artworkStep: LaunchStep = {
    id: 'artwork',
    title: 'Add your artwork',
    status: !artwork ? 'loading' : artworkDone ? 'done' : 'todo',
    detail: artworkDone
      ? `${plural(layers, 'layer', 'layers')} · ${plural(traits, 'trait', 'traits')}`
      : 'The layers every token is drawn from. Do this first.'
  };

  // `supply` is the voting supply: tokens held by the treasury or a sales module don't count.
  const supply = readiness?.supply ?? 0n;
  const foundersDone = supply > 0n;
  const proposalWarning = foundersDone
    ? proposalThresholdWarning({ supply, threshold: readiness?.proposalThreshold })
    : null;
  const foundersStep: LaunchStep = {
    id: 'founders',
    title: 'Mint founder tokens',
    status: !readiness ? 'loading' : foundersDone ? 'done' : 'todo',
    detail: foundersDone
      ? `${plural(supply, 'voting token', 'voting tokens')} minted`
      : 'At least one token held by a member (not the treasury), so someone can vote once you launch.',
    caution:
      !foundersDone && artwork && !artworkDone
        ? 'Add artwork first so founder tokens get traits.'
        : (proposalWarning ?? undefined)
  };

  const required = [artworkStep, foundersStep];
  // A tribe voting through another source (NQG) launches only once that source reports voting power.
  const sourceSupply = readiness?.voteSourceSupply ?? null;
  if (readiness?.voteSourceUnread)
    required.push({
      id: 'votes',
      title: 'Bring in voting power',
      status: 'blocked',
      detail: 'We couldn’t read voting power from your vote source. Refresh to try again.'
    });
  else if (sourceSupply !== null)
    required.push({
      id: 'votes',
      title: 'Bring in voting power',
      status: sourceSupply > 0n ? 'done' : 'todo',
      detail:
        sourceSupply > 0n
          ? 'Members have voting power from the vote source.'
          : 'Your vote source has no voting power yet. For NQG, mint founder tokens, then copy its current scores with the NQG keeper and wait for them to count.'
    });
  if (readiness?.slugTaken && readiness.pending)
    required.push({
      id: 'slug',
      title: 'Pick a new link',
      status: 'blocked',
      detail: `Another tribe launched first with "${readiness.pending.slug}".`
    });

  if (withdrawnContracts > 0)
    required.push({
      id: 'contracts',
      title: 'Upgrade your contracts',
      status: 'blocked',
      detail: `${plural(withdrawnContracts, 'contract is', 'contracts are')} on a withdrawn version. Launch is blocked until they're upgraded.`
    });

  if (privateGates === null || privateGates.length)
    required.push({
      id: 'gates',
      title: 'Choose who can join',
      status: privateGates === null ? 'loading' : 'blocked',
      detail:
        privateGates === null
          ? 'Checking who can bid and buy.'
          : `You chose approved wallets only. Set ${privateGates
              .map((target) => (target === 'bid' ? 'who can bid' : 'who can buy resales'))
              .join(' and ')} below before launch.`
    });

  const blockers: LaunchBlocker[] = [];
  if (readiness) {
    if (!readiness.pending || readiness.pending.launch_admin !== launchAdmin)
      blockers.push({
        id: 'admin',
        title: "We couldn't confirm your launch rights",
        detail:
          'The DAO factory has a different launch admin for this tribe. Refresh, then check you are on the right wallet.'
      });
    if (readiness.admin !== launchAdmin)
      blockers.push({
        id: 'token-admin',
        title: 'Token admin has moved',
        detail: 'The membership token is no longer controlled by the launch admin, so launch would fail.'
      });
    if (readiness.pending && !readiness.paymentAssetsMatch)
      blockers.push({
        id: 'assets',
        title: 'Payment assets changed',
        detail: 'Auctions and the market must use the assets chosen at creation. Restore them before launch.'
      });
  }

  // Fix-up steps (link, contracts) only appear when there is a problem; they don't count as progress.
  const counted = required.filter((step) => step.id !== 'slug' && step.id !== 'contracts' && step.id !== 'gates');
  const doneCount = counted.filter((step) => step.status === 'done').length;
  const firstOpen = required.find((step) => step.status !== 'done');
  const canLaunch = Boolean(readiness) && !firstOpen && blockers.length === 0;
  const launchHint = !readiness
    ? 'Checking your setup…'
    : firstOpen?.id === 'contracts'
      ? 'Upgrade your contracts first.'
      : firstOpen?.id === 'slug'
        ? 'Pick a new link first.'
        : firstOpen?.id === 'gates'
          ? 'Choose who can join first.'
          : firstOpen?.id === 'founders'
            ? 'Mint founder tokens first.'
            : firstOpen?.id === 'votes'
              ? readiness.voteSourceUnread
                ? 'Refresh to check voting power first.'
                : 'Bring in voting power first.'
              : firstOpen?.id === 'artwork'
                ? 'Add your artwork first.'
                : blockers.length
                  ? 'Fix the problem above first.'
                  : '';

  return {
    live: false,
    required,
    blockers,
    doneCount,
    totalCount: counted.length,
    canLaunch,
    launchHint,
    proposalWarning
  };
}
