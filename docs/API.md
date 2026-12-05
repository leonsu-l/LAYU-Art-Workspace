# HTTP API 契约

所有业务接口均挂载在同源 `/api` 前缀下，前端浏览器不直接访问任何上游 AI 供应商或对象存储。

## 1. 通用约定

- **认证方式**：服务端持久化随机会话，通过 `HttpOnly`、`SameSite=Lax`、`Path=/`、有效期 30 天的 `STUDIO_SESSION` Cookie 传递；生产 HTTPS 环境需设置 `COOKIE_SECURE=true`。
- **CSRF 防护**：采用 Spring Security Cookie CSRF。客户端启动时先调用 `GET /api/auth/session` 获取 JS 可读的 `XSRF-TOKEN` Cookie，之后所有非安全方法（`POST`、`PUT`、`PATCH`、`DELETE`）必须携带请求头 `X-XSRF-TOKEN`。
- **同源与安全响应头**：所有 `/api/*` 响应固定带 `X-Content-Type-Options: nosniff`、`Cross-Origin-Resource-Policy: same-origin`、`Cache-Control: private, no-store`；携带 `Sec-Fetch-Site: cross-site` 的请求直接拒绝（`403`）。
- **请求体上限**：`POST /api/tasks` 上限 `44 MiB`；其余所有 `/api/*` 接口上限 `64 KiB`；超限返回 `413`。
- **标识与时间格式**：用户、渠道、模板、任务、图片、桶与问题 ID 均为标准 UUID 字符串；除问题日志的 `firstSeen`/`lastSeen` 为 **Unix 毫秒时间戳** 外，其余时间均为 ISO-8601 UTC 字符串；配额日期为 `Asia/Shanghai` 的 `YYYY-MM-DD`。
- **统一错误格式**：

```json
{
  "error": {
    "code": "AUTH | VALIDATION | CONFLICT | RATE_LIMIT | NETWORK | BAD_RESPONSE | STORAGE | UNSUPPORTED | UNKNOWN",
    "message": "面向用户的安全错误说明",
    "retryable": false,
    "status": 400
  }
}
```

- **强制改密限制**：当当前账号 `mustChangePassword === true` 时，仅允许访问 `/api/auth/session`、`/api/auth/password`、`/api/auth/logout`，访问其他业务接口均返回 `403`。

---

## 2. 健康检查

| 方法与路径 | 鉴权 | 说明与响应 |
| --- | --- | --- |
| `GET /api/health` | 公开 | 返回 `{"ok": true}` |

---

## 3. 认证与账号

### 数据模型

- `User`: `{ id, username, role: "USER" | "ADMIN", mustChangePassword: boolean }`

### 接口列表

| 方法与路径 | 鉴权 | 请求体 | 成功响应 | 说明 |
| --- | --- | --- | --- | --- |
| `GET /api/auth/session` | 公开 | — | `{ "user": User \| null }` | 同时触发签发 `XSRF-TOKEN` Cookie |
| `POST /api/auth/register` | 公开 | `{ username, password, inviteCode }` | `{ "user": User }` | 校验有效邀请码，注册普通用户并直接登录；重名 `409` |
| `POST /api/auth/login` | 公开 | `{ username, password }` | `{ "user": User }` | 登录并写入 `STUDIO_SESSION`；账号被禁用或凭据错误 `401` |
| `POST /api/auth/logout` | 需登录 | 可空 | `{ "ok": true }` | 删除服务端会话并清除 Cookie |
| `POST /api/auth/password` | 需登录 | `{ currentPassword, newPassword }` | `{ "ok": true }` | 修改密码后撤销全部旧会话并清除 Cookie，客户端须回到登录页 |

校验规则：用户名 `3–64` 位 `[A-Za-z0-9_.-]`；密码 `12–1024` 字符。

---

## 4. 渠道、模型目录、模板与参数偏好

### 数据模型

- `Channel`:
  ```json
  {
    "id": "uuid",
    "name": "主线路",
    "provider": "openai-compatible | gemini-compatible",
    "scope": "shared | private",
    "baseUrl": "https://api.example.com/v1",
    "enabled": true,
    "hasApiKey": true,
    "canManage": true,
    "enabledModels": ["gpt-image-1"]
  }
  ```
  > 永远不返回 API Key 明文或密文；非渠道管理者读取共享渠道时 `baseUrl` 为空字符串 `""`。管理员也无法查看或管理他人的私有渠道。
- `ModelCatalog`:
  ```json
  {
    "models": [{ "id": "gpt-image-1", "name": "gpt-image-1" }],
    "enabledModels": ["gpt-image-1"],
    "updatedAt": "2026-12-04T10:00:00Z",
    "error": null,
    "stale": false,
    "canManage": true
  }
  ```
- `Template`: `{ id, name, provider, params }`

### 接口列表

| 方法与路径 | 鉴权 | 请求体 / 参数 | 成功响应 | 说明 |
| --- | --- | --- | --- | --- |
| `GET /api/channels` | 需登录 | — | `{ "channels": Channel[] }` | 返回可见的共享渠道与本人私有渠道（普通用户仅看到已启用的共享渠道） |
| `POST /api/channels` | 需登录 | `{ name, provider, scope, baseUrl, apiKey, enabled?, enabledModels? }` | `{ "channel": Channel }` | `scope: "shared"` 仅管理员可创建；`enabled` 默认 `true` |
| `PUT /api/channels/{id}` | 渠道管理者 | `{ name, provider, baseUrl, apiKey?, enabled?, enabledModels? }` | `{ "channel": Channel }` | `apiKey` 省略或空串保留原密钥；停用渠道会取消关联排队任务；变更连接参数会清空旧目录缓存 |
| `DELETE /api/channels/{id}` | 渠道管理者 | — | `{ "ok": true }` | 取消关联排队任务，正在执行的任务允许收尾，历史图库不删除 |
| `GET /api/channels/{id}/models` | 需登录 | — | `ModelCatalog` | 管理者与私有所有者看完整目录；普通用户看共享渠道时仅返回 `enabledModels`（含手填 ID） |
| `POST /api/channels/{id}/models/refresh` | 渠道管理者 | 空对象 `{}` | `ModelCatalog` | 手动拉取上游 `/models` 并更新缓存；失败保留旧目录并在 `error` 中返回说明 |
| `GET /api/templates` | 需登录 | — | `{ "templates": Template[] }` | 参数预设模板，仅用于前端预填，不限制用户后续调整 |
| `GET /api/preferences` | 需登录 | Query: `channelId`, `model` | `{ "params": object \| null }` | 读取当前用户在指定渠道与模型下保存的最近参数 |
| `PUT /api/preferences` | 需登录 | `{ channelId, model, params }` | `{ "ok": true }` | 按当前用户隔离持久化最近参数 |

---

## 5. 生成任务、图库与图片读取

### 5.1 提交与任务查询

| 方法与路径 | 鉴权 | 请求体 | 成功响应 | 说明 |
| --- | --- | --- | --- | --- |
| `GET /api/tasks` | 需登录 | — | `{ "tasks": GenerationTask[] }` | 仅返回当前用户可见（未删除、未过期或存在在途保护）的任务列表；任务包含 `treeId`、`parentTaskId`、`parentImageId`、`treeNodeCount` |
| `GET /api/tasks/{id}` | 需登录 | — | `{ "task": GenerationTask }` | 本人已删除或已过期的任务返回 **`410`**；不存在或属他人返回 **`404`** |
| `POST /api/tasks` | 需登录 | `{ id, prompt, channelId, model, params, referenceImages? }` | **`202`** `{ "task": GenerationTask }` | 幂等受理。客户端不可提交 `apiKey`/`baseUrl`/`provider`，由后端从 `channelId` 解析并冻结快照；`referenceImages[]` 支持本地上传与图库 ID 有序混排 |
| `DELETE /api/tasks/{id}` | 需登录 | — | `{ "deletedTaskCount": 1, "deletedImageCount": number }` | 成组删除任务及其全部生成图片；`queued`/`running` 状态禁止删除（`409`）。若节点下方仍有存活后代，工作树保留轻量 `deleted` 占位 |
| `GET /api/worktrees/{treeId}` | 需登录 | Query: `cursor?`, `limit?`（默认 `100`，最大 `200`） | `WorktreeResponse` | 按创建序升序分页返回整棵工作树的节点（含 `queued`、`running`、`succeeded` 及维持连通所需的 `deleted` 占位，不含 `failed`）与统一有效期；他人、已过期且无保护或零可见节点的树返回 **`404`** |

#### `POST /api/tasks` 关键语义

- **幂等与恢复**：使用客户端生成的 UUID `id`。请求指纹严格保留 `referenceImages` 顺序（图库项按规范化 UUID 参与指纹计算，区分省略与空数组）。相同用户以相同请求内容重放同一 `id` 时，即使源图后来被删除或渠道轮换密钥仍返回既有任务（`202`）且不重复扣额；相同 `id` 不同请求内容返回 `409`；该 `id` 已被删除或过期时返回 `410`（客户端应停止恢复，不可自动新建任务）；属他人返回 `404`。
- **提示词**：必填，`1–4000` 字符。
- **协议参数 `params`**（未知字段不透传，不按静态模型表静默改写）：
  - `openai-compatible`：`size`（`"auto"` 或 `WIDTHxHEIGHT`，默认 `"1024x1024"`）、`quality`（默认 `"auto"`）、`n`（`1–10`，默认 `1`）、`background`（默认 `"auto"`）、`outputFormat`（`"png" | "jpeg" | "webp"`，默认 `"png"`）、`outputCompression`（`0–100`，默认 `100`，非 PNG 时发送）、`moderation`（默认 `"auto"`）。
  - `gemini-compatible`：`imageSize`（默认 `"auto"`）、`aspectRatio`（`"auto"` 或 `W:H`，默认 `"auto"`）、`imageOnly`（布尔，默认 `false`）、`thinkingLevel`（默认 `"auto"`）。值为 `"auto"` 时不向上游发送对应可选项。
- **参考图 `referenceImages`**（有序混排，每项二选一：本地上传 `{ name, mimeType, base64Data }` 或站内图库引用 `{ galleryImageId }`，严格魔数校验 PNG/JPEG/WebP，禁止 GIF）：
  - `openai-compatible`：上传与图库引用共用预算，最多 `16` 张，单张 ≤ `20 MiB`，总计 ≤ `32 MiB`（解码后）。
  - `gemini-compatible`：上传与图库引用共用预算，最多 `14` 张，单张与总计均 ≤ `12 MiB`（解码后）。
  - **派生归属**：顺序中首张图库引用决定主父任务、具体来源帧 `parentImageId` 与所属工作树 `treeId`；其余图库引用按原顺序记录为附加引用（不合并多棵树）。
  - **错误状态码**：非法项形状、无效 UUID、GIF、损坏图片或超图片预算返回 `400`；HTTP 请求体超 `44 MiB` 返回 `413`；图库引用目标属他人、已删除、已过期（含过期但仅因在途保护可见的树）统一返回 `404`；存储临时读取失败返回可重试 `503`（未受理不扣额）。
- **任务响应中的工作树字段与动态有效期**：`GenerationTask` 包含 `treeId`、`parentTaskId`、`parentImageId`、`treeNodeCount`（含维持连通的 `deleted` 占位）。成功任务的 `task.result.images[]` 包含 `mimeType`、`url`、`id`、`bytes`、`thumbnailUrl`（`string | null`）、`width`（`number | null`，显示方向像素宽）、`height`（`number | null`，显示方向像素高）、`retentionDays`（`number | null`）与 `expiresAt`（ISO UTC 或 `null`）；其中 `retentionDays` 与 `expiresAt` 由 `worktrees` 表实时投影。旧历史结果在读取时按 URL 批量补齐 `id` 并保持原帧顺序。

#### `GET /api/worktrees/{treeId}` 响应模型

```json
{
  "treeId": "uuid",
  "rootTaskId": "uuid",
  "retentionState": "pending | finite | permanent",
  "retentionDays": 7,
  "expiresAt": "2026-12-11T10:00:00Z",
  "nodes": [
    {
      "nodeId": "uuid",
      "parentNodeId": null,
      "parentImageId": null,
      "createdAt": "2026-12-04T10:00:00Z",
      "status": "succeeded",
      "provider": "openai-compatible",
      "model": "gpt-image-1",
      "prompt": "...",
      "expectedImageCount": 1,
      "expectedAspectRatio": "16:9",
      "requestedSize": "1536x1024",
      "referenceImageCount": 0,
      "extraReferenceImageIds": [],
      "images": []
    },
    {
      "nodeId": "uuid",
      "parentNodeId": "uuid",
      "parentImageId": "uuid",
      "createdAt": "2026-12-04T10:05:00Z",
      "status": "deleted"
    }
  ],
  "nextCursor": null
}
```

> `deleted` 占位节点仅返回 `nodeId`、`parentNodeId`、`parentImageId`、`createdAt`、`status`，严格不返回任何提示词、模型、参数或图片信息。

### 5.2 图库与图片内容

| 方法与路径 | 鉴权 | 请求体 | 成功响应 | 说明 |
| --- | --- | --- | --- | --- |
| `GET /api/gallery` | 需登录 | — | `{ "retentionDays": number \| null, "images": ServerGalleryImage[] }` | 顶层 `retentionDays` 为当前新图默认保存政策（`null` 表示永久）；每张图包含 `id`、`taskId`、`treeId`、原图 `url`、`bytes`、缩略图 `thumbnailUrl`（`string \| null`）、原图显示方向 `width`/`height`（`number \| null`）及由所属工作树动态投影的 `retentionDays` 与 `expiresAt` |
| `GET /api/gallery/stats` | 需登录 | — | `{ "imageCount": number, "totalBytes": number }` | 当前用户有效图库统计（不含已删除或已过期图片；`totalBytes` 仅统计原图字节数） |
| `DELETE /api/gallery/{id}` | 需登录 | — | `{ "deletedCount": number }` | 删除该图片所属的**整个任务组**及其全部原图与缩略图 |
| `POST /api/gallery/delete` | 需登录 | `{ "ids": string[] }`（最多 `1000` 项） | `{ "deletedCount": number }` | 批量按所属任务组删除原图与缩略图 |
| `GET /api/images/{filename}` | 需登录 | — | 图片二进制流（`CSP: default-src 'none'; sandbox`、`Cache-Control: private, no-store`） | 同时支持原图 `{taskId}_{imageId}.{ext}` 与 WebP 缩略图 `{taskId}_{imageId}.thumb.webp`（`Content-Type: image/webp`）；仅图片所有者可读，已过期、不存在或无权访问统一返回 **`404`**，不暴露物理存储来源 |

> 普通用户侧所有任务与图库接口均不暴露物理存储位置（本地或 R2）或回退事件，其中 `provider` 始终表示生成协议。

---

## 6. 个人额度

| 方法与路径 | 鉴权 | 成功响应 | 说明 |
| --- | --- | --- | --- |
| `GET /api/me/quota` | 需登录 | `{ date, limit, used, remaining, configured, unlimited }` | `date` 为北京时间当日；`used` 含排队预占；`limit=null` 未配置、`-1` 无限、`0` 禁止共享调用；私有渠道不占此额度 |

---

## 7. 管理员接口（仅 `ADMIN`）

以下接口均受 `ROLE_ADMIN` 保护，普通用户访问返回 `403`。

### 7.1 用户与邀请码

| 方法与路径 | 请求体 | 成功响应 | 说明 |
| --- | --- | --- | --- |
| `GET /api/admin/users` | — | `{ "users": AdminUser[] }` | `AdminUser` 在 `User` 基础上包含 `enabled`、`dailyLimit`、`createdAt` |
| `PATCH /api/admin/users/{id}` | `{ enabled?, dailyLimit? }` | `{ "user": AdminUser }` | 仅可禁用普通用户（不可修改角色）；`dailyLimit` 传 `null` 表示继承默认、`-1` 无限、`0` 禁止。禁用会撤销会话并取消未开始任务 |
| `POST /api/admin/users/{id}/reset-password` | `{ "password": string }` | `{ "ok": true }` | 仅可重置普通用户密码，置 `mustChangePassword=true` 并撤销其全部会话 |
| `GET /api/admin/invites` | — | `{ "invites": Invite[] }` | `Invite = { id, code, enabled, createdAt, registrationCount }` |
| `POST /api/admin/invites` | 空对象 `{}` | `{ "invite": Invite }` | 创建无限次、不过期的普通成员注册邀请码 |
| `DELETE /api/admin/invites/{id}` | — | `{ "ok": true }` | 撤销邀请码，不影响已注册成员 |

### 7.2 模板、额度/并发设置与使用统计

| 方法与路径 | 请求体 | 成功响应 | 说明 |
| --- | --- | --- | --- |
| `POST /api/admin/templates` | `{ name, provider, params }` | `{ "template": Template }` | 新增全局参数预设模板 |
| `PUT /api/admin/templates/{id}` | `{ name, provider, params }` | `{ "template": Template }` | 更新模板，不覆盖已有用户的个人参数 |
| `DELETE /api/admin/templates/{id}` | — | `{ "ok": true }` | 删除模板 |
| `GET /api/admin/settings` | — | `{ "settings": Settings }` | `Settings = { defaultDailyLimit, globalConcurrency, perUserConcurrency, queueLimit }` |
| `PUT /api/admin/settings` | `{ defaultDailyLimit, globalConcurrency, perUserConcurrency, queueLimit }` | `{ "settings": Settings }` | 全站/单人并发 `1..32`（且单人 ≤ 全站），排队上限 `1..10000`，默认日额度可为 `null` 或 `-1..1000000` |
| `GET /api/admin/usage` | — | `{ users, channels, tasks }` | 汇总用户与渠道任务计数，及最多 `100` 条最近任务元信息（无提示词、图片、密钥）；用户删任务不抹除统计 |

### 7.3 存储策略与私有 R2 桶（`/api/admin/storage`）

存储配置与 `/api/admin/settings` 独立。

| 方法与路径 | 请求体 | 成功响应 | 说明 |
| --- | --- | --- | --- |
| `GET /api/admin/storage/settings` | — | `{ "activeBucketId": string \| null, "retentionDays": number \| null }` | 无外层包装；`activeBucketId=null` 为本地，`retentionDays=null` 为永久 |
| `PUT /api/admin/storage/settings` | `{ activeBucketId, retentionDays }`（两字段必传） | 同 GET | `retentionDays` 为 `null` 或 `1..3650` 整数；仅对之后保存的新图生效，不迁移旧图、不追溯改期 |
| `GET /api/admin/storage/buckets` | — | `{ "buckets": BucketInfo[] }` | `BucketInfo = { id, accountId, bucketName, jurisdiction, hasAccessKeyId, hasSecretAccessKey, hasAnalyticsToken }` |
| `POST /api/admin/storage/buckets` | `{ accountId, bucketName, accessKeyId, secretAccessKey, jurisdiction?, analyticsToken? }` | `{ "bucket": BucketInfo }` | 登记已有私有 R2 桶（不自动启用，重复登记返回 `409`）。`accountId` 为 32 位十六进制；`jurisdiction` 为 `default` / `eu` / `fedramp` |
| `PATCH /api/admin/storage/buckets/{id}` | `{ accessKeyId?, secretAccessKey?, analyticsToken? }` | `{ "bucket": BucketInfo }` | 只写凭据轮换；省略表示不变，`analyticsToken: null` 显式清除可选统计令牌；桶身份字段不可更改 |
| `DELETE /api/admin/storage/buckets/{id}` | — | `{ "ok": true }` | 若仍为当前写入目标、存在有效图、在途写入或待删/待复查对象，返回 **`409`** |
| `GET /api/admin/storage/buckets/{id}/usage` | — | `{ application, cloudflare }` | 返回双口径用量（见下方说明） |

#### `GET /api/admin/storage/buckets/{id}/usage` 响应说明

```json
{
  "application": { "imageCount": 2, "totalBytes": 8000 },
  "cloudflare": {
    "status": "available",
    "payloadBytes": 10000,
    "metadataBytes": 420,
    "objectCount": 3,
    "sampledAt": "2026-12-04T08:00:00Z"
  }
}
```

- `application`：本应用在该桶中仍有效的图库作品统计（不含回退本地、已过期或待删对象）；`imageCount` 按原图作品张数计数，`totalBytes` 计入原图与缩略图字节总和。
- `cloudflare`：最近 31 天内来自 Cloudflare GraphQL Analytics API 的最新整桶样本。`status` 取值为 `available`、`not_configured`、`forbidden`、`no_data`、`unavailable`；后四种状态下官方数值与 `sampledAt` 均为 `null`，不影响 `application` 返回。

### 7.4 运行问题日志（`/api/admin/issues`）

| 方法与路径 | 参数 | 成功响应 | 说明 |
| --- | --- | --- | --- |
| `GET /api/admin/issues/summary` | — | `{ "openCount": number }` | 当前 30 天内 `open` 状态问题条数（非累计发生次数） |
| `GET /api/admin/issues` | `page`（默认 `0`，`0..10000`）、`size`（默认 `20`，`1..100`）、`status`（可选：`open` / `resolved`） | `{ issues, page, size, total }` | 按 `lastSeen` 倒序分页返回（问题类型筛选在前端按页过滤） |
| `POST /api/admin/issues/{id}/resolve` | — | `{ "ok": true }` | 将问题标记为已处理（不触发重试或清理）；不存在或已过期返回 `404` |

- `AdminIssue` 字段：`id`, `kind`, `taskId`, `ownerId`, `channelId`, `bucketId`, `errorCode`, `status`, `occurrences`, `firstSeen`, `lastSeen`, `impact`, `advice`（其中 `firstSeen` 与 `lastSeen` 为 Unix 毫秒数，不含提示词、图片、上游原文或密钥）。
- `kind` 枚举：`GENERATION_FAILED`、`R2_FALLBACK`、`IMAGE_WRITE_FAILED`、`IMAGE_READ_FAILED`、`IMAGE_DELETE_FAILED`、`THUMBNAIL_FAILED`。
- 同一指纹问题重复发生时累加 `occurrences`、更新 `lastSeen` 并自动重新置为 `open`；按最近发生时间保留 30 天，独立于任务删除。
