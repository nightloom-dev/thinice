// Transactions of the recorded simulations: tests/fixtures/sui/simulate-*.json were recorded from them.
import { Transaction } from "@mysten/sui/transactions";

const SENDER = `0x${"1".repeat(64)}`;
/** An empty address and an address that held SUI at recording time. */
const EMPTY = `0x${"3".repeat(64)}`;
const FUNDED = "0x34729f8dd6d4e9bf5243b327c6462552a2d092808c537b9bbae7ee1a0e080a39";
const SUI = "0x2::sui::SUI";
/** A real coin that belonged to another address at recording time. */
const FOREIGN_COIN = "0x0000000020119106c5b3975355506a23a10162c37ffc21060b4674a15ee2bc08";

const build = (commands: (tx: Transaction) => void) => () => {
  const tx = new Transaction();
  commands(tx);
  return tx;
};

export const scenarios = {
  success: {
    sender: SENDER,
    checksEnabled: false,
    tx: build((tx) => {
      const [coin] = tx.splitCoins(tx.gas, [1000]);
      tx.moveCall({ target: "0x2::coin::value", typeArguments: [SUI], arguments: [coin!] });
      tx.moveCall({ target: "0x2::clock::timestamp_ms", arguments: [tx.object("0x6")] });
      tx.transferObjects([coin!], SENDER);
    }),
  },
  abort: {
    sender: SENDER,
    checksEnabled: false,
    tx: build((tx) => {
      const [coin] = tx.splitCoins(tx.gas, [1000]);
      tx.moveCall({ target: "0x2::coin::destroy_zero", typeArguments: [SUI], arguments: [coin!] });
    }),
  },
  "foreign-coin": {
    sender: FUNDED,
    checksEnabled: true,
    tx: build((tx) => {
      tx.moveCall({ target: "0x2::coin::value", typeArguments: [SUI], arguments: [tx.object(FOREIGN_COIN)] });
    }),
  },
  "no-gas": {
    sender: EMPTY,
    checksEnabled: true,
    tx: build((tx) => {
      tx.moveCall({ target: "0x2::clock::timestamp_ms", arguments: [tx.object("0x6")] });
    }),
  },
  gas: {
    sender: FUNDED,
    checksEnabled: true,
    tx: build((tx) => {
      tx.moveCall({ target: "0x2::clock::timestamp_ms", arguments: [tx.object("0x6")] });
    }),
  },
  "missing-object": {
    sender: SENDER,
    checksEnabled: false,
    tx: build((tx) => {
      tx.transferObjects([tx.object(`0x${"2".repeat(64)}`)], SENDER);
    }),
  },
};
