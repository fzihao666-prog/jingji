# 竞迹 P0 数据基础建设

## Why

当前能维护指标别名，但通用测试 Excel 主要按正式名称匹配。力量组仍按动作名称去重，内置动作又统一以 kg 初始化，名称差异和错误的默认单位会影响导入与汇总。此次变更覆盖从来源数据到正式记录的完整路径。

## What Changes

- 统一运动员、项目、队伍和账号关联的解析结果。以既有身份和授权为基础，保持旧文件与历史事实可读。
- 让指标编码、单位、分类、协议版本和别名在测试模板、校对与提交时具有相同含义。
- 让训练计划、力量结果和设备分析使用可追溯的动作编码及适用参数。
- 将确定性单位换算、数值校验、业务去重接入各入口，逐段替换并删除重复实现。

## Capabilities

### New Capabilities

- `athlete-identity-resolution` 统一不同来源的身份归属。
- `test-metric-resolution` 统一指标定义、协议版本与别名匹配。
- `training-exercise-catalog` 管理及使用标准动作和常用参数。
- `measurement-normalization` 统一原始测量到正式事实的转换与校验。

### Modified Capabilities

当前主规格目录为空。进行中的 simplify-coach-data-import、multi-sport-platform-adaptation 和 coach-team-responsibility 已约定的导入回执、项目快照和授权语义继续适用。

## Impact

涉及 shared、服务端人员与导入模块、训练计划、力量、设备和分析读取，以及现有管理界面。网页和小程序沿用既有 API。SQLite 动作关联和约束分阶段迁移；沿用原始来源、历史主键、现有导入流程及运行依赖。
