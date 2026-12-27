import { useId, useState } from "react";
import { Loading } from "../../../shared/ui/Loading";
import { ReadFailure } from "../../../shared/ui/LoginRequired";
import { Timestamp } from "../../../shared/ui/Timestamp";
import { ApiError, isWriteResultUnknown } from "../../../core/api/client";
import { useOwnPublisher, useRegisterPublisher } from "../publishing.service";
import {
  PUBLISHER_NAME_PERMANENT,
  PUBLISHER_NAME_RULE,
  writeFailureSentence,
} from "../publishing.model";
import { PublicationActionFeedback } from "./PublicationActionFeedback";

export function PublisherSection() {
  const publisher = useOwnPublisher();
  const headingId = useId();

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} tabIndex={-1}>
        發佈者名稱
      </h2>

      <PublisherReadStatus publisher={publisher} what="發佈者名稱" focusTarget={headingId} />

      {publisher.data && !publisher.error ? (
        <>
          <p>
            {publisher.data.name}（註冊於 <Timestamp at={publisher.data.created_at} />）
          </p>
          <p className="note">{PUBLISHER_NAME_PERMANENT}</p>
        </>
      ) : null}
      <PublisherRegistration publisher={publisher} focusTarget={headingId} />
    </section>
  );
}

export function PublisherReadStatus({
  publisher,
  what,
  focusTarget,
}: {
  publisher: ReturnType<typeof useOwnPublisher>;
  what: string;
  focusTarget: string;
}) {
  const notRegistered = publisher.error instanceof ApiError && publisher.error.status === 404;
  return (
    <>
      {(publisher.isPending || publisher.fetchStatus === "paused") && (
        <Loading what={what} paused={publisher.fetchStatus === "paused"} />
      )}
      {publisher.error && !notRegistered && (
        <ReadFailure
          error={publisher.error}
          what={what}
          retry={() => void publisher.refetch()}
          retrying={publisher.isFetching}
          paused={publisher.fetchStatus === "paused"}
          focusTarget={focusTarget}
        />
      )}
    </>
  );
}

export function PublisherRegistration({
  publisher,
  focusTarget,
}: {
  publisher: ReturnType<typeof useOwnPublisher>;
  focusTarget: string;
}) {
  const register = useRegisterPublisher();
  const [name, setName] = useState("");
  const inputId = useId();
  const notRegistered = publisher.error instanceof ApiError && publisher.error.status === 404;
  const checking = publisher.fetchStatus !== "idle";
  if (publisher.data && !publisher.error) return null;

  return (
    <>
      {register.isSuccess && (
        <p role="status">
          已註冊「{register.data.name}」；
          {checking ? "正在核對發佈者名稱。" : "目前發佈者資訊尚未確認，請重新讀取。"}
        </p>
      )}
      {!register.isPending && (
        <PublicationActionFeedback
          error={register.error}
          readError={publisher.error}
          action="註冊"
          target={register.variables ?? name}
          message={writeFailureSentence(register.error, "註冊")}
        />
      )}
      {checking && register.isError && <p role="status">正在核對發佈者名稱；完成前暫停註冊。</p>}
      {notRegistered &&
        !checking &&
        (register.isSuccess ? (
          <button type="button" onClick={() => void publisher.refetch()}>
            重新確認發佈者名稱
          </button>
        ) : (
          <>
            <p className="note">這個帳號還沒有註冊發佈者名稱。</p>
            <p className="note">{PUBLISHER_NAME_RULE}</p>
            <p className="note">{PUBLISHER_NAME_PERMANENT}</p>
            <form
              className="publisher-form"
              onSubmit={(event) => {
                event.preventDefault();
                register.mutate(name.trim());
                const heading = document.getElementById(focusTarget);
                heading?.focus();
                heading?.scrollIntoView?.({ block: "start", behavior: "instant" });
              }}
            >
              <div className="field">
                <label htmlFor={inputId}>發佈者名稱</label>
                <input
                  id={inputId}
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                    if (register.isError && !isWriteResultUnknown(register.error)) register.reset();
                  }}
                  disabled={register.isPending}
                  maxLength={64}
                  required
                />
              </div>
              <button type="submit" disabled={register.isPending}>
                {register.isPending ? "註冊中…" : "註冊"}
              </button>
            </form>
          </>
        ))}
    </>
  );
}
