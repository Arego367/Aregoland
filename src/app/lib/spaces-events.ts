export const SPACES_CHANGED_EVENT = "aregoland:spaces-changed";

export function notifySpacesChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(SPACES_CHANGED_EVENT));
}

export function subscribeSpacesChanged(handler: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onCustom = () => handler();
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === "aregoland_spaces" || ev.key === null) handler();
  };
  window.addEventListener(SPACES_CHANGED_EVENT, onCustom);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(SPACES_CHANGED_EVENT, onCustom);
    window.removeEventListener("storage", onStorage);
  };
}
