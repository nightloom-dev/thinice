import { HOUR_MS } from '../../lib/thresholds';
import type { ApiError, PaperPosition, Position, Stamp, WalletHand, WalletLine, WalletPart, WalletReport } from '../../src/contracts';
import { load, walletUrl } from '../load';

/** What has come of the report so far. After `report` or `error` nothing more comes. */
export interface Answer {
  report?: WalletReport;
  error?: ApiError['error'];
  coins?: PaperPosition[];
  unpriced?: WalletReport['unpriced'];
  positions?: Position[];
  hand?: WalletHand;
}
const added = (sofar: Answer, part: WalletPart): Answer =>
  ('position' in part ? { ...sofar, positions: [...(sofar.positions ?? []), part.position] } : { ...sofar, ...part });

/** What comes back. The server may answer a failure with an older report: that one is better only when it has more coins. */
export const handOf = ({ report, hand }: Answer): WalletHand | undefined => (hand && !(report && report.positions.length > hand.positions.length) ? hand : report);

/** A line of JSON for each part, the last one is the answer. From the server's cache it comes in one piece. */
async function lastLine(response: Response, onPart: (part: WalletPart) => void): Promise<WalletReport | ApiError> {
  if (!response.headers.get('content-type')?.includes('ndjson')) return response.json() as Promise<WalletReport | ApiError>;
  const [reader, decoder] = [response.body!.getReader(), new TextDecoder()];
  for (let rest = ''; ;) {
    const { value, done } = await reader.read();
    if (done) throw new Error('The answer has no end');
    const lines = (rest + decoder.decode(value, { stream: true })).split('\n');
    rest = lines.pop()!;
    for (const text of lines) {
      const line = JSON.parse(text) as WalletLine;
      if ('report' in line) return line.report;
      if ('error' in line) return line;
      onPart(line);
    }
  }
}

/** put: the answer changes with every part that comes. */
export async function loadWallet(address: string, put: (next: (sofar: Answer) => Answer) => void, request: typeof fetch = fetch): Promise<void> {
  const { data, error } = await load<WalletReport | ApiError>(walletUrl(address), undefined, request,
    (response) => lastLine(response, (part) => put((sofar) => added(sofar, part))));
  put((sofar) => ({ ...sofar, ...(!data ? { error } : 'error' in data ? { error: data.error } : { report: data }) }));
}

export function within(stamp: Stamp | undefined, days: number) {
  const since = stamp ? Date.parse(stamp.at) - days * 24 * HOUR_MS : 0;
  return ({ at }: { at: string }) => Date.parse(at) >= since;
}
