import { useRouter } from 'next/navigation';

// Экран токена пишет адрес с задержкой, а запись поверх начатого router.push отменяет сам переход: о нём экран узнаёт отсюда, заранее.
type Listener = (href: string) => void;
const listeners = new Set<Listener>();

/** Зовёт перед каждым переходом из usePush. Возвращает отписку. */
export function onPush(listener: Listener) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** router.push с предупреждением: им уходят со страницы, где может стоять экран токена. */
export function usePush() {
  const router = useRouter();
  return (href: string) => {
    listeners.forEach((listener) => listener(href));
    router.push(href);
  };
}
