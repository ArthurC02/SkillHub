import { Reveal } from "../../../../shared/ui/Reveal";
import { runStatusLabel } from "../../../runs";
import { Link } from "@tanstack/react-router";
import {
  readToolObservation,
  fetchStatusLabel,
  observationEvaluationLabel,
  criterionResultLabel,
  criterionCountsText,
} from "../tool-observation.model";

export function ToolObservation({ raw }: { raw: string }) {
  const parsed = readToolObservation(raw);
  if (parsed.kind === "fetch") {
    const f = parsed.fetch;
    const text = typeof f.text === "string" ? f.text : undefined;
    return (
      <>
        <span className="creation-text">
          讀取網頁 {f.url}：{fetchStatusLabel(f.status)}
          {f.bytes !== undefined && `（${f.bytes} 位元組）`}
        </span>
        {!!text && (
          <details>
            <summary>讀到的網頁內容（{[...text].length} 字）</summary>
            <pre className="skill-md">
              <Reveal text={text} />
            </pre>
          </details>
        )}
      </>
    );
  }
  if (parsed.kind === "run") {
    const asRun = parsed;
    const results = asRun.evaluation?.criterion_results ?? [];
    return (
      <>
        <span className="creation-text">
          試跑結果：{runStatusLabel(asRun.execution_status)}；評估：
          {observationEvaluationLabel(asRun.evaluation)}
          {results.length > 0 && `（${criterionCountsText(results)}）`}
        </span>
        <Link to="/runs/$runId" params={{ runId: asRun.run_id }}>
          查看這次試跑結果
        </Link>
        {!!asRun.evaluation?.summary && (
          <span className="creation-text">{asRun.evaluation.summary}</span>
        )}
        {results.length > 0 && (
          <ul>
            {results.map((c, i) => (
              <li key={i}>
                {criterionResultLabel(c.result)}：{c.text}
                {!!c.reason && `——${c.reason}`}
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }
  return (
    <>
      <span className="creation-text">{raw}</span>
      {parsed.kind === "raw" && parsed.run_id && (
        <Link to="/runs/$runId" params={{ runId: parsed.run_id }}>
          查看這次試跑結果
        </Link>
      )}
    </>
  );
}
