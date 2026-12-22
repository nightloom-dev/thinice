import type { Check, Stamp } from "./common";

export interface TokenInfo { coinType: string; name: string; symbol: string;
                      decimals: number | null;     // null: metadata could not be read
                      iconUrl: string | null; supply: string | null }
export interface RightsReport {
  token: TokenInfo;
  checks: [mint: Check, freeze: Check, upgrade: Check];
  creator: string | null;      // sender of the publish transaction
  notes: string[];
  stamp: Stamp;
}
