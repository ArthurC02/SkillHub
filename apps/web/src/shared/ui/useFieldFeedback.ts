import { useLayoutEffect, useRef } from "react";

export function useFieldFeedback<T extends HTMLElement>(message: string | null | undefined) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const container = ref.current;
    if (!container || !message) return;
    const reveal = () => container.scrollIntoView?.({ block: "nearest", behavior: "instant" });
    container.addEventListener("focusin", reveal);
    if (container.contains(container.ownerDocument.activeElement)) reveal();
    return () => container.removeEventListener("focusin", reveal);
  }, [message]);
  return ref;
}
