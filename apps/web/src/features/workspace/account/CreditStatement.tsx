import { Link } from "@tanstack/react-router";
import { Loading } from "../../../shared/ui/Loading";
import { Timestamp } from "../../../shared/ui/Timestamp";
import { ReadFailure } from "../../../shared/ui/LoginRequired";
import { canRetainLoadedPage } from "../../../core/api/client";
import { usePaginationFocus } from "../../../shared/ui/usePaginationFocus";
import {
  useCreditStatement,
  useCredits,
  type CreditStatementEntry,
} from "../../../core/session/credits.service";

function signedCredits(delta: number): string {
  return delta > 0 ? `+${delta}` : String(delta);
}

function statementLoadMoreLabel(statement: ReturnType<typeof useCreditStatement>) {
  if (statement.fetchStatus === "paused") return "等待連線…";
  return statement.isFetchingNextPage ? "載入中…" : "載入更早的紀錄";
}

function CreditBalanceSection({ credits }: { credits: ReturnType<typeof useCredits> }) {
  const creditsPaused = credits.fetchStatus === "paused";
  const creditsBusy = credits.fetchStatus !== "idle";

  return (
    <section aria-label="點數餘額">
      {(credits.isPending || creditsPaused) && <Loading what="點數餘額" paused={creditsPaused} />}
      <ReadFailure
        error={credits.error}
        what="點數餘額"
        retry={() => void credits.refetch()}
        retrying={creditsBusy}
        focusTarget="account-credits-heading"
      />
      {credits.data && !credits.error && (
        <p>
          {creditsBusy ? "上次取得的餘額" : "目前餘額"}{" "}
          <strong>{credits.data.balance_credits}</strong> 點
        </p>
      )}
    </section>
  );
}

export function CreditStatement() {
  const credits = useCredits();
  const statement = useCreditStatement();
  const statementPaused = statement.fetchStatus === "paused";
  const statementBusy = statement.fetchStatus !== "idle";
  const nextPageFailure = canRetainLoadedPage(statement.error, statement.isFetchNextPageError);
  const data = statement.error && !nextPageFailure ? undefined : statement.data;
  const pages = data?.pages ?? [];
  const entries = pages.flatMap((page) => page.entries);
  const staleEmptyStatement = statementBusy && entries.length === 0;
  const {
    loadMore,
    bindTarget,
    headingRef,
    row: continuationRow,
  } = usePaginationFocus(statement, entries);

  return (
    <>
      <h2 id="account-credits-heading" tabIndex={-1} ref={headingRef}>
        點數與花費
      </h2>
      <CreditBalanceSection credits={credits} />
      <section aria-label="點數紀錄">
        {(statement.isPending || statementPaused) && (
          <Loading what="點數紀錄" paused={statementPaused} />
        )}
        <ReadFailure
          error={statement.error}
          what="點數紀錄"
          retry={() => void (nextPageFailure ? statement.fetchNextPage() : statement.refetch())}
          retrying={statementBusy}
          focusTarget="account-credits-heading"
        >
          {nextPageFailure && (
            <p role="alert">
              更早的點數紀錄讀取失敗；以下僅保留已載入的紀錄，尚未讀完。請再試一次。
            </p>
          )}
        </ReadFailure>
        {data &&
          !staleEmptyStatement &&
          (entries.length === 0 ? (
            <p>
              {statement.hasNextPage || nextPageFailure
                ? "已載入的紀錄中沒有點數進出；尚未讀完，無法確認全部紀錄。"
                : "目前沒有可顯示的點數紀錄。"}
            </p>
          ) : (
            <ul className="download-list" data-role="evidence">
              {entries.map((entry) => (
                <StatementRow
                  key={entry.id}
                  entry={entry}
                  focusRef={entry === continuationRow ? bindTarget : undefined}
                />
              ))}
            </ul>
          ))}
        {!staleEmptyStatement && pages[0]?.note && (
          <p className="note" data-role="caveat">
            {pages[0].note}
          </p>
        )}
        {statement.hasNextPage && !statement.error && (
          <button type="button" disabled={statementBusy} ref={bindTarget} onClick={loadMore}>
            {statementLoadMoreLabel(statement)}
          </button>
        )}
      </section>
    </>
  );
}

function StatementRow({
  entry,
  focusRef,
}: {
  entry: CreditStatementEntry;
  focusRef?: (element: HTMLLIElement | null) => void;
}) {
  return (
    <li className="download-item" ref={focusRef} tabIndex={focusRef ? -1 : undefined}>
      <p>
        {entry.run_id ? (
          <Link to="/runs/$runId" params={{ runId: entry.run_id }}>
            {entry.label}
          </Link>
        ) : (
          entry.label
        )}{" "}
        <strong>{signedCredits(entry.delta_credits)} 點</strong>
        {entry.estimated && <span className="badge badge-unverified">估計</span>}
      </p>
      <p className="note">
        <Timestamp at={entry.created_at} />
      </p>
    </li>
  );
}
