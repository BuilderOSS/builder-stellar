import { Client as TreasuryClient } from '@builder-stellar/treasury-bindings';
import { rpc, scValToNative, StrKey, type xdr } from '@stellar/stellar-sdk';
import useSWR from 'swr';

import { getContractErrorMessage, parseContractErrorCode } from '@/lib/contract-errors';
import type { DaoNetworkConfig } from '@/lib/dao-config';

/**
 * Before anyone signs Execute: run the proposal's actions in a simulation (Treasury.execute, the
 * call Execute sends) and, if one would fail on chain, say which and why. Execute is one
 * transaction, so a failing action fails it all and costs the member a network fee.
 */

export type ExecutionCheck =
  | { ok: true }
  | {
      ok: false;
      /** The failing action's position in the proposal (0-based), when the simulation shows it. */
      actionIndex: number | null;
      /** Why, in plain words; undefined when the error isn't one the app knows. */
      reason?: string;
      code: number | null;
    };

type Call = { target: string; fn: string };

/** A `fn_call` diagnostic event: `[fn_call, contract id bytes, function symbol]`. */
function callOf(event: xdr.DiagnosticEvent): Call | null {
  try {
    const body = event.event.body;
    if (body.type !== 'v0') return null;
    const [kind, id, fn] = body.v0.topics;
    if (!kind || !id || !fn || kind.type !== 'scvSymbol' || String(scValToNative(kind)) !== 'fn_call') return null;
    if (id.type !== 'scvBytes') return null;
    return {
      target: StrKey.encodeContract(Buffer.from(scValToNative(id) as Uint8Array)),
      fn: String(scValToNative(fn))
    };
  } catch {
    return null;
  }
}

/**
 * Which action was running when the simulation failed: the Treasury calls the actions in order, so
 * the calls are matched to the actions in turn and the last one reached is the one that failed.
 * Calls an action makes inside other contracts don't advance the match unless they are exactly the
 * next action's call, which an action never needs to make.
 */
export function failingAction(events: xdr.DiagnosticEvent[], targets: string[], functions: string[]): number | null {
  let next = 0;
  let reached: number | null = null;
  for (const event of events) {
    const call = callOf(event);
    if (!call || next >= targets.length) continue;
    if (call.target === targets[next] && call.fn === functions[next]) {
      reached = next;
      next += 1;
    }
  }
  return reached;
}

/** The check's answer from a simulation's error text and diagnostic events. */
export function readExecutionFailure(
  error: string,
  events: xdr.DiagnosticEvent[],
  targets: string[],
  functions: string[]
): ExecutionCheck {
  const code = parseContractErrorCode(error);
  return {
    ok: false,
    code,
    actionIndex: failingAction(events, targets, functions),
    reason: code === null ? undefined : getContractErrorMessage(undefined, code)
  };
}

export type ExecutionInput = {
  proposalId: string;
  /** keccak256 of the description, as Execute sends it. */
  descriptionHash: Buffer;
  targets: string[];
  functions: string[];
  /** The encoded args, as Execute sends them. */
  args: Parameters<TreasuryClient['execute']>[0]['args'];
};

export async function checkExecution(config: DaoNetworkConfig, input: ExecutionInput): Promise<ExecutionCheck> {
  const treasury = new TreasuryClient({
    contractId: config.treasuryContractId,
    rpcUrl: config.rpcUrl,
    networkPassphrase: config.passphrase,
    allowHttp: config.rpcUrl.startsWith('http://')
  });
  const assembled = await treasury.execute({
    targets: input.targets,
    functions: input.functions,
    args: input.args,
    description_hash: input.descriptionHash
  });
  const simulation = assembled.simulation;
  if (simulation && rpc.Api.isSimulationError(simulation))
    return readExecutionFailure(simulation.error, simulation.events ?? [], input.targets, input.functions);
  return { ok: true };
}

/**
 * The check for a proposal that can be executed now (`ready`). A simulation that can't run at all
 * (the network is down) gives no answer rather than a warning.
 */
export function useExecutionCheck(config: DaoNetworkConfig, input: ExecutionInput | null, ready: boolean) {
  const key =
    ready && input && config.treasuryContractId
      ? (['execution-check', config.treasuryContractId, input.proposalId] as const)
      : null;
  return useSWR(key, () => checkExecution(config, input!), {
    revalidateOnFocus: false,
    shouldRetryOnError: false
  });
}
