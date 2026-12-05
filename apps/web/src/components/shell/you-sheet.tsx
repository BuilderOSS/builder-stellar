'use client';

import { Flag, Inbox, LogOut, ServerCog, Settings, Wallet } from 'lucide-react';
import type { Route } from 'next';
import NextLink from 'next/link';
import { useEffect, useState } from 'react';
import { css } from 'styled-system/css';

import { DraftRow } from '@/components/drafts/draft-row';
import { useAllDrafts } from '@/components/drafts/use-all-drafts';
import {
  Address,
  Avatar,
  Button,
  Chip,
  Field,
  FieldHelperText,
  FieldLabel,
  ListRow,
  Select,
  Sheet,
  Skeleton,
  Text
} from '@/components/ui';
import { ThemeSegments } from '@/components/ui/theme-switch';
import { setThemePreference, useThemePreference } from '@/components/warm-ink-theme';
import { useOptionalDaoContext } from '@/contexts/dao-context';
import { useSite } from '@/contexts/site-context';
import { useCloseOnNavigate } from '@/hooks/use-close-on-navigate';
import { useDaoMembership } from '@/hooks/use-dao-membership';
import type { DaoNetworkConfig } from '@/lib/dao-config';
import { canSellOnMarket } from '@/lib/dao-nav';
import { daoRoute } from '@/lib/dao-routes';
import { useFeedbackAccess, useInboxSummary } from '@/lib/feedback/client';
import { sellHref } from '@/lib/marketplace/sell';
import { chooseName, useAddressName, useChosenNames } from '@/lib/names/use-name-lookup';
import { useIsPlatformAdmin } from '@/lib/platform/registry';
import { DISCORD_URL, docsHref, siteHref, siteUrl } from '@/lib/site';
import { formatVotes } from '@/lib/vote-source';
import { hasSeenWalletIntro } from '@/lib/wallet-intro';
import { syncFlagTab, useFlagTabStore } from '@/stores/flag-tab-store';

import { BuilderDaoCredit } from './brand-mark';
import { formatXlmBalance, useWalletSession } from './wallet-session';

const block = css({ display: 'grid', gap: '3', py: '4', borderBottomWidth: '1px', borderColor: 'rule' });
const identity = css({ display: 'flex', alignItems: 'center', gap: '3' });
const stat = css({ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '3' });
const nameLine = css({
  textStyle: 'body',
  fontWeight: '600',
  m: '0',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap'
});
const statLabel = css({ textStyle: 'caption', color: 'ink.muted' });
const statValue = css({ textStyle: 'body', fontWeight: '600', fontVariantNumeric: 'tabular-nums' });
const heading = css({ textStyle: 'label', color: 'ink.muted', m: '0' });
const allLink = css({
  textStyle: 'caption',
  fontWeight: '600',
  color: 'signal',
  textDecoration: 'none',
  _hover: { textDecoration: 'underline' }
});
const dot = css({
  width: '2',
  height: '2',
  borderRadius: 'full',
  bg: 'success',
  '&[data-issue]': { bg: 'warning' }
});
const networkRow = css({ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '3' });
const networkStatus = css({
  display: 'flex',
  alignItems: 'center',
  gap: '2',
  textStyle: 'caption',
  color: 'ink.muted'
});
// One line where it fits; wraps on narrow screens, each separator travelling with the link after it.
// Link buttons line up with the text above them.
const flushLink = css({ px: '0' });
// A quiet pointer, never a prompt: no icon, no dismiss, nothing that asks for attention.
/** The guide's "Get a name for your own account": both name services, what each name works as, and the cost. */
const GET_A_NAME_HREF = `${docsHref('concepts/wallets-and-stellar')}#get-a-name-for-your-own-account`;
const nameHint = css({
  textStyle: 'micro',
  fontWeight: '400',
  color: 'ink.muted',
  m: '0',
  '& a': { color: 'inherit', textDecoration: 'underline', textUnderlineOffset: '2px', _hover: { color: 'ink' } }
});
const footerLinks = css({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  rowGap: '1',
  textStyle: 'caption',
  color: 'ink.muted',
  '& a': { color: 'inherit', textDecoration: 'none', _hover: { color: 'ink' } },
  '& > * + *::before': { content: '"·"', px: '2', color: 'ink.faint' }
});

const DRAFTS_SHOWN = 3;

/** Your latest drafts, each with a discard, and a way to see them all. */
function YouDrafts() {
  const { items: allItems, hydrated, discard } = useAllDrafts();
  // On a tribe's own site only that tribe's proposal drafts lead anywhere: the drafts page, new
  // tribes and other tribes are not part of the site.
  const site = useSite();
  const items = site ? allItems.filter((item) => item.kind === 'proposal' && item.id === site.daoId) : allItems;
  return (
    <section className={block} aria-labelledby="you-drafts-title">
      <div className={css({ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '3' })}>
        <h3 id="you-drafts-title" className={heading}>
          Drafts
        </h3>
        {items.length && !site ? (
          <NextLink href={'/drafts' as Route} className={allLink}>
            {items.length > DRAFTS_SHOWN ? `All ${items.length}` : 'All drafts'}
          </NextLink>
        ) : null}
      </div>
      {!hydrated ? (
        <Skeleton className={css({ height: '10' })} />
      ) : items.length ? (
        <div>
          {items.slice(0, DRAFTS_SHOWN).map((item) => (
            <DraftRow key={`${item.kind}:${item.id}`} item={item} onDiscard={discard} />
          ))}
        </div>
      ) : (
        <p className={statLabel}>
          {site
            ? 'No drafts. Write a proposal and it saves here as you go.'
            : 'No drafts. Build a tribe or write a proposal and it saves here as you go.'}
        </p>
      )}
    </section>
  );
}

function MembershipBlock({ config, daoId }: { config: DaoNetworkConfig; daoId: string }) {
  const routeId = useOptionalDaoContext()?.routeId ?? daoId;
  const { member, isMember, isLoading, isLaunchAdmin, tokenCount, votingPower, voteDecimals, customVoteSource } =
    useDaoMembership(config);

  return (
    <section className={block} aria-label={`Your membership in ${config.tokenName}`}>
      <div className={stat}>
        <h3 className={heading}>{config.tokenName}</h3>
        {isMember ? <Chip tone="yours">Member</Chip> : isLaunchAdmin ? <Chip tone="yours">Launch admin</Chip> : null}
      </div>
      {isLoading ? (
        <Skeleton className={css({ height: '10' })} />
      ) : isMember && member ? (
        <>
          <div className={stat}>
            <span className={statLabel}>Tokens</span>
            <span className={statValue}>{tokenCount.toString()}</span>
          </div>
          <div className={stat}>
            <span className={statLabel}>Voting power</span>
            <span className={statValue}>{formatVotes(votingPower, voteDecimals)}</span>
          </div>
          {customVoteSource ? null : (
            <div className={stat}>
              <span className={statLabel}>Votes go to</span>
              <span className={statValue}>
                {!member.delegated_to || member.delegated_to === member.address ? 'You' : 'A delegate'}
              </span>
            </div>
          )}
          <NextLink
            href={daoRoute(routeId, `members/${member.address}`)}
            className={css({ textStyle: 'label', color: 'signal' })}
          >
            {customVoteSource ? 'View your tokens' : 'View your tokens and delegation'}
          </NextLink>
          {canSellOnMarket(config) ? (
            <NextLink href={sellHref(routeId)} className={css({ textStyle: 'label', color: 'signal' })}>
              Sell a token
            </NextLink>
          ) : null}
        </>
      ) : (
        <Text size="sm">You don&apos;t hold a token here yet. Win an auction or buy one on the market to vote.</Text>
      )}
    </section>
  );
}

/**
 * Everything about "you": wallet, membership in the current community,
 * places (Home, drafts), appearance and sign-out.
 */
/**
 * Flag it, for testers and the platform admin: the tab can be hidden from its own card and comes
 * back only from here, so a hidden tab is never lost; the admin also gets the inbox. Both follow
 * the server's answer (/api/feedback/me), so they show only where Flag it is set up.
 */
/**
 * Where the Flag it inbox is. It is a platform page, and a tribe's own site has no platform pages:
 * on a site served by the platform's deployment it opens on the platform's host (where the admin
 * signs in again, because sign-in is per host); a deployment serving only one site has no inbox.
 */
function useInboxHref(): string | null {
  const site = useSite();
  if (!site) return '/platform/feedback';
  const platform = siteUrl();
  if (typeof window === 'undefined' || window.location.host === platform.host) return null;
  return siteHref('/platform/feedback');
}

function FlagItSection({ address }: { address: string }) {
  const access = useFeedbackAccess(address);
  const inboxHref = useInboxHref();
  const inbox = useInboxSummary(access.admin);
  const hidden = useFlagTabStore((s) => s.hidden);
  const show = useFlagTabStore((s) => s.show);
  const hide = useFlagTabStore((s) => s.hide);
  useEffect(() => syncFlagTab(), []);
  if (!access.tester) return null;
  return (
    <section className={block} aria-label="Flag it">
      {access.admin && inboxHref ? (
        <ListRow
          href={inboxHref as Route}
          media={<Inbox aria-hidden="true" />}
          title="Flag it inbox"
          meta={inboxHref.startsWith('/') ? 'What testers flagged on this site' : `Opens on ${siteUrl().host}`}
          trailing={inbox?.counts.new ? <Chip tone="live">{inbox.counts.new} new</Chip> : null}
        />
      ) : null}
      <ListRow
        media={<Flag aria-hidden="true" />}
        title="Flag it tab"
        meta={hidden ? 'Hidden on this device' : 'On every page, to report what you find'}
        trailing={
          <Button variant="secondary" size="sm" onClick={hidden ? show : hide}>
            {hidden ? 'Show' : 'Hide'}
          </Button>
        }
      />
    </section>
  );
}

/**
 * Which of your .xlm names shows in place of your address, for an account that owns several. Only
 * names you own and that point to this account are offered. Hidden when choosing isn't set up on
 * this site or the names can't be read.
 */
function NamePicker({ address }: { address: string }) {
  const owned = useChosenNames(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  if (!owned || owned.names.length < 2) return null;

  return (
    <Field>
      <FieldLabel htmlFor="you-name-shown">Name shown</FieldLabel>
      <Select
        id="you-name-shown"
        value={String(owned.shown ?? owned.names[0].tokenId)}
        disabled={saving}
        aria-describedby="you-name-shown-help"
        onChange={async (event) => {
          setSaving(true);
          setError('');
          try {
            await chooseName(address, Number(event.target.value));
          } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Your choice could not be saved right now.');
          } finally {
            setSaving(false);
          }
        }}
      >
        {owned.names.map((option) => (
          <option key={option.tokenId} value={option.tokenId}>
            {option.name}
          </option>
        ))}
      </Select>
      {error ? (
        <FieldHelperText id="you-name-shown-help" tone="error">
          {error}
        </FieldHelperText>
      ) : (
        <FieldHelperText id="you-name-shown-help">Shown in place of your address on every device.</FieldHelperText>
      )}
    </Field>
  );
}

export function YouSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  useCloseOnNavigate(() => onOpenChange(false));
  const wallet = useWalletSession();
  const openIntro = () => {
    onOpenChange(false);
    wallet.openWalletIntro();
  };
  const dao = useOptionalDaoContext();
  // On a tribe's own site, the platform's guides, community and admin pages are not part of it.
  const site = useSite();
  const preference = useThemePreference();
  // Only the live Manager admin sees the link; the page itself is readable by anyone.
  const isPlatformAdmin = useIsPlatformAdmin(wallet.isAuthenticated ? wallet.address : null);
  // The name shows above the address. The "Get a .xlm name" hint waits for a clear "no name", so it
  // never flashes in and stays away when the lookup fails.
  const addressName = useAddressName(wallet.isAuthenticated ? wallet.address : null);

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="You"
      hideTitle
      footerLayout="stack"
      footer={
        <>
          <ThemeSegments id="you-appearance" preference={preference} onChange={setThemePreference} />
          <nav className={footerLinks} aria-label={site ? 'Legal' : 'Guides, legal, and community'}>
            {site ? null : (
              <span>
                <a href={docsHref()} target="_blank" rel="noopener noreferrer">
                  Guides
                </a>
              </span>
            )}
            <span>
              <NextLink href={'/privacy' as Route}>Privacy</NextLink>
            </span>
            <span>
              <NextLink href={'/terms' as Route}>Terms</NextLink>
            </span>
            <span>
              <NextLink href={'/disclaimer' as Route}>Disclaimer</NextLink>
            </span>
            {site ? null : (
              <span>
                <a href={DISCORD_URL} target="_blank" rel="noopener noreferrer">
                  Discord
                </a>
              </span>
            )}
            <span>
              <BuilderDaoCredit />
            </span>
          </nav>
        </>
      }
    >
      {wallet.isAuthenticated ? (
        <section className={block} aria-label="Wallet">
          <div className={identity}>
            <Avatar address={wallet.address} size="lg" />
            <div className={css({ minW: '0', flex: '1' })}>
              {addressName.name ? <p className={nameLine}>{addressName.name}</p> : null}
              <Address value={wallet.address} copyLabel="Copy address" />
            </div>
          </div>
          {addressName.name ? <NamePicker address={wallet.address} /> : null}
          <div className={stat}>
            <span className={statLabel}>Balance</span>
            <span className={statValue}>
              {wallet.balanceLoading ? (
                <Skeleton className={css({ width: '20', height: '4' })} />
              ) : (
                formatXlmBalance(wallet.balance)
              )}
            </span>
          </div>
          <div className={networkRow}>
            <span className={networkStatus}>
              <span className={dot} data-issue={wallet.networkIssue ? '' : undefined} aria-hidden="true" />
              {wallet.networkIssue || `Connected on ${wallet.network.label}`}
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                await wallet.disconnect();
                onOpenChange(false);
              }}
            >
              <LogOut aria-hidden="true" />
              Disconnect
            </Button>
          </div>
          <div>
            <Button variant="link" size="sm" className={flushLink} onClick={openIntro}>
              How wallets work
            </Button>
          </div>
          {/* Only for an address with no .xlm name of its own; never on white-label sites, which carry
              no third-party pointers (as with Guides and Discord). */}
          {site || !addressName.known || addressName.name ? null : (
            <p className={nameHint}>
              <a href={GET_A_NAME_HREF} target="_blank" rel="noopener noreferrer">
                Get a .xlm name for this address
              </a>
            </p>
          )}
        </section>
      ) : (
        <section className={block} aria-label="Wallet">
          <p className={css({ textStyle: 'heading', m: '0' })}>Connect a wallet</p>
          <Text>
            Your wallet is how you vote, bid and hold membership. {site ? site.name : 'Tribe Builder'} never holds your
            funds and can&apos;t move them without your signature.
          </Text>
          <Button
            onClick={() => {
              // The first Connect opens the wallet intro; it shouldn't stack on this sheet.
              if (!hasSeenWalletIntro()) onOpenChange(false);
              void wallet.connect();
            }}
            loading={wallet.isAuthBusy}
            block
          >
            <Wallet aria-hidden="true" />
            {wallet.isAuthBusy ? 'Check your wallet' : 'Connect wallet'}
          </Button>
          <div className={networkStatus}>
            <span className={dot} aria-hidden="true" />
            {site ? site.name : 'Tribe Builder'} is on {wallet.network.label}
          </div>
          <div>
            <Button variant="link" size="sm" className={flushLink} onClick={openIntro}>
              How wallets work
            </Button>
          </div>
        </section>
      )}

      {dao ? <MembershipBlock config={dao.daoConfig} daoId={dao.daoId} /> : null}

      {dao ? (
        <section className={block} aria-label="Places">
          <ListRow
            href={daoRoute(dao.routeId, 'admin')}
            media={<Settings aria-hidden="true" />}
            title="Manage"
            meta="Settings, roles and setup"
          />
        </section>
      ) : null}

      {isPlatformAdmin && !site ? (
        <section className={block} aria-label="Platform">
          <ListRow
            href={'/platform' as Route}
            media={<ServerCog aria-hidden="true" />}
            title="Platform"
            meta="Shared storage, the registry and every tribe's renewal"
          />
        </section>
      ) : null}

      {wallet.isAuthenticated ? <FlagItSection address={wallet.address} /> : null}

      <YouDrafts />
    </Sheet>
  );
}
