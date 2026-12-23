import { useSyncExternalStore } from 'react';

const never = () => () => {};

/** true on the server and while hydrating: the markup has to match what was sent. */
export const useServed = () => useSyncExternalStore(never, () => false, () => true);
