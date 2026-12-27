WITH bounds AS (
    SELECT :from::timestamptz AS lo, :to::timestamptz AS hi
), weeks AS (
    SELECT day::date AS week_start_utc,
           greatest(day AT TIME ZONE 'UTC', lo) AS period_start,
           least((day + interval '1 week') AT TIME ZONE 'UTC', hi) AS period_end,
           day AT TIME ZONE 'UTC' < lo
             OR (day + interval '1 week') AT TIME ZONE 'UTC' > hi AS partial_week
    FROM bounds
    CROSS JOIN LATERAL generate_series(
        date_trunc('week', lo AT TIME ZONE 'UTC'),
        date_trunc('week', hi AT TIME ZONE 'UTC'),
        interval '1 week'
    ) AS calendar(day)
    WHERE lo < hi AND day AT TIME ZONE 'UTC' < hi
), met_versions AS (
    SELECT DISTINCT r.skill_version_id,
           date_trunc('week', coalesce(e.evaluated_at, e.created_at) AT TIME ZONE 'UTC')::date
             AS week_start_utc
    FROM evaluations e
    JOIN runs r ON r.id = e.run_id AND r.workspace_id = e.workspace_id
    CROSS JOIN bounds
    WHERE e.status = 'completed' AND e.overall = 'met'
      AND coalesce(e.evaluated_at, e.created_at) >= lo
      AND coalesce(e.evaluated_at, e.created_at) < hi
), downloaded_versions AS (
    SELECT DISTINCT a.skill_version_id,
           date_trunc('week', d.downloaded_at AT TIME ZONE 'UTC')::date AS week_start_utc
    FROM download_records d
    JOIN download_artifacts a
      ON a.artifact_id = d.artifact_id AND a.workspace_id = d.workspace_id
    CROSS JOIN bounds
    WHERE a.skill_version_id IS NOT NULL
      AND d.downloaded_at >= lo AND d.downloaded_at < hi
), outcomes AS (
    SELECT m.skill_version_id, m.week_start_utc
    FROM met_versions m
    JOIN downloaded_versions d USING (skill_version_id, week_start_utc)
)
SELECT w.week_start_utc, w.period_start, w.period_end,
       (SELECT count(*) FROM met_versions m
        WHERE m.week_start_utc = w.week_start_utc) AS met_versions,
       (SELECT count(*) FROM downloaded_versions d
        WHERE d.week_start_utc = w.week_start_utc) AS downloaded_versions,
       (SELECT count(*) FROM outcomes o
        WHERE o.week_start_utc = w.week_start_utc) AS met_and_downloaded_versions,
       w.partial_week,
       '平台曾判定符合與下載紀錄的同週交集，按精確版本去重；不等於使用者確認驗收、傳輸完成或成功安裝。'
       '評估按 evaluated_at 記週，缺值回退 created_at；包含已被取代的符合評估。'
       'Bundle 套件沒有單一版本時不列入。零只表示此區間內沒有符合紀錄，不證明收集管線正常或已有真人參與。'
         AS note
FROM weeks w
ORDER BY w.week_start_utc;
