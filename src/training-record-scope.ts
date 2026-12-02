import type { PageKey } from './components/AppShell';

/** 只有直接消费全局训练记录的页面发起查询；专项页共用同一项目范围。 */
export function needsTrainingRecords(page: PageKey) {
  return page.startsWith('special-') && page !== 'special-overview' && page !== 'special-schedule';
}
