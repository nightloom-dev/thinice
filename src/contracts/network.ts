// Адреса mainnet, которые нужны нескольким модулям. Адреса одного модуля лежат в нём самом.

/** Монета оплаты: в ней считаются обе кривые и своп (A-28). Тип уже нормализован. */
export const USDC = { type: "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC", decimals: 6 };

/** Первая версия пакета Cetus CLMM (originalId): по ней называется тип пула. */
export const CETUS_CLMM = "0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb";
