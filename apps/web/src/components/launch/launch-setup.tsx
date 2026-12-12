'use client';

import { RefreshCw } from 'lucide-react';
import { useEffect } from 'react';
import { css } from 'styled-system/css';
import useSWR from 'swr';

import { NqgEpochNote } from '@/components/admin/nqg-epoch-note';
import { readLaunchReadiness } from '@/components/create-dao/launch-readiness';
import { SlugRename } from '@/components/create-dao/SlugRename';
import { Address, ButtonLink, Callout, GuideLink, IconButton } from '@/components/ui';
import { card, muted, title } from '@/components/ui/panel-styles';
import { useDaoContext } from '@/contexts/dao-context';
import { useGovernorSettings } from '@/lib/admin-queries';
import { useAdminArtwork } from '@/lib/admin-surfaces';
import { paymentAssetCode } from '@/lib/assets-config';
import { formatStroops } from '@/lib/auction-values';
import { votingPaceOfSettings } from '@/lib/create-dao-presets';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { daoAdminRoute } from '@/lib/dao-routes';
import { getDeploymentConfig } from '@/lib/deployment-config';
import { formatDuration } from '@/lib/duration';
import { buildLaunchPlan } from '@/lib/launch-steps';
import { useTribeGates } from '@/lib/sale-gates/client';
import { openPrivateGates, privateIntentOf } from '@/lib/sale-gates/launch-gates';
import { useModuleUpdates } from '@/lib/use-module-updates';
import { useNqgAdapter } from '@/lib/vote-source';
import { useAuthSessionStore } from '@/stores/auth-session-store';
import { useCreateDaoStore } from '@/stores/create-dao-store';
import { useLocalPreferencesStore } from '@/stores/local-preferences-store';

import { LaunchCard, LaunchDriveCard, LaunchedCard } from './launch-card';
import { LaunchStepRow } from './launch-step-row';
import { NqgScoresAction } from './nqg-scores-action';
import { SetupFastTrack } from './setup-fast-track';
import { SetupGates } from './setup-gates';
import { SetupProgress } from './setup-progress';
import { SetupVeto } from './setup-veto';

const page = css({ display: 'grid', gap: '5' });
const steps = css({ listStyle: 'none', m: '0', p: '0' });
const head = css({ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '3' });

type AuctionStatus = { config: { duration: string | number; reserve_price: string; payment_token?: string | null } };
const fetchAuction = async (url: string): Promise<AuctionStatus> => {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error('Auction settings unavailable');
  return response.json();
};

/** Hooks shared by the setup page and the Home progress card. */
export function useLaunchPlan(daoId: string, config: DaoNetworkConfig) {
  // Setup reads the creation record (the private-sale and vetoer choices) and the saved launch
  // choices. Both stores skip hydration, so a page opened directly would see them empty.
  useEffect(() => {
    void useCreateDaoStore.persist.rehydrate();
    void useLocalPreferencesStore.persist.rehydrate();
  }, []);
  const session = useAuthSessionStore();
  const deployment = getDeploymentConfig();
  const readiness = useSWR(
    ['launch-readiness', config.name, deployment.managerAddress, daoId],
    () => readLaunchReadiness(daoId, config),
    { refreshInterval: 15000, revalidateOnFocus: true }
  );
  const artwork = useAdminArtwork(config, session.address);
  // Only the launch admin can act on contract updates during setup, so only they pay for the reads.
  const updates = useModuleUpdates(
    config,
    session.address,
    Boolean(session.address && session.address === config.launchAdmin)
  );
  // A tribe created as "Approved wallets only" in this browser can't launch with a chosen gate open.
  const drafts = useCreateDaoStore((state) => state.drafts);
  const intent = privateIntentOf(drafts, daoId);
  const gates = useTribeGates(config, intent.bid || intent.resale);
  const plan = buildLaunchPlan({
    readiness: readiness.data,
    artwork: artwork.data,
    launchAdmin: config.launchAdmin,
    withdrawnContracts: updates.plan.withdrawn.length,
    privateGates: openPrivateGates(intent, gates.data ?? undefined)
  });
  return { readiness, artwork, plan, updates };
}

/**
 * The launch admin's path from "created" to "live": required steps in order, optional reviews of what
 * was chosen at creation, then launch. Visitors see progress only.
 */
export function LaunchSetup({ daoId, config }: { daoId: string; config: DaoNetworkConfig }) {
  const { routeId } = useDaoContext();
  const session = useAuthSessionStore();
  const { readiness, artwork, plan, updates } = useLaunchPlan(daoId, config);
  // An NQG tribe brings its scores in from here, and once they count can copy them again for members
  // minted since; another vote source only gets the guide link.
  const nqg = useNqgAdapter(config, readiness.data?.voteSource ?? null).data;
  const optionalUpdates = updates.plan.actionable.filter((update) => update.status === 'available');
  const isAdmin = Boolean(session.address && session.address === config.launchAdmin);
  const auction = useSWR(
    isAdmin && config.auctionContractId ? `/api/dao/${encodeURIComponent(daoId)}/auctions` : null,
    fetchAuction
  );
  const governance = useGovernorSettings(config, session.address || undefined);
  const refresh = () => Promise.all([readiness.mutate(), artwork.mutate()]);
  const loadError = readiness.error || artwork.error;
  const name = config.tokenName || 'This tribe';

  // An open drive hands everything to the treasury, so nothing here can change until it ends. Everyone,
  // launch admin or not, sees the same thing: claim, launch or refund.
  if (readiness.data?.assurance && !readiness.data.live)
    return <LaunchDriveCard assurance={readiness.data.assurance} name={name} />;

  // Live on chain before the directory says so: the checklist is finished, not empty.
  if (plan.live) return <LaunchedCard name={config.tokenName} />;

  if (!isAdmin)
    return (
      <section className={card} aria-labelledby="setup-title">
        <div>
          <h2 id="setup-title" className={title}>
            {name} is being set up
          </h2>
          <p className={muted}>
            Its launch admin is adding artwork and founder tokens. Members can join once it launches.
          </p>
        </div>
        <SetupProgress done={plan.doneCount} total={plan.totalCount} />
        {config.launchAdmin ? <Address value={config.launchAdmin} label="Launch admin" /> : null}
      </section>
    );

  // Amounts carry their unit (BUG-W03-3): "starts at 1 XLM", not "starts at 1".
  const auctionAsset = paymentAssetCode(
    config.name,
    auction.data?.config.payment_token ?? readiness.data?.pending?.auction_payment_asset
  );
  const auctionSummary = auction.data
    ? `${formatDuration(Number(auction.data.config.duration), { style: 'long' })} each · starts at ${formatStroops(auction.data.config.reserve_price)}${auctionAsset ? ` ${auctionAsset}` : ''}`
    : 'Price and timing chosen when you created it.';
  const pace = governance.data
    ? votingPaceOfSettings({
        votingDelay: governance.data.votingDelay,
        votingPeriod: governance.data.votingPeriod,
        queueDelay: governance.data.queueDelay,
        quorumBps: governance.data.quorumBps,
        proposalThreshold: Number(governance.data.proposalThreshold)
      })
    : null;
  const governanceSummary = governance.data
    ? `${pace ? `${pace.title}: ` : ''}votes open after ${formatDuration(governance.data.votingDelay, { style: 'long' })}, run ${formatDuration(governance.data.votingPeriod, { style: 'long' })}`
    : 'Voting timing chosen when you created it.';

  return (
    <div className={page}>
      <section className={card} aria-labelledby="setup-title">
        <div className={head}>
          <div>
            <h2 id="setup-title" className={title}>
              Required to launch
            </h2>
            <p className={muted}>Do these in order. Changes apply right away while you set up.</p>
          </div>
          <IconButton
            label="Check again"
            variant="ghost"
            size="sm"
            disabled={readiness.isValidating}
            onClick={() => void refresh()}
          >
            <RefreshCw aria-hidden="true" />
          </IconButton>
        </div>
        <SetupProgress done={plan.doneCount} total={plan.totalCount} />
        {loadError ? (
          <Callout variant="error" title="We couldn't check your setup" description={loadError.message} />
        ) : null}
        <ol className={steps}>
          {plan.required.map((step, index) => (
            <LaunchStepRow
              key={step.id}
              number={index + 1}
              status={step.status}
              title={step.title}
              detail={step.detail}
              caution={step.caution}
              action={
                step.id === 'artwork' && step.status !== 'loading' ? (
                  <ButtonLink
                    href={daoAdminRoute(routeId, '/artwork')}
                    variant={step.status === 'done' ? 'ghost' : 'primary'}
                    size="sm"
                  >
                    {step.status === 'done' ? 'Review artwork' : 'Add artwork'}
                  </ButtonLink>
                ) : step.id === 'contracts' ? (
                  <ButtonLink href={daoAdminRoute(routeId, '/upgrades')} size="sm">
                    Upgrade contracts
                  </ButtonLink>
                ) : step.id === 'founders' && step.status !== 'loading' ? (
                  <ButtonLink
                    href={daoAdminRoute(routeId, '/founders')}
                    variant={
                      step.status === 'done' ? 'ghost' : plan.required[0].status === 'done' ? 'primary' : 'secondary'
                    }
                    size="sm"
                  >
                    {step.status === 'done' ? 'Mint more' : 'Mint founder tokens'}
                  </ButtonLink>
                ) : step.id === 'votes' && step.status === 'todo' ? (
                  <GuideLink path="concepts/vote-sources#bringing-in-nqg-scores" label="How it works" />
                ) : null
              }
            >
              {/* Done but not yet launched: offers "Copy scores again" for members who joined since. */}
              {step.id === 'votes' &&
              (step.status === 'todo' || step.status === 'done') &&
              nqg &&
              readiness.data?.voteSource ? (
                <>
                  <NqgEpochNote config={config} adapter={readiness.data.voteSource} copyInProgress={false} />
                  <NqgScoresAction
                    config={config}
                    token={daoId}
                    adapter={readiness.data.voteSource}
                    nqgSource={nqg.source}
                    onSynced={() => void readiness.mutate()}
                  />
                </>
              ) : null}
              {step.id === 'slug' && readiness.data?.pending ? (
                <SlugRename
                  daoId={daoId}
                  config={config}
                  address={session.address}
                  currentSlug={readiness.data.pending.slug}
                  onRenamed={() => void readiness.mutate()}
                />
              ) : null}
            </LaunchStepRow>
          ))}
        </ol>
      </section>

      <section className={card} aria-labelledby="review-title">
        <div>
          <h2 id="review-title" className={title}>
            Review (optional)
          </h2>
          <p className={muted}>Prefilled from when you created it. Change now, or later by a vote.</p>
        </div>
        <ul className={steps}>
          {optionalUpdates.length ? (
            <LaunchStepRow
              status="todo"
              title="Contract upgrades"
              detail={`${optionalUpdates.length === 1 ? '1 upgrade is' : `${optionalUpdates.length} upgrades are`} available. Before launch, you can apply them directly; after launch, upgrades require DAO governance.`}
              action={
                <ButtonLink href={daoAdminRoute(routeId, '/upgrades')} variant="secondary" size="sm">
                  Review
                </ButtonLink>
              }
            />
          ) : null}
          {config.auctionContractId ? (
            <LaunchStepRow
              status="done"
              title="Auctions"
              detail={auctionSummary}
              action={
                <ButtonLink href={daoAdminRoute(routeId, '/auction')} variant="ghost" size="sm">
                  Edit
                </ButtonLink>
              }
            />
          ) : null}
          {session.address ? <SetupGates config={config} address={session.address} /> : null}
          <LaunchStepRow
            status="done"
            title="Voting rules"
            detail={governanceSummary}
            action={
              <ButtonLink href={daoAdminRoute(routeId, '/governance')} variant="ghost" size="sm">
                Edit
              </ButtonLink>
            }
          />
          {session.address ? <SetupVeto config={config} address={session.address} /> : null}
          <SetupFastTrack config={config} />
          {config.marketplaceContractId ? (
            <LaunchStepRow
              status="done"
              title="Market"
              detail="Resale fee and how tokens are listed."
              action={
                <ButtonLink href={daoAdminRoute(routeId, '/marketplace')} variant="ghost" size="sm">
                  Edit
                </ButtonLink>
              }
            />
          ) : null}
          {config.claimsContractId ? (
            <LaunchStepRow
              status="done"
              title="Claims"
              detail="Lists of people who can claim a token."
              action={
                <ButtonLink href={daoAdminRoute(routeId, '/claims')} variant="ghost" size="sm">
                  Edit
                </ButtonLink>
              }
            />
          ) : null}
        </ul>
      </section>

      <LaunchCard
        daoId={daoId}
        config={config}
        readiness={readiness.data}
        plan={plan}
        refresh={(fresh) => readiness.mutate(fresh, !fresh)}
      />
    </div>
  );
}
