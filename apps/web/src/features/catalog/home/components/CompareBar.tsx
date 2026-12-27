import { Link } from "@tanstack/react-router";
import { MAX_COMPARE } from "../../../skill";
import "./CompareBar.css";

export function CompareBar({ selected }: { selected: string[] }) {
  if (selected.length === 0) return null;

  return (
    <div className="compare-bar">
      {selected.length >= 2 ? (
        <Link tabIndex={0} to="/compare" search={{ ids: selected.join(",") }}>
          並排比較這 {selected.length} 個小工具
        </Link>
      ) : (
        <p className="note">再選 1 個小工具，即可並排比較靜態資料。</p>
      )}
      <Link tabIndex={0} to="/" search={(previous) => ({ ...previous, compare: undefined })}>
        清除比較選擇
      </Link>
      {selected.length >= MAX_COMPARE && (
        <p className="note" id="compare-limit">
          已經選滿 {MAX_COMPARE}{" "}
          個，並排比較最多就是這麼多；其餘的勾選框會停用，取消一個才能改選別的。
        </p>
      )}
    </div>
  );
}
