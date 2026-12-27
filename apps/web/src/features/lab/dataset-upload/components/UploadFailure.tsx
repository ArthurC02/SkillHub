import { useRef } from "react";
import type { SessionNotReadyError } from "../../../../core/api/client";
import { ReadFailure } from "../../../../shared/ui/LoginRequired";
import { isWriteResultUnknown, type Dataset } from "../../lab.service";
import { roundedBytes, uploadErrorSentence } from "../upload.model";
import { useContinuationFocus } from "../../../../shared/ui/useContinuationFocus";
import "./UploadFailure.css";

export function UploadFailure({
  error,
  fileName,
  datasets,
  onRetryRead,
  reading,
  blockedError,
  submittedAt,
}: {
  error: unknown;
  fileName: string | undefined;
  datasets: Dataset[] | undefined;
  onRetryRead: () => void;
  reading: boolean;
  blockedError?: SessionNotReadyError;
  submittedAt: number;
}) {
  const unknown = Boolean(error) && isWriteResultUnknown(error);
  const message = useRef<HTMLParagraphElement>(null);
  useContinuationFocus(String(submittedAt), unknown && !blockedError, message);
  return (
    <>
      <ReadFailure error={error} what="上傳">
        <section className="dataset-upload-outcome" aria-label="上傳結果">
          <p ref={message} role="alert" tabIndex={-1}>
            {uploadErrorSentence(error)}
          </p>
          {fileName && <p className="note">送出檔案：{fileName}</p>}
          {unknown && (
            <>
              <h2 id="dataset-upload-result-heading" tabIndex={-1}>
                伺服器目前回報的檔案
              </h2>
              <button
                type="button"
                disabled={reading}
                onClick={() => {
                  onRetryRead();
                  document.getElementById("dataset-upload-result-heading")?.focus();
                }}
              >
                重新確認檔案清單
              </button>
              {datasets ? (
                datasets.length > 0 ? (
                  <ul className="file-tree" data-role="evidence">
                    {datasets.map((dataset) => (
                      <li key={dataset.dataset_id}>
                        {dataset.file_name}（{roundedBytes(dataset.size_bytes)}）
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p role="status">目前清單沒有檔案。</p>
                )
              ) : (
                <p role="status">檔案清單尚未確認。</p>
              )}
            </>
          )}
        </section>
      </ReadFailure>
      <ReadFailure error={blockedError} what="上傳" />
    </>
  );
}
