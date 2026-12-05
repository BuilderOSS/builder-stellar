import { activeNetworkName } from '@/lib/active-network';
import { getDeploymentConfig } from '@/lib/deployment-config';
import { scoredNonMembers, syncNqg } from '@/lib/nqg-sync';
import { readHoldersAndScores } from '@/lib/nqg-sync-api';
import { indexedTribes } from '@/lib/platform/indexed';
import { cronAuthFailure, cronJson } from '@/lib/server/cron-auth';
import {
  KeeperKeyError,
  keeperSigner,
  keeperSyncApi,
  readAdapterConfig,
  readVoteSource
} from '@/lib/server/keeper-signer';
import { type KeeperChain, runKeeper, SEND_BY_SECONDS, START_BY_SECONDS } from '@/lib/server/nqg-keeper';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
/** Seconds: within the Vercel Pro limit for a function. `START_BY_SECONDS` and `SEND_BY_SECONDS` sit inside it. */
export const maxDuration = 300;

/**
 * The scheduled NQG keeper (docs/MONITORING.md), called by Vercel Cron every 6 hours: brings each launched
 * NQG tribe of this deployment up to NQG's current round, paid by the keeper's key (`KEEPER_SECRET_KEY`).
 * Every call it makes is permissionless. Answers 500 when any tribe failed, so the run shows as failed.
 */
export async function GET(request: Request) {
  const unauthorised = cronAuthFailure(request);
  if (unauthorised) return unauthorised;
  const secret = process.env.KEEPER_SECRET_KEY?.trim();
  if (!secret) return cronJson({ message: 'The NQG keeper is not set up here (KEEPER_SECRET_KEY is unset).' }, 503);

  const network = activeNetworkName();
  const deployment = getDeploymentConfig();
  // As the CLI keeper: no mainnet until the adapter has been audited.
  if (network === 'public' || deployment.networkPassphrase.startsWith('Public Global Stellar Network')) {
    return cronJson({ message: 'The NQG keeper refuses mainnet until the adapter has been audited.' }, 503);
  }
  const config = { name: deployment.name, rpcUrl: deployment.rpcUrl, passphrase: deployment.networkPassphrase };

  let signer;
  try {
    signer = keeperSigner(secret, config.passphrase);
  } catch (error) {
    const message = error instanceof KeeperKeyError ? error.message : 'KEEPER_SECRET_KEY could not be read.';
    return cronJson({ message }, 503);
  }

  const started = Date.now();
  const sendBy = started + SEND_BY_SECONDS * 1000;
  let tribes;
  try {
    tribes = await indexedTribes();
  } catch (error) {
    console.error('[nqg-keeper] the tribe index is unavailable:', error instanceof Error ? error.message : error);
    return cronJson({ message: 'The tribe index is unavailable right now.' }, 500);
  }

  const chain: KeeperChain = {
    voteSource: (governor) => readVoteSource(config, governor),
    adapterConfig: (adapter) => readAdapterConfig(config, adapter),
    sync: async ({ adapter, token, nqgSource }) => {
      const api = await keeperSyncApi(config, signer, adapter, sendBy);
      // The `sync --no-wait` behaviour: never wait for the activation delay, never restage.
      return syncNqg(api, undefined, {
        restage: false,
        pruneCandidates: async () => {
          const members = await readHoldersAndScores(config, token, nqgSource);
          return members?.published ? scoredNonMembers(members.holders, members.scores) : [];
        }
      });
    }
  };

  const run = await runKeeper({ tribes, chain, startBy: started + START_BY_SECONDS * 1000 });
  console.info(
    `[nqg-keeper] ${run.results.filter((r) => r.outcome === 'synced').length} synced, ${run.failed} failed, ` +
      `${run.results.length} tribe(s) on ${network}, paid by ${signer.publicKey}`
  );
  return cronJson(
    { network, payer: signer.publicKey, failed: run.failed, results: run.results },
    run.failed ? 500 : 200
  );
}
