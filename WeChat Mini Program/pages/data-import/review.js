const PAGE_SIZE = 8;

function isActive(item) {
  return item.resolution !== 'skip' && item.quality !== 'skipped' && !item.payload.valueAutoMerged;
}

function importPersonKey(item) {
  return typeof item.payload.personKey === 'string' ? item.payload.personKey :
    (item.rawAthleteName || '').trim().normalize('NFKC').replace(/⾬/g, '雨').replace(/[\s·•]/g, '');
}

function activePersonKeys(items) {
  return new Set(items.filter((item) => isActive(item) &&
    item.itemType !== 'invalid_row' && item.itemType !== 'scoring_rule').map(importPersonKey));
}

function needsRosterChoice(person) {
  return person.messages.some((message) => message.startsWith('未匹配到队员，请在人员名单中'));
}

function reviewPeople(batch, roster) {
  const active = activePersonKeys(batch.items);
  return batch.athleteCandidates.flatMap((person) => {
    if (person.excluded || !active.has(person.normalizedName)) return [];
    const pending = person.status === 'pending' && !person.confirmed && !person.matchedAthleteId;
    const unmatched = needsRosterChoice(person);
    const candidates = (unmatched ? roster : person.suggested)
      .filter((entry) => !person.team || entry.team === person.team);
    const identityProblem = person.messages.some((message) =>
      /系统运动员编号|档案已停用/.test(message)
    );
    const needsTeam = pending && !person.team;
    const needsMatch = pending && !needsTeam && (unmatched || identityProblem || candidates.length > 0);
    const choices = candidates.map((entry) => ({
      id: entry.id, label: [entry.name, entry.team, entry.gender, entry.birthDate].filter(Boolean).join(' · ')
    }));
    if (unmatched || person.messages.some(message => message.includes('系统运动员编号')))
      choices.push({ id: null, label: '新建运动员档案' });
    choices.push({ id: null, excluded: true, label: '排除此人记录' });
    return [{
      id: person.id, name: person.name, team: person.team, needsTeam, needsMatch,
      isNew: person.status === 'pending' && !needsTeam && !needsMatch && !person.matchedAthleteId,
      needsConfirmation: person.status === 'pending' && !person.confirmed,
      candidates: choices,
      message: needsTeam || needsMatch ? (person.messages[0] || '') : ''
    }];
  });
}

function reviewIssues(batch) {
  return batch.items.filter((item) => isActive(item) &&
    (item.quality === 'error' || item.itemType === 'invalid_row'));
}

function sourceFields(item) {
  const row = item.payload.sourceRow;
  if (!row || item.payload.sourceRowOutdated || item.payload.valueReviewDecision ||
    item.payload.valueMergedInto || item.payload.valueReviewMemberOf) return [];
  return (row.columns || []).filter(([name]) => !['系统运动员编号', '运动员编号', '编号'].includes(name)).map(([name, column]) => ({
    name, value: String(row.values[column] ?? ''),
    date: /^(?:测量|测试|发生|评估|训练|出生|复查)?日期/.test(name)
  }));
}

function issuePreview(item) {
  return {
    id: item.id, source: `${item.sourceSheet} · ${item.sourceAddress}`,
    title: [item.athleteName || item.rawAthleteName, item.metricLabel || item.exerciseName || item.sessionLabel, item.eventDate]
      .filter(Boolean).join(' · ') || '原始记录',
    value: item.valueNum == null ? '' : `${item.valueNum} ${item.unit || ''}`.trim(),
    messages: item.messages.filter((message) => !message.includes('原日期缺失，已使用')),
    canEdit: sourceFields(item).length > 0 || (item.payload.sessionChoices || []).length > 0
  };
}

module.exports = { PAGE_SIZE, needsRosterChoice, reviewPeople, reviewIssues, issuePreview, sourceFields };
