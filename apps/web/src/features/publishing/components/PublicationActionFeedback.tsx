import { ReadFailure } from "../../../shared/ui/LoginRequired";
import { unauthenticated } from "../../../shared/ui/LoginRequired.model";

export function PublicationActionFeedback({
  error,
  readError,
  action,
  target,
  message,
}: {
  error: unknown;
  readError: unknown;
  action: "發佈" | "撤回" | "註冊";
  target: string;
  message: string;
}) {
  const visibleError = unauthenticated(error) && unauthenticated(readError) ? undefined : error;
  return (
    <ReadFailure error={visibleError} what={action}>
      <p role="alert">
        {action}「{target}」：{message}
      </p>
    </ReadFailure>
  );
}
