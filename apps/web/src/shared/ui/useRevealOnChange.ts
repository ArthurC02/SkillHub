import { useLayoutEffect, useRef } from "react";

export function useRevealOnChange<T extends HTMLElement>(message: string | null | undefined) {
  const ref = useRef<T>(null);
  const previousMessage = useRef(message);
  useLayoutEffect(() => {
    if (message && previousMessage.current !== message)
      ref.current?.scrollIntoView?.({ block: "nearest" });
    previousMessage.current = message;
  }, [message]);
  return ref;
}
