import { Client as ClaimMinterClient } from '@builder-stellar/claim-minter-bindings';
import { type contract, rpc } from '@stellar/stellar-sdk';

import { throwIfRestoreNeeded } from '@/lib/restore-required';

import { LIST_PAUSED_MESSAGE } from './display';
import { ClaimError } from './identity';

/** `ListsFrozen`: a list other than the launch drive refused a claim while the drive runs. */
export const LISTS_FROZEN = 7834;

/** The DAO's ClaimMinter (crate `minter`, registry kind `claims`), typed by its generated bindings. */
export function claimMinterClient(options: contract.ClientOptions) {
  return new ClaimMinterClient(options);
}

export type ClaimMinter = ReturnType<typeof claimMinterClient>;

/** The contract error code a failed simulation reports, or null when it failed otherwise or passed. */
export function simulatedContractError(tx: Pick<contract.AssembledTransaction<unknown>, 'simulation'>): number | null {
  const simulation = tx.simulation;
  if (!simulation || !rpc.Api.isSimulationError(simulation)) return null;
  const match = String(simulation.error).match(/Error\(Contract, #(\d+)\)/);
  return match ? Number(match[1]) : null;
}

export function assertClaimSimulation(tx: contract.AssembledTransaction<contract.Result<number[]>>) {
  throwIfRestoreNeeded(tx);
  // A ClaimMinter with the drive freeze refuses claims on other lists during a drive; one on older
  // code takes them, so the app learns a list is paused only from this refusal.
  if (simulatedContractError(tx) === LISTS_FROZEN) throw new ClaimError(LIST_PAUSED_MESSAGE, 409);
  if (!tx.simulation || !rpc.Api.isSimulationSuccess(tx.simulation) || rpc.Api.isSimulationRestore(tx.simulation))
    throw new Error('Claim simulation failed or requires archived state restoration. Nothing was signed.');
  void tx.simulationData;
  const result = tx.result;
  if (!result || typeof result.isOk !== 'function' || !result.isOk())
    throw new Error(
      'The ClaimMinter rejected this claim. Check the list, your allocation, prior claims, the price and the mint allowance.'
    );
  result.unwrap();
}
