import { Link } from "@tanstack/react-router";
import { useLayoutEffect } from "react";
import { useCatalog, useCatalogTotal } from "../../../skill";
import type { HomeSearch } from "../../../../app/router";
import type { SearchFilters, SkillCategory } from "../../../../core/api/types";
import { ReadFailure } from "../../../../shared/ui/LoginRequired";
import { unauthenticated } from "../../../../shared/ui/LoginRequired.model";
import { Loading } from "../../../../shared/ui/Loading";

const CATEGORY_CHIPS: Array<{ value: SkillCategory | undefined; label: string }> = [
  { value: undefined, label: "全部" },
  { value: "documents", label: "文件" },
  { value: "writing", label: "寫作" },
  { value: "data", label: "資料" },
];

export function CategoryNav({
  filters,
  browsing,
  correction,
  onCountsChange,
}: {
  filters: SearchFilters;
  browsing: boolean;
  correction?: string;
  onCountsChange: () => void;
}) {
  const base: SearchFilters = { ...filters, category: undefined };
  const fromCatalog = browsing && filters.category === undefined;
  const catalog = useCatalog(filters, fromCatalog);
  const needsTotals = !fromCatalog || catalog.isError || catalog.data?.truncated === true;
  const completeCatalog =
    fromCatalog && catalog.isSuccess && !catalog.data.truncated ? catalog.data : undefined;
  const totals = [
    useCatalogTotal(base, needsTotals),
    useCatalogTotal({ ...base, category: "documents" }, needsTotals),
    useCatalogTotal({ ...base, category: "writing" }, needsTotals),
    useCatalogTotal({ ...base, category: "data" }, needsTotals),
  ];

  const counts = needsTotals
    ? totals.map((query) =>
        query.isSuccess && query.fetchStatus === "idle" ? query.data : undefined,
      )
    : CATEGORY_CHIPS.map(({ value }) =>
        completeCatalog && catalog.fetchStatus === "idle"
          ? value === undefined
            ? completeCatalog.total
            : completeCatalog.results.filter((row) => row.category.value === value).length
          : undefined,
      );
  const failed = needsTotals
    ? (totals.find((query) => unauthenticated(query.error)) ??
      totals.find((query) => query.isError))
    : undefined;
  const busy = needsTotals
    ? totals.some((query) => query.fetchStatus !== "idle")
    : catalog.fetchStatus !== "idle";
  const paused = needsTotals
    ? totals.some((query) => query.fetchStatus === "paused")
    : catalog.fetchStatus === "paused";
  const layout = JSON.stringify([
    counts,
    busy,
    paused,
    totals.map(({ status, fetchStatus, data }) => [status, fetchStatus, data]),
  ]);
  useLayoutEffect(() => onCountsChange(), [onCountsChange, layout]);

  if (counts.every((count) => count === 0)) return null;

  return (
    <>
      <nav className="category-nav" aria-label="分類" aria-busy={busy}>
        {CATEGORY_CHIPS.map(({ value, label }, index) => {
          const total = counts[index];
          return (
            <Link
              tabIndex={0}
              key={label}
              className="chip"
              to="/"
              search={(prev: HomeSearch) => ({
                ...prev,
                ...filters,
                correction,
                category: value,
              })}
              replace
              activeOptions={{ explicitUndefined: true }}
            >
              {label}（{total !== undefined ? total : totals[index].isError ? "測量失敗" : "…"}）
            </Link>
          );
        })}
      </nav>
      <ReadFailure
        error={failed?.error}
        what="分類數量"
        retry={() => void Promise.all(totals.map((query) => query.refetch()))}
        retrying={busy}
        focusTarget="catalog-search-heading"
      />
      {paused && <Loading what="分類數量" paused />}
      {!browsing && <p className="note">括號裡是目錄中各類別的數量，不是這次搜尋命中的筆數。</p>}
    </>
  );
}
