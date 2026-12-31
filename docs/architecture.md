# 竞迹系统架构
测功仪子项的 ergMode、ergSplit 保存在计划 JSON。专项实际的 ergItems 按计划子项 ID 校验后随同一个人课次事务保存，training_session 上下文与 attempt_order 关联子项顺序。标准距离成绩沿用原统计，其余通过 /api/special-tests/erg 的 details=1 按日期、人员、来源及训练规格查询。

> 本文描述当前代码库的实际架构、模块边界、核心数据流和演进约束。
>
> 基准日期：2026-10-27。若本文与代码不一致，以代码和数据库迁移结果为准，并应同步修订本文。

## 1. 系统定位与边界

竞迹是多项目训练监控与运动员管理平台，首批适配赛艇、皮划艇、激流、公路自行车、场地自行车及排球。系统围绕运动员建立组织权限、专项训练、体能训练、测试评估、伤病恢复和训练分析能力。

当前代码库交付一个网页应用和一个同进程 API 服务：

- 浏览器端负责登录、页面编排、交互编辑、图表展示和文件下载；
- API 服务负责身份认证、权限裁剪、业务校验、数据聚合、文件导入、AI 调用和 Excel 生成；
- SQLite 保存业务数据；
- 本地文件系统保存运动员照片、JWT 密钥和数据库文件；
- 外部兼容 OpenAI Chat Completions 协议的模型用于生成体能训练和识别训练结果；
- AI 调用集中经过 `server/core/ai-client.ts`。每次供应商尝试前在同一 SQLite 事务检查全站开关、按北京时间划分的每日预算和账号限额，写入预占记录。回包后按用量结算，未知结果保留预占，且断线或超时不会自动补发。管理接口限 DMD，预算修改与审计同事务提交。账本只保存调用元数据，不存请求或模型回复正文。
- Web Bluetooth 直接运行在浏览器内，目前不经过 API，也不写入业务数据库。

以下内容不属于当前稳定架构边界：

- `dist/` 是构建产物，不是源代码；
- `data/`、`tmp/` 中的运行时数据不应被当成程序定义；
- 浏览器蓝牙页目前是设备通信试验入口，不是正式的数据采集管道。

## 2. 架构总览

```mermaid
flowchart LR
    U[浏览器用户] --> FE[React 单页应用]
    FE -->|JSON / multipart / 文件下载| API[Express API]
    FE -->|Web Bluetooth| BLE[训练设备]

    API --> AUTH[认证与权限裁剪]
    API --> DOMAIN[业务用例与校验]
    API --> ANALYTICS[指标聚合与项目模型]
    API --> IMPORT[Excel / AI 导入]

    AUTH --> DB[(SQLite)]
    DOMAIN --> DB
    ANALYTICS --> DB
    IMPORT --> DB

    IMPORT --> AI[外部 AI 模型]
    DOMAIN --> FILES[本地照片与密钥]
    API -->|生产环境静态托管| DIST[dist 前端产物]
```

系统采用模块化单体形态：前端、API、数据库访问和分析模型位于同一仓库，生产环境由一个 Node.js 进程提供 API、上传文件和前端静态资源。

## 3. 运行拓扑

### 3.1 开发环境

```text
浏览器 :5173
   │
   ├── Vite 提供前端与热更新
   └── /api 代理到 Express :8787

Express :8787
   ├── SQLite：data/training-monitor.db
   ├── 照片：data/uploads/athlete-photos/
   └── JWT 密钥：环境变量或 data/.jwt-secret
```

`npm run dev` 由 `server/dev.ts` 同时启动 Vite 与 `tsx watch server/index.ts`，并在启动前检查 5173、8787 端口是否可用。

### 3.2 生产环境

`npm run build` 先执行 TypeScript 项目构建，再由 Vite 生成 `dist/`。`npm run start` 启动 `server/index.ts`：

1. `/api/*` 由 Express 处理；
2. `GET /api/athletes/:id/photo` 校验登录和运动员访问权限后返回照片；
3. 存在 `dist/` 时由 Express 托管静态资源；
4. 非 API 路径回退到 `dist/index.html`，支持单页应用刷新。

生产环境中 Express 默认只监听 `127.0.0.1:8787`，由同机 Nginx 在 HTTPS 域名上统一接入。仓库提供不含真实配置的 `deploy/nginx/jingji.conf.example`：它将 `/api/`、`/uploads/` 与 SPA 静态资源代理到同一 Express 进程，并传递 `Host` 与 `X-Forwarded-*` 头。Nginx 是唯一受信任的本机反向代理；应用仅信任直接连接的一跳，来源限于回环地址及当前生产 Docker 网关 `172.18.0.1`，不信任其他容器、整个内网网段或转发头内的额外代理。Nginx 将客户端实际 IP 追加到 `X-Forwarded-For`，应用按该 IP 执行登录限流，避免所有用户共用 Docker 网关的次数。公网不得开放 8787；重建 Docker 网络后若网关变化，须核对日志并同步 `server/core/trusted-proxy.ts` 的精确地址。

Docker 部署时，`compose.yaml` 显式覆盖 `HOST=0.0.0.0` 与 `PORT=8787`，让容器网卡接收 Docker 转发；宿主机发布端口仍限制为 `127.0.0.1:8787`。容器内部和宿主机发布检查均访问 `/health`，验证服务与数据库可用；内部健康不代表宿主机端口转发可用。Compose 配置须单独同步到服务器。

运动员照片默认存放在容器的 `/app/data/uploads/athlete-photos`，由 `./data:/app/data` 挂载持久化。数据库保存照片文件名，网页和小程序通过同一鉴权接口获取照片。照片目录排除在 Git 和镜像构建上下文之外。

微信小程序生产配置必须使用这个 HTTPS 域名作为唯一基础地址。微信公众平台需要将该域名分别登记为 request、uploadFile 和 downloadFile 合法域名，以保证 API、照片上传和照片/背景资源不分流。数据库、上传目录和 JWT 密钥必须纳入备份。

Gitee Go 的 `deploy/gitee-go-pipeline.yml` 执行静态检查、小程序契约、Vitest 回归和构建，随后归档本次提交源码。手动确认发布阶段后，专用构建主机的 Agent 校验本次构建制品与主分支标记，以完整提交 SHA 构建并推送 ACR 镜像，再经 `scripts/gitee-release.sh` 调用既有 `scripts/release.sh --tag` 部署到 ECS；生产 ECS 不接收源码或执行镜像构建。Gitee 不再通过 PM2 单独替换前端；凭据、主机组与 SSH 主机公钥在平台或发布主机配置。发布后的 HTTP 检查访问 `/health` 验证数据库连接，并设置超时和有限重试。

生产发布脚本 `scripts/release.sh` 在服务器部署目录持有 `flock` 发布锁，通过临时 Compose 配置拉取并尝试替换容器，待 Compose 健康状态、HTTP 与静态分包检查通过后，更新正式 `.env.compose` 并原子更新 `.release-successful-images` 成功版本记录，再保留当前版与上一成功版并清理本仓库其余未被容器引用的 SHA 镜像。发布失败保留原正式配置和成功记录，恢复旧分包指针；若已尝试替换容器，按提示手动恢复。无法确认上一成功版时跳过清理。清理仅作用于 ECS 镜像标签，不涉及 ACR、数据目录、备份或其它服务；清理失败不改变部署成功状态。

赛艇测功仪通过 /api/special-tests/erg 在授权运动员范围内按测试协议、项目、日期批量读写 test_sessions 和 test_measurements，分段与总成绩共用测试场次。观察员仅可读取授权范围内的成绩。

专项周计划通过 `/api/team-plans/:id/actual` 读写执行情况。服务端按角色、整队权限和项目筛选，批量确认复用 `team_plan_item_checks`。plan_attendance 仅补充个人出勤状态和备注，未参加不创建训练课次。随队伍确认表幂等建表，升级前备份，回滚保留该表。个人实际沿用教练代填和训练当日版本校验，在同一事务内写入 `training_sessions` 和 `training_plan_execution_links`，按计划根版本、课次、日期和运动员防止重复代填。

小程序训练填报经 `/api/me/training-sessions` 写入正式 `training_sessions`；服务端从登录账号确定运动员，并只允许修改或删除该账号创建的填报。`/api/teams` 要求登录；注册页面使用 `/api/registration/teams` 获取不含运动员数量的队伍名称。教练每日待办同时校验角色和当前项目授权。

普通注册继续共用 `POST /api/auth/register`，运动员与教练均独立提交必填的 `birthDate`、`gender`；服务端校验真实 ISO 日期、不晚于北京时间今天及男/女枚举，并返回对应字段错误。档案、审核列表、搜索、导入导出和两端表单不再包含身份证字段，档案展示年龄按出生年月计算。新数据库不创建身份证列；旧库由独立版本化迁移工具在一致性备份后事务移除相关列、历史 JSON 键及可识别号码，保留主键、账号关联及其它业务数据。检测到旧列时应用启动阻断，须先显式执行迁移；启动不得自动删除历史资料。事务提交前检查完整性、外键和行 ID，提交后整理 WAL 与空闲页。备份和历史导出独立登记并按确认策略清理，不能把主库迁移视为历史副本已清除。详见 [移除操作说明](identity-data-removal.md)。

运动员生日精度保存在 `athletes.birth_date` 和 `athletes.birth_month`。完整日期写入时由 SQLite 触发器同步月份，只知道年月时仅写月份。升级前按部署流程备份数据库，启动时在同一事务中添加字段和回填。已有完整日期优先，其余从档案历史备注提取合法年月，原日期与备注保留。失败时回滚本次迁移。网页和小程序通过同一档案接口读取两种精度，并在一个「出生日期」项目内显示。

教练在 Web 与小程序注册选定项目后，可在队伍选择处点击「新增队伍」，仅填写2—30字符的队名，确认后自动选中。同项目已有有效同名队伍时直接复用。队伍随原注册接口提交：审核开启时批准后建队，审核关闭时注册成功即建队；取消、注册失败或拒绝申请不创建队伍。账号与队伍在同一事务内生效，教练权限仍仅限所申请项目及队伍，审核人仍须覆盖申请范围；已停用队伍不通过公开注册自动恢复。

业务项目和队伍筛选共用有效队伍目录，依据账号的项目与队伍授权裁剪。`/api/preferences/current-project` 的可选项目取自该目录，运动员仍能进入本人所属项目。队伍统计只计入可访问的有效运动员，空队伍的在册人数为 0。公开注册队伍目录及管理员可建队的项目范围由各自接口提供。

接口契约：`POST /api/auth/register` 增加可选布尔字段 `createTeam`（默认 false），仅 SCC/coach 可传 true，`team` 仍为队名。申请表幂等新增 `create_team` 列，历史申请默认 0；更正申请到已有队伍时清除此标记。迁移仅加列且不改写历史业务数据，回退应用可保留该列，已生效队伍按现有队伍管理流程处理。

注册与登录的 bcrypt 计算由 `server/core/password-pool.ts` 分派到独立工作线程，保留现有密码算法与成本。每进程默认使用 1—2 个线程（按可用 CPU 数保留主线程容量）、最多等待 32 项任务，排队与计算合计超时为 15 秒；队列满、超时或线程故障返回 HTTP 503、`SERVICE_BUSY` 和 `Retry-After: 1`，客户端由用户主动重试，不自动重放注册。工作线程只执行密码计算，不访问数据库，不记录凭据；空闲线程不阻止退出。异步计算完成后，注册重新确认账号/申请与队伍状态，登录重新确认密码哈希、会话版本及启停状态，避免等待期间的账号变更被旧结果覆盖。这一隔离仅覆盖注册和登录，账号管理与改密等其他入口仍按现有实现执行。

网页在 `POST /api/auth/login` 显式提交 `rememberPassword: true` 并验密通过后，服务端向同源浏览器写入仅限 `/api/auth` 的 HttpOnly、Secure、SameSite=Strict 随机凭据。启动时幂等创建的 `remembered_logins` 表仅存凭据摘要、用户 ID、会话版本和到期时间，不保存原密码。未传该选项的小程序仍按原流程登录。

`GET /api/auth/remembered` 仅返回有效凭据对应的账号或空值。用户点击登录时，`POST` 校验来源、账号、启用状态、会话版本和期限，轮换凭据并签发常规 12 小时会话。主动退出仍递增会话版本，仅当前浏览器的有效凭据可同步轮换，两种操作均不延长 30 天期限。改密、重置或停用导致版本失配，旧凭据无法再使用。取消勾选以同源 `DELETE` 撤销凭据。保存新凭据时清理过期记录。回退代码可保留该表，原有账号和训练数据不受影响。

本人新增训练支持可选请求头 `Idempotency-Key`（16—128 位 ASCII 字母、数字、下划线或连字符）；旧客户端不传该头仍可保存，但不获得请求防重保障。小程序按登录账号持久保存请求编号及表单快照，响应丢失或恢复草稿后重试复用编号，内容变化或成功后的新填报使用新编号；无法持久保存编号时不发送新增请求。服务端每次均先重新认证、授权并校验训练结构，再在 `BEGIN IMMEDIATE` 短事务中完成查重、课次序号分配、训练写入与 `training_submission_keys` 写入。唯一约束按用户、操作及编号隔离，内容摘要取自校验后的规范化输入；相同编号与内容返回首次 HTTP 201 响应快照，不同内容或运动员归属返回 409。该快照不随训练编辑或删除而消失，重试不会重建训练；它不是当前记录状态查询。幂等记录暂不自动过期，存储随新增提交增长，不应随意清理，否则旧编号的防重保障失效。当前仅覆盖本人新增训练，不覆盖教练代填或修改、删除操作。

### 3.3 网页短信登录

后端在启动时幂等创建 `login_phones` 表。用户 ID 和手机号分别唯一。管理员预设号码的 `verified_at` 留空，首次通过短信登录时记录验证时间。历史账号、注册申请与运动员联系方式不自动导入。删除账号时同步清理绑定。回退代码可保留新表，不影响密码登录。

- `GET /api/auth/sms/status` 仅返回短信配置是否齐全。`GET /api/auth/login-phone` 需登录，只返回本人的脱敏绑定状态和配置状态。`POST` 校验当前密码及本人绑定码后写入，`DELETE` 校验当前密码后解绑并废止待用验证码。异步验密后重新检查账号状态、会话版本和密码哈希。
- `POST /api/auth/sms/send` 区分绑定和登录。绑定需要本人会话，登录仅向已绑定且启用的号码发送。两者使用阿里云短信服务 `SendSms`，仅向服务商提供发送所需的号码、签名、模板编号与模板变量。配置只在后端读取。服务商异常和验证码不写入日志。每个 IP 每 15 分钟最多请求 15 次，每个手机号 60 秒内最多一次、每小时最多 5 次。
- `POST /api/auth/sms/login` 校验六位数字验证码，复用登录限流、当前角色与 12 小时会话签发。不会创建新账号或开启记住密码。切换账号会撤销本浏览器上一个账号的快捷登录。
- 验证码以带密钥摘要保存在单进程内存中，绑定用途、手机号、账号及会话版本。5 分钟到期，单次使用，连续错误 5 次或同一用途重发后旧码失效。重启会清空未使用的验证码和频率计数。若将来部署多个进程，需共享验证码及频控状态。

## 4. 仓库结构与职责

### 训练报告共享契约

`shared/training-report.ts` 定义日期范围、统计快照与限长点评结构；`server/report/` 提供 `/api/athletes/:athleteId/reports` 系列接口。预览只读既有 `training_sessions`、`daily_wellness` 和统一测试表；采用与训练总览一致的演示/估算/质量排除规则，`duration_reported`、`distance_reported` 和 RPE 缺失分别控制指标有效性。新 v2 测试按发生时项目、指标、单位、侧别、规范协议（或原协议）、协议版本和上下文分组；协议明确且存在可比记录才计算末次减首次，协议缺失或单次记录保留缺失变化。差值仅表示数值变化，不评价进退；旧 v1 快照按原内容读取，不重算。前期为紧邻的等长区间，不推断记录完整性。

预览在单个只读事务内聚合，返回 SHA-256 统计指纹。生成点评及保存时重新聚合并验证指纹，数据变化返回 409，客户端须重新预览。每次请求沿用运动员权限与当前项目范围；AI 等待结束再检查账号有效性、权限、项目及统计指纹。客户端不能上传或篡改统计结果。

AI 仅在显式同意后调用既有 `ai-client`；输入限固定分类与去身份化训练数值，不包含个人标识、具体日期、自由文本、协议、伤病、睡眠、晨脉或体重。输出经 Zod 严格验证，每类最多两条，总计最多 250 字；失败时保留图表与手动点评。单进程最多两项并行、每账号每小时六次及每 IP 每小时十二次；限流为内存状态，重启清空，后续多实例须采用共享限流。

人工确认后仅在既有数据库的 `training_reports` 保存不可变快照与点评、创建人、日期和版本字段（统计 JSON 的 version）。历史读取重新校验权限并按运动员及项目隔离，最近 50 份，不设公开分享链接；接口 `Cache-Control: no-store`。快照是报告产物而非第二套训练事实，不反写课次、恢复或计划。迁移只增表与索引、可重复执行；回滚代码可保留此表，不能为回滚删除用户报告。上线前备份既有数据库，尤其不能跳过旧生产版本的独立身份资料迁移检查。

`GET /api/athletes/:athleteId/reports/:reportId/pdf` 沿用登录与运动员授权，按报告 ID、运动员及项目共同筛选已保存快照。服务端复用 jsPDF 和随包的 Noto Sans SC 字体生成可选中文文本、矢量图表与分页表格；不读取最新训练统计、不调用模型、不执行用户 HTML、不访问远程资源、不持久化 PDF。响应为 attachment、application/pdf、no-store、nosniff；每账号每分钟最多6次，全进程20次，限制快照大小和记录数。小程序用已有带 Authorization 的下载封装，随后 openDocument；打开失败可重试，页面离开后不弹出文件。文件打开后的分享由用户主动选择。PDF不含姓名或联系方式，仅含运动员编号、项目和已有报告统计。字体放服务器而非小程序包；回滚只恢复路由与模块，无数据库迁移。

```text
jingji/
├─ src/                    # React 浏览器端
│  ├─ App.tsx              # 会话、全局筛选、页面状态和页面装配
│  ├─ api.ts               # 浏览器端唯一 API 访问门面
│  ├─ types.ts             # 前端传输对象和页面模型
│  ├─ pages/               # 页面级功能模块
│  ├─ components/          # 跨页面组件与分析视图
│  ├─ overview-analytics.ts# 浏览器侧兼容分析计算
│  └─ pdf/                 # 浏览器端 PDF 导出
├─ server/
│  ├─ index.ts             # Express 入口、路由、用例、权限和导入流程
│  ├─ core/db.ts           # SQLite 连接、PRAGMA 与初始化入口
│  ├─ core/db-connection.ts# SQLite PRAGMA 与 WAL 并发重试
│  ├─ core/database-path.ts# 数据库路径、目录准备与备份目录
│  ├─ core/db-initialize.ts# 最终建表、兼容迁移及初始化数据
│  ├─ core/db-migrations.ts# 有数据保留要求的兼容迁移
│  ├─ core/db-system-data.ts# 必要的强度分区与动作字典
│  ├─ overview-service.ts  # 训练总览统一查询与聚合
│  ├─ core/ai-client.ts    # OpenAI 兼容模型统一调用与多供应商回退
│  ├─ prompts/             # 固定业务 Prompt（training-plan-system.md）
│  ├─ training-plan/       # 队伍计划、AI 草稿生成/修订、执行确认接口
│  ├─ strength/            # 体能训练生成与 PDF/图片结果识别
│  └─ dev.ts               # 本地双进程开发编排
├─ shared/                 # 前后端共享的稳定领域定义
│  ├─ access.ts            # 角色和区域层级
│  ├─ projects.ts          # 项目字典
│  ├─ regions.ts           # 行政区域字典
│  ├─ coach-categories.ts  # 教练分类
│  ├─ strength-model.ts    # 体能测试指标定义
│  ├─ strength-training.ts # 体能训练分类和推断规则
│  ├─ overview-metrics.ts  # 总览指标字典
│  ├─ rowing-model.ts      # 赛艇分析规则
│  ├─ canoe-model.ts       # 皮划艇分析规则
│  └─ slalom-model.ts      # 激流及冠军模型规则
├─ public/                 # 品牌资源、人体图和下载模板
├─ scripts/                # API、功能和视觉回归检查
├─ deploy/                 # Nginx、发布和维护脚本
└─ data/                   # 本地运行数据，非源代码
```

## 5. 前端架构

### 5.1 应用装配

前端是 React 单页应用，没有使用 URL 路由库。`App.tsx` 用 `PageKey` 状态选择页面，并通过 `React.lazy` 按页面延迟加载。蓝牙、生理生化和体能看板也只在进入对应页面时加载。个人档案保留基本信息和分区标题，图表与下方功能在接近可视区域时加载，键盘或读屏用户可通过占位按钮主动加载；折叠的训练报告首次展开时才加载，关闭后保留本次编辑状态。

`App.tsx` 持有跨页面共享状态：

- 当前用户；
- 当前项目；
- 可访问运动员列表；
- 当前运动员；
- 日期范围；
- 当前训练记录；
- 刷新版本和全局错误。

全局训练记录只供个人档案与专项明细页使用；档案按当前运动员查询，专项明细保持项目和队伍范围，专项子页间切换复用同一次查询。其他页面由各自接口取数；切走或筛选变化时取消旧训练记录请求，避免资源争用和旧结果覆盖。

页面切换不会改变浏览器 URL。需要可分享链接、前进后退或页面级深链时，应先引入显式路由设计，而不是继续扩展 `PageKey` 条件分支。

### 5.2 导航域

当前导航按业务域组织：

| 导航域   | 页面/子页面                                      | 主要数据源                      |
| -------- | ------------------------------------------------ | ------------------------------- |
| 训练总览 | 团队或运动员总览                                 | `/api/overview`、测试及训练记录 |
| 专项训练 | 专项分析、专项指标、训练记录、运动员看板         | 训练场次、专项测试、设备指标    |
| 体能训练 | 体能总览、个人每日计划与实际、Enode V` | 训练计划、体能结果、力量测试    |
| 数据采集 | 蓝牙连接                                         | 浏览器 Web Bluetooth            |
| 个人档案 | 个人画像、身体成分、伤病、测试与报告             | 多个运动员级接口                |
| 组织管理 | 运动员、教练、队伍、权限、账户审核               | 管理类接口                      |

运动员账号只能看到本人相关功能；管理账号的菜单按角色过滤。菜单过滤只负责用户体验，不能替代服务端授权。

### 5.3 API 边界

`src/api.ts` 是浏览器端访问服务端的统一门面：

- 自动附加 Bearer Token；
- 统一 JSON 请求和错误消息；
- 封装 multipart 上传；
- 封装 Excel 文件下载；
- 返回 `src/types.ts` 中定义的传输对象。

页面和组件不应自行拼接新的 `/api` 请求。新增接口应先进入 `api.ts`，以保持认证、错误处理和类型边界一致。

导入批次读取与写入分别授权：`GET /api/data-import/batches` 支持项目和队伍筛选，系统管理角色 REG、TD、DMD 可在当前区域、项目、队伍及人员权限范围内读取其他账号的 `committed` 批次、详情和问题清单。列表与详情共用批次范围校验，角色不替代业务授权。其他账号的草稿不可读；校对、人员关联、提交、放弃提交和过期草稿清理仍限定原创建人并重新校验当前权限。Web 切换队伍时刷新批次列表；小程序继续使用相同业务 API 与服务端权限边界。

### 5.4 前端计算职责

原则上，权限、数据范围和关键业务结论由服务端决定。前端可以负责：

- 图表所需的展示变换；
- 已获取数据的交互筛选；
- 未保存表单的即时计算；
- 兼容性分析和视觉布局。

前端不得作为以下规则的唯一实现位置：

- 用户是否有权访问某名运动员；
- 指标值是否合法；
- 导入数据是否可入库；
- 账号能否管理另一个账号；
- AI 结果是否可以直接成为正式数据。

## 6. 服务端架构

### 6.1 请求处理链

```mermaid
sequenceDiagram
    participant C as 浏览器
    participant E as Express 路由
    participant A as 认证/权限
    participant V as 业务校验
    participant D as SQLite

    C->>E: 请求 + Bearer Token
    E->>A: requireAuth / requireRole
    A->>D: 读取当前启用账号与权限
    D-->>A: 身份和授权范围
    A-->>E: 当前用户
    E->>V: 参数、范围、状态校验
    V->>D: 参数化查询或事务写入
    D-->>E: 业务结果
    E-->>C: JSON / 文件 / 标准错误
```

### 6.2 服务端职责划分

服务端按业务域组织为子目录，每个域包含 `*-routes.ts`（HTTP 适配、认证、权限、输入校验）与 `*-service.ts`/`*-module.ts`（领域逻辑）；跨域共享的基础设施放在 `server/core/`：

| 目录 | 职责 |
| --- | --- |
| `server/index.ts` | Express 实例、全局中间件（CSP、body 解析、静态服务）、各域路由注册、优雅关闭；不含业务逻辑 |
| `server/core/` | `db.ts`、`db-connection.ts`、`database-path.ts`、`db-initialize.ts`、`db-migrations.ts`、`db-system-data.ts`（SQLite 路径、连接、schema、兼容升级与系统字典）、`auth.ts`（JWT、限流）、`permissions.ts`（RBAC 与数据范围）、`utils.ts`、`shared-server.ts`、`uploads.ts`、`coach-daily-todos.ts`、`pain-trend.ts`（伤病疼痛趋势纯聚合） |
| `server/access/` | 账号与权限管理路由、认证（登录/注册/改密）路由、注册审批工作流 |
| `server/athlete/` | 运动员档案路由与档案校验/写入辅助；本人/教练代填训练课次与恢复日报（`self-training-routes.ts`、`coach-report-routes.ts`、`self-daily-routes.ts`）、训练课次与恢复事实写入（`training-session-service.ts`、`wellness-store.ts`） |
| `server/training-plan/` | 队伍计划版本、审核发布、历史计划解析与 Excel 导出 |
| `server/strength/` | 体能训练导入与 AI 识别、力量测试与建议、体能指标编码 |
| `server/analysis/` | 分析与雷达模型路由、训练总览、个人档案服务、RPE 统计 |
| `server/data-import/` | 统一导入模板、文件分析、批次及草稿清理仅允许 REG、TD、DMD，继续校验项目和队伍范围。独立专项导入、表单配置与导出沿用各自权限。 |
| `server/special/` | 专项训练与专项测试路由、Excel 解析 |
| `server/__tests__/` | 服务端单元测试 |

`server/index.ts` 只负责装配：约 120 行，不再承担领域服务、仓储查询或文件处理。新增较大功能时应扩展对应业务域的 service 文件，而不是向入口堆叠逻辑。

### 6.3 API 业务域

| API 域     | 路径前缀                                                     | 主要职责                             |
| ---------- | ------------------------------------------------------------ | ------------------------------------ |
| 认证与资料 | `/api/auth`、`/api/me`、`/api/profile`                       | 登录、注册、会话、改名、改密，以及本人今日状态与恢复日报         |
| 偏好       | `/api/preferences`                                           | 当前项目等应用上下文偏好             |
| 运动员     | `/api/athletes`、`/api/admin/athletes`                       | 档案、身体成分、照片、伤病、批量管理，以及教练代填训练课次与恢复日报（`:id/training-sessions`、`:id/wellness`） |
| 队伍与人员 | `/api/teams`、`/api/admin/assignments`、`/api/admin/coaches` | 队伍目录、教练分类、按队伍派生的教练关系与行政归属编辑         |
| 专项训练   | `/api/special-training`、`/api/special-tests`                | 训练场次、专项测试和模板导入         |
| 体能训练   | `/api/training-plans`、`/api/strength-training`              | 历史计划读取、结果导入和分析        |
| 测试与模型 | `/api/strength-tests`、`/api/analysis`、冠军模型接口         | 测试、建议、项目模型和个人分析       |
| 总览与记录 | `/api/overview`、`/api/records`                              | 权限范围内的聚合和场次查询           |
| 组织治理   | `/api/admin/registrations`、`/api/access`                    | 审核、注册审核开关、账号、授权和审计        |

## 7. 共享领域模型

统一队伍计划复用 `training_plans` 和 `plan_data`，兼容增加 `model`（旧行默认 `legacy`）、`team_id`、`root_id`、`version`、`revision`、`status`、`published_at`、`archived_at` 和 `reviewed_by`。每个版本独立一行，JSON 统一存储具有稳定 ID 的 `sessions`、仅差异字段的 `overrides`、目标与重点。旧表的 `athlete_id NOT NULL` 暂作为技术锚点保留，队伍归属只以 `team_id` 为准；锚点不代表创建独立个人计划。触发器阻断删除锚点运动员导致队伍历史级联丢失，运动员可停用。空队伍暂不能创建计划，避免伪造运动员。迁移只增加列、索引、触发器及关联表，不删除旧数据、不重建表。无法确定归属的旧个人和项目级专项计划维持历史只读，不按当前队名猜测迁移。

`/api/team-plans` 供网页专项训练和小程序维护队伍计划：GET 返回权限内计划，POST 创建草稿，PUT 携带 `revision` 更新草稿，`/:id/transition` 处理提交、退回、确认发布、归档和修订。教练维护计划须拥有整支队伍的访问范围；运动员不得读取草稿或他人 Override。运动员可读取本人执行关联的旧发布版本，转队不会丢失已关联历史。保存、发布、修订及审计使用写事务与 revision 检查，重复发布和并发覆盖返回冲突。修订发布归档原版本，保留原始 JSON 与发布时间。旧个人写入及 AI 计划接口返回 410；历史 `/api/training-plans`、目录和导出明确排除 `model='team'`，防止通过旧接口绕过审核或泄漏差异。

服务端继续兼容原队伍计划 Excel 格式，使用 `GET /api/team-plans/template` 下载，`POST /api/team-plans/import` 接收。上传按请求项目和整队授权校验，按工作表生成草稿，共用既有计划 Schema、训练规则和审计。整批在同一事务保存，相同内容重传跳过，已有同周期计划的不同内容返回冲突。

独立训练计划与专项、体能页面共用队伍周计划。子项 fields 保存自定义指标、单位、值和用途。小队固定表单由 team_plan_forms 按项目及队伍保存，随周查询仅返回给具有整队编辑权的用户。PUT /api/team-plans/forms 按 revision 条件更新，冲突返回 409。套用时复制内容，后续修改表单不会改写历史计划。迁移只新增表，部署前备份数据库，回退旧版可保留此表。

网页专项周计划通过同一接口的 `week` 查询参数读取整周计划和下载预填模板。单表上传解析只返回预览和冲突版本，确认后与在线编辑共用队伍计划保存接口，通过同一事务保存并发布当前版本，原发布版本归档。周元数据与明确的休息时段保存在 `plan_data.week`。 阶段周次允许可选文本，保留历史数字值的读取兼容性，无需迁移数据。空白时段统一表示未安排，兼容旧计划的显式未安排值；训练课仍写入 `sessions`。同队同周最多维护一条有效的周计划版本链，发布和修订沿用 revision 检查及审计。周课表可以与日常执行计划并存。新建周课表只作为计划展示，不进入实际训练统计或完成率计算。旧整周执行计划经周表补充日期内的安排或元数据后仍保留执行用途，服务端沿用原计划口径。 网页计划分析通过 `GET /api/team-plans` 的 `project`、`teamId`、`from` 和 `to` 筛选当前队伍在页面日期范围内已生效的整周计划，只返回日期、时段、计划时长和强度。分析读取沿用页面队伍目录的授权范围，获授权的空队伍也可查看分析。组合图与分项图共用聚合结果，平均 RPE 只使用有效分值，计划负荷按每项时长乘计划 RPE 后累计。缺少数据不补零，实际专项统计仍沿用正式课次。

AI 训练计划草稿复用队伍计划结构与发布流程：`/api/team-plans/ai/generate` 读取队伍真实数据摘要（近 28 天负荷、昨日计划/勾选/实际、RPE、晨检、测试）并按固定 Prompt（`server/prompts/training-plan-system.md`）生成单日草稿，`/revise` 按教练自然语言要求修改并返回差异，`/undo` 从服务端历史快照撤销；草稿写 `training_plans`（`status='draft'`）与 `ai_metadata`（模型、Prompt 版本、对话摘要、撤销历史），同队同日只维护一份单日草稿。AI 输出按竞迹强度字典与计划 Schema 校验后才保存，生成失败保留上一版有效草稿；发布必须走既有 transition 审核链路，未审核草稿不进入运动员任务列表。每日调度 `startAiPlanScheduler` 默认 18:00 为下一训练日生成草稿，教练手工草稿不被自动任务覆盖。

`team_plan_item_checks` 是最小训练实施确认表，按 `(plan_id, session_id, item_id)` 记录教练勾选（`pending`/`executed`/`cancelled`），带操作人、时间与 `revision` 乐观锁；取消需填写原因，撤销勾选回到 `pending`。勾选仅代表教练确认队伍已组织实施该训练项，不生成也不覆盖运动员个人时长、距离、RPE、负荷与完成率，个人完成情况继续以实际训练记录与 `plan-execution.ts` 口径为准。仅教练及以上角色可写，运动员只读。

`training_plan_execution_links` 是最小执行关联表，按实际 `training_session_id` 关联计划版本行、稳定训练课 ID 与当时合并 Override 的目标快照；不复制训练事实。训练填报和教练代填共用权限、日期、类别及已发布版本校验，写入事实及关联同事务提交；已关联记录可以修正实际数值，但不能静默改绑版本、日期或类别。合法无关联历史记录保留。`server/core/plan-execution.ts` 复用原汇总流程，新队伍计划逐课对照时长和距离，专项与体能独立计算；无记录或必需量未填报为待确认，不推断 0 或未完成。聚合执行率在任一训练课尚待确认时为空，返回逐课结果及待确认数；旧个人计划继续原按天统计口径。今日课表复用 `plan-today.ts`，正式任务只来自适用的发布版本。

历史目录 `GET /api/training-plans/catalog` 继续适配旧 `training_plans` 与 `special_training_plans` / `special_training_plan_sessions`，保留来源键、原 ID、历史矩阵格式与 `weeklyPlans`。项目级专项计划仍采用原创建人或完整全国及项目全部队伍权限规则，ATL 不读取。历史数据与正式训练事实、结果、RPE、档案统计均不清空。

训练总览的 `/api/overview` 与个人 `/api/athletes/:id/overview` 返回独立的 `plan` 汇总，复用现有周计划版本选择逻辑及当前项目、队伍、运动员授权。专项时长读取每项 `durationMin`，负荷按已填写分钟和明确的计划 RPE 计算 AU；个人视图应用本人的 Override。体能时长读取 `strength_day_statuses.planned_duration_min`，队伍视图取每日非空时长均值后累计，个人视图读取本人值；体能计划负荷复用逐组计划重量与次数乘积，单位 kg。网页和小程序共用该汇总，实际 RPE、恢复、训练课次与实际 SRPE 占比仍由原实际统计提供。缺失不补零，计划数据不写入实际训练事实，无新增表或迁移。

`plan.durationRows` 按授权范围读取生效周计划，只统计所选日期内的课次，个人范围沿用本人调整。总览和周计划共用 `shared/plan-duration.ts` 的分类及子项汇总逻辑。接口仅增加大项、小项名称和累计分钟数，原有 `plan.summary` 和 `plan.days` 口径不变。

已迁入自然周的历史 Excel 数据保存在 `training_plans` 中。读取其版本链时，旧导入生成的日期时段占位从周重点中剔除，明确的休息状态仍在对应时段。网页周计划保存时直接生效，发布校验、版本更新和审计在同一事务中执行。周表和分析仍优先生效版本，同周只有旧展示课表时可读取已存内容。训练执行计划仍按原审核、发布和执行关联规则读取。

体能总览的逐日训练标记保存于 `strength_day_statuses`，以运动项目、运动员、日期为主键。逐日状态区分 `在训` 与七类非训练原因（`休息日`、`伤病限制`、`康复训练`、`缺席`、`临时调整`、`未安排训练`、`训练数据未录入`），仅 `在训` 可添加计划并计入应训。读写接口独立校验当前授权及运动员项目，写入沿用教练和管理角色。初始化幂等增表，未登记的历史日期保留空值；旧库重建该表并按 `集训`→`在训`、`休整`→`休息日`、`离队`→`缺席` 映射存量状态。状态重建前为既有文件库生成一致性备份；事务内关闭外键检查并启用旧式表改名，保留关联表对正式表名的引用、原有索引及触发器，提交前检查状态表及引用它的子表外键，失败整体回滚并恢复连接设置。新结构重复启动跳过重建。部署前按现有流程备份数据库，回滚应用可保留该表。逐日标记独立于档案当前状态、历史队伍计划和训练事实。

同一逐日记录以 `plan_json` 保存带稳定动作及组标识的计划，以 `plan_version` 校验并发编辑。`/api/athletes/:athleteId/strength-day-plan` 按项目和日期读取，写入原子校验在训状态与版本，重复提交不会新增记录。动作可保存一个与体能训练结构共用字典的可选分类；旧计划缺少分类时归入「未分类」，无需迁移。统计复用已有授权周期汇总，按计划组数聚合。已有逐日状态表通过幂等加列兼容，历史队伍计划和正式训练结果沿用各自数据源。

体能计划 Excel 的两个入口共用队伍和运动员校验。未建档姓名按队伍去重，用户确认后复用通用导入的最小建档逻辑，与整批每日计划在同一事务内写入。

体能概览的团队应参训基准保存在 `strength_attendance_baselines`，按项目和队伍仅写入一次。授权教练或管理员确认后，服务端在事务内保存当时在队成员 ID，重复提交复用原快照。`GET /api/strength-day-summary` 仅向具备整队访问权限的请求返回聚合人数。覆盖人数按快照中仍归属该项目及队伍、且在周期内有体能计划的成员去重计算，保留停用成员的同队历史计划。迁移幂等增表，部署前沿用数据库备份流程，回退应用时可保留该表。

今日体能工作台复用 `GET /api/strength-day-summary`。仅在北京时间当天、未选个人且账号有逐日计划编辑角色时返回工作台名单，运动员仍按该接口的项目、队伍和访问权限筛选。名单只包含伤病状态和有无有效体能课次等必要字段。页面用同次响应的逐日状态、计划和组次实录生成七项人数及名单。未登记逐日状态时，计划页和工作台按在训展示。首次保存非空计划时可随计划创建在训记录，显式非在训状态及版本冲突继续由服务端校验。

个人参训由同一汇总接口在授权运动员及项目范围内计算。实际训练沿用体能分类口径，要求项目已确认、质量为 `valid` 或 `partial`，排除演示和模拟课次并按日期去重。周、月按完整周期分配日期。有有效课次为已完成，标记在训且有计划的其余日期以北京时间区分为有计划（当天或未来）和未完成（过期），其余日期为无训练。饼图按已完成、未完成和无训练三类计算占比。该汇总只读现有事实。

实际完成通过 `/api/athletes/:athleteId/strength-day-actual` 按稳定计划组标识保存。 `strength_day_actual_inputs` 保留单字段补录和正式结果组的关联，次数与重量齐全后同事务写入 `training_sessions`、`strength_result_sets`，正式值由结果组提供。每日计划读取和实际完成重复提交响应均返回已保存的计划与实际时长；完工用时未填写时，正式课次沿用 `duration_reported=0` 的缺失标记，日计划的实际时长保持 NULL。训练时长、距离、RPE 和 SRPE 保留未测量语义。计划和实际共用版本，历史导入记录保留原来源和匹配范围。迁移幂等增表，部署前备份数据库，回滚时保留关联表和正式结果。

`GET /api/strength-day-summary` 的 `actualLoads` 按授权运动员、项目和日期范围，从正式 `strength_result_sets` 按日聚合实际次数与实际重量的乘积，涵盖独立导入与已关联计划的结果组，每组只统计一次。既有 `days.actualLoad` 继续用于计划负荷完成率，仅汇总关联到计划的组次。

实际完成支持逐组填写时间与 RPE，保存到 `strength_day_actual_inputs.duration_min/rpe`，启动时幂等加列；实际次数与重量齐全时同步正式结果组。`GET /api/strength/daily-srpe` 校验项目和每名运动员权限，按组时间乘 RPE 汇总，覆盖每日输入和未关联导入组，已关联组不重复累计。缺少组级依据但已有有效课次负荷的历史导入以 `legacySrpe` 标记，页面注明来源。个人视图按本人重新查询；阅览账号沿用相同数据范围。组级真实零保留，旧记录未修改组时间时保留整日完工用时。

部署与回退：发布前停写并使用既有数据库备份流程保留一致性备份；本变更不执行生产迁移或删除。启动时幂等添加兼容结构。需要回退时先停用队伍写入口，保留带 `model` 过滤的历史只读实现和新增列/表，以保全升级后新产生的执行数据；不能直接部署未过滤队伍行的旧个人接口。恢复升级前备份会丢失升级后的写入，须先导出并核对新增事实，不能自动恢复或 DROP 新结构。

账号创建及权限保存时，项目授权统一从所选队伍范围的项目去重生成，再校验授权人与上级账号的范围。管理账号保留全部项目和全部队伍，教练仅选择具体项目及队伍。教练责任关系由 `server/core/coach-team-responsibility.ts` 统一查询：有效 SCC 账号的项目授权与队伍授权按“项目 + 队名”解析到有效 `project_teams.id`，再以 `athletes.team_id` 关联同项目有效运动员。通配授权沿用既有语义，最终按 ID 去重；不通过逐人关联、账号上下级或导入操作人确定负责教练。`accessibleAthleteIds` 对 SCC 使用该集合，不按队员生源行政区二次过滤；管理角色按项目和队伍授权读取，ATL 保留本人限制，具体操作仍按角色能力授权。运动员响应中的 `coaches`、`coachUsers` 和 assignments 的 `coachIds` 同源，响应仅包含请求者可访问成员。

`coach_athletes` 仅保留历史表及数据，在线查询、注册审核、账号变更、档案保存、导入及新演示初始化均不再读写它。初始化不再据此推导队伍授权或账号上级；缺少队伍授权的历史教练保持无范围，由有权限管理员显式补齐，重复启动不得恢复撤权。

未绑队 SCC 的账号管理修复集中在 `canManageAccount`：已有项目时，上级须覆盖该项目及其全部队伍；项目缺失时，仅拥有全部项目、全部队伍授权的上级可管理。仍校验角色层级和新授权委派范围，具体队伍管理者不得接管无归属教练。此管理权包括原有启停、改名、改密及类别维护，不授予未绑队教练任何运动员访问权。

小程序添加运动员复用 `POST /api/admin/athletes`，显式提交 `createAccount: false`，不写登录凭据、不改变注册审核或账号绑定。`GET /api/admin/athletes/create-options` 仅向 SCC、REG、TD、DMD 返回当前账号项目/队伍权限过滤后的有效队伍，供表单联动；保存仍由原创建接口独立校验权限、重复姓名和字段，并以原事务写入档案、行政归属、资料及审计。管理者编辑复用 `PUT /api/admin/athletes/:id` 与同一份资料编辑页，加载时从授权运动员名单定位目标，完整回填和提交档案字段，保留行政归属及未改字段；项目/队伍 Picker 只展示授权范围，写入继续由既有路由独立校验目标访问权、目标归属，并按原事务同步关联账号范围。运动员本人继续使用 `/api/me/athlete-profile`，不允许修改组织归属。客户端成功后通过数据版本失效与目标 ID 更新档案选择；无新的事实源或数据库迁移。

过渡期保留 `GET /api/admin/assignments` 和行政归属更新 `PUT /api/admin/assignments/:athleteId`。PUT 可省略旧 `coachIds`；如提交的规范化集合与派生教练集合不同，整次返回 HTTP 409、`COACH_SCOPE_DERIVED_FROM_TEAM`，不部分更新行政归属。运动员创建/编辑兼容省略、空值或 0 的旧 `coachId`，非空值须为目标队伍的合法派生教练并通过原有可管理性校验，否则拒绝保存；新客户端不再发送个人分配字段。队伍变更或撤权后的下一次请求直接读取当前关系，无须同步旧表。

`shared/` 是前后端共同依赖的领域语言层。它应只放无运行环境依赖、可确定性执行的定义和纯函数。

### 7.1 角色层级

```text
DMD 数据监控总监      level 5
  └─ TD 训练总监      level 4
      └─ REG 业务负责人 level 3
          └─ SCC 队伍体能教练 level 2
              └─ ATL 运动员 level 1
```

业务负责人统一使用 REG，通过项目与队伍授权配置管理范围，同级账号不能互相管理。上下级管理要求管理者角色级别严格高于目标角色。

新增账号使用 `shared/account-credentials.ts` 统一账号规范化与密码校验，服务端不再截去密码首尾空白后接受写入；密码仍按原值执行强度及72字节上限校验。新增表单不预填凭据，关闭和创建成功均清除凭据。

Web 的账号权限和账户审核页面仅向 REG、TD、DMD 开放。注册审核接口在服务端校验角色、项目和队伍。已开通申请按关联账号或运动员的当前范围授权，待审核申请按申请的项目和队伍授权。DMD 维护一个适用于教练和运动员的全局审核开关。

账号密码重置使用 `POST /api/access/accounts/:id/reset-password`，只允许通过 `canManageAccount` 校验的上级操作下级（包括 SCC 对范围内 ATL）。接口使用严格请求结构、正整数账号 ID 和密码强度/字节长度校验，并独立限制操作人和来源 IP 的重置频率（每 15 分钟分别最多 6 次、20 次请求）。密码哈希更新、`session_version` 递增、解除目标账号的 `login_phones` 绑定及 `RESET_ACCOUNT_PASSWORD` 审计事件在同一事务中完成。事件仅保存操作人、目标账号、动作与时间，不包含密码或哈希。重置不改变账号启停状态，原令牌在后续请求时失效。

运动员生源地候选通过 `shared/account-regions.ts` 复用共享省份及直辖单位汇总名称，并读取带版本的省地县代码快照。创建和编辑均级联选择；服务端校验省市区县从属关系，只有与目标已有授权完全相同的历史生源地可原样保留。字典更新不自动修改已有账号或运动员数据。全国基线、2026 增量及官方接口不可用时的复核限制记录在 `shared/region-data/README.md`，不得将核查日期当成数据有效日期。

运动员注册激活在事务内处理：人工审核按姓名、项目和 `team_id` 精确匹配既有档案，拒绝已有 ATL 账号及非空性别、生日冲突，仅补齐空字段；系统自动开通只新建档案，身份唯一索引冲突时回滚并返回明确的人工核对提示，注册申请保持 pending，不能关联历史训练数据。注册审核开关同时控制运动员与队伍教练的新申请：关闭时均自动开通，开启时保持待审核，历史申请不自动处理。教练自动开通复用同一开户事务，按申请保存教练类别；旧申请未填写时沿用体能教练默认值，仅授予申请的有效项目和队伍权限，不关联运动员档案，并记录自动开通审计。

自注册入队状态复用已有无枚举限制的 `athletes.source`，不新增表或执行数据迁移：自动开通新档案为 `self_registered`，人工新建或确认入队为 `registration_verified`，既有档案人工关联保留原来源并以审核审计作为确认依据。审核页面的“已开通”列表展示待核实记录。`PUT /api/admin/registrations/:id/team` 仅允许待审核申请，校验原、新项目队伍均在操作者范围并记录更正审计；正式开户仍重新核验身份及项目队伍授权。`POST /api/admin/registrations/:id/verify-team` 仅处理已自动开通且待核实的 ATL，确认时绑定合法审核人为上级；拒绝时将来源置为 `self_registration_rejected`，停用账号和运动员档案、递增会话版本，保留全部历史数据。状态变化与审计同事务，失败整体回滚。入队核实不将推测行政归属升级为 valid；正式统计暂沿用既有在用运动员口径，待核实成员可被纳入，未自动排除。

已开通运动员的审核列表、姓名维护与入队核实均按当前档案的项目队伍授权，转队后新队可继续核实，旧队不再获得记录。运动员资料转队在同一事务校验旧父级的启用状态、角色层级及新范围：SCC 和管理岗均按项目与队伍授权；不合法时回退至覆盖新范围的当前操作者并记录 `UPDATE_ATHLETE_PARENT`，没有合法回退则整次回滚。账户权限入口要求显式提交合法父级，停用或范围不覆盖的上级一律拒绝。

运动员和队伍继续通过 `active` 停用并保留原记录。停用目录按原项目和队伍授权查询，提供只读历史摘要。档案恢复复用同一服务端校验，队伍必须处于启用状态并与档案同项目；管理端可在授权范围内选择恢复队伍。转队恢复与关联账号权限更新在同一事务内完成。账号启用单独执行，服务端要求关联档案已启用。管理端创建同项目同名的停用队伍时，服务端要求显式传入 `restore: true` 才恢复原 ID。

`coach_athletes` 保持历史存档。业务角色由 `coach_profiles` 按账号和类别存储，账号权限仍由 SCC 和现有授权范围决定。档案的主管教练由当前项目、有效队伍关联和明确的主管教练类别共同确定。分配兼容入口继续仅接受与当前队伍派生集合一致的教练 ID，否则 409；转队和教练撤权在下一次查询即时反映，避免引入第二套同步事实源。

教练工作状态存于 `coach_work_status`，每名教练保留当前状态和最后更新时间。写入沿用账号管理范围。负责教练查询、登录状态和队伍访问仍由各自的现有规则决定。离职删除事务清除账号权限、设置及注册信息，移除关联运动员的在册状态，撤销会话。用户行保留去标识后的编号供历史外键引用，名册、账号管理及初始化均排除该行，导入不能恢复其已移除的运动员档案。

运动员注册不继承审核人区域。开通事务将有效籍贯省市写为 `athlete_origins.source=registration`、`quality=estimated`，缺少或无效资料明确留空；不覆盖已有 `quality=valid` 归属，并同步 `athletes.region/city/county`。推测信息不是正式确认，区县缺失仍待完善。人工开通及入队核实按角色、项目和队伍校验。历史区域记录保留，运动员资料继续维护生源地及待完善状态。补全生源地时原子同步兼容字段和 `athlete_origins`，并记录 `COMPLETE_ATHLETE_AREA` 审计。新账号编号使用“项目代码-角色代码-账号序号”，已有账号编号保持原值。运动员本人访问仍强制绑定 `athleteId`。

### 7.2 项目模型

项目目录以稳定代码标识，`shared/sport-rules.ts` 集中声明活动、规则版本和能力状态；`shared/training-context.ts` 处理公共事实校验及专项标量，服务端配置接口仍受当前项目授权约束。首批六项目保留独立空间；其他登记项目不会自动继承水上、自行车或排球专项规则。能力返回 available、pending_configuration 或 unsupported 及原因，配置本身不授予访问权限。

公共模块为人员、队伍、计划、课次、恢复、伤病、身体测量与通用体能测试；专项模块承载项目差异；总览、档案、报告与参考评价以公共框架装配当前项目区块。网页和小程序共用 API 与事实源，不复制项目业务库。

发生时项目、活动和统计分类分别表达。水上运动员可记录骑行交叉训练，归属仍为水上项目；自行车保存实测功率 W 与踏频 rpm，排球技术/体能/恢复课次可仅填有效时长与 RPE。缺测不补零，不生成 FTP、功率曲线、逐球统计或无方法的综合评分。

### 7.3 体能训练分类

体能训练统一使用：

- 五类训练：基础力量、功能性体能、核心力量、专项力量、代谢训练；
- 身体位置：上肢、下肢、核心、全身；
- 环境：水上、陆上、测功仪、泳池、场馆、其他；
- 水上 U 强度区：U3、U2、U1、AT、TPT、AN、ATP；其他体系随课次保存 `intensity_system` 与可选阈值版本，不自动换算或跨体系合并。

动作名称推断分类仅是兼容辅助。正式导入后应保存明确分类，不能长期依赖字符串正则推断。

## 8. 数据架构

### 8.1 数据库运行方式

数据库使用 Node.js 内置 `node:sqlite` 的同步接口 `DatabaseSync`，没有 ORM。

启动时设置：

- `busy_timeout = 15000`；
- 外键约束开启；
- WAL 日志模式；
- `synchronous = NORMAL`。

`server/core/db.ts` 是连接入口：在打开连接前解析正式数据库路径、准备目录并为已存在的库保留一次迁移前副本；随后设置 SQLite PRAGMA 并调用 `server/core/db-initialize.ts`。初始化模块包含当前建表/索引定义、旧库兼容升级和带版本标记的初始数据任务。字段、表或索引存在性检查让已有库可重复启动，新库也会在同一启动流程中创建当前结构，无需依次执行历史增列脚本。结构与迁移目前仍集中在同一初始化模块，未来可在不改迁移顺序的前提下继续拆分。

正式默认数据库是 `data/training-monitor.db`，由 `server/core/database-path.ts` 统一解析；`DATABASE_PATH` 可指定其他绝对或相对路径。该模块在数据库连接初始化前加载项目 `.env`，因此 `.env` 中设置的路径可以生效。应用定时备份使用同一个实际数据库路径，备份目录为该数据库所在目录下的 `backups/`。部署的异机备份仍按 [Ubuntu 部署说明](deployment-ubuntu-24.md) 配置；`data/`、自定义数据库目录及其 `backups/`、`.before-reconstruction-v1` 文件都是运行数据，不得作为构建产物清理。

自动备份调度器仅在 `NODE_ENV=production` 时启动：启动 5 分钟后首次备份，之后每 24 小时执行，默认保留最近 7 天（按文件修改时间滚动计算，不合并同日多份）。仅新备份成功后清理过期的 `jingji-*.db`，失败不清理历史；开发、测试及未设置运行环境时不启动调度器。默认 `data/backups/` 目录（含 SQLite 辅助文件）由 Git 忽略，不因 Git 忽略或构建而删除；自定义数据库目录应在部署环境中独立管理并排除 Git 跟踪。应用调度依赖服务持续运行，不保证停机期间的每日备份；宿主机每日 cron 与异机备份作为独立保障。

初始化中的系统定义与业务演示数据仍通过幂等任务写入，运行期开关/字典使用 `INSERT OR IGNORE` 或版本标记；训练、测试等真实业务记录由业务接口或显式导入流程写入，不应加入通用初始化。`scripts/fill-radar-*.sql` 是历史手动业务数据填充材料，包含非幂等替换/删除语句，不属于启动流程，使用前必须确认目标库与预期影响。

历史初始化曾写入雷达指标和恢复监测（`source=metric_gap_seed`）及训练量模拟课次（`source=training_volume_demo`）。现已移除这两项补数任务，已入库的记录保留其原有来源及标记。

这种方式适合单机和小规模试点；不应假定它天然支持多实例共享写入。迁移到 PostgreSQL 时，需要先抽离 SQL 方言、事务和初始化逻辑。

### 多项目事实兼容迁移

`server/core/multi-sport-migration.ts` 在正式初始化末尾执行 `migrateMultiSportFacts(db, backupPath?)`。`training_sessions` 与 `test_sessions` 增加可空 `project_code`、`project_status`、`project_source`、`project_migration_version`；历史无证据记录保留 pending_verification，不通过当前运动员档案猜测或重归属。已有明确证据字段不覆盖；新事实由服务端保存发生时项目快照。当前档案权限与记录项目共同约束访问，有正式事实的档案不能普通改项目。

课次增加 `activity_code`、`training_category`、`rules_version`、`intensity_system`、`threshold_version`。踏频以 `cadenceRpm`/rpm 写入关联 `metric_definitions` 的有类型 `training_session_metrics`，适用活动由 `training_metric_applicability` 声明；平均功率继续使用 `average_power_w`，桨频继续使用 `stroke_rate_spm`，不复制同一事实。

测试增加 `protocol_code`、`protocol_version`、`context_key` 与正整数 `attempt_order`，保留原协议。唯一键包含运动员、发生时项目、日期、类型、规范协议、版本、上下文和试次；NULL 项目亦受去重约束。重建只移除旧三键约束，保留全部原列与 ID、`test_measurements` 和 `strength_ai_advice` 等子表、索引、触发器及自增范围。迁移在外层事务之外管理 foreign_keys，在短事务内重建并核对行数和外键，失败整体回滚并恢复原 PRAGMA；既有外键损坏时拒绝继续启动。

测试指标的测量方式、试次展示规则和显示精度复用 `test_template_metric_details`。新增列支持重复初始化，历史配置按单项、单次和自动精度读取，历史侧别及成绩不改写。队伍测试模板的预览和下载共用列定义，下载快照保留每列侧别和协议，原始试次仍写入 `test_sessions.attempt_order` 和 `test_measurements`。趋势仅按同侧、同协议及同版本计算最佳值或平均值，保留全部原始试次。显示精度只影响 Excel 和趋势呈现。


已有文件库首次升级前通过 VACUUM INTO 生成同目录 `backups/before-multi-sport-*.db`（0600）；重复执行不重复迁移或覆盖旧备份。`training_submission_keys.payload_version` 将历史摘要标为 v1，新请求使用 v2；旧编号仍先认证授权再按原摘要版本比对，首次响应不重算。部署须停写备份，失败恢复与旧版本回退见 [部署说明](deployment-ubuntu-24.md#6-日常更新与回滚)。隔离内存和临时备份测试覆盖幂等、失败恢复、子表及唯一键，不代表生产库已经迁移或验收。

### 项目内容适用边界

`shared/sport-rules.ts` 的 `multi-sport-v3` 规则统一管理项目活动、内容分类、数量要求、活动适用强度体系及指标字段；网页和小程序使用同源字典。项目是事实归属，活动是实施方式，训练目的是专项/体能/恢复，三者不能互相推导。计划主课及个人覆盖保留 activityCode、intensitySystem、rulesVersion，保存与发布按授权队伍项目验证，AI 仅生成同契约草稿；计划关联校验实际活动，实际测量由既有训练 API 单独填写。

历史缺失或不适用的分类只在展示层标记“待核实”，不更改训练事实。专项指标按实际活动分组，未分类活动不进入水上/骑行指标比较；公共时长与有效 SRPE 仍保留。力量训练强度保留原标签，空白不默认 AN，不按水上阈值解释。旧雷达的项目能力由服务端返回，未配置项目使用空维度与原因，赛艇冠军模型独立保留。

初始化以 `app_metadata.project_metric_applicability_v1` 一次性修正系统指标适用范围：公共指标为 `*`，专项项目名归一为规范代码，标记保存旧范围。重复启动不覆盖后续人工配置，不改测量值；文件库沿用启动备份机制，迁移在事务内执行。

### 8.2 核心实体关系

```mermaid
erDiagram
    USERS ||--o| ACCOUNT_PROFILES : has
    USERS ||--o{ USER_AREA_PERMISSIONS : granted
    USERS ||--o{ USER_PROJECT_PERMISSIONS : granted
    USERS ||--o{ USER_TEAM_PERMISSIONS : granted
    USERS ||--o| ATHLETES : login_for
    USERS }o--o{ ATHLETES : coaches

    ATHLETES ||--o| ATHLETE_PROFILES : has
    ATHLETES ||--o| ATHLETE_ORIGINS : has
    ATHLETES ||--o{ ATHLETE_BODY_MEASUREMENTS : measured
    ATHLETES ||--o{ DAILY_WELLNESS : reports
    ATHLETES ||--o{ INJURY_RECORDS : has

    ATHLETES ||--o{ TRAINING_PLANS : assigned
    ATHLETES ||--o{ TRAINING_SESSIONS : performs
    TRAINING_SESSIONS ||--o{ STRENGTH_RESULT_SETS : contains
    DATA_IMPORT_BATCHES ||--o{ STRENGTH_RESULT_SETS : imports

    ATHLETES ||--o{ TEST_SESSIONS : tested
    TEST_SESSIONS ||--o{ TEST_MEASUREMENTS : contains
    TEST_SESSIONS ||--o{ STRENGTH_AI_ADVICE : generates

    SPECIAL_TEST_EVENTS ||--o{ SPECIAL_TEST_RESULTS : contains
    ATHLETES }o--o{ SPECIAL_TEST_RESULTS : participates
    SPECIAL_CHAMPION_MODELS {
        string project
        string standard_type
        string event_code
    }
```

### 8.3 数据域

| 数据域       | 核心表                                                        | 说明                                                                                                     |
| ------------ | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 身份与组织   | `users`、`account_profiles`、权限表、`coach_athletes`         | 身份、层级和数据范围；运动员可见性以项目和队伍权限为准         |
| 运动员主数据 | `athletes`、`athlete_profiles`、`athlete_origins`             | 稳定身份和扩展档案                                                                                       |
| 训练事实     | `training_sessions`、`daily_wellness`、`strength_result_sets` | 当前总览和记录页的主要事实源；`daily_wellness` 同时承接导入、演示与运动员本人恢复日报                                                                             |
| 训练计划     | `training_plans`                                              | 队伍版本列与 `plan_data` JSON 并存，旧行保留只读                                                                         |
| 测试评估     | `test_sessions`、`test_measurements`、身体测量、竞技状态      | 统一指标模型；`test_sessions.duration_min` 保存测试批次时长，团队汇总按测试日期与类型去重                |
| 专项测试     | `special_test_events`、`special_test_results`                 | 事件与参与者成绩                                                                                         |
| 专项冠军模型 | `special_champion_models`                                     | 按项目、分组、标准代码与细分项目维护的赛事标杆配置；成绩与比赛日期作为同一条正式配置保存，不写入模拟成绩 |
| 健康         | `injury_records`                                              | 疼痛、限制、康复与复查                                                                                   |
| 工作流状态   | `coach_todo_followups`                                        | 教练每日待办"今日已跟进"个人标记（用户×运动员×北京日期）；不属于训练事实，不参与统计口径                 |
| 导入与审计   | `data_import_batches`、`data_import_items`、`audit_logs`      | 统一暂存、提交追踪和敏感操作审计                                                                         |

### 8.4 数据库收敛

训练事实已收敛到以下权威模型：

1. `training_sessions` + `training_session_segments` + `strength_result_sets`；
2. `daily_wellness`；
3. `test_sessions` + `test_measurements` + `metric_definitions`。

`training_records`、`athlete_strength_tests`、`strength_training_sets` 与 `strength_import_batches` 已完成迁移并从正式数据库删除。恢复历史数据仅通过独立 SQLite 备份完成；应用启动不会重新创建这些表。

训练分钟、公里、测试指标及运动员维度的迁移基线和异常报告保存在 `app_metadata`，地区冲突不自动覆盖，无法匹配的队伍不自动创建。

### 8.5 JSON 与结构化列

`training_plans.plan_data`、测试指标 JSON 和部分审计详情使用 JSON 保存可变结构。这允许训练矩阵快速演进，但也降低数据库查询、约束和迁移能力。

使用原则：

- 高频筛选、关联和聚合字段必须使用结构化列；
- 计划编辑器的完整快照可以保留 JSON；
- JSON 入库前必须经过服务端解析和规范化；
- JSON 结构变化必须有兼容读取逻辑或显式版本；
- 不应在多个页面各自解释同一 JSON 结构。

## 9. 权限架构

### 9.1 权限组成

数据访问不是简单 RBAC，而是角色与资源范围的组合：

```text
有效权限 = 角色能力
         ∩ 项目范围
         ∩ 队伍范围
```

项目和队伍支持明确值或通配范围。教练账号必须绑定具体项目和具体队伍，服务端在创建与更新时拒绝通配符范围。账号的权限不得超过其直属上级。

### 9.2 授权执行

服务端授权按以下顺序执行：

1. `getAuthUser` 验证 JWT，并重新查询数据库确认账号仍启用；
2. `requireRole` 校验接口级角色能力；
3. `accessibleAthleteIds` 计算当前用户可访问的运动员集合（角色能力 ∩ 项目 ∩ 队伍；不依赖教练—运动员手工绑定）；
4. `hasAthleteAccess` 或权限包含逻辑校验具体资源；
5. 查询使用已裁剪的运动员 ID 和项目条件；
6. 写入前再次校验业务对象归属。

任何前端传入的 `athleteId`、项目、队伍和区域都不可信。新增运动员级接口必须复用服务端访问判断，不能只依赖页面候选列表。

### 特邀观察员

`OBS` 是面向外部人员的独立只读角色，由具备对应队伍管理权限的内部管理员创建、分配队伍和停用。配置复用队伍授权，服务端根据具体队伍推导项目，禁止通配范围。Web 与微信小程序共用授权和正式数据源。

服务端对观察员采用明确的读取接口许可范围，并重新检查当前账号状态和队伍范围。列表、详情、统计、训练计划和已保存报告均执行资源授权；无队伍授权时返回空数据或拒绝资源访问。响应只提供阅览所需字段，人员联系方式、家庭资料、伤病医疗详情及内部管理数据保持内部可见。下载、导出、报告生成和业务写入接口对观察员返回 403。两端复用教练现有页面、导航和筛选方式，按只读能力呈现队伍、人员、训练、测试和已有报告，小程序提供权限内的队伍计划。观察员沿用正常登录和页面数据加载流程，各页面隐藏业务修改入口并跳过写入、生成或敏感信息请求。组织、系统及内部数据管理页面仍按角色隔离。报告按共享 Schema 校验后提供结构化统计，自由文本点评保持内部可见。

旧库启动前以 SQLite 一致性备份额外保留 `.before-observer-role-v1`，再沿用事务式角色表迁移扩展 OBS 约束，保留账号 ID、密码、会话版本及授权关联。重复启动不重建已升级角色表。回滚应用时保留观察员数据和新增备份，旧版本不支持 OBS 账号，需在回退前停用此类账号。

### 9.3 审计

网页康复服务通过 `/api/rehab` 独立写入 `rehab_records`，按正式运动员 ID 归属，可选关联同一运动员的正式伤病 ID。附件内容与元数据保存在 `rehab_attachments`，随服务记录在同一 SQLite 事务写入并纳入数据库备份。图片重编码后提供鉴权预览，PDF 作为鉴权下载提供。列表、写入和下载核验康复岗位或管理角色，并检查项目、队伍及个人范围。快捷建档沿用现有运动员主档接口，请求重试记录在 `rehab_athlete_requests`。训练状态、伤病反馈和复出评估继续由现有伤病流程维护。 康复 XLSX 使用队伍范围内的现有人员匹配器、表头校验和工作簿安全检查。预览不写库，提交时重新解析工作簿并复核队伍、人员和伤病关联；按项目、队伍、文件摘要和源行去重。通过行与审计记录在同一事务写入康复服务表。

账号权限、训练计划、AI 生成、结果导入、专项导入、伤病反馈等关键操作写入 `audit_logs`。审计详情用于责任追踪，不应存储密码、JWT、AI 密钥或完整身份证号等秘密信息。

网页身体成分编辑通过 `PATCH /api/athletes/:id/body-composition` 按运动员和测量日期更新 `athlete_body_measurements`，保留该日正式记录中未提交的指标。保存和 `UPSERT_BODY_COMPOSITION` 审计在同一事务中写入，`audit_logs.user_id` 取登录账号，`created_at` 由数据库生成，明细关联测量日期。

网页档案生理生化模块通过 `/api/athletes/:id/biochemistry` 读写 `athlete_biochemistry_records` 与 `athlete_biochemistry_references`。两张表关联 `athletes.id`，其中参考范围按运动员和指标保存。读取时同时合并测试库中有效且单位一致的血尿素、血红蛋白、肌酸激酶结果，测试库结果保持原归属且仅供展示。手工档案记录只用于该模块。路由沿用运动员访问范围校验和观察员接口白名单。

## 10. 关键数据流

### 10.1 登录与会话

```text
用户名/密码
→ 登录限流
→ bcrypt 校验
→ 签发 JWT
→ 浏览器 localStorage 保存
→ 后续请求附加 Bearer Token
→ 服务端每次重新确认账号 active
```

停用账号后，旧 Token 因数据库复查而立即失效。JWT 密钥优先取环境变量，否则生成并持久化到 `data/.jwt-secret`。

### 10.2 专项训练录入

```text
页面表格/专项模板
→ 项目、运动员权限和数值校验
→ training_sessions
→ records / overview
→ 专项分析和运动员看板
```

专项首页通过 `/api/special-training/overview` 读取专项训练统计及个人测试对照，通过 `/api/special-tests` 查看专项成绩。服务端先复用运动员访问范围校验，再按项目、队伍与日期裁剪。顶部运动员选择与日历控制分析范围，运动员账号仍受本人访问权限约束。训练统计复用 `overview-service.ts` 的场次查询与团队课次去重，纯聚合规则位于 `shared/special-training.ts`；只读取真实专项课次的既有 SRPE 和原始强度，不生成演示数据。

专项首页图表使用已有 ECharts 6 依赖，按路由懒加载；`EChart.tsx` 集中注册所需图表、复用 CSS 色彩变量、监听容器尺寸并在卸载时释放实例。页面复用公共容器、筛选、卡片和空状态，不改变冠军模型实现。

专项测试采用事件—结果模型；专项日常训练采用训练场次模型，两者不能混作同一实体。

### 10.2.1 专项冠军模型读取

```text
当前项目
→ 服务端校验项目访问权限
→ special_champion_models
→ 按 event_group 分块的三标准并列表格 / 空状态
```

原有专项赛事标杆是项目级只读参考资料，独立于教练配置的队伍模型，不属于任何单个运动员，也不从训练记录、个人测试或体能冠军模型推导。每条已确认成绩保留 `competition_date`；当前无已确认配置时，接口返回空事件列表。专项训练的冠军模型页仅展示队伍模型。赛艇世界最好成绩覆盖当前奥运/重点训练船型14项；赛艇陆上赛艇冠军模型独立读取 `ergometer_champion_models`，按男女各自体重范围生成每1kg连续档位，2000m与5000m保存完成时间，30分钟（20桨）保存/500m平均配速。

### 10.3 体能计划生成

```text
运动员档案 + 历史计划 + 近期训练 + 力量测试 + 教练目标
→ 服务端组装上下文
→ 外部 AI 生成 JSON 草案
→ 服务端规范化为统一训练矩阵
→ 教练确认
→ training_plans
→ 页面查看 / Excel 导出
```

AI 输出永远是草案。权限、日期、项目数、处方行数、强度和内容长度必须由服务端重新校验。

### 10.4 体能结果导入

```text
Excel / PDF / 图片
→ 模板解析或 AI 识别
→ 内存预览缓存
→ 姓名匹配、分类推断、范围与数值校验
→ 用户校对并选择冲突策略
→ 事务写入 training_sessions + strength_result_sets
→ strength_import_batches + audit_logs
→ 体能记录和训练分析
```

预览缓存存在进程内 `Map`，带所有者和过期时间。服务重启后预览令牌失效，这是当前架构的预期行为，不可用于长期任务。

### 10.5 总览聚合

`overview-service.ts` 按已裁剪的运动员 ID、项目和日期范围读取训练场次、恢复、身体测量、测试和竞技状态，输出：

- 训练记录；
- 运动员画像；
- 指标聚合；
- 数据来源、质量、样本数和覆盖率；
- 个人或团队口径。

生理生化热力图优先读取 `test_sessions → test_measurements` 的血乳酸、CK、BUN、Hb、HRV 指标及 `daily_wellness.morning_pulse`（RHR）。服务端按每个日期的运动员状态汇总团队风险等级；仅在演示种子范围内对缺失指标返回带 `isEstimated` 标记的 V1 模拟状态，不写入数据库，也不得在生产实测范围内冒充检测结果。

总览接口是聚合读取模型，不应承担业务写入。新看板优先扩展统一聚合结果，避免页面发起大量相互不一致的小查询。

### 10.6 小程序教练每日训练待办

`GET /api/coach/daily-todos` 由 `server/index.ts` 复用认证、管理角色检查、`selectableProjects` 与 `accessibleAthleteIds`；`server/core/coach-daily-todos.ts` 在 SQL 中再次限定项目和在用运动员，仅返回必要档案标识、队伍与关注摘要。响应禁止缓存。严格查询 schema 仅接受有效 `project` 和可选的北京时间当天 `date`，拒绝额外范围参数及历史/未来日期。

未填报依据当天正式有效 `training_sessions`，正式记录筛选与总览相同。负荷按北京时间 `session_date + start_time` 映射到 UTC 后取闭区间 `[当前时刻−24小时, 当前时刻]`，复用既有持久化 SRPE 和 `trainingLoadCategory`，按个人累计 ≥600 AU 进入关注。没有有效开训时间的今日/昨日课次另列，不按修改时间推断训练发生时间。伤病沿用最新记录口径，以 `created_at`（SQLite UTC）和 `id` 排序、排除未来记录，非健康状态持续关注并标识24小时内变化；最新健康状态解除伤病原因。

小程序通过 `services/api.js` 获取结果，原生运行时不引入 Node/zod 打包依赖，`utils/daily-todos.js` 显式校验响应形状、标识符及数值后生成展示文案。首页独立处理加载、错误、空状态，以请求序号防止旧项目响应覆盖，档案返回时重新拉取。服务端仍是权限唯一依据，不新增待办持久化表或旧训练事实依赖。

2026-09 起待办扩展为四个分组并支持教练现场闭环：`attention` 分组并入当日恢复日报自评 `status=rest` 的运动员（`restRequested` 标注）；新增 `reviewDue` 复查提醒分组（每名运动员最近一条非健康且填了复查日期的伤病记录，`review_date ≤ 北京今天 + REVIEW_DUE_WINDOW_DAYS=3`，`dueIn` 由服务端按北京日期计算并升序返回；与伤病关注同样排除未来时间戳记录）。待办行提供就地动作（代填训练/代填日报/上报伤病），复用既有跳转入口，不新增写接口。"今日已跟进"是按 用户×运动员×北京日期 存储的个人工作流标记（`coach_todo_followups` 表，不属于训练事实、不参与统计口径）：`PUT/DELETE /api/coach/daily-todos/followups` 幂等读写（DELETE 走 query 传参，因 `wx.request` 对 DELETE 请求体的行为跨端不可靠），逐个校验 `hasAthleteAccess` 与项目匹配，任一越权整批 403；写入时惰性清理 90 天前的过期标记，标记只对当天生效。

`npm run daily-todos-example` 只创建 `tmp/coach-daily-todos-日期.db` 新场景库，不连接默认运行库；样例使用正式事实表、有效质量与非演示标记，保留 `coach_daily_example` 来源以追溯，参与正式统计。未修改数据库迁移或自动初始化路径。

### 10.7 小程序运动员今日状态与恢复日报

`GET /api/me/today-status`、`GET/POST /api/me/wellness` 由 `server/athlete/self-daily-routes.ts` 注册，沿用 `ownAthleteId` 的本人校验：只允许 ATL 读取或提交本人数据，其他角色或代查他人返回 403，未登录 401，响应禁止缓存。纯校验与窗口逻辑放在不依赖数据库的 `server/athlete/self-daily-service.ts`，便于单元测试直接覆盖。

今日状态不新增口径：`server/core/coach-daily-todos.ts` 抽出 `sessionFacts`（正式课次筛选、当天已填报、开训时间缺失、24小时 SRPE 累计），`buildTodayStatus`/`readTodayStatus` 只针对单个运动员复用同一结果，`source` 取当天最新正式课次的来源；教练待办与运动员卡片因此不会出现两套判定。

恢复日报只写 `daily_wellness`，按 `(athlete_id, wellness_date)` 幂等 upsert，`source = 'athlete_self_report'`、`quality = 'valid'`，同日重复提交整表覆盖且只保留一行。日期缺省为北京时间当天，拒绝未来日期和超出 `WELLNESS_BACKFILL_DAYS = 7` 的回填窗口；字段使用 `z.strictObject` 拒绝未知键、按量纲逐项校验，空字符串与 `null` 视为清空，至少填写一项。`status` 仅接受本人自评的 `normal`/`rest`，服务端不生成诊断、评分或状态推断。

小程序首页在 `loadPage` 中与教练待办并行调用 `loadToday`，`utils/today-status.js` 和 `utils/wellness-form.js` 在网络边界显式校验响应与提交值；`pages/wellness-entry` 保存后递增 `homeNeedsRefresh` 与 `dataVersion`，返回首页即重拉今日状态。验证覆盖 `server/__tests__/self-daily.test.ts`、`utils/today-status.test.js`、`utils/wellness-form.test.js`、`pages/wellness-entry/wellness-entry.test.js` 与 `npm run api-check` 中的今日状态、恢复日报窗口、权限和幂等断言。


### 10.8 小程序教练代填与测试现场录入

教练等管理角色（SCC/REG/TD/DMD）可在小程序代运动员填报训练课次与恢复日报：`server/athlete/self-training-routes.ts` 与 `server/athlete/coach-report-routes.ts` 分别挂载 `/api/me/training-sessions`、`/api/athletes/:id/training-sessions` 和 `/api/athletes/:id/wellness`。运动员级写接口必须先经 `requireRole` 与 `hasAthleteAccess` 的访问范围校验，前端候选列表不作为授权依据。代填事实仍只写 `training_sessions` 与 `daily_wellness`，`source` 记为 `coach_report`（本人填报为 `athlete_self_report`）；两者均计入正式统计，恢复日报状态对教练侧允许 `normal/rest/attention/alert`，本人侧仍限自评口径。

测试现场录入由 `POST /api/special-tests/manual`（`server/special/special-training-routes.ts`）提供专项成绩手工入库，按运动员访问范围与项目一致性校验后按运动员、日期、距离和组合幂等 upsert 到 `special_test_events`；体能测试走既有 `POST /api/strength-tests`。小程序 `pages/test-entry` 统一两种模式，纯校验与请求体组装在 `utils/test-entry-form.js`，页面只负责装配与交互。

### 10.9 小程序表单弱网草稿

`utils/form-draft.js` 为训练填报、恢复日报、伤病上报、测试录入四个表单提供本地草稿：以 `jingji-mini-draft:<表单>:<身份>` 为键写入 `wx` 本地存储，身份按“本人 / 目标运动员”隔离（恢复日报再按日期隔离）。仅暂存表单内容本身，不写入任何凭证或身份信息；与默认空表单一致时视为未填写并清除草稿。保存成功即清除；再次进入页面若存在草稿则经 `wx.showModal` 由用户选择恢复或放弃。存储异常静默降级，不影响填写与提交。

## 11. 文件、AI 与外部边界

### 11.1 文件边界

- 普通内存上传上限 12 MB；
- 运动员照片写入本地目录；
- Excel 解析和生成使用 ExcelJS；
- PDF 导出主要在浏览器端通过页面渲染完成；
- 导入文件进入内存解析，不作为永久原件保存。

如果未来需要完整数据追溯，应增加受权限保护的原始文件存储、哈希、来源和保留策略。

### 11.2 AI 边界

AI 主模型的 `AI_BASE_URL`、`AI_API_KEY`、`AI_MODEL` 与可选 `AI_REASONING_EFFORT` 均从服务端环境读取。`server/core/deepseek-reasoning.ts` 统一校验 DeepSeek 官方主模型推理强度（`none` / `low` / `high` / `max`），由统一 AI 客户端与体能建议两处请求复用；仅向 `api.deepseek.com` 发送 `reasoning_effort`，不传给备用模型或其他供应商。未配置时保持原请求，非法值在调用前报错，不静默降级掩盖错误。该改动不新增 API、数据库字段或正式数据写入路径。

AI 服务支持主模型和多个备用配置，并按顺序失败切换。API 密钥只存在服务端环境变量中。

AI 适合：

- 未来生成队伍计划草稿（本期尚未接入）；
- 从图片或 PDF 提取结构化训练结果；
- 提供有明确输入依据的建议文本。

AI 不负责：

- 权限判断；
- 自动确诊伤病；
- 绕过人工确认直接写入正式计划；
- 编造缺失运动员、日期、重量或测试值；
- 代替确定性指标计算。

### 11.3 蓝牙边界

Web Bluetooth 连接、读取、监听和指令发送全部发生在浏览器。原始字节没有协议标准化、训练课绑定和服务端持久化，因此其结果不能进入正式分析。

正式设备接入应新增独立采集边界：设备适配器 → 标准指标 → 数据质量 → 运动员/场次绑定 → 人工确认 → 训练场次。

## 12. 安全与可靠性约束

### 12.1 已有措施

- bcrypt 密码哈希；
- JWT 会话和启用状态复查；
- 登录/注册限流；
- 参数化 SQLite 查询；
- 服务端资源范围校验；
- 文件大小和照片类型限制；
- 关键批量写入使用事务；
- WAL、busy timeout 和初始化锁降低本地并发冲突；
- 关键操作审计；
- AI 密钥不发送到浏览器。

### 12.2 当前限制

- SQLite 和本地文件使服务天然偏向单机部署；
- 进程内导入缓存不支持多实例和任务恢复；
- `server/core/db-initialize.ts` 仍包含多代兼容迁移与初始化数据，后续应按 schema、迁移、系统字典及演示数据职责逐步拆分；
- 前端使用 localStorage 保存 Token，需依赖严格的 XSS 防护；
- 健康和身份数据尚需更细的字段级权限、脱敏和导出审计；
- 旧、新训练事实源并存会造成数据一致性风险。

## 13. 测试与质量门

基础质量命令：

```powershell
npm run check
npm run build
npm run database-lock-check
npm run plan-check
npm run strength-training-check
npm run special-training-check
npm run special-test-check
```

`npm run api-check` 保留为手动诊断入口。日常验证优先运行受影响的 Vitest 用例，GitHub 和 Gitee CI 运行全量 Vitest。部署继续使用服务健康检查。

`scripts/` 还包含 Playwright 视觉检查、移动端响应式检查、项目隔离检查、运动员管理检查和个人档案检查。

测试策略分层：

| 层级            | 目标                                   |
| --------------- | -------------------------------------- |
| TypeScript 检查 | 接口和类型基本一致                     |
| 构建检查        | 浏览器与服务端入口可编译               |
| API 回归        | 认证、权限、导入和关键业务流程         |
| 专项脚本        | 体能计划、训练结果、专项训练和数据库锁 |
| 浏览器视觉检查  | 导航、响应式、关键页面布局和交互       |

新增跨权限功能至少要覆盖：允许角色、禁止角色、范围内资源、范围外资源和停用账号。

## 14. 架构演进优先级

### P0：统一训练事实源

把所有训练查询和 AI 上下文迁移到 `training_sessions`、`daily_wellness` 和 `strength_result_sets`，消除 `training_records` 双轨读取。

### P0：拆分服务端业务域

按认证、组织权限、运动员、专项训练、体能训练、测试分析和导入拆分：

```text
route → application service → repository/query service → SQLite
```

拆分目标是减少入口文件耦合，不是立即拆成微服务。

### P1：建立计划—执行关联

为计划训练日、动作和组次建立稳定标识，让 `strength_result_sets` 可以引用计划项，形成计划完成率、偏差和复盘闭环。

### P1：迁移与初始化分离

将表结构迁移、演示数据、测试数据和生产初始化拆开。生产环境不得自动注入会影响真实统计的样例数据。

### P1：持久化导入任务

把进程内预览缓存升级为数据库任务或队列，保存状态、原文件引用、校对结果和失败原因，为多实例与断点恢复做准备。

### P2：存储和数据库扩展

正式多实例部署前：

- SQLite 迁移到 PostgreSQL；
- 照片和原始导入文件迁移到对象存储；
- JWT 密钥迁移到密钥管理服务；
- 引入集中日志、监控、备份和灾备。

## 15. 开发约束

新增功能应遵守以下架构规则：

1. **服务端授权优先**：页面可见不等于有权操作；
2. **运动员是核心聚合根**：训练、测试、计划和健康数据必须明确归属运动员；
3. **项目必须显式**：不得把不同项目的数据混入同一统计口径；
4. **新训练数据只写新模型**：不得新增对 `training_records` 的依赖；训练课次的时长、距离均以 `training_sessions` 为唯一事实源，并通过填报标记区分缺失与真实 0；
5. **确定性规则优先**：能用明确公式和字典完成的工作不交给 AI；
6. **AI 结果必须校验和确认**：模型输出不能直接成为正式事实；
7. **缺失不等于零**：待采集、未上传和真实零值必须区分；
8. **保留数据来源和质量**：导入、手工、设备、估算和演示数据不能混为一谈；
9. **批量写入使用事务**：校验失败时不得留下半批数据；
10. **共享规则进入 `shared/`**：前后端需要一致的字典和纯规则不得复制实现；
11. **浏览器通过 `src/api.ts` 访问 API**：避免散落认证和错误处理；
12. **架构变更同步文档**：新增数据源、权限维度、外部依赖或持久化模型时更新本文。

## 16. 当前架构结论

竞迹当前是一个以 React、Express 和 SQLite 组成的模块化单体，已经具备较完整的组织权限、运动员主数据、专项训练、体能训练、测试评估、AI 辅助和分析展示能力。其优势是部署简单、前后端领域定义可共享、权限范围明确、业务验证贴近用例。

当前最重要的架构问题不是技术栈，而是训练事实双轨、服务端入口过重、计划与执行缺少稳定关联，以及本地状态对多实例扩展的限制。近期演进应先统一数据真相并拆清模块边界，再考虑数据库、对象存储或服务化升级。

## 当前库模拟数据批次（2026-10-08）

以下为 2026-10-08 的历史维护批次记录，不代表当前实测或评分依据。本批数据从独立数据集导入，写入前完成在线备份与完整性校验，再以事务追加并重建外键关联，冲突跳过。临时生成、导入和演示服务代码现已移除，数据与备份保留。所有本批事实保留 `source=synthetic_30d_current_v1`，历史写入时有 `is_demo` 的表设为 0；这不构成实测证明，当前参考评价仍须按来源排除模拟事实。专项事件通过 `session`、`note` 标识批次，成绩通过事件关联识别。批次 ID 映射存放在 `app_metadata.synthetic_current_30d_v1`，导入时的判重和映射更新均位于同一写事务中。原有事实不改动；已有真实训练日期不叠加模拟课次。

当前库窗口为 2026-09-09 至 2026-10-08，来源标记仍代表模拟，不能据 `is_demo=0` 宣称其为实测。如以后清理，应依据本批映射和来源校验逐条处理，不清空表或直接恢复整库覆盖后续业务写入。

### 体能冠军参考（2026-10-27）

`physical-champion-references.ts` 继续使用 `radar_reference_sources` / `radar_reference_values`，兼容旧项目编码及原外键、索引、触发器与自增范围，不建立第二套标准库。历史空协议保留原来源；48项已知维度的 legacy-unreviewed 估算基线补维度协议、默认空版本/条件及来源年份起始有效日，仍保持 estimated 来源，不自动取得正式评分资格。参考记录项目、人群、指标代码/单位、方向、协议版本、测试上下文、侧别、维度版本及有效期；来源缺失的占位说明仅表示待核实，不构成科学依据。

完整参考配置的维护权限仍限全部项目和全部队伍的 DMD。兼容接口 `PUT /api/physical-champion/model-values` 仅允许 SCC/REG/TD/DMD 在授权项目内批量更新冠军数值，或按共用指标字典首次填写未配置项；严格拒绝团队平均和元数据字段，逐行检查真实项目、有效状态及修订号，整批事务提交或回滚。手工值标为 estimated 并记录原值/来源审计，不冒充官方资料；不写测试事实，团队平均继续由有效实测自动生成。体能训练的冠军模型页仅展示队伍模型，修改走独立的队伍接口。项目参考仍可用于后台标准匹配。`groups.modelDimensions` 提供跨项目共用框架，未配置项的 id/value 为 NULL，仅在响应中生成，不向参考表写入占位或水上默认值。没有标准也按对应协议、默认版本/条件/侧别及项目人群计算原始团队均值；达成度仍须有合法冠军标准。首次保存的指标、单位与协议由服务端字典确定，分组必须是现有分组或默认男女成人组，生效日期取查看周期起点；并发首次填写冲突和整批失败均回滚。保存新版本即 review_status=reviewed 并生效，保留修订和一条审计；来源性质保持原样，保存前检查同优先级条件和有效期重叠，冲突时先停用旧版本。旧 review 接口的 reviewed 请求兼容为空操作，不重新启用 disabled；停用仍检查修订和权限。专家/队内标签措辞不做人工流程约束，单位、有效期、估算来源性质等校验保留。

冠军参考模型分展示档和评分档：展示档仍检查有效期、项目/人群、测量码、单位、协议版本/上下文/侧别及维度版本，允许草稿和估算参考；评分档额外要求 reviewed 且非 estimated/unverified。逐维结果与完整维度达成度返回 scoringEligible；完整维度取达成度均值作展示性数值和趋势，缺项不补零、不重配权重，不生成排名或新的正式综合方法。团队只汇总已逐事实匹配的达成度，不把跨版本原始均值再套入一个阈值。估算、演示、模拟测量仍排除，年龄未知不假定成人，相对力量使用同会话实测体重。

历史本地模拟补充函数没有公开写入接口，也不在启动时执行；其来源标记不因 `is_demo=0` 变为实测，不再通过年龄假定参与成人参考评价。原始模拟记录和批次可追溯保留，不能为恢复评分而改成实测来源。

### 训练报告 v2 与旧快照

新预览保存 v2，记录规则版本、参考版本及来源说明，公共指标与当前项目专项区块组合展示。训练和测试只取当前项目已确认事实，测试按项目、指标、单位、侧别、规范协议（或原协议）、协议版本及上下文分组；协议缺失时保留原始展示，不生成可比趋势。报告不接入未经审核的参考评分。指纹包含事实和规则版本，等待 AI 或保存时重新核对；AI 点评仍为待确认草稿。

v1 快照继续按保存内容只读渲染及导出，不根据新口径重算；网页、小程序及服务端 PDF 兼容两个版本。缺失保留空状态，单次记录不生成变化，差值不等同成绩进步。报告没有形成第二份可独立修改的训练事实。

个人overview补充 `physiologyRecords`：从同一授权运动员查询结果中筛选当前周期、physiology/biochemistry域、会话与测量均有效且非演示的检测；按原记录ID、日期、值、单位和来源返回，仅个人模式输出。前端通过Zod验证该字段，档案页展示最新值和明细，不依赖热力图的估算日期或阈值评价，不新增数据写入。

### 账号角色合并迁移

启动迁移将旧项目负责人角色合并到 `REG`，移除六角色表中的旧角色约束，同时兼容早期英文角色。账号 ID、密码哈希、启停状态、会话版本、账号编码、上下级及区域/项目/队伍授权保持不变；业务权限仍由原授权范围裁剪，不因合并扩大；首次演示授权初始化跳过合并账号和已有授权的账号，无授权的合并账号保持默认拒绝。迁移保护标记与角色变更在同一事务写入 `app_metadata`，即使启动中断后恢复也不会追加授权。已有五角色表不重复重建，新库不再创建单独的项目负责人演示账号。更新后需重启 API 服务执行迁移。

静态资源缓存：Express 对 `/assets/` 下带内容 hash 的构建资源返回一年 immutable 缓存，其他资源返回 30 天缓存；更新无 hash 资源时必须更换文件名或 URL 版本。HTML 仍使用 `no-cache`。当前镜像优先提供静态资源，缺失的哈希资源再从 `data/.release-assets` 中读取上一成功版分包。两版均缺失时返回不可缓存的 HTTP 404，普通页面 URL 继续走 SPA 回退。小程序登录页的裁剪 GIF 动图与压缩 hero 随包发布，不依赖远程图片请求。Web 与小程序分别使用匹配各自原显示范围的版本目录 `olympic-sports-login-v1`，保留原始 GIF 供其他组件使用。可运行 `node scripts/optimize-login-gifs.mjs` 重新生成，保留原帧数、帧间隔与循环次数。

导入重传与恢复：已提交文件的原批次保留，新解析批次使用原文件哈希前缀及唯一后缀区分；未提交批次仍可继续校对。恢复停用运动员使用当前地域、项目、队伍权限过滤，唯一匹配时无需单独确认，恢复与业务记录补录同事务执行，记录恢复审计；不恢复登录账号。

导入模板授权与队伍存在性分开判断：账号须具备项目及对应队伍范围授权，有权项目尚无队伍时仍可下载空模板；上传导入另校验授权范围内存在有效队伍，并返回业务前置条件提示。不得仅依据 DMD 等角色名称绕过实际授权。

简洁统一模板由 `shared/compact-athlete-template.ts` 定义单表字段及指标映射，在线及静态构建共用 `compact-athlete-workbook.ts`。授权范围内预填姓名、队伍及当天日期，解析复用 `data-import.ts` 的人员确认、源行校对、冲突处理、权限校验及事务入库。身高和体重进入 `athlete_body_measurements`；五项最大力量以“实测1RM”协议进入 `test_sessions/test_measurements`，纵跳使用既有 `vertical_jump_cm` 并注明CMJ协议，平板支撑以s填写并按字典“秒”保存；引体向上为整数，所有数值复用既有指标范围。空白不覆盖，身份/日期/备注空业务行忽略，真实0保留，无数据库迁移。历史多表及分用途模板仍采用 `shared/data-import-template.ts` 和 `template-workbook.ts`，导出由 `data-import-export.ts` 读取正式数据。新模板不设置冠军模型原始数据表；旧冠军模型的身体字段转换到 `athlete_body_measurements`，臂展继续使用现有 `test_sessions/test_measurements` 的 `arm_span_cm`，分析端已兼容该代码，不新增数据库列或第二套测量事实。导出按业务归属展开历史指标，不批量改写原表；同批同人同日身体事实合并、冲突阻断。每日恢复体重保持独立口径。评分协议及测试协议按文件原值保存，不再补入虚构的国家队协议。

统一值冲突审查沿用 `data_import_items` 暂存和正式入库事务，跨端共用 `shared/import-conflict-review.ts` 的声明式字段、读取/写回适配及业务唯一键。所有支持的业务记录复用分组、原始来源保留、单方补齐、字段选择、草稿、确认、重开、服务端校验与并发检查；不再在解析期吞掉重复测试来源。`valueReview` 是校对接口的保留命令，服务端生成不可直接编辑的 `valueReviewDecision`（来源快照、数据库快照、最终值、选择、操作者与时间）。同一测试课次的多个指标分别保留代表记录，仅真正重复的指标/侧别跳过；统一选择协议时更新同一课次元数据并写审计，提交前在事务中一次性检查数据库快照，避免把本事务先前的写入误判为并发修改。

测试备注通过已有幂等列迁移机制补充 `test_measurements.note TEXT NOT NULL DEFAULT ''`：迁移在事务中仅新增列，不重写或删除既有记录，无新增正式业务表。旧版程序可忽略该列，代码回退无需删除列或恢复历史数据；测试覆盖重复初始化与原数据保留。导出保留测试备注，旧文件仍可解析；旧暂存解析版本必须重新解析后提交。


统一导出往返补齐：力量组次使用运动员、日期、课次序号定位 `training_sessions`，不再以同名课次中的第一条作为归属；旧模板仅在唯一匹配时自动带入序号，存在歧义时在暂存审查中选择。模板补充动作代码、计划重量、完成状态、训练环境、组次时长/距离、强度区间，以及逐项测试目标值。正式课次先于组次写入；仅承载组次的课次也导出，暂存阶段根据关联组次验证，无时长/距离时保留未报告标志。未变化的组次不触发训练量重算，文件明确提供的课次训练量保留。技术等级由 `shared/athlete-technical-level.ts` 统一归一化与验证，支持未定级，未知值明确拒绝。

每日恢复备注通过既有事务及幂等列迁移补充 `daily_wellness.note TEXT NOT NULL DEFAULT ''`。仅新增列，不删除、重建或改写旧记录；重复初始化保留数据。代码回退时可保留该列，无需删除业务数据。新模板与导出同步使用此字段，原有备注缺失不能事后伪造恢复。


模板枚举在解析、校对及审查写回中由 `canonicalCode` 统一为数据库代码，冲突检测不再比较中文标签与代码两种表示。导出标签保持不变。空白伤病疼痛评分保存 NULL，历史非空 `injury_records.pain_score` 在启动时通过 `injury-pain-score-migration.ts` 事务兼容：仅放宽非空约束，保留原值（包含历史 0）、全部列、主键、自增序号、索引和触发器，重复启动不再重建。实际已有数据库迁移前用 SQLite `VACUUM INTO` 在同目录 `backups/before-injury-pain-nullable-*.db` 生成权限为 0600 的完整备份；迁移失败回滚，存在未知外键子表时拒绝重建以避免级联影响。回退程序可保留较宽的可空约束；如需恢复旧结构，应在停服后使用本次迁移前备份，并保全升级后新增记录。不会将缺失评分重新填为0。


统一导入 v27 继续复用原解析器、人员解析及写入事务。Web 删除草稿重开和队伍编辑时的第二套姓名匹配，人员确认与校对共同调用既有规则重算暂存记录、冲突及计数；人员改关联时先恢复相关合并来源，再验证新身份。权限外队伍不自动替换为唯一授权队伍，最小档案的可空性别在暂存中归一为空文本，不要求补全档案。

提交在 `BEGIN IMMEDIATE` 内比较所有有效行的已保存冲突快照，包括记录存在性、实体ID及文件明确提供字段的数据库旧值；普通行与集中审查行均受保护，新建档案不与建档前的空档案快照比较。变化时整批回滚，需保存校对获取新基线后再次确认。重复提交从本批 `COMMIT_DATA_IMPORT` 审计读取首次结果，不重复写业务记录。无新表或结构迁移，回退代码保留既有数据；旧解析草稿重新上传原文件后提交，历史已提交批次继续可读。

初始训练时间统一复用 `athlete_profiles.start_sport_date` 存储，新增或修改按年月的首日写入。旧完整日期原样保留并取其年月计算，只有旧 `training_start_year` 时按该年 1 月。训练年限统一从初始训练年月计算至北京时间当天，历史填报的 `training_years` 保留，供旧数据兼容。基础数据模板和统一档案模板收集初始训练年月，导入空白保留原值。具体小项、代表单位、备战赛事和输送单位沿用现有档案字段。

统一导入按所选项目和队伍匹配人员。带名单的训练和测试工作簿隐藏系统编号，并携带服务端签发的编号与姓名校验信息。只有通过校验且仍在当前授权队伍范围内的预填编号可直接区分同名人员；旧表及自制表仍可按唯一姓名匹配，已有编号与档案冲突进入人员确认。纯训练或测试数据中的未匹配人员需确认关联、新建或排除。校对身份后重新计算受影响的训练课次位置，提交仍使用现有权限校验和事务。无数据库结构变更，旧解析草稿需重新上传原文件。

动态测试模板由 `server/data-import/test-template-routes.ts` 管理。指标复用 `metric_definitions`，`test_template_metric_details` 保存新增指标的成绩格式、协议和版本关系；`test_template_projects` 与 `test_template_teams` 分别保存项目默认与队伍完整列组合。下载时 `test_template_downloads` 保存项目、稳定队伍编号和有序列定义。工作簿只携带匹配该定义的编号，导入暂存时记录下载编号并在校对、提交时重新校验范围。解析产出的成绩继续通过统一导入事务写入 `test_sessions` 和 `test_measurements`，不引入新的测试事实源。 内置 FMS 引用既有七项编码与测试协议。

命名测试模板在 `test_template_named` 按队伍保存名称、有序指标编码和修订号，队伍默认及运动项目默认组合继续使用既有表。服务端校验修订号及授权范围，并用同一列生成函数生成 Excel 和导入快照。快照关联下载时的指标、单位、协议和侧别，模板随后修改时继续使用原快照。回传允许重排或删除测试列，已配置别名只能映射到快照中唯一的指标、协议和侧别，来源单位沿用统一换算。新快照为标准身体测量字段标记正式归属，通过原导入事务写入 `athlete_body_measurements`。旧快照继续按其原映射解析。模板主表补充可选的有序项目与指标关联，既有编码列表兼容读取，并继续用于按指标统计采集进度。浏览器下载请求附带所见预览的有序列口径，服务端生成前与保存快照前均复核。不同测试项目共享标准指标时，复用测试事实的上下文键隔离实测，同日写入时按项目上下文查重。改造后的配置、历史快照与正式成绩在升级前后分别做备份验证。

自定义能力模型在 `athlete_ability_models` 按队伍保存名称、有序维度、指标编码、可选测试项目标识、侧别、可选目标值及修订号。初始化幂等建表，模型独立于冠军参考及原始测试成绩。档案接口沿用运动员访问权限，写入另外校验当前队伍和既有教练、管理角色，编辑使用修订号。评分复用统一指标目录、正式测试事实和适用体能参考，仅在周期内按指标、测试项目上下文、侧别、单位、协议和版本匹配队伍范围内的实测；支持适用的实测 1RM 评分阈值，允许对合适指标使用自定义比例目标。能力雷达用具体小项匹配分项参考。维度 JSON 的可选字段记录评分依据及服务端确认的测试身份和协议口径，已固定指标可继续读取同口径的正式实测。旧模型保留系统参考、适用阈值和后备目标的优先顺序，教练核对后可明确采用目录中的测试版本。读取和普通外观编辑不迁移旧配置。仅在维度所有指标可评价时计算等权得分。

能力模型的标准对比与体能冠军模型共用 `buildRadarComparison` 计算达成率，100 分对应参考值，超出时保留实际比例。倒数计算的实测值为零时不计分。队伍和旧版后备目标仍以 100 分为上限。缺少标准且没有适用的评分阈值或目标时，指标得分为空，实测值继续展示。

参数管理的 `/api/admin/ability-models` 仅向数据监控总监开放，根据现有项目和队伍授权读取或写入同一模型表。批量同步在 `BEGIN IMMEDIATE` 内校验来源、目标、修订号和目标队伍目录中的准确测试身份，再更新模型及同步审计。同步仅用于同项目队伍，任一目标冲突时回滚整批。

无队伍模型时，档案接口从当前项目和队伍可用指标目录生成默认八维模型。体脂率复用 `athlete_body_measurements` 的正式实测及日期口径，测试指标沿用授权范围及测试上下文。空维度保留轴且得分为空。浏览器按草稿变更调用现有只读预览接口，正式保存继续使用原队伍和修订校验。默认模型仅在授权用户明确保存后写入队伍模型表。

档案删除能力模型时，在同一事务内校验运动员访问权限、队伍和模型修订，删除对应模型并写入审计。正式测试事实独立存储，保留原始实测。

小队默认模型存放在 `team_ability_defaults`，由队伍和测试类型唯一确定。初始化幂等建表，原有模型和成绩不变。上线前备份数据库，回退应用可保留该表。模型删除时级联清除对应默认选择。默认设置接口校验运动员访问范围、队伍编辑权限和模型类型。显式选择始终优先。同组视图沿用适用的队伍默认模型或首项。个人视图复用实际计算结果进行只读匹配，优先采用有实测的队伍默认模型，否则按最新实测日、匹配指标数和原顺序选择。零值有效。档案缺测时可按原模型签名回显已存评分。匹配不写入成绩、参考值或默认设置。

训练页共用筛选栏、日历、标签和冠军模型对比表。能力模型读取接口的 `comparison=1&personal=1` 仅按所选运动员返回周期内每项最近的有效实测及日期。仅传 `comparison=1` 时，按授权运动员、项目、队伍和性别取交集，专项另按小项筛选。每人每项取一次有效测试，按指标求均值、人数和达成率。单位不兼容、缺失或相对指标缺少换算依据时不计入均值。参考不一致时不生成统一标准。训练总览不读取队伍模型。

个人训练页和档案只在当期无实测及可显示评分时，使用同一读取接口、相同运动员、队伍、类型和手选模型，查询截至周期开始前一天的有效实测。历史结果单独展示并标注实测日期，不拼接当期数据，不改变录入日期范围或同组统计。

队伍能力模型通过 `athlete_ability_models.model_kind` 区分体能（`fitness`）与专项（`special`）。可空的 `model_gender` 和 `model_event` 限定适用性别和专项小项。个人和同组请求只返回适用的模型。启动时按列是否存在补齐字段，旧记录保留 NULL，不重写维度或评分签名。模型类型在创建时确定，档案及管理端复用同一套服务端指标校验。批量同步仅允许同项目同类型，旧模型单独匹配。升级前按现有流程备份数据库，回退代码时保留新增列即可。

队伍冠军标准保存在 `ability_test_references`，新键以 `team-model` 区分，按项目、队伍、模型、类型、性别、专项小项、测试身份、侧别、测量协议、单位及相对换算方式隔离。原项目参考、旧键、赛艇赛事和测功仪等级仅在缺少本队标准时作为后备。测功仪按同次或测试日及以前最近的有效正式体重匹配整数公斤档，未测时以查询结束日为准。队伍修改不回写原参考或测试事实。

测试导入确认只写原有授权范围内的导入事实，不创建或调整队伍模型及其默认设置。历史批次回执保留。已有模型按周期和测试口径匹配正式成绩，真实零值保留。

能力模型编辑器提交的新增指标使用临时标识，服务端校验队伍、测试库和标准维护权限后，按模型类型匹配目录并解析正式指标编码。新增队伍测试项目、已有及新增指标的选填标准和模型在同一事务中保存，预览回滚事务。已有指标沿用保存时的测量快照，未分类的旧模型保留原类型并从体能卡片访问。

网页档案通过 `/api/athletes/:id/ability-models/results/:date/:attempt` 读取和保存分项实测。服务端校验运动员、当前队伍、模型和测试口径，按日期和试次回显正式记录。保存时在同一事务中重新核对版本和原值，只写入改动项。普通指标复用 `test_sessions` 与 `test_measurements`，体脂率仅更新 `athlete_body_measurements` 的体脂字段。历史手工评分保留在 `athlete_ability_scores`，按运动员、队伍、模型配置签名和日期读取，不转为实测数据。档案优先展示实测评价，未测时保留历史评分。

测试项目管理复用 `test_template_groups` 的组合及有序指标编码，补充队伍、分类、启停、别名字段，既有组合保留运动项目范围及原引用。队伍内配置通过同一事务写入组合与新指标，专用指标通过 `test_template_metric_details.group_key` 关联原组合。管理、模板候选、保存和下载均按当前授权项目及队伍裁剪，运动项目默认组合只接受项目级指标。全局标准可直接引用，由既有角色维护。专用指标的新口径生成新编码并保留版本关系，旧版本与停用项目的指标继续支持各自的下载快照和历史成绩。初始化迁移幂等补列，不改写既有成绩和快照。升级前备份 SQLite。若回退到不识别队伍范围的版本，先保留升级后的库，再使用升级前备份启动。

统一测试项目库使用 `test_template_groups` 的全局范围 `project='*'`，专用指标使用通用运动范围，写入沿用全局管理授权。后端启动时通过同一导入流程补齐内置奥运测试字典，并记录初始化标志。Excel 导入在同一事务中按测试源编码写入共享组合、专用指标及 `app_metadata` 来源明细。运动关联仅用于来源追溯。重复启动或上传可补入新编码，已有共享测试及版本沿用数据库配置。原运动项目与队伍配置及下载快照保留原记录，生成成绩模板时按授权队伍加载其历史候选与统一库候选并预填队员。基础数据模板仅填写测试名称时优先使用匹配的原有标准指标。正式成绩沿用既有运动员、运动项目和队伍授权。此流程沿用既有表结构。

基础数据模板中未登记的测试项目和指标在预览时暂存，确认导入后按批次运动项目写入现有测试项目和指标字典，与成绩在同一事务提交。已导入项目与指标列表按当前可访问运动员的正式导入成绩汇总，并按成绩归属关联项目名称。

FMS 新模板的左右评分和疼痛排查原始结果存于 `fms_import_observations`，按测试场次和动作关联；完成规定输入后生成单项最终分并沿用 `test_measurements`。旧模板单列按已判定的最终分导入。网页档案新增记录时复用 `test_sessions` 的标准协议和场次身份，编辑时按修订标识防止覆盖已更新的记录。服务端校验管理角色、运动员访问范围和场次项目。场次、原始数据、动作最终分和操作审计在同一事务保存。原始数据不足以算分时，已有动作分数保留为 `insufficient`，不计入档案统计。

单表训练模板用 `training_record_templates` 保存队伍训练项目及其字段，`training_record_team_columns` 存放本队发布的项目和有序 Excel 列，用 `training_record_downloads` 保存下载时的项目、队伍和列定义。导入复用统一预览和提交事务，标准课次和力量组次仍写入 `training_sessions`、`strength_result_sets`，`training_record_session_scope` 记录单表课次的稳定队伍归属。自定义数值和文字以课次、模板及明细序号存入 `training_record_details`，供个人专项训练分析按字段查询。

「每日训练」工作簿跳过说明和示例两行，以所选项目和队伍的在册授权运动员匹配姓名。每行对应一个独立课次，内容和实际时长写入 `training_sessions`，未填时长通过已报标记保留缺失；强度和单位、次数、组数写入 `training_record_details`。新模板的 RPE 和旧模板的 PRE 列均映射到 `training_sessions.rpe`，按 0—10 校验，保留空白与真实 0 的区别；已填实际时长时按分钟数 × RPE 计算 SRPE。已入库的历史 PRE 继续作为自定义明细读取。提交复核运动员队伍、项目和课次位置，冲突时沿用整批回滚；复传已提交的同一文件复用原回执。无数据库迁移。

队伍与个人的每日训练展示共用 `GET /api/daily-training`。视图读取全部工作表来源的已提交训练课次，也读取已提交力量组次所关联的课次。查询核对当前运动员权限、正式课次的项目和已知导入队伍。早期批次无导入队伍记录时，使用当前授权队伍。队伍汇总按课次去重，时长只合计已记录值。个人视图读取课次时长、距离与 RPE，并展示「每日训练」原始明细。已完成力量组次按课次、动作、实测公斤数和每组次数汇总展示。强度按单位分别作图，历史 PRE 与正式 RPE 分开显示，缺测不补零。

「训练与测试项目及指标」聚合内置规则、已配置模板与授权范围内的正式记录。训练项目和测试项目的显式名称映射分别存于 `app_metadata.project_name_mappings_v1`，规则共用，保存与审计在同一事务内完成。名称映射应用于导入校对、队伍和个人训练明细、导入测试趋势。基本测试导入保留填报原称和既有成绩身份，按名称匹配的旧测试模板可在原称未识别时查找映射名称。趋势以标准项目名称、指标、单位、协议和版本分组，保留各条正式记录。映射读写沿用指标字典角色，读取训练和测试事实沿用运动员、运动项目和队伍授权。项目编辑将字段、默认单位、协议和版本保存在 `app_metadata.project_catalog_settings_v1`，改名和字段保存共用事务。基础测试按所填字段、单位和协议匹配配置，使用独立指标定义保存新口径；每日训练只对缺省强度单位应用配置，按导入快照记录适用字段的口径，趋势按单位、协议、版本分别展示。固定列依然按模板标注单位解析。已下载模板的快照和既有实测保持原口径。无数据库结构迁移。

自定义指标趋势通过 `GET /api/athletes/:id/custom-test-trend` 读取正式测试成绩。服务端结合现有运动员访问权限、当前项目队伍和成绩写入批次所关联的模板快照核对范围，仅查询所选队伍的已确认实测。同一指标编码使用既有定义的单位和协议版本，不跨版本合并。图表和明细共用按测试日期返回的实测值。

统一导入 v29 的简化模板通过 `shared/import-template-fields.ts` 描述字段顺序、条件、单位和示例；下载模板使用多行表头，必填项在前、选填项在后，所有业务数据列直接显示，解析提取首行稳定字段名并兼容原表头，完整导出仍用原字段全集和顺序。版本名称引用说明页保留单元格，复制业务表丢失版本信息时仍从装饰表头识别新版日期规则。新版业务日期只能来自行内或显式统一日期，旧版当天回退明确提示；校对和提交复用同一校验。仅预填身份和日期的业务行忽略，系统计算与外部原值保持来源区别。独立体能、专项成绩模板复用同一呈现规范，保持各自解析与提交链路；专项同名成员不自动取第一人。无数据库迁移及新事实源；现行竞技状态表总分非空约束保留，单项人工评分继续使用既有测试指标，不编造总分。

教练“其他测试”模板省去内部指标代码和单位列，中文测试项目通过命名区域下拉选择；服务端按当前项目的有效 metric_definitions 解析，工作簿数据字典不参与授权或指标认定。同名歧义阻断，内置历史别名仅在中文查找时归一；旧代码导入及完整导出保持原契约。

统一基础体能模板的固定测试指标采用通用项目范围。启动时一次性修正这些固定指标已有的项目限制，在 `app_metadata.compact_athlete_common_metric_scope_v2` 记录旧范围供恢复。停用状态、模板之外的指标范围和既有测试归属保留。


### 导入 P0：只读字典与草稿事务

基础兼容指标由 `shared/import-base-metrics.ts` 定义，`db-initialize.ts` 使用 `INSERT OR IGNORE` 补缺；导入解析和测试写入不再写指标字典，未知/停用/单位冲突通过统一校验阻断。其他业务初始化行为未由此变更替换。

文件识别使用版本化账号作用域哈希，查找仅限本人及当前项目并兼容旧内容哈希；沿用原唯一约束，不迁移历史批次。重解析先构建候选，事务内核对修订后替换本人的待确认批次，保持ID和正式业务历史；失败回滚保留旧稿。`summary_json` 内持久化递增修订和最初授权队伍辅助信息；内部权限辅助信息不随预览返回，旧修订默认0，无Schema迁移。

`data-import-access.ts` 对批次历史列表、预览、错误下载、校对、提交和旧文件恢复复核当前项目/运动员/队伍授权，事务开始和写入后再次复核；范围收紧时不向客户端返回原人员明细。网页和写接口同步传递已见 `expectedRevision`，过期409、缺失428；重复提交仍返回原回执。部署需同步前后端并刷新旧网页，不支持旧客户端绕过修订保护。正式事实源、并发快照复核、建档与业务同事务及审计保持既有边界。


导入过期草稿清理：`GET /api/data-import/draft-cleanup?project=...` 返回最多200批本人授权范围内的候选；`POST /api/data-import/draft-cleanup` 接收严格校验的 `{ project, drafts: [{ id, revision }] }`。仅删除创建超过30天、最近30天未保存、无正式引用/入库痕迹的 reviewing 批次，暂存明细通过既有外键级联删除。草稿修订推进在同一摘要内写入 `lastActivityAt`，无活动时间且已有修订的旧草稿保守保留，不新增表或迁移。确认执行时以 `BEGIN IMMEDIATE` 重新验证所有权、项目/人员授权、期限、状态和修订；删除与 `CLEANUP_EXPIRED_IMPORT_DRAFTS` 审计原子提交，任一步失败回滚。不运行定时删除或在线VACUUM，不清理已入库批次及正式事实。

### SRPE 空值与课次必填量（2026-10）

training_sessions.srpe允许NULL；新填报缺少有效时长或RPE时不写占位零，真实RPE=0保留SRPE=0。migrateNullableSrpe先以VACUUM INTO在backups/before-nullable-srpe-*.db备份，再独立事务重建旧NOT NULL约束并清理缺失条件下的旧零值，保留ID、子表、索引、触发器及序列；外键校验失败完整回滚，可重复运行。导入保留原始负荷字段于回执，但缺时长/RPE的正式SRPE为空。总览与报告按有效时长、RPE及非空SRPE统计覆盖。

在线训练必填量由multi-sport-v2的requiredSessionFields及活动共同决定；骑行可时长或距离，其余活动需时长，历史导入兼容读取不猜补缺失量。

体能首页读取优化：`GET /api/strength-training/results` 与 `GET /api/strength-tests` 支持 `athleteIds`（逗号分隔、最多1000项）和成对的 `from`/`to` 日期；保留旧 `athleteId` 调用。服务端一次取得授权集合，整批校验后参数化查询，按周期过滤；力量测试测量项批量读取。

Web 队伍筛选由 App 统一维护，以 project_teams.id 联动 athletes.team_id。复用 overviewTeams 授权队伍查询；records、special-tests、physical-champion 的现有读取接口接收可选 teamId，服务端在可访问运动员集合中再按队伍收窄，静态参考不变。体能批量查询继续逐批校验筛选后的运动员ID集合。

强度展示简化：总览和专项按原始 intensity_zone 汇总时长及课次，不依赖 intensity_system，不显示“未知体系”，不做跨体系阈值换算；原始体系字段保留。训练内容展示不再因体系与活动不匹配而列为待核实，其他项目与权限边界保持不变。

训练内容展示简化：projectTrainingContentCategory 优先复用活动字段和既有文字分类逻辑，不以项目核实状态、训练目的完整性阻断展示分类；无法识别或类别不适用于项目时显示“未分类”，仍计入总课次，不改写事实或放宽访问权限。

### 队伍训练周总结（2026-10）

周总结是一次性下载工具：`POST /api/reports/weekly/generate` 返回标准DOCX二进制。网页直接发送JSON `{query:{project,teamId,date},stage?,coachNotes?,consent?}`；兼容旧网页以multipart单个`input`字段传同一JSON，不接收文件附件。multipart仅允许一个字段，为结束边界保留总段数余量，避免合法单字段被误判为超限。新接口仅支持combined，不接收浏览器提交的报告事实、人工修改文案或照片ID。返回no-store、nosniff与安全attachment文件名，客户端验证DOCX MIME后下载，错误JSON/HTML不保存为Word。

同一只读事务读取授权队员、项目及自然周正式训练、力量组、测试、恢复和计划，派生整体/专项/体能/恢复及未分类统计；不将计划作为完成、不猜造缺失或混合分项。正文使用五章模型；固定四动作按同动作全员分组、同坐标续组，上周仅在可比时显示。文档封面周次为ISO日历周，生成日期用上海时区；地点、负责人、目标及调整原因缺失如实说明。

AI只接收既有去身份化训练统计和允许的教练训练观察，身份健康及照片不外发。输出经结构校验，失败或非法内容使用基础文案。角色、项目/队伍/队员权限在初始读取、AI等待及文档生成后复核，事实或范围变化拒绝发送。生成全局最多2个并发、同账号不可重复并发、每分钟6次、总截止240秒，断开连接触发取消。

周总结删除全部附录、原始明细及照片页，网页不提供照片选择，接口拒绝文件上传。仅导出五章正文及13个预设图表。生成器用JSZip3.10.1（MIT，复用原锁定依赖树）和现有ExcelJS生成原生OOXML图表及内嵌工作簿，文本XML转义，不生成用户公式、外部关系或宏，生产不依赖办公软件。文档资源预算继续保留。

网页删除预览、在线文案编辑、确认及历史组件；服务端删除save、preview、commentary、pdf、history、photos接口及报告存取/上传存储代码，数据库初始化不再创建周报历史表。现存`team_weekly_reports`、`team_weekly_photos`及旧私有文件不清除也不在线读取；既有备份只为这些旧资源保留一致性复制和恢复保全，避免删除功能时损坏已有备份。个人训练报告API与存储不变。

教练在下载的Word中自行修改，文件不回传、不自动同步训练事实；图表数据变更不自动重写其他文字或表格。Word/WPS的图表编辑兼容性仍需分别实测，不以自动渲染替代。

综合周总结所有预设图表始终导出原生chart及内嵌XLSX，包括全空数据；每日指标保留七天日期，固定四动作保留全部授权队员和本周/上周列，不可比的上周留空。训练分类无记录时保留明确标注的待填写行。缺失为null/空单元格，真实0保留0；空数据不写固定上限，避免后续补填被占位坐标范围截断。所有数据补填仅发生在本地文件。

运动员管理网页的新增/编辑表单取消独立项目选择，以授权队伍ID作为选项值，选择后从队伍记录带入项目及队名，保存前再次使用队伍记录构造原有project/team契约。服务端既有有效队伍、项目匹配、目标权限、转项目事实保护及事务不变。统一/分用途运动员模板移除运动项目填写列，继续由导入批次项目上下文和授权队伍解析归属；旧文件项目列仍参与原有一致性校验，不跨项目匹配或自动调队。

模板构建器默认用于无名册的静态模板。在线模板有授权预填人员时显示编号列并写入正式 ID。统一导出保留隐藏编号列及原有字段和数值，编号随文件往返保存。

### Enode 设备来源事实

`server/enode/` 提供 `POST /api/enode/preview`（multipart 文件预览与人员候选）和 `POST /api/enode/import`（multipart 项目、文件及人员处理决定，兼容旧版 `matches`）与 `GET /api/enode/data`（`athleteId/project/kind/from/to/metric`，可选 `exercise/side/page`）。三种类型共用 `shared/enode.ts` 契约；浏览器通过 `src/api.ts` 调用，不改变小程序既有契约。

新增 `enode_import_files` 保存来源批次、文件指纹、操作人和结果计数，`enode_records` 保存发生时项目、运动员、类型、原始时间、动作、侧别、结构化指标、来源上下文、原始行和溯源关系。动作原名作为来源维度，不要求预建动作字典。索引按运动员、项目、类型、动作/侧别和时间查询。初始化仅执行幂等新增表/索引，不改写现有数据；回退应用版本时保留新增表即可，不需要删除来源数据。沿用既有数据库备份机制。

上传沿用统一导入角色和项目范围校验，匹配及重试映射均限制在当前授权运动员；读取再次检查运动员访问权及当前项目，不以创建人代替权限。预览只读。人员确认后在同一事务保存新档案、设备记录、回执与审计；跳过人员及异常行不入库。旧版直接导入请求仍按文件独立提交。内容指纹与出现序号构成唯一键，避免按同秒时间戳误删合法多行；不使用姓名作外键。查询指标由固定白名单选择，按有效非空测量计算每日算术平均，不补0；明细每页50条，散点最多1000条抽样。

设备逐行测量、原始状态评分及来源RPE不是第二套训练课次事实：不虚构组次、实际负重或课次关联，不直接写入 `strength_result_sets`；未确认同一量表的Wellness不覆盖 `daily_wellness`，来源负荷不累加到 `training_sessions` 已有SRPE。三者在对应页面以 enode 来源明确展示。CSV无时区声明，存原始本地时间，不自动偏移日期；缺失、真实0和非法值分别处理。

### 队伍每日训练分项

队级训练量来源按队伍、发生时项目、日期、分项、单位保存于 `team_training_day_values`，保留原文件名、工作表、单元格和原始表头。自定义列映射写入 `team_training_column_mappings`，按项目和队伍复用。水上项目的固定映射由服务端按原表列名、级别及单位匹配。两表通过幂等建表引入，回退应用时可保留表与数据，原数据库事实和小程序契约无需迁移。

`POST /api/team-training-stats/import` 接收项目、队伍、Excel 和可选列映射。无映射时返回待匹配列，数据与新映射尚未写入。有效分项、映射及审计在同一事务提交。同批次同键冲突拒绝写入，重传只更新本次实际填报的值。读写均核对当前授权、队伍状态及队伍项目，导入提交时在写事务中再校验一次。

网页队伍统计导入增加 `POST /api/team-training-stats/preview` 和 `POST /api/team-training-stats/confirm`。预览复用列映射并回滚，无整队计划权限或无有效公里、分钟时通过原导入接口处理统计。确认时重新解析文件，核对权限、预览数据与计划版本，按日期和分项校验时段拆分总量。同步来源随课次保存在 `plan_data.sessions[].statsSource`，按自然周复用周计划保存、发布与归档逻辑。多周计划和所选统计在同一 SQLite 事务内提交，未来日期不写入统计，不新增个人实训课次。原小程序统计导入接口不变。

`GET /api/team-training-stats` 按授权队伍、日期和周期返回自然周、月或年的分项与趋势。周和月按日分组，年按自然月分组，默认查询最近有记录的周。只从队级原始值计算分钟和公里等已定义的可加量，其他单位保留逐日原值。原工作簿的星期、激流派生量、总量、比例和年度统计不入库。个人训练事实仍由 `training_sessions` 等原有表承接。 双端周训练数据看板请求 `view=board`，返回统一的训练量、分组比例、分项时长及稀疏日期明细。分项占比以各自水上或陆上时长为分母，明细保留分组归属。历史记录按原表分组和项目字典补齐，手选分组保存在列映射并写入对应原始分项。启动时为旧映射表幂等添加两个可空字段，原有映射保留。旧读契约保留给已发布客户端。

### 队伍数据检查

队伍数据检查以正式业务记录为计数来源，按运动员当前队伍归集个人历史，队级记录按登记队伍归集。队伍关系被清空前在 `athlete_last_team` 保存可确认的原队，旧记录没有可用队伍关系时计入未分队。当前有效教练的项目和队伍授权决定带队范围。

在「参数管理 → AI 管理」点击「队伍数据检查Excel」时，通过只读 SQLite 工作线程生成授权范围内的统计结果，浏览器按同一份结果生成教练总览、队伍汇总和数据明细三个工作表。原首次提交证据继续保存在 `submission_provenance`。

「基本信息检查」复用提交报表的授权范围和只读工作线程，以在册运动员生成档案、测试及训练覆盖情况。按现有正式测试、训练课次、力量组次、已发布队伍计划和队伍训练统计读取，教练个人提交只认 `submission_provenance` 已记录的证据。

队伍合并复用队伍改名接口的显式 merge 参数，在同一事务内校验两队范围、转移运动员与训练计划的 team_id、去重迁移队伍授权、同步待审核注册和审查中导入记录、恢复目标并停用源队伍，记录 MERGE_TEAM 审计。历史队伍统计保留原队伍 ID，失败回滚全部变化。

运动员单个及批量删除接口允许 SCC、REG、TD、DMD，逐人使用 hasAthleteAccess 校验当前范围。删除在事务内停用运动员、停用 ATL 账号并递增 session_version、写入审计，保留所有历史记录。

### 运动员编号和队伍关联

系统运动员编号由 `athletes.id` 生成，档案接口及 Excel 使用 `ATL00001` 格式。旧数字编号可继续导入。SQLite `INTEGER PRIMARY KEY AUTOINCREMENT` 统一分配全局唯一编号，保留已有编号和序列高水位。移除旧库姓名、项目、队伍组合的唯一索引，保留普通查询索引。训练、测试、登录账号仍通过原运动员 ID 关联。

每名运动员只有一个所属队伍，由 `athletes.team_id` 记录。名册、训练归属和教练授权均按所属队伍处理。

在线模板预填已有运动员编号。统一导入以编号优先，号码不存在或与身份资料冲突时进入人员确认，可从问题清单查看；未填写编号的历史文件继续按既有项目、队伍和姓名范围匹配。已提交历史数据保留，旧版待提交草稿重新解析后采用当前匹配规则。

### P0 数据解析与兼容迁移

人员匹配由 `server/athlete/athlete-identity.ts` 处理，调用方提供当前可访问的候选；设备提交在写事务中重新取得授权范围。测试模板与导入共读正式指标目录，工作簿中的名称经过项目、来源、协议及侧别匹配。可换算的测量使用 `shared/measurement-normalization.ts`，导入草稿保留原值与原单位。Enode 继续以原行指纹去重。

动作目录维护稳定编码及历史名称。启动迁移仅回填能唯一匹配的记录；同课次和组序发生碰撞时保留原行、实绩和主键。SQLite 别名表迁移通过保存点替换旧表。升级和降版沿用本项目停写、备份及配套恢复流程，正式库恢复前需保全升级后新增的数据。
### 冠军模型自定义指标

训练页通过 `/api/athletes/:athleteId/ability-models` 维护模型。子路由 `PUT /standards` 整批验证模型修订、指标位置、测量快照、标准令牌和修订，失败回滚整批。单项接口复用相同写入逻辑。`POST /copy` 新建独立模型并复制本队原模型适用分组的手填标准。两者复核运动员范围、队伍编辑及标准维护权限并写审计。个人通过 `/results/:date/:attempt` 录入实测，计时字段在前端支持分秒输入并以秒提交。
