import { useCostStatistics, usd } from "../admin.service";
import { Loading } from "../../../shared/ui/Loading";
import { ReadFailure } from "../../../shared/ui/LoginRequired";
import { ListFreshness } from "../../../shared/ui/ListFreshness";
import { Timestamp } from "../../../shared/ui/Timestamp";
import { AdminPage } from "../components/AdminPage";
import { COST_KIND, labelFor } from "../admin.model";

export function AdminCostStatistics() {
  const stats = useCostStatistics();
  const rows = stats.data?.statistics ?? [];

  return (
    <AdminPage heading="成本統計" lede="與開始前檢查、會話估價讀的是同一組數字；不含使用者維度。">
      {stats.isPending && <Loading what="成本統計" paused={stats.fetchStatus === "paused"} />}
      <ReadFailure
        error={stats.error}
        what="成本統計"
        retry={() => {
          void stats.refetch();
          document.querySelector<HTMLElement>(".admin-page-heading")?.focus();
        }}
        retrying={stats.isFetching}
        paused={stats.fetchStatus === "paused"}
      >
        <p role="alert">
          暫時無法讀取成本統計。{stats.data ? "先前載入的數字已隱藏。" : "請稍後再試。"}
        </p>
      </ReadFailure>
      {stats.data && !stats.error && (
        <ListFreshness
          inFlight={false}
          showWhenIdle
          updatedAt={stats.dataUpdatedAt}
          fetching={stats.isFetching}
          paused={stats.fetchStatus === "paused"}
          refetch={stats.refetch}
          subject="成本統計"
        />
      )}
      {stats.data &&
        !stats.error &&
        (rows.length === 0 ? (
          <p>統計窗：0 個。每日統計跑過之後才會有。</p>
        ) : (
          <div className="table-scroll">
            <table className="responsive-table">
              <caption>每一種呼叫最新的統計窗（美元）</caption>
              <thead>
                <tr>
                  <th scope="col">種類</th>
                  <th scope="col">統計期間</th>
                  <th scope="col">樣本數</th>
                  <th scope="col">p50</th>
                  <th scope="col">p90</th>
                  <th scope="col">p95</th>
                  <th scope="col">最大</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.kind}>
                    <th scope="row" data-label="種類">
                      {labelFor(row.kind, COST_KIND)}
                    </th>
                    <td data-label="統計期間">
                      <span>
                        <Timestamp at={row.window_start} /> 至 <Timestamp at={row.window_end} />
                      </span>
                    </td>
                    <td data-label="樣本數">{row.sample_count}</td>
                    <td data-label="p50">{usd(row.p50_usd_micros)}</td>
                    <td data-label="p90">{usd(row.p90_usd_micros)}</td>
                    <td data-label="p95">{usd(row.p95_usd_micros)}</td>
                    <td data-label="最大">{usd(row.max_usd_micros)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </AdminPage>
  );
}
