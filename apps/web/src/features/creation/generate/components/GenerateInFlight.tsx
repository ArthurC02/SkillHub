export function GenerateInFlight() {
  return (
    <div role="status" className="notice">
      <p>正在請模型寫這個小工具，然後用與匯入完全相同的那道驗證檢查它。</p>
      <p>
        請保留這個分頁等待結果。若關閉分頁或連線中斷，請先到資產庫核對是否已有新版本，再決定是否重新生成。
      </p>
    </div>
  );
}
