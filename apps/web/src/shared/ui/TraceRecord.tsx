import type { ReactNode } from "react";
import { Reveal } from "./Reveal";

export function TraceRecord({ children, payload }: { children: ReactNode; payload?: unknown }) {
  return (
    <li>
      <p>{children}</p>
      {payload !== undefined && (
        <pre>
          <Reveal text={JSON.stringify(payload, null, 2)} />
        </pre>
      )}
    </li>
  );
}
