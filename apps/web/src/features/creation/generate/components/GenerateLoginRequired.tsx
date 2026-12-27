import { ReadFailure } from "../../../../shared/ui/LoginRequired";
import { unauthenticated } from "../../../../shared/ui/LoginRequired.model";

export function GenerateLoginRequired({ error, what }: { error: unknown; what: string }) {
  if (!unauthenticated(error)) return null;
  return (
    <>
      <p className="note">
        重新登入會重新載入頁面，目前的任務描述、流程圖與參考選擇不會自動保存。
        請先複製任務描述，登入後再確認圖片與參考小工具。{" "}
        <button
          type="button"
          onClick={() => {
            const task = document.getElementById("generate-task");
            if (task instanceof HTMLTextAreaElement) {
              task.focus();
              task.select();
            }
          }}
        >
          選取任務描述以便複製
        </button>
      </p>
      <ReadFailure error={error} what={what} />
    </>
  );
}
