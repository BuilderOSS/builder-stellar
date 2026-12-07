import { Ban, CircleCheck, CircleDot, Clock, Hourglass, ShieldX, XCircle } from 'lucide-react';

import { Chip } from '@/components/ui';
import { proposalStateDisplay, proposalStateTone } from '@/lib/proposal-state';

const ICONS: Record<string, typeof Clock> = {
  Pending: Clock,
  Active: CircleDot,
  Succeeded: CircleCheck,
  Queued: Hourglass,
  Executed: CircleCheck,
  Defeated: XCircle,
  Canceled: Ban,
  Vetoed: ShieldX,
  Expired: Clock
};

/** Proposal state as a labelled chip: word, icon and tone together. */
export function ProposalStateBadge({ label }: { label: string }) {
  const Icon = ICONS[label] ?? CircleDot;
  return (
    <Chip tone={proposalStateTone(label)}>
      <Icon aria-hidden="true" />
      {proposalStateDisplay(label)}
    </Chip>
  );
}
