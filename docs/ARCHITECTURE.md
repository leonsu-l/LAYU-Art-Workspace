# 系统架构与数据模型

LAYU Art Workspace 是面向个人与小型团队的多用户 AI 图像生成工作台。系统采用前后端分离的单体分层架构，所有上游模型接口与凭据均由服务端统一托管，不依赖 Redis 或独立消息队列。

## 1. 技术栈总览

| 层次 | 技术选型 | 说明 |
| --- | --- | --- |
| 前端 | React 19、React Router 7、TypeScript 6、Vite 8 | CSS Modules + 集中式设计令牌（`apps/web/src/studio/tokens.css`）；同时内置独立原型入口 `design-lab.html` |
| 共享契约 | `@nanobanana/shared`（`apps/api/contracts`） | 供前端使用的 TypeScript 类型、参数默认值、校验与请求预览工具 |
| 后端 | Java 21、Spring Boot 3.5（Web / Security / JDBC）、Flyway | 虚拟线程执行任务，数据库持久化队列、额度与审计索引，AWS SDK v2 访问私有 R2 |
| 数据库 | PostgreSQL 17（测试使用 H2 PostgreSQL 兼容模式） | Flyway 迁移管理（`V1`–`V8`） |
| 静态与入口代理 | Caddy 2（容器内）+ 宿主机 Nginx（公网 HTTPS） | 容器内同源托管前端静态资源并将 `/api/*` 反代至 `api:3001` |
| 图片存储与缩略图 | 本地持久卷（默认）+ 可选私有 Cloudflare R2 + `cwebp`（`libwebp-tools`） | 按策略切换新图写入目标，R2 写入失败回退本地；静态图自动生成同位置 WebP 缩略图（长边 ≤ 1280px、质量 82），失败降级保留原图并记录问题日志 |

## 2. 整体请求链路

```text
浏览器（同源 SPA + HttpOnly Cookie + CSRF Header）
  │
  ▼ HTTPS (生产由宿主机 Nginx 终止)
Caddy (:80，容器仅暴露 127.0.0.1:${WEB_PORT:-8080})
  ├── /api/*  ──► Spring Boot API (api:3001，开发期由 Vite :5173 代理)
  │                 ├── PostgreSQL 17（账号、会话、渠道、任务、额度、图库索引、存储配置、问题日志）
  │                 ├── 本地持久卷 <DATA_DIR>（images/、completed/、pending-local/、master.key、writer.lock）
  │                 ├── Cloudflare R2（可选私有桶，S3 API 读写对象 + GraphQL Analytics 用量查询）
  │                 └── 上游 AI 供应商（OpenAI Compatible / Gemini Compatible）
  └── /*      ──► SPA 静态文件（try_files {path} /index.html）
```

## 3. 代码目录与模块划分

### 3.1 仓库结构

```text
apps/
  api/
    pom.xml                       Java 21 + Spring Boot 3.5 Maven 工程
    package.json                  后端 Maven / JAR 封装脚本
    contracts/                    @nanobanana/shared TypeScript 契约包
    src/main/java/studio/api/     后端核心业务代码
    src/main/resources/
      application.yml             Spring Boot 基础配置
      db/migration/               Flyway SQL 迁移（V1–V8）
    src/test/java/studio/api/     后端自动化测试
  web/
    src/
      main.tsx                    生产路由入口
      App.tsx                     创作工作台（/）
      pages/                      图库、渠道、账号、管理台及存储/问题子面板
      components/                 页头导航、主题、配置/提示词/参考图与图库选择器/结果翻页/工作树分支轨与全局画布/任务胶卷组件
      studio/                     设计令牌与共享 UI 控件（Controls、GalleryView、ProgressiveLightbox、Snackbar 等）
      hooks/                      会话上下文、持久化配置、任务轮询、工作树同步（useWorktree）与资源加载
      services/                   同源 API 客户端、会话隔离缓存、图库、工作树（worktreeService）与提交恢复服务
      utils/                      参考图混排与预算、工作树布局与锚点缩放（worktree）、有效期、媒体/缩略图回退（imageMedia）、问题日志映射（adminIssues）等工具
      design-lab/                 Design Lab 原型应用
deploy/Caddyfile                  生产 Web 容器 Caddy 配置
design-lab/                       Design Lab 设计决策与状态文档
compose.yaml                      PostgreSQL + API + Caddy 编排文件
```

### 3.2 后端包结构（`studio.api`）

| 包名 | 核心类 | 职责 |
| --- | --- | --- |
| `auth` | `AuthController`, `AuthService`, `AuthSecurity`, `AdminBootstrap`, `AdminCli` | 会话 Cookie、CSRF、PBKDF2 密码校验、邀请码注册、管理员引导与离线恢复 CLI、强制改密与用户禁用事件 |
| `channel` | `ChannelController`, `ChannelService`, `ModelCatalog` | 共享/私有渠道 CRUD、AES-GCM 密钥加密、上游 `/models` 目录发现与定时刷新、参数模板与个人参数偏好 |
| `quota` | `QuotaController`, `QuotaService` | 北京时间日额度预占/退款、全站与单人并发/排队配置、管理端用量统计 |
| `task` | `TaskController`, `TaskStore`, `RequestParser`, `ReferenceInputs`, `TaskViews`, `Worktrees`, `GenerationRequest` | 请求校验、混合参考图两次短事务受理、幂等重放、数据库持久队列调度、虚拟线程执行、完成收据恢复、工作树分支与在途保护管理、图库与任务成组删除及到期清理 |
| `provider` | `ProviderService`, `ProviderUrls`, `ImageProvider` | OpenAI Compatible 与 Gemini Compatible 生图/改图协议适配（不跟随重定向） |
| `storage` | `StorageAdminController`, `StorageSettings`, `GalleryFiles`, `ImageStorage`, `R2Client`, `ImageFilename`, `ImageHeader`, `ThumbnailEncoder` | 本地与私有 R2 路由、原子落盘、原图头/EXIF 尺寸解析、`cwebp` WebP 缩略图编码、R2 失败回退本地、待删队列、私有桶凭据管理与双口径用量查询 |
| `ops` | `OpsIssuesController`, `OpsIssues` | 独立事务的问题日志聚合、去重计数、30 天留存与管理员处理状态 |
| `common` | `HttpLimits`, `ApiErrors`, `SecretBox`, `DatabaseTransactions`, `HttpBytes`, `Json` | 安全响应头、请求体大小限制、跨站拦截、统一 JSON 错误映射、主密钥加载与数据库事务串行锁 |

### 3.3 前端生产路由

| 路由 | 页面组件 | 访问权限 | 主要能力 |
| --- | --- | --- | --- |
| `/login` | `LoginPage` | 匿名可访 | 账号登录、邀请码注册 |
| `/password` | `PasswordPage` | 已登录（含强制改密态） | 修改当前密码；被管理员重置密码后必须先在此改密 |
| `/` | `App` | 已登录 | 创作工作台：渠道/模型选择、模板套用、提示词与图库/本地混排参考图、「默认选用上一次生成的图片」开关、多图翻页画布、可折叠分支轨与全局工作树预览、提交恢复与横向任务胶卷 |
| `/gallery` | `GalleryPage` | 已登录 | 私有云端图库：新图保留政策提示、单图有效期、沉浸预览、下载与整组删除 |
| `/channels` | `ChannelsPage` | 已登录 | 个人私有渠道管理：新增/编辑/删除、只写密钥更新、模型目录刷新与手动模型 ID |
| `/admin` | `AdminPage` | 仅 `ADMIN` | 站点管理台，包含 8 个栏目：共享渠道、用户管理、邀请码、额度与队列、参数模板、使用统计、存储管理、问题日志 |

> 开发环境另提供独立原型入口 `/design-lab.html`（由 `apps/web/src/design-lab/` 驱动），使用本地模拟数据，不依赖后端。

## 4. 数据库模型（Flyway `V1`–`V8`）

| 迁移版本 | 表名 | 职责说明 |
| --- | --- | --- |
| `V1` | `runtime_lock` | 单行锁表（`id=1`）用于关键状态迁移事务串行化，并存储 `key_probe` 校验主加密密钥一致性 |
| `V1`、`V2`、`V3`、`V5`、`V8` | `tasks` | 持久化任务主表：归属、状态、请求指纹哈希、展示 JSON、加密执行快照、稳定排队序号 `sequence_no`、额度归属日与预占标记、写入桶标记 `write_bucket_id`（`V8` 移除旧 `tasks.expires_at`，有效期统一由 `worktrees` 管理） |
| `V1`、`V5`、`V7` | `images` | 图库图片索引：关联 `task_id`、`owner_id`、原图同源 `url`、字节数、显示宽高 `width`/`height`、缩略图 `thumbnail_url`/`thumbnail_bytes`、元数据 JSON 与共同物理位置 `bucket_id`（`NULL` 为本地） |
| `V8` | `worktrees` | 工作树主表（`id` 取根任务 UUID）：记录所有者、三态保留策略 `retention_state`（`pending`/`finite`/`permanent`）、统一到期时间 `expires_at` 与对应 `retention_days`，作为全部接口的唯一有效期事实源 |
| `V8` | `worktree_nodes` | 工作树节点拓扑表：`node_id` 对应任务 UUID，`live_task_id` 唯一可空（手动删任务时置空形成 `deleted` 占位节点），记录 `parent_node_id`、`parent_image_id` 与创建序 `created_seq` |
| `V8` | `task_extra_gallery_refs` | 记录单次任务除主父图外的其余有序图库参考图来源（`source_tree_id`/`source_task_id`/`source_image_id`），不阻止源树删除 |
| `V8` | `worktree_holds` | 在途子任务对主树及附加引用树的活跃保护表（`(child_task_id, tree_id)`），受理时登记、终态/取消/恢复时释放，用于在途期间保持可见并暂缓物理清理 |
| `V1` | `deleted_tasks` | 已删除/已过期任务坟墓表，用于区分本人查询 410 与他人查询 404，防止旧 UUID 重复扣费重放 |
| `V1`、`V5` | `file_deletions` | 物理文件待删队列（支持本地与 R2 桶、分阶段 `staged` 与不确定写入的延迟复查 `verify_after`） |
| `V2` | `app_users` | 用户表：用户名、PBKDF2 密码哈希、角色（`USER`/`ADMIN`）、启用态、强制改密标记、个人日额度覆盖、来源邀请码 |
| `V2` | `invite_codes` | 管理员签发的邀请码（可复用、不过期、可撤销） |
| `V2` | `login_sessions` | 服务端持久化登录会话（仅存 Token SHA-256 哈希与 30 天过期时间戳） |
| `V2` | `channels` | 共享渠道（`owner_id IS NULL`）与私有渠道，含加密 API Key、启用模型列表、模型目录缓存、更新时间、错误与乐观版本号 `revision` |
| `V2` | `parameter_templates` | 管理员预设参数模板（内置 4 条默认 OpenAI / Gemini 模板） |
| `V2` | `generation_preferences` | 按 `(user_id, channel_id, model)` 跨设备保存的最近参数 |
| `V2`、`V4` | `site_settings` | 单行站点策略表（`id=1`）：默认日额度、全站并发、单人并发、排队上限、当前生效 R2 桶 `active_bucket_id`、新图保留天数 `retention_days` |
| `V2` | `daily_usage` | 按 `(user_id, usage_day)`（北京时间）统计的共享渠道日任务消耗 |
| `V2` | `task_usage` | 管理员用量统计台账（不含提示词、图片或密钥，不随用户删除任务而抹除） |
| `V4` | `r2_buckets` | 私有 Cloudflare R2 桶配置与加密后的读写密钥、可选 Analytics Token（同一账户/桶名/辖区唯一） |
| `V6` | `admin_issues`、`admin_issues_lock` | 管理员运行问题日志表及独立锁表，按指纹聚合去重、累计次数、30 天滚动留存 |

## 5. 单写者持久化与后台调度

系统面向单 API 实例运行，启动时会在 `<DATA_DIR>/writer.lock` 获取独占文件锁，并校验 `runtime_lock.key_probe` 以确认加密密钥与数据库匹配。

### 5.1 后台定时任务

| 调度任务 | 所在类 | 周期 | 职责 |
| --- | --- | --- | --- |
| 任务派发轮询 | `TaskStore` | 250 ms（`studio.worker-poll-ms`） | 按 `sequence_no` 扫描排队任务，受全站并发与单人并发约束派发至虚拟线程执行 |
| 过期与待删文件清理 | `TaskStore` | 5 分钟（300,000 ms） | 标记到期任务并隐藏，批量清理本地及 R2 待删对象；失败留在队列重试并记录告警 |
| 模型目录自动刷新 | `ChannelService` | 1 小时（`studio.models-refresh-ms`，启动延迟 30 s） | 刷新启用且缓存超过 1 小时的渠道 `/models` 目录，失败保留旧缓存 |
| 问题日志过期清理 | `OpsIssues` | 1 小时（3,600,000 ms） | 清理 `last_seen` 超过 30 天的历史问题记录 |

### 5.2 关键持久化与恢复机制

- **两次短事务受理图库引用**：`POST /api/tasks` 引用站内图库图片时，先做短事务预查归属、期限与字节预算，在 `runtime_lock` 外从本地或 R2 限量读取原图并校验魔数与解码字节、加密组装快照，再在短事务锁内复核来源、渠道、额度与同 UUID 重放，避免慢对象存储读取阻塞全站队列。
- **收据恢复（`<DATA_DIR>/completed/`）**：原图写入存储成功后立即先落原图完成收据（同时冻结保存时间 `savedAt` 与当时的站点保留天数 `retentionDays`），再尝试生成/写入缩略图并原子增补收据，最后在 `finish` 事务中发布图片、按冻结时间对主树与附加引用树执行「只延不缩」续期并释放 `worktree_holds`；若进程在缩略图阶段或落库前崩溃，重启时仍依据收据重放完全一致的提交与续期结果而不重复调用上游供应商。缩略图编码或写入失败仅降级为回退原图并随回执记录 `THUMBNAIL_FAILED` 补报，绝不导致已付费任务失败。
- **无收据运行中任务**：重启时统一置为 `failed` 并退还提交日站内共享额度，绝不自动重发可能已产生费用的上游请求。
- **R2 写入回退与延迟复查**：写入私有 R2 失败时自动回退至本地卷保存并记录 `R2_FALLBACK` 问题；对结果不确定的 R2 写入，会在删除队列登记二次复查时间，防止孤儿对象残留。
- **问题日志独立事务**：`OpsIssues` 使用 `REQUIRES_NEW` 独立事务和独立锁 `admin_issues_lock`，避免阻塞主业务事务或因日志写入失败影响任务主流程。
