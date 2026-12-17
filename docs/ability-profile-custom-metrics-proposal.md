# 方案②审查：让体能能力画像支持自定义体能测试指标

> 状态：**待审查，尚未实施**。本文只做方案评估，不改任何代码。
> 目标：让模板导入的体能测试指标（如"最大力量卧拉1RM""相对摄氧量"等自定义指标）能在「团队/个人体能能力画像」中显示。

## 一、问题定位（已实证）

画像和右侧体能测试卡片是两套独立取数口径：

| 维度 | 体能测试卡片（已能显示） | 体能能力画像（当前为空） |
|---|---|---|
| 组件 | `src/components/PhysicalTestModule.tsx` | `src/pages/TrainingDashboards.tsx` 的 `AbilityProfile` |
| 指标清单 | `strengthMetricCatalog()`：内置固定 + 项目字典自定义 | `configuredMetrics()`：仅 `STRENGTH_METRICS` 内置固定清单 |
| 取值来源 | 内置读 `test.metrics[key]`，自定义读 `test.extraMetrics[code]` | 只读 `test.metrics[key]` |
| 自定义指标 | 支持 | **不支持**（`custom_import_*` / `excel_global_*` 映射不到内置 key） |

结论：导入的 8 个体能测试指标全部落在 `extraMetrics`，画像链路完全读不到，因此显示"当前周期暂无体能测试"。

## 二、改造思路

**复用卡片已有的成熟逻辑，不另造轮子**：画像从"固定清单 + 内置取值"改为"卡片同款指标目录 + 卡片同款取值函数"。

核心是三个现成能力：
1. `api.strengthTestMetrics(project)` —— 异步拉取项目指标目录（内置 + 自定义），卡片已在用；
2. `metricValue(test, metric)` —— 同时读 `test.metrics[key]` 和 `test.extraMetrics[code].value`；
3. `latestMetricTests(tests, metric)` —— 每人取最近一条有效实测（和内置同规则）。

## 三、逐处改动方案（修改前 → 修改后）

涉及文件：`src/pages/TrainingDashboards.tsx`（画像逻辑集中在此文件）。

### 改动 1：画像指标清单改为卡片同款目录

位置：`AbilityProfile` 组件（约 157 行）与 `displayMetrics`（约 542 行）。

- 修改前：`displayMetrics = metricsFromTests(selectedTests, project)`，内部遍历 `configuredMetrics(project)`（固定内置清单）。
- 修改后：组件内用 `useState<StrengthCatalogMetric[]>` + `useEffect` 调 `api.strengthTestMetrics(project)` 拉目录（带 `legacyCatalog` 兜底，与卡片 `PhysicalTestModule:123-137` 写法一致）；`metricsFromTests` 改为接收目录参数。

### 改动 2：`metricsFromTests` 支持自定义编码

位置：`src/pages/TrainingDashboards.tsx:84-106`。

- 修改前：
  ```ts
  function metricsFromTests(tests, project) {
    return configuredMetrics(project).flatMap((definition) => {
      const rows = latestStrengthMetricTests(tests, definition.key).map((test) => ({
        value: Number(test.metrics[definition.key]),
        target: test.targets[definition.key],
      }));
      ...
      return [{ key: definition.key, label: definition.label, unit: definition.unit, value, sampleCount, score }];
    });
  }
  ```
- 修改后（要点）：
  ```ts
  function metricsFromTests(tests, catalog: StrengthCatalogMetric[]) {
    return catalog.flatMap((metric) => {
      // 内置读 metrics[key]，自定义读 extraMetrics[code]
      const rows = latestMetricTests(tests, metric).map((test) => ({
        value: metricValue(test, metric),
        target: metricTarget(test, metric),
      }));
      const valid = rows.filter((r) => typeof r.value === 'number' && Number.isFinite(r.value));
      if (!valid.length) return [];
      ...
      return [{ key: metric.key ?? metric.code, label: metric.label, unit: metric.unit, value, sampleCount, score }];
    });
  }
  ```

### 改动 3：`CurrentMetric.key` 类型放宽

位置：`src/pages/TrainingDashboards.tsx:57-63`。

- 修改前：`key: StrengthMetricKey;`
- 修改后：`key: string;`（自定义指标无 `StrengthMetricKey`，用 code 作唯一键；`AbilityProfile` 里 `key={metric.key}` 天然兼容）。

### 改动 4：复用两个工具函数

位置：`src/components/PhysicalTestModule.tsx:54-107`。

- `legacyCatalog` / `metricValue` / `metricTarget` / `latestMetricTests` 目前是模块内私有函数。
- 方案：抽到 `src/components/strength-test-samples.ts`（已有 `latestStrengthMetricTests` 的同类文件）导出复用，卡片和画像共同引用；避免在画像里复制一份。
- 这样卡片代码也会跟着小改（改为 import），但逻辑不变、行为不变。

## 四、关键风险与待确认点（重要）

1. **指标数量可能过多**：目录会把项目下所有"体能测试 + 力量素质测试"字典指标都列出。若某项目配置了几十个指标，画像会变成一长串，失去"画像"的聚焦性。
   - 建议：画像只展示**当前周期有实测值**的指标（上面的 `if (!valid.length) return []` 已实现），且可提供"取前 N 项 / 按分组"的收敛选项 —— 需确认是否要加限制。

2. **达成率方向问题**：现有 score 公式 `value / target * 100` 对"越低越好"的指标（如时间类：稳定保持时间、折返跑秒数）方向是反的。当前内置清单 `direction` 都是 `higher_better` 所以没暴露；自定义字典指标带 `direction`，方案应顺带按 `metric.direction` 处理：
   - `higher_better`：`value / target * 100`
   - `lower_better`：`target / value * 100`
   - `neutral` / 无 target：score = null（显示实测值，不显示达成率）
   - 需确认是否纳入本次范围。

3. **自定义指标无目标值**：导入数据的 `extraMetrics.target` 基本为 null，因此这些指标 score 为 null，画像摘要区（相对达成/优先关注）会显示"已展示实测成绩，填写目标后可查看达成率"。这是**合理降级**，不是 bug。若要让自定义指标也能算达成率，需要在测试模板里给它们配目标值 —— 属另一件事。

4. **异步加载与兜底**：画像改为异步拉目录后，首次渲染先用 legacy 兜底目录，目录到达后重算。需保证 `project` 切换时清理旧请求（与卡片同样的 `ignored` 标志），避免竞态。

5. **团队口径**：画像标题"团队体能能力画像"下，value 是所有有实测运动员的平均值（`(sum)/values.length`），sampleCount 显示人数。自定义指标沿用此口径，无变化。

## 五、验证计划

1. `npm run check` 类型检查通过。
2. 定向测试：`strength-read-scope.test.ts`、`strength-test-context.test.ts` 通过；如新增工具函数，补对应单测。
3. 真实数据验证：用女子双桨组 12-15 的体能测试数据，确认画像能列出"最大力量卧拉1RM""相对摄氧量"等指标，且数值与库中一致。
4. 页面实操（需用户确认后）：刷新 `.`，选周/月覆盖 12-15，确认画像出图；不在本轮自动执行。

## 六、影响面

- 仅改前端 `src/pages/TrainingDashboards.tsx` 与 `src/components/PhysicalTestModule.tsx`（+ 可能新增 `strength-test-samples.ts` 导出）。
- 不改后端、不改数据库、不改导入逻辑。
- 不改变右侧体能测试卡片的行为（仅抽函数复用）。

## 七、审查结论

技术可行，改动集中在前端两个文件，风险可控。**需你拍板三点**：
- A. 画像指标是否需要限制数量/按分组收敛？
- B. 达成率是否按 `direction` 修正方向（建议纳入）？
- C. 自定义指标无目标值 → 只显示实测、不显示达成率，是否接受（建议接受）？

确认后我再实施。
