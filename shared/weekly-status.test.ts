import {it,expect} from 'vitest'
import {weeklyStatus} from './weekly-status.js'
import {weekDate,planWeekPeriods,emptyPlanWeek} from './team-plan-week.js'
import type {TeamPlan} from './team-plan.js'
it('跨年周按首次填齐时间统计，休息计入，空白不计入',()=>{
 const week='2026-12-28'
 const slots=emptyPlanWeek()
 for(let i=0;i<7;i++)for(const p of planWeekPeriods) slots.slots[weekDate(week,i)+':'+p.code]='rest'
 const plan=(publishedAt:string,partial=false)=>({publishedAt,status:'published',data:{goal:'',focus:'',overrides:[],sessions:[],week:{...slots,slots:{...slots.slots,'2026-12-31:evening':partial?'unscheduled':'rest'}}}} as Pick<TeamPlan, 'status' | 'publishedAt' | 'data'>)
 const cutoff=Date.parse('2026-12-29T00:00:00+08:00')
 const late=plan('2026-12-28T16:00:00Z')
 const early=plan('2026-12-28T15:59:59Z')
 const partial=plan(early.publishedAt!,true)
 expect(weeklyStatus(week,[partial],cutoff-1).status).toBe('待填写')
 expect(weeklyStatus(week,[partial],cutoff)).toMatchObject({status:'未填写',missing:['周四晚上']})
 expect(weeklyStatus(week,[late,{...partial,status:'archived'}],cutoff).status).toBe('超时填写')
 expect(weeklyStatus(week,[late,{...early,status:'archived'}],cutoff).status).toBe('按时填写')
})


