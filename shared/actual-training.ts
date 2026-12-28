export type ActualDay = {
  id: number;
  name: string;
  date: string;
  status: string;
  missing: string[];
  review: string[];
};
export type ActualTeam = {
  id: number;
  name: string;
  project: string;
  coaches: { id: number; name: string; leader: string }[];
  days: ActualDay[];
};
export function actualStatus(
  today: string,
  date: string,
  total: number,
  missing: string[],
  review: string[],
  rest: boolean
) {
  if (review.length) return '未关联';
  if (!total) return rest ? '休息' : '无计划';
  if (!missing.length) return '已报';
  if (date === today) return '待上传';
  return missing.length === total ? '未报' : '部分缺失';
}
