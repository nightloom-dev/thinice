// Права создателя: допечатка, заморозка, обновление (SPEC §5.1, contracts/rights.md).
// Всё, что не удалось проверить, — unknown, никогда не ok (SPEC §1.5).
import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";
import type { Check, Status } from "../src/contracts/common.ts";
import { USDC } from "../src/contracts/network.ts";
import type { RightsReport } from "../src/contracts/rights.ts";
import type { SuiReader } from "../src/contracts/sui.ts";
import { SUPPLY_SEARCH_OBJECTS, SUPPLY_SEARCH_PATHS } from "./thresholds.ts";

const SOURCE = "Sui GraphQL";

/** Регулируемые монеты, которым заморозка положена эмитентом (A-24). У каждой строки — источник. */
const KNOWN_REGULATED = [
  // USDC, Circle: https://developers.circle.com/stablecoins/usdc-contract-addresses
  USDC.type,
  // USDY, Ondo: https://docs.ondo.finance/addresses
  "0x960b531667636f39e85867775f52f6b1f220a058c4de786905bdf761e06a56bb::usdy::USDY",
  // FDUSD, First Digital: https://firstdigitallabs.com/news-and-insights/native-fdusd-now-live-on-sui
  "0xf16e6b723f242ec745dfd7634ad072c42d5c1d9ac9d62a39c381303eaa57693a::fdusd::FDUSD",
].map((type) => normalizeStructTag(type));

const UPGRADE_CAP = normalizeStructTag("0x2::package::UpgradeCap");

const HOLDER = "address { address asObject { address } }";
const OWNER = `owner { __typename ... on AddressOwner { ${HOLDER} } ... on ConsensusAddressOwner { ${HOLDER} } }`;

const METADATA = `query ($coin: String!) {
  checkpoint { sequenceNumber timestamp }
  coinMetadata(coinType: $coin) { name symbol decimals iconUrl supply supplyState regulatedState allowGlobalPause denyCap { contents { json } } }
}`;

const TREASURY = `query ($type: String!) { objects(first: 1, filter: { type: $type }) { nodes { ${OWNER} } } }`;

const PUBLISH = `query ($package: SuiAddress!, $after: String) {
  object(address: $package) { previousTransaction { sender { address } effects { objectChanges(first: 50, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { address idCreated outputState { asMoveObject { contents { type { repr } json } } } }
  } } } }
}`;

const CAP = `query ($cap: SuiAddress!) {
  object(address: $cap) { ${OWNER} }
  transactions(last: 1, filter: { affectedObject: $cap }) { nodes { effects { objectChanges(first: 50) { nodes { address idDeleted } } } } }
}`;

const CONTENTS = "asMoveObject { contents { json } }";
const HOLDER_OF_SUPPLY = `query ($id: SuiAddress!) {
  object(address: $id) { ${CONTENTS} }
  transactions(last: 1, filter: { affectedObject: $id }) { nodes { effects { objectChanges(first: 50) { nodes { address outputState { ${CONTENTS} } } } } } }
}`;

interface Owner { __typename: string; address?: { address: string; asObject: { address: string } | null } }

/** «Адрес», который на деле id объекта (передача объекту), — это владение объектом (§5.1: warn). */
const asHolder = (owner: Owner | null): Owner | null =>
  owner?.address?.asObject ? { __typename: "ObjectOwner" } : owner;

interface Metadata {
  checkpoint: { sequenceNumber: number; timestamp: string };
  coinMetadata: {
    name: string | null; symbol: string | null; decimals: number | null; iconUrl: string | null;
    supply: string | null; supplyState: "FIXED" | "BURN_ONLY" | null;
    regulatedState: "REGULATED" | "UNREGULATED" | null; allowGlobalPause: boolean | null;
    denyCap: { contents: { json: { allow_global_pause?: boolean } } | null } | null;
  } | null;
}

interface Treasury { objects: { nodes: { owner: Owner | null }[] } }

interface Publish {
  object: { previousTransaction: {
    sender: { address: string } | null;
    effects: { objectChanges: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: { address: string; idCreated: boolean; outputState: { asMoveObject: { contents: {
        type: { repr: string }; json: { package?: string };
      } | null } | null } | null }[];
    } };
  } | null } | null;
}

interface Cap {
  object: { owner: Owner | null } | null;
  transactions: { nodes: { effects: { objectChanges: { nodes: { address: string; idDeleted: boolean }[] } } }[] };
}

interface MoveObject { asMoveObject: { contents: { json: unknown } | null } | null }

interface SupplyHolder {
  object: MoveObject | null;
  transactions: { nodes: { effects: { objectChanges: { nodes: { address: string; outputState: MoveObject | null }[] } } }[] };
}

type Extracted = Record<string, { type: { repr: string }; json: { value: string } } | null>;

type Verdict = [status: Status, detail: string];

const check = (id: Check["id"], title: string, [status, detail]: Verdict): Check =>
  ({ id, status, title, detail, source: SOURCE });

/** Кто выпустил пакет и какой UpgradeCap получил. */
async function readPublication(sui: SuiReader, packageId: string) {
  let after: string | null = null;
  for (;;) {
    const data: Publish = await sui.query<Publish>(PUBLISH, { package: packageId, after });
    const tx = data.object?.previousTransaction;
    if (!tx) return { creator: null, capId: null };
    const { nodes, pageInfo } = tx.effects.objectChanges;
    const cap = nodes.find((node) => {
      const contents = node.outputState?.asMoveObject?.contents;
      // Одна транзакция может опубликовать несколько пакетов: берём cap именно этого.
      return node.idCreated && contents?.type.repr === UPGRADE_CAP && contents.json.package === packageId;
    });
    if (cap || !pageInfo.hasNextPage) return { creator: tx.sender?.address ?? null, capId: cap?.address ?? null };
    after = pageInfo.endCursor;
  }
}

const jsonOf = (state: MoveObject | null) => state?.asMoveObject?.contents?.json ?? null;

/** Пути к полям вида `{ value }`: так в JSON выглядят и `Supply`, и `Balance`; что из них что — скажет тип. */
function valuePaths(json: unknown, path = ""): string[] {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return [];
  const fields = Object.entries(json);
  if (path && fields.length === 1 && fields[0]![0] === "value" && typeof fields[0]![1] === "string") return [path];
  return fields.flatMap(([name, value]) => valuePaths(value, path ? `${path}.${name}` : name));
}

/**
 * Выпуск монеты, у которой `coinMetadata.supply` пуст: TreasuryCap спрятан в объекте протокола (ADR-0022).
 * Идём от объектов публикации; если объект с тех пор обернули — к тому, кто его обернул. Число берём только из поля
 * с типом `Supply<coinType>`: чужая монета и баланс не подойдут. null — не нашли; отказ источника уходит наружу.
 */
export async function readSupply(sui: SuiReader, coinType: string): Promise<string | null> {
  const [packageId, ...rest] = coinType.split("::");
  const id = normalizeSuiAddress(packageId!);
  const supplyType = normalizeStructTag(`0x2::balance::Supply<${[id, ...rest].join("::")}>`);
  const published = await sui.query<Publish>(PUBLISH, { package: id, after: null });
  const candidates = (nodes: { address: string; outputState: MoveObject | null }[] = []) =>
    nodes.filter((node) => valuePaths(jsonOf(node.outputState)).length).map((node) => node.address);
  const queue = candidates(published.object?.previousTransaction?.effects.objectChanges.nodes);
  const seen = new Set<string>();
  while (queue.length && seen.size < SUPPLY_SEARCH_OBJECTS) {
    const address = queue.shift()!;
    if (seen.has(address)) continue;
    seen.add(address);
    const { object, transactions } = await sui.query<SupplyHolder>(HOLDER_OF_SUPPLY, { id: address });
    if (!object) {
      queue.unshift(...candidates(transactions.nodes[0]?.effects.objectChanges.nodes));
      continue;
    }
    const paths = valuePaths(jsonOf(object)).slice(0, SUPPLY_SEARCH_PATHS);
    if (!paths.length) continue;
    const fields = paths.map((path, i) => `p${i}: extract(path: ${JSON.stringify(path)}) { type { repr } json }`).join(" ");
    const typed = await sui.query<{ object: { asMoveObject: { contents: Extracted } } | null }>(
      `query ($id: SuiAddress!) { object(address: $id) { asMoveObject { contents { ${fields} } } } }`, { id: address });
    const supply = Object.values(typed.object?.asMoveObject.contents ?? {})
      .find((field) => field && normalizeStructTag(field.type.repr) === supplyType);
    if (supply) return supply.json.value;
  }
  return null;
}

function mint(supplyState: string | null, cap: Owner | null, capFailed: boolean): Verdict {
  if (supplyState === "FIXED") return ["ok", "The supply is fixed: no one can mint more"];
  if (supplyState === "BURN_ONLY") return ["ok", "The supply can only be burned: no one can mint more"];
  if (capFailed) return ["unknown", "Could not look up the TreasuryCap: the data source failed"];
  switch (cap?.__typename) {
    case "Immutable":
      return ["ok", "The TreasuryCap is frozen: no one can mint more"];
    case "ObjectOwner":
    case "Shared":
      return ["warn", "A contract holds the TreasuryCap and controls minting"];
    case "AddressOwner":
    case "ConsensusAddressOwner":
      return ["danger", "One address holds the TreasuryCap and can mint more"];
    default:
      return ["unknown", "The TreasuryCap was not found: it may be wrapped inside another object"];
  }
}

function freeze(coinType: string, state: string | null, globalPause: boolean | null): Verdict {
  if (state === "UNREGULATED") return ["ok", "No deny list: balances cannot be frozen"];
  if (state !== "REGULATED") return ["unknown", "The network does not say whether the coin is regulated"];
  const pause = globalPause === null
    ? ". Whether the issuer can also pause all transfers was not checked"
    : globalPause ? ". The issuer can also pause all transfers" : "";
  return KNOWN_REGULATED.includes(normalizeStructTag(coinType))
    ? ["warn", `A known regulated coin: the issuer can freeze balances${pause}`]
    : ["danger", `The issuer can freeze balances${pause}`];
}

async function upgrade(sui: SuiReader, capId: string | null, creator: string | null, supplyFixed: boolean) {
  const result = (...verdict: Verdict) => ({ verdict, holder: null as string | null });
  if (!capId) return result("unknown", "The UpgradeCap was not found in the publish transaction");
  let data: Cap;
  try {
    data = await sui.query<Cap>(CAP, { cap: capId });
  } catch {
    return result("unknown", "Could not look up the UpgradeCap: the data source failed");
  }
  if (!data.object) {
    // Объекта нет и когда его уничтожили, и когда обернули: различает только последняя транзакция.
    const destroyed = data.transactions.nodes[0]?.effects.objectChanges.nodes.some((n) => n.address === capId && n.idDeleted);
    return destroyed
      ? result("ok", "The UpgradeCap is destroyed: the package cannot be upgraded")
      : result("unknown", "The UpgradeCap was not found: it may be wrapped inside another object");
  }
  const owner = asHolder(data.object.owner);
  if (!owner) return result("unknown", "The network does not say who holds the UpgradeCap");
  if (owner.__typename === "Immutable") return result("ok", "The UpgradeCap is frozen: the package cannot be upgraded");
  const address = owner.address?.address;
  const holder = address ? (address === creator ? "the creator" : "an address") : "a contract";
  return {
    holder,
    verdict: (supplyFixed
      ? ["ok", "The package can be upgraded, but an upgrade cannot change the supply"]
      : ["warn", `The UpgradeCap is held by ${holder}: the package can be changed`]) as Verdict,
  };
}

export async function readRights(sui: SuiReader, coinType: string): Promise<RightsReport | null> {
  // packageId берётся из coinType, поэтому запросы не ждут метаданных: все три идут параллельно.
  // Отказ метаданных уходит наружу как UPSTREAM_UNAVAILABLE, отказ остальных делает unknown только свою проверку.
  const [{ checkpoint, coinMetadata: meta }, treasury, publication] = await Promise.all([
    sui.query<Metadata>(METADATA, { coin: coinType }),
    sui.query<Treasury>(TREASURY, { type: `0x2::coin::TreasuryCap<${coinType}>` }).catch(() => null),
    readPublication(sui, normalizeSuiAddress(coinType.split("::")[0]!)).catch(() => null),
  ]);
  if (!meta || meta.decimals === null) return null;

  // У USDC allowGlobalPause = null, а разрешение лежит только в denyCap.
  const globalPause = meta.allowGlobalPause ?? meta.denyCap?.contents?.json.allow_global_pause ?? null;
  const minting = mint(meta.supplyState, asHolder(treasury?.objects.nodes[0]?.owner ?? null), !treasury);
  const [upgrading, supply] = await Promise.all([
    publication
      ? upgrade(sui, publication.capId, publication.creator, minting[0] === "ok")
      : { holder: null, verdict: ["unknown", "Could not read the publish transaction: the data source failed"] as Verdict },
    meta.supply ?? readSupply(sui, coinType).catch(() => null),
  ]);

  const notes: string[] = [];
  // Про выпуск уже сказала проверка «Upgrades». Заметка нужна, только если может добавить про балансы.
  if (upgrading.holder && upgrading.verdict[0] === "ok" && meta.regulatedState === "UNREGULATED") {
    const who = upgrading.holder[0]!.toUpperCase() + upgrading.holder.slice(1);
    notes.push(`${who} can still change the code, but not the supply or balances.`);
  }

  return {
    token: {
      coinType,
      name: meta.name ?? "",
      symbol: meta.symbol ?? "",
      decimals: meta.decimals,
      iconUrl: meta.iconUrl,
      supply,
    },
    checks: [
      check("mint", "Minting", minting),
      check("freeze", "Freezing", freeze(coinType, meta.regulatedState, globalPause)),
      check("upgrade", "Upgrades", upgrading.verdict),
    ],
    creator: publication?.creator ?? null,
    notes,
    stamp: { source: SOURCE, at: checkpoint.timestamp, checkpoint: checkpoint.sequenceNumber },
  };
}
