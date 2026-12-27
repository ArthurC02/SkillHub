import { useId } from "react";
import { userFacingReason } from "../../../core/api/client";
import { useVersionDiff } from "../evaluation.service";
import { Loading } from "../../../shared/ui/Loading";
import { ReadFailure } from "../../../shared/ui/LoginRequired";
import { Reveal } from "../../../shared/ui/Reveal";

const FILE_CHANGE_LABEL = new Map([
  ["added", "已新增"],
  ["removed", "已移除"],
  ["modified", "已修改"],
]);

export function VersionDiff({ url }: { url: string }) {
  const id = useId();
  return (
    <section id={id} tabIndex={-1} aria-label="版本差異">
      <VersionDiffContent url={url} focusTarget={id} />
    </section>
  );
}

function VersionDiffContent({ url, focusTarget }: { url: string; focusTarget: string }) {
  const diff = useVersionDiff(url);
  if (diff.invalidURL) {
    return <ReadFailure error={new Error("位置不在平台內。")} what="版本差異" />;
  }
  if (diff.isPending) return <Loading what="版本差異" paused={diff.fetchStatus === "paused"} />;
  if (diff.error) {
    const reason = userFacingReason(diff.error);
    return (
      <ReadFailure
        error={diff.error}
        what="版本差異"
        retry={() => void diff.refetch()}
        retrying={diff.fetchStatus !== "idle"}
        paused={diff.fetchStatus === "paused"}
        focusTarget={focusTarget}
      >
        {reason && <p role="alert">{reason}</p>}
      </ReadFailure>
    );
  }
  if (diff.data.files.length === 0) return <p>兩個版本的檔案內容相同。</p>;

  return (
    <ul className="file-tree">
      {diff.data.files.map((f) => (
        <li key={f.path}>
          <code>{f.path}</code> · {FILE_CHANGE_LABEL.get(f.status) ?? "變更類型未知"}
          {f.diff ? (
            <pre className="diff">
              <Reveal text={f.diff} />
            </pre>
          ) : (
            <p className="note">未提供逐行差異。</p>
          )}
        </li>
      ))}
    </ul>
  );
}
