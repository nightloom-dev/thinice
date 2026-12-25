import { useSyncExternalStore } from 'react';

const never = () => () => {};

/** `true` — на сервере и при гидрации: разметка обязана совпасть с присланной, а браузер к этому времени знает уже больше. */
export const useServed = () => useSyncExternalStore(never, () => false, () => true);
