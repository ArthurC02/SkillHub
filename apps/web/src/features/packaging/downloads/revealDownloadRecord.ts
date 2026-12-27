export function revealDownloadRecord(artifactId: string) {
  const record = document.getElementById(`download-${artifactId.toLowerCase()}`);
  if (record?.getAttribute("aria-current") !== "location") return;
  record.focus({ preventScroll: true });
  record.scrollIntoView?.({ block: "nearest", behavior: "instant" });
}
