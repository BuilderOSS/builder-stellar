'use client';

import type { Route } from 'next';
import { css } from 'styled-system/css';

import { Button, ButtonLink, Crest, Spinner } from '@/components/ui';

import { useWalletSession } from './wallet-session';

const root = css({
  display: 'grid',
  justifyItems: 'start',
  gap: '4',
  maxW: '36rem',
  py: { base: '8', md: '12' }
});
const title = css({ textStyle: 'title', color: 'ink', m: '0' });
const body = css({ textStyle: 'body', color: 'ink.muted', m: '0' });
const quiet = css({ textStyle: 'caption', color: 'ink.faint', m: '0' });
const actions = css({ display: 'flex', flexWrap: 'wrap', gap: '3' });
const checking = css({ display: 'grid', placeItems: 'center', minH: '40vh' });

/** A short wait while sign-in or membership loads, so members never see the landing page flash. */
export function MembersOnlyChecking() {
  return (
    <div className={checking}>
      <Spinner label="Checking your membership" />
    </div>
  );
}

/**
 * What a visitor without a membership sees on a members-only site: the tribe's name, how to join,
 * and how to sign in. Claims stay open, so an invitation link still works.
 */
export function MembersOnlyLanding({
  name,
  image,
  seed,
  claims
}: {
  name: string;
  image?: string | null;
  seed: string;
  /** The claims page, when the tribe takes claims and the site shows them. */
  claims: { href: string; label: string } | null;
}) {
  const wallet = useWalletSession();
  return (
    <section className={root} aria-labelledby="members-only-title">
      <Crest name={name} seed={seed} src={image} size="lg" />
      <h1 id="members-only-title" className={title}>
        {name} is for members
      </h1>
      <p className={body}>
        Members use this site to read and vote on proposals and to follow the treasury. To join, ask a member for an
        invitation. An invitation is a link to the {claims ? claims.label.toLowerCase() : 'claims'} page, where you
        claim your membership with your wallet.
      </p>
      {wallet.isAuthenticated ? (
        <p className={body}>The connected wallet doesn&apos;t hold a membership of {name}.</p>
      ) : (
        <p className={body}>Already a member? Connect the wallet that holds your membership.</p>
      )}
      <div className={actions}>
        {wallet.isAuthenticated ? null : (
          <Button loading={wallet.isAuthBusy} onClick={() => void wallet.connect()}>
            Connect wallet
          </Button>
        )}
        {claims ? (
          <ButtonLink href={claims.href as Route} variant={wallet.isAuthenticated ? 'primary' : 'secondary'}>
            {wallet.isAuthenticated ? 'Claim a membership' : 'I have an invitation'}
          </ButtonLink>
        ) : null}
      </div>
      <p className={quiet}>
        This site shows its pages to members only. The tribe&apos;s proposals, votes, and treasury are still recorded on
        Stellar, where anyone can read them.
      </p>
    </section>
  );
}
