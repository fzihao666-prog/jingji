// 测试日期下拉只列出指定队伍范围内真实有上传成绩的日期。
export function teamTestDays(
  tests: Array<{ athleteId: number; day: string; kind: string; value?: number | null }>,
  athleteIds: Set<number>,
  kind: 'fitness' | 'fms'
) {
  return [
    ...new Set(
      tests
        .filter((t) => t.kind === kind && athleteIds.has(t.athleteId) && t.value != null)
        .map((t) => t.day)
    ),
  ]
    .sort()
    .reverse();
}
