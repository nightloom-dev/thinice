import { type RefObject, useEffect } from 'react';

/** Нажали мимо или увели фокус — закрываем. Окно браузера, потерявшее фокус, сюда не относится: за адресом уходят и возвращаются. */
export function useAway(box: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => { if (!box.current?.contains(event.target as Node)) close(); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('focusin', away);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('focusin', away);
    };
  });
}
