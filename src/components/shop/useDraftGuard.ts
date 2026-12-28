import { useEffect } from "react";

// Shared by the header and staff React islands. Never store draft contents here.
const drafts = new Set<string>();

function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}

export function useDraftGuard(key: string, dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    drafts.add(key);
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => {
      drafts.delete(key);
      if (!drafts.size) window.removeEventListener("beforeunload", warnBeforeUnload);
    };
  }, [key, dirty]);
}

export function confirmDiscard(key?: string) {
  const dirty = key ? drafts.has(key) : drafts.size > 0;
  return !dirty || window.confirm("Discard unsaved staff changes? Cancel to keep editing.");
}
