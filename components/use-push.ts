import { useRouter } from 'next/navigation';

// A delayed URL write after router.push cancels the navigation, so the token screen has to know in advance.
type Listener = (href: string) => void;
const listeners = new Set<Listener>();

export function onPush(listener: Listener) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function usePush() {
  const router = useRouter();
  return (href: string) => {
    listeners.forEach((listener) => listener(href));
    router.push(href);
  };
}
