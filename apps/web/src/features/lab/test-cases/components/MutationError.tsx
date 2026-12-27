import { ReadFailure } from "../../../../shared/ui/LoginRequired";
import { isWriteResultUnknown, serverReason } from "../../../../core/api/client";
import type { Ref } from "react";

export function MutationError({
  error,
  what,
  fallback,
  unknown,
  resultRef,
}: {
  error: unknown;
  what: string;
  fallback: string;
  unknown?: string;
  resultRef?: Ref<HTMLParagraphElement>;
}) {
  return (
    <ReadFailure error={error} what={what}>
      <p role="alert" ref={resultRef} tabIndex={resultRef ? -1 : undefined}>
        {isWriteResultUnknown(error)
          ? (unknown ?? "操作結果尚未確認；請先確認最新資料，再決定是否重送。")
          : (serverReason(error) ?? fallback)}
      </p>
    </ReadFailure>
  );
}
