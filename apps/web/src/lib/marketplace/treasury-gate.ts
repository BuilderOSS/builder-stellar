/**
 * The Treasury buying a resale behind a sale gate (docs/designs/private-sales.md). The proof is
 * found when the purchase is prepared and fixed in the proposal, so a Treasury the gate refuses
 * is stopped here, with what to do, rather than failing when the proposal runs.
 */
import { gateRefusal, type SaleGateView } from '@/lib/sale-gates/gate';

export type TreasuryResaleAdmission = {
  gate: SaleGateView;
  admitted: boolean;
  proof: string[];
  reason: string | null;
};

/** The Treasury's proof for `buy`, or an error that says why the purchase can't be proposed. */
export function treasuryBuyProof(admission: TreasuryResaleAdmission): string[] {
  if (admission.admitted) return admission.proof;
  // Any other reason means the list itself could not be loaded or checked.
  if (admission.reason && admission.reason !== gateRefusal(admission.gate.kind, 'resale'))
    throw new Error(admission.reason);
  if (admission.gate.kind === 'allowlist')
    throw new Error(
      "Resales are open to invited wallets, and the Treasury is not on the list. Publish a list that includes the Treasury's address by vote first, then propose the purchase."
    );
  if (admission.gate.kind === 'holders')
    throw new Error(
      'Resales are open to members only, and the Treasury holds no membership. Change who can buy resales by vote first, then propose the purchase.'
    );
  throw new Error(admission.reason ?? 'The Treasury cannot buy this resale.');
}
