import type { CheckId, Status } from '../../src/contracts/common';
import type { VerdictInput } from '../../src/contracts/verdict';

const IDS: CheckId[] = ['mint', 'freeze', 'upgrade', 'sellable', 'clusters', 'entry'];

/** Everything is checked and clean; statuses changes single checks, null removes a check. */
export function input(over: Partial<VerdictInput> = {}, statuses: Partial<Record<CheckId, Status | null>> = {}): VerdictInput {
  const ids = [...new Set([...IDS, ...(Object.keys(statuses) as CheckId[])])];
  return {
    checks: ids.flatMap((id) => {
      const status = statuses[id] === undefined ? 'ok' : statuses[id];
      return status ? [{ id, status, title: id, detail: '', source: 'test' }] : [];
    }),
    entryUsd: 1000,
    returnedUsd: 990,
    clusterQueueUsd: null,
    clustersSupplyPct: null,
    ...over,
  };
}
