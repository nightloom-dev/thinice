# Контракт: clusters

Поставщик `clusters`. Потребители: `api`, `web`, `simulate`, `verdict`, `tools`. SPEC §5.3, §5.4.

~~~ts
interface ClusterInput { coinType: string; firstPool: string; supply: bigint; creator: string | null }

interface Cluster {
  id: string;
  kind: "linked" | "creator";
  wallets: string[];                    // от 3 адресов у linked
  links: { from: string; to: string;
           type: "funding" | "transfer" | "checkpoint" | "size" }[];   // первые две — сильные
  tokens: string;                       // сейчас на руках
  supplyPct: number;
  netChange24h: string;                 // минус — распродажа
  valueUsd: number | null;              // api отдаёт null, экран считает по кривой S (ADR-0015)
  members?: { address: string; tokens: string;       // состав wallets, по времени первой покупки (ADR-0032)
              boughtAt: string | null }[];           // null — не из ранних покупателей
}
interface ClusterReport {
  check: Check;                         // id = "clusters"; лаунчпад — unknown (SPEC §5.3, шаг 1)
  clusters: Cluster[];                  // по убыванию supplyPct
  largestHolder: { address: string; tokens: string; supplyPct: number;
                   scannedAt?: string } | null;   // есть — из полного обхода (ADR-0024)
  analysedWallets: number;
  stamp: Stamp;
}
// Полный обход держателей: `holders:<coinType>` в Redis (SPEC §5.4, ADR-0024).
interface HolderScan {
  top: { address: string; tokens: string; supplyPct: number }[];   // до 10, по убыванию
  objects: number;                      // прочитано объектов Coin
  stamp: Stamp;
}
function findClusters(sui: SuiReader, input: ClusterInput): Promise<ClusterReport>;
~~~

- `firstPool` — самый старый пул; его находит `liquidity`, передаёт `api`.
- `largestHolder` подписываем «largest among analysed wallets»; с `scannedAt` — «Largest holder» и время обхода.
- Для графа `web` берёт `wallets` и `links`, до 100 узлов.
