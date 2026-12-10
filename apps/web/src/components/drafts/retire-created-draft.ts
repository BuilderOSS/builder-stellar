import { vetoIntentOf } from '@/components/create-dao/launch-readiness';
import { getDeploymentConfig } from '@/lib/deployment-config';
import { type LocalDaoDraft, useCreateDaoStore } from '@/stores/create-dao-store';
import { preferenceScopeKey, savedLaunch, useLocalPreferencesStore } from '@/stores/local-preferences-store';

/**
 * A created community no longer needs its creation draft: it exists on the network and lives on
 * its own Setup page. Before the draft goes, carry over what launch reads from it (whether auctions
 * and the market start at launch, and the vetoer chosen for the checklist to name), so removing it
 * never changes the launch defaults or loses the vetoer choice.
 */
export function retireCreatedDraft(draft: LocalDaoDraft) {
  const token = draft.deployment?.addresses?.token;
  if (draft.deployment?.status !== 'confirmed' || !token) return;
  const deployment =
    draft.scope.deployment === 'unassigned' ? getDeploymentConfig().managerAddress : draft.scope.deployment;
  const wallet = draft.scope.wallet ?? draft.deployment.deployer ?? null;
  const key = `${preferenceScopeKey({ network: draft.scope.network, deployment, wallet })}:${token}`;
  // Read what is saved, not the store in memory: the store loads only on a launch page, and a signed
  // launch's receipt must never be replaced by these defaults.
  const saved = savedLaunch(key);
  const vetoer = vetoIntentOf([draft], token) ?? undefined;
  if (!saved || (vetoer && !saved.vetoer && !saved.hash)) {
    try {
      useLocalPreferencesStore.getState().setLaunch(
        key,
        saved
          ? { ...saved, vetoer }
          : {
              auction: draft.configuration.auction.enabled,
              marketplace: draft.configuration.marketplace.enabled,
              ...(vetoer ? { vetoer } : {})
            }
      );
    } catch {
      // Storage refused the write: keep the draft, so the launch defaults aren't lost. This runs from
      // an effect, where an error would replace the page.
      return;
    }
  }
  useCreateDaoStore.getState().deleteDraft(draft.id);
}
