'use client';

import { ArrowRight, Rocket } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { css, cx } from 'styled-system/css';

import {
  type LaunchReadiness,
  launchReadinessIssues,
  readLaunchReadiness
} from '@/components/create-dao/launch-readiness';
import { Address, Button, ButtonLink, Callout, Dialog, Disclosure, Switch } from '@/components/ui';
import { card, muted, title } from '@/components/ui/panel-styles';
import { useDaoContext } from '@/contexts/dao-context';
import { useDeadlineClock } from '@/hooks/use-deadline-clock';
import { parseContractErrorCode } from '@/lib/contract-errors';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { daoRoute } from '@/lib/dao-routes';
import { getDeploymentConfig } from '@/lib/deployment-config';
import { formatDuration } from '@/lib/duration';
import { percentOfVotes } from '@/lib/fast-track';
import { launchDriveEnded } from '@/lib/launch-drive';
import type { LaunchPlan } from '@/lib/launch-steps';
import { formatClaimDate } from '@/lib/minter/display';
import { useDaoDeployment } from '@/lib/use-dao-deployment';
import { useFastTrack } from '@/lib/use-fast-track';
import { useVetoer } from '@/lib/use-vetoer';
import { useAuthSessionStore } from '@/stores/auth-session-store';
import {
  assertPreferencesSaved,
  type LocalLaunch,
  preferenceScopeKey,
  useLocalPreferencesStore
} from '@/stores/local-preferences-store';

import { ReleaseSlug } from './release-slug';

const group = css({ display: 'grid', gap: '3' });
const subTitle = css({ textStyle: 'label', color: 'ink', m: '0' });
const consequences = css({
  m: '0',
  pl: '5',
  display: 'grid',
  gap: '1.5',
  textStyle: 'body',
  color: 'ink',
  '& li::marker': { color: 'ink.muted' }
});
const footer = css({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '3',
  flexWrap: 'wrap'
});
const hint = css({ textStyle: 'caption', color: 'ink.muted', m: '0' });

/**
 * A launch drive is open: settings are frozen and the community launches once enough people claim,
 * with the choices made when the drive opened. Past the deadline it can never launch, only refund.
 */
export function LaunchDriveCard({
  assurance,
  name
}: {
  assurance: NonNullable<LaunchReadiness['assurance']>;
  name: string;
}) {
  const { routeId } = useDaoContext();
  const deadline = Number(assurance.deadline);
  // Re-read when the deadline passes, so the card flips to "ended" (and mounts ReleaseSlug) in place.
  const now = useDeadlineClock(deadline);
  const ended = launchDriveEnded(deadline, now);
  const by = formatClaimDate(deadline);
  const { launch_auction: auction, launch_marketplace: market } = assurance.launch_config;
  return (
    <section className={card} aria-labelledby="launch-title">
      <div>
        <h2 id="launch-title" className={title}>
          {ended ? 'The launch drive ended' : 'Launch drive open'}
        </h2>
        <p className={muted}>
          {ended
            ? `${name} did not reach enough claims by ${by ?? 'its deadline'}, so it can't launch. Everyone who paid can take their payment back on the claims page.`
            : `${name} launches once enough people claim${by ? `, by ${by}` : ''}. Anyone can press launch on the claims page when the goal is met.`}
        </p>
      </div>
      {ended ? null : (
        <div className={group}>
          <h3 className={subTitle}>While the drive runs</h3>
          <ul className={consequences}>
            <li>The tribe belongs to its treasury. Settings, artwork and founder tokens can&apos;t change.</li>
            <li>Payments are held until launch, then go to the treasury.</li>
            <li>
              At launch:{' '}
              {[auction ? 'auctions start' : null, market ? 'the market opens' : null].filter(Boolean).join(' and ') ||
                'nothing starts on its own; a vote can start sales later'}
              .
            </li>
          </ul>
        </div>
      )}
      <div>
        <ButtonLink href={daoRoute(routeId, 'claims')} variant={ended ? 'secondary' : 'primary'}>
          {ended ? 'Go to refunds' : 'See the drive'}
        </ButtonLink>
      </div>
      {ended ? <ReleaseSlug /> : null}
    </section>
  );
}

// The checklist gives way to this card in place, so it fades in rather than appearing with a jump.
const arrive = css({ animation: 'fadeIn 180ms token(easings.out)' });

/**
 * The tribe is live on chain. Shown in place of the checklist until the directory catches up and
 * the setup page hands over to Home, so nothing here asks for a step that no longer applies.
 */
export function LaunchedCard({ name }: { name?: string }) {
  const { routeId } = useDaoContext();
  return (
    <section className={cx(card, arrive)} aria-labelledby="launched-title">
      <div>
        <h2 id="launched-title" className={title}>
          {name || 'Your tribe'} is live
        </h2>
        <p className={muted}>Members can now join, bid, and vote. Its Home may take a minute to show everything.</p>
      </div>
      <ul className={consequences}>
        <li>Your launch admin rights now belong to the tribe’s treasury.</li>
        <li>Changes now go through proposals that members vote on.</li>
      </ul>
      <div>
        <ButtonLink href={daoRoute(routeId)}>
          Go to the tribe
          <ArrowRight aria-hidden="true" />
        </ButtonLink>
      </div>
    </section>
  );
}

/**
 * What starts at launch when the launch admin has not chosen on this device: every sales module the
 * tribe was created with. Modules come from the pending DAO on chain when it has been read, else
 * from the index.
 */
export function launchDefaults(
  config: Pick<DaoNetworkConfig, 'auctionContractId' | 'marketplaceContractId'>,
  readiness: Pick<LaunchReadiness, 'pending'> | undefined
): LocalLaunch {
  const modules = readiness?.pending?.addresses;
  return {
    auction: Boolean(modules ? modules.auction : config.auctionContractId),
    marketplace: Boolean(modules ? modules.marketplace : config.marketplaceContractId)
  };
}

/**
 * Choose what starts, see what launching does, and launch. Launch re-reads readiness right before
 * signing; a saved launch transaction switches the card to its recovery state.
 */
export function LaunchCard({
  daoId,
  config,
  readiness,
  plan,
  refresh
}: {
  daoId: string;
  config: DaoNetworkConfig;
  readiness: LaunchReadiness | undefined;
  plan: LaunchPlan;
  refresh: (fresh?: LaunchReadiness) => Promise<unknown>;
}) {
  const { routeId } = useDaoContext();
  const router = useRouter();
  const session = useAuthSessionStore();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const operation = useRef(false);
  const launches = useLocalPreferencesStore((s) => s.launches);
  const { launchDao } = useDaoDeployment(session.address, config.name);
  const deployment = getDeploymentConfig();
  const key = `${preferenceScopeKey({ network: config.name, deployment: deployment.managerAddress, wallet: session.address || null })}:${daoId}`;
  // Until the launch admin changes a switch, each one follows the tribe's deployed modules: a
  // tribe created with an auction starts it at launch. Read from the chain (the pending DAO's
  // addresses), falling back to the index, so it is the same on every device.
  const defaults = launchDefaults(config, readiness);
  const saved = launches[key];
  const choice: LocalLaunch = saved ?? defaults;
  // Safeguards the confirm names: the fast track the tribe launches with, and a vetoer nomination launch clears.
  const fastTrack = useFastTrack(config).data?.effective ?? null;
  const pendingVetoer = useVetoer(config).data?.pending ?? null;

  useEffect(() => {
    let canceled = false;
    void (async () => {
      await useLocalPreferencesStore.persist.rehydrate();
      if (!canceled) setReady(true);
    })();
    return () => {
      canceled = true;
    };
  }, []);

  const recover = Boolean(choice.hash && !['failed', 'rejected', 'expired'].includes(choice.status ?? ''));
  const confirmed = choice.status === 'confirmed';
  const admin = session.address === config.launchAdmin && session.authStatus === 'authenticated';
  const name = config.tokenName || 'this tribe';
  const slug = readiness?.pending?.slug;

  const change = (patch: Partial<typeof choice>) => {
    try {
      useLocalPreferencesStore.getState().setLaunch(key, { ...choice, ...patch });
      assertPreferencesSaved();
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const launch = async (rebroadcast = false) => {
    if (operation.current || !admin || !ready) return;
    operation.current = true;
    setBusy(true);
    setError('');
    try {
      if (!recover) {
        // Chain state can change between page load and signing; check again right before.
        const fresh = await readLaunchReadiness(daoId, config);
        const issues = launchReadinessIssues(fresh, config.launchAdmin);
        if (issues.length) {
          await refresh(fresh);
          throw new Error(issues.join(' '));
        }
      }
      await launchDao(
        daoId,
        { launch_auction: choice.auction, launch_marketplace: choice.marketplace },
        { rebroadcast }
      );
      await refresh();
      // Launched: the tribe's Home is where members arrive now, so the launch admin goes there too.
      router.replace(daoRoute(routeId));
      router.refresh();
    } catch (e) {
      setError(
        parseContractErrorCode(e) === 7123
          ? 'Another tribe launched first with your link. Pick a new link above, then launch.'
          : e instanceof Error
            ? e.message
            : 'Launch needs attention'
      );
      await refresh();
    } finally {
      setBusy(false);
      operation.current = false;
    }
  };

  if (confirmed) return <LaunchedCard name={config.tokenName} />;

  return (
    <section className={card} aria-labelledby="launch-title">
      <div>
        <h2 id="launch-title" className={title}>
          Launch
        </h2>
        <p className={muted}>When the steps above are done, launch opens {name} to members.</p>
      </div>

      {recover ? (
        <Callout
          variant="info"
          title="Your launch is in progress"
          description="A launch transaction was sent from this browser. Check it before trying again; don't launch twice."
        />
      ) : (
        <>
          <div className={group}>
            <h3 className={subTitle}>What starts at launch</h3>
            {config.auctionContractId ? (
              <Switch
                label="Start auctions"
                description={
                  choice.auction
                    ? 'On: the first token goes up for auction right away.'
                    : 'Off: no auction starts at launch. A vote can start auctions later.'
                }
                checked={choice.auction}
                disabled={!ready || busy || !admin}
                onCheckedChange={(auction) => change({ auction })}
              />
            ) : null}
            {config.marketplaceContractId ? (
              <Switch
                label="Open the market"
                description={
                  choice.marketplace
                    ? 'On: members can list and buy tokens from launch.'
                    : 'Off: the market stays closed at launch. A vote can open it later.'
                }
                checked={choice.marketplace}
                disabled={!ready || busy || !admin}
                onCheckedChange={(marketplace) => change({ marketplace })}
              />
            ) : null}
          </div>

          <div className={group}>
            <h3 className={subTitle}>What launching does</h3>
            <ul className={consequences}>
              <li>Your launch admin rights pass to the tribe’s treasury.</li>
              <li>After this, changes go through proposals that members vote on.</li>
              {config.auctionContractId && choice.auction ? (
                <li>The auction can mint one token per auction for as long as it runs.</li>
              ) : null}
              <li>Other sales (quick-buy pools, claim lists) mint only what a vote allows them.</li>
              {slug ? <li>Your link /dao/{slug} is claimed. Changing it later takes a vote.</li> : null}
            </ul>
          </div>
        </>
      )}

      {!recover && plan.proposalWarning ? (
        <Callout variant="warning" title="No one could propose after launch" description={plan.proposalWarning} />
      ) : null}
      {plan.blockers.map((blocker) => (
        <Callout key={blocker.id} variant="error" title={blocker.title} description={blocker.detail} />
      ))}
      {readiness?.pending ? (
        <Disclosure title="Technical details">
          {readiness.pending.auction_payment_asset ? (
            <Address value={readiness.pending.auction_payment_asset} label="Auction payment asset" />
          ) : null}
          {readiness.pending.marketplace_payment_asset ? (
            <Address value={readiness.pending.marketplace_payment_asset} label="Market payment asset" />
          ) : null}
          {readiness.pending.claims_payment_asset ? (
            <Address value={readiness.pending.claims_payment_asset} label="Claims payment asset" />
          ) : null}
        </Disclosure>
      ) : null}
      {error ? <Callout variant="error" title="Launch needs attention" description={error} role="alert" /> : null}

      <div className={footer}>
        <p className={hint}>
          {!admin
            ? 'Connect the launch admin wallet to launch.'
            : recover
              ? 'Checking reads the saved transaction; it never signs a new one.'
              : plan.launchHint || 'Ready to launch.'}
        </p>
        <div className={css({ display: 'flex', gap: '2', flexWrap: 'wrap' })}>
          {recover && choice.signedTxXdr ? (
            <Button variant="secondary" disabled={busy || !admin || !ready} onClick={() => void launch(true)}>
              Send it again
            </Button>
          ) : null}
          {recover ? (
            <Button loading={busy} disabled={busy || !admin || !ready} onClick={() => void launch()}>
              Check the launch
            </Button>
          ) : (
            <Button
              disabled={busy || !admin || !ready || !plan.canLaunch || Boolean(session.walletNetworkIssue)}
              loading={busy}
              onClick={() => setConfirming(true)}
            >
              <Rocket aria-hidden="true" />
              Launch {config.tokenName || 'tribe'}
            </Button>
          )}
        </div>
      </div>

      <Dialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Launch ${config.tokenName || 'this tribe'}?`}
        description="This can't be undone."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                setConfirming(false);
                void launch();
              }}
            >
              Sign and launch
            </Button>
          </>
        }
      >
        <ul className={consequences}>
          <li>Your launch admin rights pass to the tribe’s treasury.</li>
          <li>After this, changes go through proposals.</li>
          {config.auctionContractId ? (
            <li>
              {choice.auction ? 'The first auction starts right away.' : 'Auctions stay off until a vote starts them.'}
            </li>
          ) : null}
          {config.marketplaceContractId ? (
            <li>{choice.marketplace ? 'The market opens.' : 'The market stays closed until a vote opens it.'}</li>
          ) : null}
          {slug ? <li>/dao/{slug} is claimed. Changing it later takes a vote.</li> : null}
          {fastTrack ? (
            <li>
              The fast track is on: an urgent proposal with {percentOfVotes(fastTrack.thresholdBps)} of all votes For
              can run within{' '}
              {formatDuration(fastTrack.votingDelay + fastTrack.votingPeriod + fastTrack.queueDelay, { style: 'long' })}{' '}
              of being made. Until others join, the founders hold all the votes, so together they can pass urgent
              proposals on their own.
            </li>
          ) : null}
          {pendingVetoer ? (
            <li>
              {pendingVetoer.vetoer.slice(0, 4)}…{pendingVetoer.vetoer.slice(-4)} hasn’t accepted the vetoer role, so
              launch clears the nomination.
            </li>
          ) : null}
        </ul>
      </Dialog>
    </section>
  );
}
