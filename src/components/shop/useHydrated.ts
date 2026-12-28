import { useSyncExternalStore } from "react";

// Astro islands can hydrate after another island already restored the session.
const subscribe = () => () => {};
export function useHydrated() {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
