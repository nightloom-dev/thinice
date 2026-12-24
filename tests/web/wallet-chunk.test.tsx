// app/error.tsx и app/not-found.tsx Next подключает к каждой странице, и к лендингу тоже: кошелёк приходит, только когда панель показали.
import appDynamic from 'next/dist/shared/lib/app-dynamic';   // до tab: при загрузке он читает document, а тот там неполный
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, test, vi } from 'vitest';
import { browser, type El } from './dom.ts';

// В app/ сборщик Next подставляет вместо next/dynamic этот файл, а сам next/dynamic — версия для pages/.
vi.mock('next/dynamic', () => ({ default: appDynamic }));
// Предзагрузка ссылок Next просит настоящий браузер.
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/', useParams: () => ({}) }));

const tab = browser();
const realImmediate = setImmediate;
let kit = { asked: false, broken: false };
beforeEach(() => {
  kit = { asked: false, broken: false };
  vi.resetModules();
  // Настоящему нужен браузер целиком. Здесь важно одно: попросили ли его файл. doMock — чтобы каждый тест просил заново.
  vi.doMock('@mysten/dapp-kit-react', () => {
    kit.asked = true;
    if (kit.broken) throw new Error('Failed to load chunk');
    return { createDAppKit: () => ({}), useCurrentAccount: () => null, useWallets: () => [], useWalletConnection: () => ({}) };
  });
});

const all = (box: El): El[] => box.childNodes.flatMap((c) => [c, ...all(c)]);
/** Экран и кнопка кошелька: сразу и когда файл пришёл (или не пришёл). */
async function open(load: () => Promise<{ default: () => ReactNode }>) {
  const { default: Page } = await load();
  const box = tab.doc.createElement('div');
  const root = createRoot(box as unknown as Element);
  const off = () => all(box).filter((el) => el.nodeName === 'BUTTON' && el.textContent === 'Connect wallet').map((el) => 'disabled' in el.attrs);
  const show = () => flushSync(() => root.render(<Page />));
  show();
  const before = off();
  await import('../../components/swap').catch(() => {});   // тот же файл, который просит панель
  await new Promise((done) => realImmediate(done));
  show();   // сам React сменит заглушку не раньше, чем через 300 мс: не ждём
  const shown = { before, after: off(), says: box.textContent };
  flushSync(() => root.unmount());
  return shown;
}

test('файлы лендинга вместе с layout, error и not-found кошелёк не загружают', async () => {
  await Promise.all([import('../../app/layout'), import('../../app/page'), import('../../app/error'), import('../../app/not-found')]);
  expect(kit.asked).toBe(false);
});

test('экран показали — кнопка сразу на своём месте и включается, когда кошелёк пришёл', async () => {
  expect(await open(() => import('../../app/not-found'))).toMatchObject({ before: [true], after: [false] });
});

test('файл кошелька не пришёл — страница ошибки на месте, кнопка выключена', async () => {
  kit.broken = true;
  const { after, says } = await open(() => import('../../app/error'));
  expect(says).toContain('did not open');
  expect(after).toEqual([true]);
});
