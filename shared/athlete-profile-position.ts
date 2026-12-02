export function isLegacyVolleyballPosition(project: string, value: string) {
  if (project !== 'VOLLEYBALL') return false;
  const position = value.normalize('NFKC').trim();
  return (
    /^(?:主攻(?:手)?|副攻(?:手)?|二传(?:手)?|接应(?:二传)?|自由人|自由防守队员)$/.test(position) ||
    /^(?:\d{1,2}\s*号(?:位)?|#\s*\d{1,2})$/.test(position)
  );
}

export function athleteProfilePosition(project: string, eventItem: string, position: string) {
  if (!isLegacyVolleyballPosition(project, eventItem)) return { eventItem, position };
  // 旧合并列曾把排球位置写入小项。已有独立位置优先，原档案记录由编辑操作修正。
  return { eventItem: '', position: position.trim() ? position : eventItem.trim() };
}
