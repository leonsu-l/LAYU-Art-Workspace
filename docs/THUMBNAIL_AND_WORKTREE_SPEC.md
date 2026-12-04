# 临时协作规格：缩略图与工作树分支功能

> **临时协作文档声明**：本文档用于阶段一（缩略图）与阶段二（图库参考图、默认延续、工作树分支预览及画布占比优化）跨 Agent 协作对齐。两阶段全部验收合并完成后，须将有效契约与架构规则合入正式 `docs/` 文档并删除本文档。

---

## 0. 开发流程与分支循环规范

1. **分阶段串行**：先完成**阶段一（缩略图）**的完整闭环，再启动**阶段二（图库参考图 + 默认延续 + 工作树分支预览 + 画布优化）**。
2. **分支循环**：
   - 在 `lab/gallery-layout` 分支完成本阶段**后端实现与验证**，随后使用 `creative-frontend-studio` 在 `lab/gallery-layout` 上完成 **Design Lab 原型设计**并交付用户审核。
   - 用户审核通过后，将 `lab/gallery-layout` 合入 `main`，在 `main` 分支完成本阶段**前端生产实现、联调验收与 Git 提交**。
   - 本阶段完整实现并提交后，同步 `lab/gallery-layout` 与 `main`，再切回 `lab/gallery-layout` 开启下一阶段循环。
3. **角色分工**：
   - 后端设计与开发：`gpt-6.2-astra`
   - 前端 Design Lab 与生产实现：`gemini-4-neon` / `gemini-4-hydrogen`
   - 统筹规划、规范维护、集成验收与 Git 提交：主 Agent

---

## 1. 阶段一：自动高质量低占用缩略图（V7）

### 1.1 产品与展示边界

- **默认使用缩略图的视图**：图库网格（`GalleryView`）、工作台底部任务胶卷（`TaskRoll`）、**工作台主画布（`ResultPanel`）**，以及后续阶段二的图库参考图选择器与分支工作树节点。
- **使用原图的场景**：
  - 点击图片打开的全屏 Lightbox 预览：以缩略图作为无缝首帧占位，自动加载原图（并在 HUD 明确呈现加载/原图状态）。
  - 下载按钮（单张下载、图库下载）：始终下载原图。
- **真实像素尺寸**：后端解析并持久化原图显示宽高（`width`、`height`，与 EXIF 方向一致），工作台主画布在不下载原图的情况下依然展示真实像素尺寸并执行 OpenAI 输出尺寸告警检查。
- **兼容性与跳过规则**：
  - 升级前的存量历史图片不回填，不扫描旧盘/旧桶，`thumbnailUrl`、`width`、`height` 可为 `null`，前端自动回退展示原图 `url`。
  - 动图（GIF、动画 WebP、APNG）正常跳过缩略图生成，保留原图动效预览（`thumbnailUrl = null`，不记告警）。
  - 静态图编码后的 WebP 体积若 `>=` 原图体积，则丢弃候选缩略图并回退原图（正常跳过，不记告警）。

### 1.2 编码规格与安全性

- **编码方式**：Java 21 通过 `ProcessBuilder` 调用官方 `cwebp`（Docker `eclipse-temurin:21-jre-alpine` 运行层安装 `libwebp-tools`；本地开发通过可配置项 `studio.thumbnail.cwebp-path` / 环境变量 `STUDIO_CWEBP_PATH`，默认 `cwebp`）。
- **缩放与画质**：仅当静态图长边 `> 1280px` 时保持宽高比等比缩放至长边 `1280px`（不放大）；统一有损 WebP `-q 82`，保留透明通道；处理 EXIF 方向确保缩略图方向与对外公开的 `width` / `height` 显示口径一致。
- **资源保护**：编码前校验解码像素上限（如总像素 ≤ 100 MP，防止低体积高像素解压炸弹）、限制并发编码进程数、设单次进程超时（如 15s）与输出体积上限。

### 1.3 数据库、存储路由与恢复（Flyway `V7`）

- **`V7__image_thumbnails.sql`**：
  - 为 `images` 表新增可空列：
    - `width INTEGER`
    - `height INTEGER`
    - `thumbnail_url VARCHAR(200) UNIQUE`
    - `thumbnail_bytes BIGINT`
  - 约束：宽高成对为正；`thumbnail_url` 与 `thumbnail_bytes` 成对出现且 `0 < thumbnail_bytes < bytes`。
  - 复用 `images.bucket_id` 作为原图与缩略图的共同物理位置，结构上保证同位置存储（原图在 R2 则缩略图入同桶 R2；原图本地或回退本地则缩略图只尝试写本地）。
- **URL 与 R2 对象键**：
  - 原图保持 `/api/images/{taskId}_{imageId}.{ext}`（R2 键 `layu/images/{taskId}_{imageId}.{ext}`）。
  - 缩略图采用 `/api/images/{taskId}_{imageId}.thumb.webp`（R2 键 `layu/images/{taskId}_{imageId}.thumb.webp`），避免原图为 WebP 时键冲突。
  - `ImageStorage` 本地路径校验、`R2Client` 键校验与 `file_deletions` 清理共用严格文件名白名单解析器。
  - 读取缩略图时按数据库已发布的精确 `thumbnail_url`、`owner_id` 与未过期条件查询，返回 `Content-Type: image/webp`。
  - 原图与缩略图响应头统一为 `Cache-Control: private, no-store`（保持现有 CSP 与过期/注销即时失效语义）。
- **原图回执优先与崩溃恢复**：
  1. 任务执行拿到上游结果后，先持久化整批原图文件与实际存储位置，并立即写入**原图完成回执**（确保已付费原图在缩略图处理前即可恢复）。
  2. 再逐张尝试生成缩略图并写入对应位置（写入前登记 `file_deletions.staged=TRUE`；DB 不可用时为本地文件建立 `pending-local` 标记），随后原子更新回执。
  3. 缩略图编码、上传或回执更新任何一步失败均降级为 `thumbnailUrl = null`，**绝不导致任务失败或重调上游**；若 R2 缩略图 PUT 超时，保留其远端删除意图及延迟复删（`verify_after`）。
  4. `publish` 只核销回执确认的 `(taskId, url, bucketId)`（原图与缩略图各自核销），其余交给 `abandon`。
  5. `pending-local` 恢复核对必须同时检查 `images.url` 与 `images.thumbnail_url`，防止误删已发布缩略图。
  6. 手动删除或到期清理整组任务时，在同一事务为原图与缩略图分别登记清理意图；`DELETE /api/admin/storage/buckets/{id}` 409 检查覆盖原图、缩略图及所有待清理/延迟复删记录。
- **OpsIssues 告警**：
  - 新增 `OpsIssues.Kind.THUMBNAIL_FAILED`（同步前端 `AdminIssueKind` 及管理员问题面板文案）。
  - 为防止 DB 瞬断丢失故障告警，将脱敏的缩略图失败事件随回执记录，并在完成事务/补报路径按事件 ID 幂等写入 `admin_issues`。
- **用量统计口径**：
  - `GET /api/gallery/stats`（普通用户图库统计）：`totalBytes` 保持仅统计 `SUM(images.bytes)`（原图体积），`imageCount` 为作品张数。
  - `GET /api/admin/storage/buckets/{id}/usage`（管理员 R2 桶用量）：`application.totalBytes` 统计 `SUM(bytes + COALESCE(thumbnail_bytes, 0))`，`application.imageCount` 仍为作品张数。

### 1.4 阶段一 API 契约变更

- `GET /api/images/{filename}`：兼容 `{taskId}_{imageId}.{ext}` 与 `{taskId}_{imageId}.thumb.webp`，统一 `Cache-Control: private, no-store`。
- `GET /api/gallery`：`images[]` 每项新增可选/可空字段：
  - `thumbnailUrl: string | null`
  - `width: number | null`
  - `height: number | null`
- `GET /api/tasks`、`GET /api/tasks/{id}`、`POST /api/tasks`：`task.result.images[]` 每项补充字段（旧任务结果可为 `null`/省略）：
  - `id?: string`（便于后续直接关联图库图片）
  - `thumbnailUrl?: string | null`
  - `width?: number | null`
  - `height?: number | null`
  - `bytes?: number`
- `GET /api/admin/issues`：`kind` 枚举新增 `'THUMBNAIL_FAILED'`。
- 同步更新 `apps/api/contracts/src/types/generation.ts` 与 `apps/api/contracts/src/types/studio.ts`。

---

## 2. 阶段二：图库参考图 + 默认延续 + 工作树分支预览 + 画布增占比（V8）

### 2.1 产品与交互规则

1. **参考图来源与多选混用**：
   - 左侧参考图区支持「从图库添加」与「本地上传/拖拽」两种入口，支持从图库多选，且可与本地上传图片混排在同一次任务中。
   - 自动过滤不可作为参考图的 GIF；共用当前协议张数与解码总字节数上限（OpenAI ≤ 16 张 / 单张 ≤ 20 MiB / 总量 ≤ 32 MiB；Gemini ≤ 14 张 / 单张及总量 ≤ 12 MiB）。
2. **「默认选用上一次生成的图片」开关**：
   - 按当前登录账号持久化（首次默认关闭，注销时清理）。
   - 开启时，自动锚定**右侧主画布当前正在查看的那张图片**（多图任务时锚定当前翻页所在的那一帧，新任务完成切到新图时默认选中 FRAME 01）。
   - 该图片以**显式条目**（带「延续自上一张」标识）出现在左侧参考图列表中；提交前用户可手动删除（即开启全新文生图/新树）或追加/替换其他参考图，提交严格尊重用户手动改动；待新任务完成后再自动带入新结果。
   - 画布为空时开启开关不报错，正常文生图并在出图后自动续接。
3. **工作树与分支规则**：
   - **建树触发**：凡提交任务引用了站内已有图片（无论开关自动带入或手动从图库选取），均自动建立父子派生关系；若单次引用多张站内图片，按请求顺序首张站内图为主父节点，其余记为附加引用（不合并多棵树）。
   - **节点粒度**：以**任务（Task）**为节点，边上记录 `parentTaskId` 与具体来源 `parentImageId`；多图任务在主画布与预览中采用**翻页切换**。
   - **状态呈现**：`queued` / `running` 任务在树中实时显示为动态生长节点；`failed` 任务不显示在工作树预览中（保留在底部任务胶卷查看与删除）。
   - **手动删除中间节点**：保留轻量 `deleted` 占位节点（不暴露任何提示词、图片或结果）维持上下游连通；当一棵树不再存在任何存活节点（仅剩 `deleted` 占位或历史 `failed` 任务）时，清空该树预览与占位（`deleted_tasks` 仍保留以保证旧 UUID 持续返回 410）。
4. **整树统一续期（只延不缩 + 在途保持可见）**：
   - 有效期绑定到整棵工作树（`worktrees` 为唯一事实源，三态：`pending | finite | permanent`）。
   - 仅当派生任务**成功保存图片**时，在 `finish` 事务中对主树及去重后的附加引用树分别刷新有效期：
     - 若树本身已 `permanent` 或当前站点 `retentionDays == null`，则该树保持/升级为 `permanent`。
     - 否则取 `max(既有 expires_at, savedAt + currentPolicyDays)`（**只延不缩**，绝不缩短已承诺期限）。
   - **在途保持可见**：若父树在子任务排队/运行期间跨过 `expires_at`，因存在活跃 `worktree_holds`：
     - 父树对当前用户**保持可见且暂缓物理清理**（但不再允许基于已过期树发起新的额外派生，防止无限串联延长）。
     - 若子任务最终成功，父树按上述规则续期并恢复正常有效状态；若子任务失败或被取消，释放保护后父树立即隐藏并进入清理（手动删除的内容绝不恢复）。
5. **右侧工作台布局重构**：
   - **主画布增大图片占比**：大幅收紧右侧舞台外围与卡片留白，主画布图片尽量撑满可视舞台；同任务多图采用**翻页**而非拥挤平铺。
   - **右侧可折叠分支轨 + 全局工作树视图**：
     - 桌面端在主画布右侧增加可折叠分支工作树面板：孤立单节点时默认收起为轻巧入口（让画布 100% 占宽）；节点数 `≥ 2` 时自动展开。
     - 支持一键展开为占满右侧工作区的「全局工作树视图」（支持平移/缩放纵览整棵树）。
     - 单击树节点切换主画布（开关开启时自动同步左侧参考图，**不覆盖**用户正在输入的 Prompt 与参数，提供一键「复用此图提示词与参数」按钮）；点击节点放大图标/双击/点击主画布打开全屏 Lightbox 预览原图并支持同树节点浏览。
   - **底部任务胶卷**：继续作为按时间倒序的任务与工作树入口，属于工作树的任务卡片带轻量分支标记。
   - **移动端**：收进顶栏「工作树」按钮，点击打开抽屉/全屏工作树视图。

### 2.2 阶段二数据库与 API 契约（Flyway `V8`）

- **数据表（`V8__worktrees_and_gallery_refs.sql`）**：
  - `worktrees(id, owner_id, retention_state, expires_at, retention_days, created_at, updated_at)`：旧成功任务迁移为独立根树并保留原有期限承诺。
  - `worktree_nodes(node_id, tree_id, owner_id, live_task_id, parent_node_id, parent_image_id, created_seq, created_at)`：`live_task_id` 唯一可空（删除任务时置空形成 `deleted` 占位）。
  - `task_extra_gallery_refs(child_task_id, ordinal, source_tree_id, source_task_id, source_image_id)`。
  - `worktree_holds(child_task_id, tree_id)`：受理加保护，终态/取消/恢复释放。
- **两次短事务提交**：
  - `POST /api/tasks` 的 `referenceImages[]` 每项二选一：`{name, mimeType, base64Data}` 或 `{galleryImageId}`（有序混排）。
  - 事务 1 外（`runtime_lock` 外）按归属/未过期/非 GIF 预查并限量读取原图复核魔数与解码字节；锁内完成二次核验、快照冻结、扣额、建节点与加 `worktree_holds`。
  - 保留有序 `request_hash` 幂等语义（202 同任务重放、409 同 UUID 异意图、410 已删/过期、404 无权/不存在）。
- **核心读接口**：
  - `GET /api/worktrees/{treeId}`：返回 `{treeId, rootTaskId, retentionState, retentionDays, expiresAt, nodes, nextCursor}`，节点按稳定顺序返回（含 `queued`、`running`、`succeeded` 及连接所需 `deleted` 占位）。
  - `GET /api/tasks` / `GET /api/tasks/{id}`：补充 `treeId`、`parentTaskId`、`parentImageId`，并由 `worktrees` 动态投影 `expiresAt` / `retentionDays`。
  - `GET /api/gallery`：每张图补充 `taskId`、`treeId`，并由 `worktrees` 动态投影 `expiresAt` / `retentionDays`。

---

## 3. 阶段验收门禁

- **阶段一**：
  1. `mvn test` 全绿（覆盖真实/模拟 `cwebp` 编码、超长边缩放、体积倒挂跳过、GIF/动图跳过、EXIF/宽高解析、原图回执优先与缩略图失败降级 + `THUMBNAIL_FAILED` 补报、R2/本地配对存储与清理、删桶 409、用户/管理员分口径统计）。
  2. Design Lab 经用户审核通过，合入 `main` 后完成前端生产集成（主画布/图库/胶卷默认缩略图、Lightbox 原图过渡、下载原图、管理后台 `THUMBNAIL_FAILED` 告警与 R2 用量含缩略图提示），前端 `npm run build` / `npm test` / `lint` 全绿。
  3. 提交 `main` 并同步 `lab/gallery-layout`。
- **阶段二**：
  1. `mvn test` 全绿（覆盖图库 ID 混排引用、两次短事务并发与预算校验、`request_hash` 幂等重放、任务树建树与 `deleted` 占位回收、整树「只延不缩」续期与在途 `worktree_holds` 可见性、跨树多图引用、动态投影无旧 JSON 过期漂移）。
  2. Design Lab 经用户审核通过，合入 `main` 后完成前端生产集成（图库选参考图弹窗、默认上一张开关与持久化、画布增占比 + 多图翻页、右侧分支轨 + 全局工作树预览 + 移动端抽屉），构建与测试全绿。
  3. 同步更新正式 `docs/` 文档，删除本临时文档，提交 `main` 并同步 `lab/gallery-layout`。
