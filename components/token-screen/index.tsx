'use client';
// Экран токена: отчёты грузит reports.ts, здесь — то, что зависит от суммы: котировка, объяснение, симуляция.
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { EXACT_QUOTE_DELAY_MS } from '../../lib/thresholds';
import type { ExplainResponse, SimulateResponse, StressResponse } from '../../src/contracts';
import { lastStep } from '../ink/chart.tsx';
import { load } from '../load';
import { onPost, readPost } from '../post-memo';
import { readAmount } from '../ui';
import { onPush } from '../use-push';
import { dueQuote, model, reopened, sameRequest, type ScreenState } from './model';
import { useReports } from './reports';
import { type Plan, planText, readPlan } from './scenario';
import { TokenView } from './view';

/** Что открывает адрес: сумму и свой сценарий. */
interface Address { amountUsd: number; own?: Plan }

/** `initialAmountUsd` — сумма, с которой страницу собрал сервер. Адрес новее: свой сценарий меняет его без сервера. */
export function TokenScreen({ coinType, initialAmountUsd }: { coinType: string; initialAmountUsd: number }) {
  const query = useSearchParams();
  const read = (params: Pick<URLSearchParams, 'get'>): Address =>
    ({ amountUsd: readAmount(params.get('amount')) ?? initialAmountUsd, own: readPlan(params.get('own'), lastStep) });
  const [opened, setOpened] = useState(() => read(query));
  const { state, setState, retry: reload } = useReports(coinType, opened.amountUsd);
  const patch = (part: Partial<ScreenState>) => setState((s) => ({ ...s, ...part }));
  // Возраст цен — от прихода в браузер. Таймер в фоновой вкладке отстаёт, часы — нет.
  const [ageMs, setAgeMs] = useState(0);
  const priced = !!state.curve.data;
  useEffect(() => {
    if (!priced) return;
    const at = Date.now();
    const timer = setInterval(() => setAgeMs(Date.now() - at), 60_000);
    return () => clearInterval(timer);
  }, [priced]);

  const [own, setOwn] = useState(opened.own);
  const address = JSON.stringify(read(query));
  /** Адрес, который экран уже показывает: открыл его или записал сам. */
  const shown = useRef(address);
  /** Новый адрес, который ждёт остановки; `from` — какой он заменит. */
  const late = useRef<{ from: string; url: URL; timer: ReturnType<typeof setTimeout> }>(undefined);
  /** Адрес, с которого уводит начатый переход — ссылка или router.push: пока он прежний, любая запись отменила бы переход. */
  const left = useRef<string>(undefined);
  /** Свой сценарий и его сумма живут и в адресе: ссылка открывает то же самое. Сервер об этой смене адреса не знает. */
  function keep(plan: Plan | undefined, amountUsd = state.amountUsd) {
    setOwn(plan);
    const from = window.location.href;
    const url = new URL(from);
    if (plan) {
      url.searchParams.set('own', planText(plan));
      url.searchParams.set('amount', String(amountUsd));
    } else url.searchParams.delete('own');
    drop();
    // Safari не даёт менять адрес чаще сотни раз за 30 секунд (новые — за 10), а каждую нашу запись Next повторяет сам, и его
    // исключение роняет страницу. Поэтому пишем не каждый шаг, а раз после остановки.
    // ponytail: где окно — 30 секунд, предел ещё достижим: больше 50 остановок подряд. Мало — пауза длиннее 600 мс.
    late.current = { from, url, timer: setTimeout(write, EXACT_QUOTE_DELAY_MS) };
  }
  function drop() {
    clearTimeout(late.current?.timer);
    late.current = undefined;
  }
  function write() {
    const due = late.current;
    drop();
    // За время паузы адрес сменил переход или вот-вот сменит.
    if (!due || window.location.href !== due.from || due.from === left.current) return;
    shown.current = JSON.stringify(read(due.url.searchParams));
    try {
      window.history.replaceState(null, '', due.url);
    } catch {
      // Отстанет только ссылка, экран уже обновлён.
    }
  }
  // Уходят раньше паузы — пишем до перехода: «Назад» вернёт сценарий, а поздняя запись отменила бы сам переход.
  function leave(href: string) {
    const here = href === window.location.href;
    if (!here) write();
    // Адрес тот же, или запись сама к нему привела: он уже не сменится, ждать нечего. Начатый раньше переход этот отменил.
    left.current = href === window.location.href ? undefined : window.location.href;
    // Перехода на тот же адрес экран не увидит, поэтому открываем его заново сами.
    if (here && late.current) reopen(read(new URL(href).searchParams));
  }
  useEffect(() => {
    const click = (event: MouseEvent) => {
      const link = (event.target as Element).closest<HTMLAnchorElement>('[href]');
      if (!link) return;
      // Новая вкладка, файл и чужой сайт — не переход роутера: адрес не сменится, и ждать этого нельзя.
      const ours = !link.target && !link.hasAttribute('download') && link.origin === window.location.origin;
      if (!ours || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) write();
      else leave(link.href);
    };
    document.addEventListener('click', click, true);
    const off = onPush((to) => leave(new URL(to, window.location.href).href));
    return () => {
      drop();
      off();
      document.removeEventListener('click', click, true);
    };
  }, [initialAmountUsd]);

  /** Та же страница открыта заново: сумма и сценарий — из адреса, отчёты о монете прежние. */
  function reopen(next: Address) {
    drop();
    shown.current = JSON.stringify(next);
    setOpened(next);
    setOwn(next.own);
    setState((s) => reopened(s, next.amountUsd));
  }
  // Переход закончился. Сверяем сам адрес и после каждого рендера: разные адреса могут читаться одинаково, и `address` не сменится.
  useEffect(() => {
    if (left.current !== window.location.href) left.current = undefined;
  });
  // Ссылка на ту же монету и сумму и «Назад» после неё меняют адрес, а экран не пересоздают.
  // Наши записи доходят до useSearchParams позже: адрес, который отстал от window.location, — не переход.
  useEffect(() => {
    if (address === shown.current) return;
    const now = JSON.stringify(read(new URL(window.location.href).searchParams));
    if (address === now) reopen(JSON.parse(address) as Address);
  }, [address]);

  const { x, base } = model(state);

  const baseKey = JSON.stringify(base);
  const due = dueQuote(state);
  const dueKey = due && JSON.stringify(due);
  useEffect(() => {
    if (!dueKey) return;
    const { amountUsd, x } = JSON.parse(dueKey) as NonNullable<typeof due>;
    // Базовый источник не меняется, пока отчёт о кластерах тот же.
    const slot = JSON.stringify(x) === baseKey ? 'base' : 'stress';
    setState((s) => ({ ...s, [slot]: { amountUsd, x } }));
    void load<StressResponse>('/api/stress', { coinType, amountUsd, x }).then((answer) =>
      // Ответ на уже заменённый запрос выбрасываем.
      setState((s) => (s[slot] && sameRequest(s[slot], amountUsd, x) ? { ...s, [slot]: { ...s[slot], ...answer } } : s)));
  }, [dueKey, baseKey, coinType]);

  // Объяснение — на сумму, на которой открыли; другую — по кнопке: после остановки ползунка идёт только котировка (AC-4).
  // Ждёт кластеры: сервер берёт их из кэша.
  const explainUsd = state.explainUsd ?? opened.amountUsd;
  const clustersDone = !!(state.clusters.data || state.clusters.error);
  // Пост или тикер о той же монете и сумме, введённый на этом экране: запись читаем заново.
  // Другая монета или сумма — другой URL, экран пересоздастся сам.
  useEffect(() => onPost((coin, amountUsd) => {
    if (coin === coinType && amountUsd === initialAmountUsd) reopen({ amountUsd });   // в новом адресе своего сценария нет
  }), [coinType, initialAmountUsd]);
  useEffect(() => {
    const post = readPost(coinType);
    // Пост стоит над сценой: показываем сразу, чтобы экран не прыгал после кластеров.
    if (post || clustersDone) setState((s) => ({ ...s, explain: { amountUsd: explainUsd, post } }));
    if (!clustersDone) return;
    void load<ExplainResponse>('/api/explain', { coinType, amountUsd: explainUsd, claims: post?.claims }).then((answer) =>
      setState((s) => (s.explain?.amountUsd === explainUsd && s.explain.post === post ? { ...s, explain: { ...s.explain, ...answer } } : s)));
  }, [clustersDone, explainUsd, coinType, opened]);

  /** «Try again» и «Check again»: всё, что посчитано, спрашиваем заново; сумма, режим и открытый план остаются. */
  function retry() {
    setAgeMs(0);
    patch({ stress: undefined, base: undefined, proof: undefined, explain: undefined });
    reload();
  }

  function check() {
    const { amountUsd } = state;
    patch({ proof: { amountUsd, x } });
    void load<SimulateResponse>('/api/simulate', { coinType, amountUsd, x }).then(({ data, error }) => {
      const answer = { data: data && { ...data, at: new Date().toISOString() }, error };
      setState((s) => (s.proof && sameRequest(s.proof, amountUsd, x) ? { ...s, proof: { ...s.proof, ...answer } } : s));
    });
  }

  return (
    <TokenView
      coinType={coinType}
      state={state}
      ageMs={ageMs}
      onRetry={retry}
      onAmount={(amountUsd) => patch({ amountUsd, moving: true })}
      // Отказавшую котировку новая остановка запрашивает снова.
      onSettled={(settled) => {
        patch({
          settled,
          moving: undefined,
          ...(state.stress?.error && { stress: undefined }),
          ...(state.base?.error && { base: undefined }),
          ...(state.fixUsd !== undefined && !state.fixClosed && { fixUsd: settled }),
        });
        if (own) keep(own, settled);
      }}
      own={own}
      onOwn={keep}
      onFix={() => patch({ fixUsd: state.amountUsd, fixClosed: false })}
      onClose={() => patch({ fixClosed: true })}
      onOutcome={(outcome) => patch({ outcome })}
      onHolding={(holding) => patch({ holding })}
      onCheck={check}
      onExplain={() => {
        setOpened({ ...opened });   // повтор после отказа — на ту же сумму: без нового объекта эффект не сработал бы
        patch({ explainUsd: state.amountUsd });
      }}
    />
  );
}
