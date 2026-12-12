'use client';

import { RefreshCw, Search } from 'lucide-react';
import { useState } from 'react';
import { css } from 'styled-system/css';

import { PageSection } from '@/components/page-section';
import {
  Avatar,
  Button,
  Chip,
  EmptyState,
  ErrorState,
  Field,
  FieldHelperText,
  FieldLabel,
  Heading,
  IconButton,
  Input,
  ListRow,
  OptionSelect,
  Pagination,
  Skeleton,
  Text
} from '@/components/ui';
import { useDaoContext } from '@/contexts/dao-context';
import { shortAddress } from '@/lib/activity-feed';
import { daoRoute } from '@/lib/dao-routes';
import { useDirectoryMembers } from '@/lib/member-directory/hooks';
import { systemHolderName } from '@/lib/member-directory/system-holders';
import type { DirectoryMember } from '@/lib/member-directory/types';
import { memberAddress } from '@/lib/member-directory/validation';
import { useVoteSource } from '@/lib/vote-source';
import { useAuthSessionStore } from '@/stores/auth-session-store';

const finder = css({
  display: 'grid',
  gap: '2',
  gridTemplateColumns: { base: 'minmax(0, 1fr) auto', md: 'minmax(0, 1fr) auto 200px' },
  alignItems: 'end'
});
const summary = css({ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '3' });
const list = css({ listStyle: 'none', m: '0', p: '0' });
const stats = css({ display: 'flex', alignItems: 'center', gap: '2', flexWrap: 'wrap', justifyContent: 'flex-end' });

function formatCount(value: string) {
  try {
    return new Intl.NumberFormat().format(BigInt(value));
  } catch {
    return value;
  }
}

export default function MembersPage() {
  const { daoId } = useDaoContext();
  return <MemberDirectory key={daoId} daoId={daoId} />;
}

function MemberDirectory({ daoId }: { daoId: string }) {
  const { daoConfig, routeId } = useDaoContext();
  const viewer = useAuthSessionStore((state) => state.address);
  const [page, setPage] = useState(0);
  const [order, setOrder] = useState<'asc' | 'desc'>('desc');
  const [address, setAddress] = useState('');

  const [message, setMessage] = useState('');
  const [lookup, setLookup] = useState('');
  const { data, error, isLoading, isValidating, mutate } = useDirectoryMembers(daoId, page, order);
  // A tribe voting through another source: the directory's token votes and delegation don't apply.
  const custom = useVoteSource(daoConfig).voteSource?.isToken === false;
  const renderMember = (member: DirectoryMember) => {
    const system = systemHolderName(daoConfig, member.address);
    const isViewer = Boolean(viewer && viewer === member.address);
    const delegation = system
      ? 'Held by the tribe, no votes'
      : custom || !member.delegated_to
        ? ''
        : member.delegated_to === member.address
          ? ''
          : `Votes go to ${shortAddress(member.delegated_to)}`;
    return (
      <ListRow
        key={member.address}
        as="li"
        href={daoRoute(routeId, `members/${member.address}`)}
        media={<Avatar address={member.address} yours={isViewer} />}
        title={
          <span title={member.address}>
            {isViewer ? 'You' : system ? `${system} (tribe contract)` : shortAddress(member.address)}
          </span>
        }
        meta={delegation}
        trailing={
          <span className={stats}>
            <Chip tone={isViewer ? 'yours' : 'neutral'}>
              {formatCount(member.owned_token_count)} {member.owned_token_count === '1' ? 'token' : 'tokens'}
            </Chip>
            {custom ? null : (
              <Chip tone="outline">
                {formatCount(member.voting_power)} {member.voting_power === '1' ? 'vote' : 'votes'}
              </Chip>
            )}
          </span>
        }
      />
    );
  };

  return (
    <PageSection
      guide="guides/members/find"
      title="Members"
      daoNote={
        custom
          ? 'Each membership is an NFT. Votes come from another source the tribe chose, such as NQG scores, not one per token.'
          : 'Each membership is an NFT with one vote.'
      }
    >
      <form
        className={finder}
        onSubmit={(event) => {
          event.preventDefault();
          setMessage('');
          try {
            setLookup(memberAddress(address));
          } catch (lookupError) {
            setLookup('');
            setMessage((lookupError as Error).message);
          }
        }}
      >
        <Field>
          <FieldLabel htmlFor="member-lookup">Find someone</FieldLabel>
          <Input
            id="member-lookup"
            value={address}
            onChange={(event) => {
              setAddress(event.target.value);
              setLookup('');
            }}
            placeholder="Stellar address (G… or C…)"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={message ? true : undefined}
          />
        </Field>
        <Button type="submit" variant="secondary">
          <Search aria-hidden="true" />
          Find
        </Button>
        {custom ? null : (
          // The index sorts by token votes, which a tribe voting through another source doesn't use.
          <div className={css({ gridColumn: { base: '1 / -1', md: 'auto' } })}>
            <OptionSelect
              id="member-sort"
              label="Sort by votes"
              value={order}
              options={[
                { value: 'desc', label: 'Votes: highest first' },
                { value: 'asc', label: 'Votes: lowest first' }
              ]}
              onValueChange={(value) => {
                setOrder(value as 'asc' | 'desc');
                setPage(0);
              }}
            />
          </div>
        )}
        {message ? (
          <FieldHelperText tone="error" className={css({ gridColumn: '1 / -1' })}>
            {message}
          </FieldHelperText>
        ) : null}
      </form>
      {lookup ? (
        <ListRow
          href={daoRoute(routeId, `members/${lookup}`)}
          media={<Avatar address={lookup} />}
          title={shortAddress(lookup)}
          meta="Open their profile"
        />
      ) : null}

      {error ? (
        <ErrorState
          title="Members didn't load"
          cause={`${error.message}. Counts appear once it loads.`}
          actions={
            page > 0 ? (
              <Button variant="secondary" onClick={() => setPage(page - 1)}>
                Back a page
              </Button>
            ) : (
              <Button variant="secondary" onClick={() => void mutate()}>
                Try again
              </Button>
            )
          }
        />
      ) : null}

      {isLoading ? (
        <div className={css({ display: 'grid', gap: '2' })} role="status" aria-busy="true">
          <span className="sr-only">Loading members</span>
          {Array.from({ length: 5 }, (_, index) => (
            <Skeleton key={index} className={css({ height: '14' })} />
          ))}
        </div>
      ) : null}

      {data && !error ? (
        <>
          <div className={summary}>
            <IconButton
              label="Refresh members"
              variant="secondary"
              size="sm"
              loading={isValidating}
              onClick={() => void mutate()}
            >
              {isValidating ? null : <RefreshCw aria-hidden="true" />}
            </IconButton>
          </div>
          {data.items.length ? (
            <ul className={list}>{data.items.map(renderMember)}</ul>
          ) : (
            <EmptyState title="No members here">Nobody holds a token or votes on this page yet.</EmptyState>
          )}
          <Pagination
            label="Member pages"
            page={page + 1}
            status={
              data.items.length
                ? `${data.offset + 1}–${data.offset + data.items.length} of ${data.total}`
                : `Page ${page + 1}`
            }
            hasPrevious={page > 0}
            hasNext={data.hasMore}
            onPrevious={() => setPage(page - 1)}
            onNext={() => setPage(page + 1)}
            disabled={isValidating}
          />
          {data.tribeHolders?.length ? (
            <section aria-labelledby="tribe-holders" className={css({ display: 'grid', gap: '2', mt: '4' })}>
              <Heading size="subheading" id="tribe-holders">
                Held by the tribe
              </Heading>
              <Text size="sm" color="ink.muted">
                Tokens in the tribe’s own contracts. They have no votes and aren’t counted as members.
              </Text>
              <ul className={list}>{data.tribeHolders.map(renderMember)}</ul>
            </section>
          ) : null}
        </>
      ) : null}
    </PageSection>
  );
}
