# 体能训练页：测试周期选择扩展方案（已实施）

> 已按本方案实施：日/周/月之外新增「自定义」和「最近六次」；最近六次采用严格六日期白名单，范围跟随当前运动员/队伍，训练数据同样跟随自动对应区间。

## 一、现状

- 体能训练页（`src/pages/TrainingDashboards.tsx`）使用 `useStrengthOverviewCalendar()`（`src/pages/StrengthOverviewCalendar.tsx`）。
- 目前周期只有 **日 / 周 / 月** 三档，`from`/`to` 由锚点日期 `date` 按日历推导：
  - 日：`date` 当天；周：所在周一至周日；月：所在月 1 日至月末。
- `from`/`to` 是全页统一口径，同时驱动：训练计划、出勤/负荷汇总、SRPE、训练 session、测试成绩、体能能力画像、体能测试卡片、冠军模型。
- 测试成绩来自 `GET /api/strength-tests`（默认读取「力量素质测试 + 体能测试」），后端支持省略 `from`/`to` 读取全历史（`strengthReadScope` 已允许）。

用户诉求：体能测试往往几个月一次，现有日/周/月粒度不适用。需要在此基础上增加：

1. **自定义起止日期**：手工选择开始日期和结束日期。
2. **不限制日期的最近六次测试结果**：按实际测试日期自动对应出 `from`/`to`。

## 二、口径定义（建议）

| 概念 | 建议口径 |
| --- | --- |
| “一次测试” | 当前查询范围内一个**不同的测试日期**（`testDate`），同一天多名运动员/多个 session 算同一次 |
| 范围 | 跟随页面当前选择：选了运动员则只取该运动员；未选则取当前队伍全部运动员 |
| 类型 | 与体能测试卡片一致：力量素质测试 + 体能测试（不混入专项测试） |
| 最近六次 | 全部历史测试日期去重后按日期倒序取前 6 个（不足 6 次则取全部） |
| 日期自动对应 | `from = 第 6 近的测试日期`，`to = 最近一次测试日期` |
| 严格六次 | 建议增加 `testDates` 白名单：即使两个测试日期之间夹着其他日期，也只显示这 6 个日期的测试，真正等于“最近六次测试结果” |

> 备选：只把 `from/to` 设为六次首尾日期、不做白名单。优点改动更小；缺点区间内多余测试会被带进来，严格说不是“六次”。建议采用上面的白名单口径。

## 三、交互方案

在现有工具栏「回到今日 + 日期 + 日/周/月」后追加两个模式按钮：

- `自定义`：选中后显示两个日期输入框（开始、结束），`max/min` 互相约束；确认后 `from/to` 直接取输入值。
- `最近六次`：选中后系统自动读取历史测试日期，回填 `from/to`；工具栏显示 `2026-11-15 — 2026-12-15（共 6 次）` 和 6 个日期 chip，日期只读（想改则切回自定义）。
- 日/周/月保持原行为；切换模式时保留各自上次的选择，避免来回切换丢失输入。

日历网格：日/周/月模式照常显示；自定义与最近六次模式下隐藏周/月网格（跨度可能横跨数月，周视图没有意义），保留工具栏。

## 四、数据流与改动点

1. `src/pages/StrengthOverviewCalendar.tsx`
   - `period` 扩展为 `'day' | 'week' | 'month' | 'custom' | 'last6'`。
   - 新增 `customRange` state、`lastSix` state（日期数组）、`setCustomRange` / `setLastSix`。
   - `from/to` 派生规则：custom → 自定义值；last6 → `lastSix[last] ~ lastSix[0]`；其余沿用原逻辑。
   - `toolbar` 增加两个模式按钮与两套输入/只读展示；`renderCalendar` 在 custom/last6 下返回空或只保留图例。
2. `src/api.ts`
   - 新增 `strengthTestDates(athleteIds, testTypes?)`：复用 `GET /api/strength-tests?athleteIds=…`（**不传 from/to**），只取 `testDate` 去重排序。**不需要改后端**。
3. `src/pages/TrainingDashboards.tsx`
   - 用扩展后的 hook；当模式切到 `last6` 或运动员/项目/队伍变化时调用 `strengthTestDates`，写入 `lastSix`。
   - `periodTests` 在 `last6` 模式下追加白名单过滤：`lastSix.includes(test.testDate)`。
   - 传给 `PhysicalTestModule` / `AbilityProfile` / `PhysicalChampionModel` 的 `from/to` 不变，仍是自动对应后的区间。
   - 卡片描述文案带上模式（如 `最近六次 · 2026-11-15 — 2026-12-15`）。
4. 样式：`src/pages/SpecialTrainingPage.css` 或对应页面 CSS，补模式按钮、日期 chip 样式。
5. 测试：`src/pages/TrainingDashboards.test.ts`（若无则新建）覆盖：六次日期推导、不足六次、切换运动员重算、自定义区间校验。

## 五、风险与边界

- 全历史查询在测试记录极多时可能偏大；当前数据量（数百条）可接受，后续可加后端 `GET /api/strength-tests/dates` 只返回日期数组优化。
- 队伍视图下六次日期是“全队测试日并集”，可能与单个运动员的测试节奏不一致；单击某运动员后自动按该运动员重算。
- 最近六次是“按测试日期”，不是“按每人最近六条成绩”；同一天多人测试仍算一次。
- 画像/标准对比仍按当前区间取每人最近有效实测，逻辑不变。

## 六、待确认

1. 最近六次按“当前选择范围”（建议）还是固定按全队？
2. 是否采用严格六日期白名单（建议）还是只用首尾日期区间？
3. 训练数据（计划/SRPE/出勤）是否也跟随自动日期区间？（建议：跟随，避免同一页出现两套周期）

实施记录：改动 `StrengthOverviewCalendar.tsx`（新增两模式与日期派生）、`api.ts`（`strengthTestDates`）、`TrainingDashboards.tsx`（最近六次拉取与白名单过滤）、`StrengthOverview.css`；`npm run check` 与 ESLint 通过，定向测试通过。
