'use client';

import { css } from 'styled-system/css';

import { PageSection } from '@/components/page-section';
import { Callout, Skeleton } from '@/components/ui';

import { usePlatformData } from './platform-data';
import { PlatformFactory } from './platform-factory';
import { PlatformRegistry } from './platform-registry';
import { PlatformRegistryAdmin } from './platform-registry-admin';
import { PlatformStorage } from './platform-storage';
import { PlatformTribes } from './platform-tribes';

const GUIDE = 'guides/platform/operators';
const READ_ONLY = ' Read only: changes need the platform admin wallet.';

/** The registry read failed, so nothing that depends on it can load. */
export function RegistryError() {
  const { state } = usePlatformData();
  if (!state.error || state.data) return null;
  return (
    <Callout
      variant="error"
      title="The registry didn't load"
      description={state.error instanceof Error ? state.error.message : 'Try again in a moment.'}
    />
  );
}

const pageSkeleton = <Skeleton className={css({ height: '64', borderRadius: 'card' })} />;

export function PlatformStoragePage() {
  const { config, state, storage, admin, networkReady } = usePlatformData();
  return (
    <PageSection
      guide={GUIDE}
      title="Shared storage"
      description={`The code and records every tribe runs on. Tribe Builder renews them for everyone; a tribe's own renewal extends shared code by only a few days.${admin ? '' : READ_ONLY}`}
    >
      <RegistryError />
      {state.data ? (
        <PlatformStorage config={config} storage={storage} admin={admin} networkReady={networkReady} />
      ) : state.error ? null : (
        pageSkeleton
      )}
    </PageSection>
  );
}

export function PlatformTribesPage() {
  const { tribes } = usePlatformData();
  return (
    <PageSection
      guide={GUIDE}
      title="Tribes"
      description="Each tribe renews its own storage from Manage → Renewal, and anyone can pay for it."
    >
      <PlatformTribes tribes={tribes} />
    </PageSection>
  );
}

export function PlatformRegistryPage() {
  const { config, state, admin, networkReady, refreshState } = usePlatformData();
  return (
    <PageSection
      guide={GUIDE}
      title="Registry"
      description={`Every registered version, by module. New tribes are deployed from the versions marked for them; a tribe upgrades only along approved paths, by its own vote.${admin ? '' : READ_ONLY}`}
    >
      <RegistryError />
      {state.data ? (
        admin ? (
          <PlatformRegistryAdmin
            config={config}
            state={state.data}
            admin={admin}
            networkReady={networkReady}
            onChanged={refreshState}
          />
        ) : (
          <PlatformRegistry state={state.data} />
        )
      ) : state.error ? null : (
        pageSkeleton
      )}
    </PageSection>
  );
}

export function PlatformFactoryPage() {
  const { config, state, admin, networkReady, refreshState } = usePlatformData();
  return (
    <PageSection
      guide={GUIDE}
      title="Factory and admin"
      description={`Whether new tribes can be created, how long an upgrade waits, and who runs the registry.${admin ? '' : READ_ONLY}`}
    >
      <RegistryError />
      {state.data ? (
        <PlatformFactory
          config={config}
          state={state.data}
          admin={admin}
          networkReady={networkReady}
          onChanged={refreshState}
        />
      ) : state.error ? null : (
        pageSkeleton
      )}
    </PageSection>
  );
}
