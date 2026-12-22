export interface Buyer {
  address: string;
  checkpoint: number;
  boughtAt: string;
  amount: bigint;        // in minimal units
}

export interface Transfer { from: string; to: string }

export interface RawClusterData {
  buyers: Buyer[];
  /** Buyer to the sender of their first incoming SUI. No entry: unknown. */
  funders: Map<string, string>;
  /**
   * Recipients in the address's last 200 transactions, repeats allowed. No entry: a hub can't be ruled out,
   * so no funding link is made. Empty: a buyer or the creator, never a hub.
   */
  funderRecipients: Map<string, string[]>;
  transfers: Transfer[];
}

export interface CollectedData extends RawClusterData {
  /**
   * An unsupported launchpad: the history is not analysed and the rest is empty. One that opens the pool from
   * its own wallet with an ordinary DEX call can't be told apart.
   */
  launchpad: boolean;
  balances: Map<string, bigint>;
  /** Dropped because of the node limits. Non-zero: group shares may be too low. */
  dropped: {
    /** Over EARLY_BUYERS_MAX per hop: in `transfers` and `balances`, but their own transfers are not searched. */
    recipients: number;
    /** Not checked for being a hub: no funding links, and transfers to them are removed. */
    unchecked: number;
    /** Transactions whose balance changes were not read to the end and could affect the answer. */
    truncated: number;
  };
}
