# 在线录入弹窗「回填历史值 + 覆盖原记录」规则方案 v3（已实施）

> 相对 v2 的变更：三点待确认项已由用户拍板，其中第 2 点由原推荐的「跳过」改为「新增一条记录」。本版规则已于 2026-12-17 实施完成。
>
> 实施说明：专项训练页「专项测试表现」卡片读的是 `special_test_events`（赛艇距离成绩），与录入覆盖的 `test_sessions`「专项测试」指标是不同数据源，录入成功后该卡片不会自动变化；因此录入入口独立放在专项页「能力与测试」页签，保存后给出文字提示并刷新概览。

## 一、三点决策（已确认 2026-12-17）

| 决策点 | 结论 |
|---|---|
| 专项页入口 | 给专项训练页加「在线录入」按钮，复用同一弹窗并传入测试类型参数，满足「按页面自动取」 |
| 无原记录指标 | 保存时**新增一条记录**（不跳过） |
| 覆盖后溯源 | 保留原「文件导入」来源和导入批次，只改数值并记一条 `audit_log` |

## 二、规则定稿（7 条）

1. **触发时机**：打开弹窗 / 切换运动员 / 改测试日期时回填；用 `dirtyCodes` 标记保护已手工改过的输入框。
2. **取值来源**：按当前页面对应的测试类型（体能页 = 体能测试，专项页 = 专项测试）；同类型同日同 code 多条时取 id 最大那条；该类型下无历史值则输入框保持空。
3. **回填范围**：只回填当前表单 `visibleMetrics` 里的 code；不用其他天的值补、不猜值。
4. **保存语义（逐指标，按页面类型）**：
   - 有原 measurement（同 athlete / date / target_type / code）→ `UPDATE value_num / target_value`，**保留** `source=file_import` 与导入批次，不动 session。
   - 无原 measurement → **INSERT 一条新 measurement**（`source=manual`，不挂导入批次）。归属 session：该类型当天 id 最大的那条 session；当天该类型无任何 session 时新建一条（source=manual）。
   - 不写「力量素质测试」类型；`test_sessions` 不删除。
5. **计数与校验**：回填值计入「已填写 N 项」；仍走数值范围 / min-max / 至少一项的校验，不放宽。
6. **手动清空**：用户删空的输入框被 `dirtyCodes` 保护，改日期再改回也不会填回；切换运动员才重置。
7. **审计**：每次覆盖保存记一条 `audit_log`（action=`OVERWRITE_TEST_HISTORY`），detail 含覆盖项（code / 旧值 / 新值）、新增项（code / 值）、athlete / date / type、操作人；原导入来源与批次保持不变。

## 三、实现清单

前端：
- `src/api.ts`：新增按 `athleteId + date + testType` 取历史值的封装；新增「覆盖保存」提交封装（带 testType）。
- `src/components/PhysicalTestEntryDialog.tsx`：加 `testType` prop；回填 effect + `dirtyCodes` 追踪；保存改走覆盖接口；文案按测试类型显示。
- `src/components/PhysicalTestModule.tsx`：传入 `testType='体能测试'`。
- 专项训练页 `src/pages/SpecialTrainingDashboard.tsx`：加「在线录入」按钮，复用弹窗并传 `testType='专项测试'`；保存后刷新相关卡片。
- CSS：必要时补充按钮位置与回填提示样式。

后端：
- `GET /api/strength-tests`：口径支持按传入类型读取（体能测试、专项测试都要能读，现有为体能测试 + 力量素质测试）。
- 新增历史值接口：`GET /api/strength-tests/history?athleteId&date&testType`。
- 新增覆盖保存接口：按 `(athlete,date,type,code)` 逐条 UPDATE 或 INSERT；含权限校验（`hasAthleteAccess`）、参数校验、`audit_log`。

## 四、验证计划

- 体能训练页：选任晚宁 + 12-15 → 回填 卧拉 70.8 / 深蹲 111.8 / 高翻 78.3 / 卧拉2min 66 / 摄氧 52.5 / 高度 33.2；相对力量、稳定保持时间保持空。
- 专项训练页：选任晚宁 + 12-15 → 回填 卧拉 79.2 / 深蹲 126.3 / 高翻 72.3 / 卧拉2min 61；其余保持空。
- 保存后：对应类型的原 measurement 值被更新，原导入批次保留；另一类型的值不受影响；无原记录的指标填值后新增对应 measurement。
- `npm run check`、相关定向测试、改动的 ESLint 文件通过。

## 五、说明

「新增记录」的 session 归属按「挂到该类型当天已有 session（id 最大），无则新建」处理。若希望每条新增指标独立成一个 session，实施前说明即可调整。

## 六、实施结果（2026-12-17）

已改动文件：
- 后端：`server/strength/strength-test-routes.ts`（GET 支持 `testTypes` 参数；新增 `GET /api/strength-tests/history`、`POST /api/strength-tests/overwrite`）。
- 前端：`src/api.ts`（两个封装）、`src/components/PhysicalTestEntryDialog.tsx`（`testType` + 回填 + `dirtyRef` + 覆盖保存）、`src/components/PhysicalTestModule.tsx`（传体能测试）、`src/pages/SpecialTrainingDashboard.tsx` 与 `src/App.tsx`（专项页入口 + 权限）、两个 CSS。
- 测试：`server/strength/strength-test-context.test.ts` 新增 2 个用例（覆盖保留来源/批次、无原记录新增、类型隔离、审计、非法参数拒绝）。

验证：`npm run check` 通过；改动文件 ESLint 通过；`strength-test-context.test.ts` 5 项全通过；专项页/力量定向测试 27 项通过。CSS 的 6 项 stylelint 为历史遗留问题，本次零新增。
