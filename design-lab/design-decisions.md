# Design Decisions

## Decision: Isolated Design Lab via Multi-Entry Vite HTML (`dec-001-design-lab-isolation`)

- **Date:** 2026-11-18
- **Scope:** global / design-lab infrastructure
- **Status:** accepted
- **Context:** Production routes (`/`, `/gallery`, `/channels`, `/admin`, `/password`) sit behind `SessionGate` requiring an active authenticated Java backend session.
- **Decision:** Host the interactive Design Lab at `apps/web/design-lab.html` (`apps/web/src/design-lab/`), served at `/design-lab.html` by `npm run dev:web`, while keeping persistent decision/state docs in `design-lab/`.
- **Rationale:** Keeps production routing, `index.html`, `main.tsx`, and `dist/` build completely untouched while giving instant HMR, real TypeScript checking, shared `@nanobanana/shared` contracts, and mock-first multi-state previews.

## Decision: Genuine Material 3 Expressive Rebuild (`dec-002-m3-expressive-rebuild`)

- **Date:** 2026-11-18
- **Scope:** global / workbench composition & component language
- **Status:** accepted
- **Context:** First Design Lab draft over-corrected away from uniform pills into a bordered Linear/Shadcn style, drifting away from Material 3 Expressive. User requested rewriting the Design Lab in genuine Material 3 Expressive while retaining the improved product workflow, and identified outer-corner overshoot snapping when switching connected button selections.
- **Decision:** Use authentic Material 3 Expressive foundations plus overshoot-safe connected corner transitions:
  1. **Tonal Surface Stepping** (`surface` → `surface-container-low` → `surface-container` → `surface-container-high` → `surface-container-lowest`) instead of `1px` border boxes.
  2. **Connected Button Groups & Overshoot-Safe Shape Morphing**: exact half-height outer radii (`19px`/`18px`/`17px`/`16px`/`15px`) instead of `999px`, `cubic-bezier(0.2, 0, 0, 1)` on `border-radius`, and locked outer corners across default/hover/active/selected states.
  3. **M3 Expressive Split CTA Button**: primary generate pill-end + connected preset template menu trigger with radial pointer ripple (`useRipple`).
  4. **Authentic `m3_example.html` Select**: tonal filled trigger (`surface-container-high`, no border), ripple, rotating chevron circle, elevated `16px` menu, `12px` options with `secondary-container` check.

## Decision: Select Direction A & Expand Multi-Page Design System (`dec-003-direction-a-and-multipage-system`)

- **Date:** 2026-11-19
- **Scope:** global / multi-page architecture
- **Status:** integrated (see `dec-010-production-integration`)
- **Context:** User selected Direction A (`Cobalt Studio` — cool slate neutral tonal ladder + Cobalt Primary + Warm Amber Tertiary), requested discarding Direction B, and asked for cohesive matching designs across all application pages.
- **Decision:** Prune Direction B (`editorial-stage`) from tokens, prototypes, and lab shell; keep unified M3 Top App Bar navigation across `/` (Workbench), `/gallery` (Cloud-only Gallery excluding legacy browser storage UI, with static `20px` corner radius, `1px` fade-in selection outline via `::after`, dead-centered `22×22` checkmark, task-group delete safety hint, and full-viewport preview), `/channels` (Shared/Private channel split master-detail editor with write-only key handling & catalog fetch), `/login` · `/password` (Sign in, invite registration, forced password update with 12–1024 char guidance), and `/admin` (6 cohesive M3 admin sub-tabs covering shared channels, user management & quota reset, invite codes, quota & queue settings, templates, and non-private usage telemetry).

## Decision: M3 Primary Underline Tabs + Mobile Swipe Pager (`dec-004-m3-primary-tabs-and-swipe-pager`)

- **Date:** 2026-11-19
- **Scope:** global / primary & sub-navigation bars
- **Status:** integrated (see `dec-010-production-integration`)
- **Context:** User requested updating section switchers to match authentic Material 3 Primary Tabs (baseline hairline divider + primary-colored rounded underline pill indicator), binding horizontal swipe gestures on mobile to top-level section switching with synchronized slide animations on both mobile and desktop, while keeping sub-section bars manual-click only.
- **Decision:** Introduce `M3PrimaryTabs` (`fixed` and `scrollable` variants) using `ResizeObserver`-backed indicator glide (`translate3d` + elastic drag interpolation) across both primary navigation (`创作工作台`, `我的图库`, `自定义渠道`, `账号安全`, `站点管理`) and in-page sub-tabs (`/login · /password` views, `/admin` 6 sub-modules). Wrap top-level routes in a directional horizontal slide pager with real-time pointer/touch drag on mobile (`touch-action: pan-y`, input/dialog/scrollable guards, rubber-band boundaries, and seamless handoff to enter/exit keyframes), while sub-sections switch solely on manual click with subtle vertical fade.

## Decision: Floating M3 Snackbar for Action Feedback & Warnings (`dec-005-m3-snackbar-feedback`)

- **Date:** 2026-11-19
- **Scope:** global / notifications, feedback & alerts
- **Status:** integrated (see `dec-010-production-integration`)
- **Context:** Action notices across Gallery, Channels, Account, Admin, and Workbench previously rendered inline banners that pushed layout content down on click. User asked to move transient notifications/warnings to an M3 Snackbar where appropriate without forcing blocking/safety UI into auto-hiding toasts.
- **Decision:** Add a unified Inverse-Surface `LabSnackbarHost` + `useSnackbar` controller (`info` / `success` / `warning` tones, hover/focus auto-dismiss pause, exit transition) for all transient operation results, downloads, template applications, task failure details, and cascade-deletion warnings. Deliberately keep persistent blocking/policy notices inline (`scenario === 'recovery'` deduplication banner, `scenario === 'blocker'` missing-channel alert, `/password` 12–1024 char security rule banner, and static footer policies).

## Decision: Immersive Frosted Gallery Lightbox + App Launch Container Transform (`dec-006-gallery-immersive-launch-transition`)

- **Date:** 2026-11-19
- **Scope:** gallery lightbox preview
- **Status:** integrated (see `dec-010-production-integration`)
- **Context:** Previous gallery preview dialog wrapped images in large solid headers/footers limiting visual ratio, and snapped open/closed in place. User asked for maximum image visual dominance with compact frosted edge overlays and a full-fidelity App Launch / Close container transform emerging from and collapsing back into the card thumbnail icon.
- **Decision:**
  1. **Immersive Viewport Lightbox**: Portal lightbox into `#lab-overlay-root` (`z-index: 220`, below Snackbar `z-index: 260` which lifts automatically above bottom caption dock), letting the artwork fill up to ~95% viewport height with translucent frosted top index/action pills and compact bottom caption dock (`hudVisible` click/eye toggle).
  2. **60fps Uniform-Scale + Parabolic `clip-path` Container Transform**: Compute exact FLIP uniform `cover` scale + dynamic `inset(... round ...)` clip-path in `lightboxTransition.ts` (`buildContainerMorphKeyframes`) using 28 sampled keyframes driven by decoupled non-linear M3 Expressive cubic-bezier curves (`uPos` leading `uScale`) over an upward quadratic Bezier parabolic trajectory on open (`340ms`) and tight return arc on close (`260ms`, retargeting to the active card even after browsing `←` / `→`, cleanly reversing with `fill: 'both'` if closed mid-open, keeping close fill until portal unmount to prevent post-close flash, and allowing instant interruption by `openPreview` / `stepPreview` during rapid switching) while temporarily hiding the underlying card thumbnail.

## Decision: Gallery Selected-Hover Color Harmony & M3 Expressive Shimmer Skeleton Loading (`dec-007-gallery-selected-hover-and-m3-shimmer-skeleton`)

- **Date:** 2026-11-19
- **Scope:** gallery card states + global loading/media placeholders
- **Status:** integrated (see `dec-010-production-integration`)
- **Context:**
  1. In `/gallery`, `.galleryCard:hover` (`(0,2,0)`) overrode `.galleryCardSelected` (`(0,1,0)`), causing selected blue cards to revert to the neutral unselected hover surface when hovered (same specificity issue existed on Workbench `.filmCard`).
  2. Unloaded pages, channel catalogs, and progressive media thumbnails lacked a unified Material 3 Expressive skeleton placeholder system.
- **Decision:**
  1. **Hover + Selected State Separation**: Scope unselected hover with `:hover:not(.galleryCardSelected)` (and `.filmCard:hover:not(.filmCardSelected)`), and introduce `--md-sys-color-secondary-container-hover` (`color-mix(in srgb, primary 12%, secondary-container)` `#C3D1FC` in light; `color-mix(in srgb, primary-container 24%, secondary-container)` `#324477` in dark) so hovered selected items remain blue and deepen subtly across both themes.
  2. **M3 Expressive Shimmer Skeleton Family (`LabSkeleton.tsx` / `LabSkeleton.module.css`)**: Implement GPU-composited (`translate3d`) Cobalt-tinted tonal shimmer skeletons (`SkeletonBlock`, `SkeletonTextStack`, `ShimmerImage`, `ConnectedRatioSkeleton`, `SplitCtaSkeleton`) matching M3 shape scales (circular avatars, pill text bars, M3 filled fields, connected matrices, Split CTAs, and `4:3` media frames with `prefers-reduced-motion` fallback), covering all 5 Design Lab pages, `ChannelModelBar` catalog discovery, and interactive Component Sandbox previews.

## Decision: Unified Shared Ripple Surface & Button Reuse (`dec-008-unified-m3-ripple-button-reuse`)

- **Date:** 2026-11-19
- **Scope:** global / all clickable interactive surfaces in Design Lab
- **Status:** integrated (see `dec-010-production-integration`)
- **Context:** Previously, only a subset of controls in `LabControls.tsx` rendered M3 radial pointer ripples by manually duplicating `useRipple`, `<RippleOverlay>`, and CSS keyframes, leaving shell toggles, snackbars, gallery cards/actions, lightbox buttons, channel items, auth controls, and admin buttons without ripples.
- **Decision:** Centralize `RippleOverlay` and `RippleButton` in `apps/web/src/design-lab/components/LabRipple.tsx` + `LabRipple.module.css` reusing the shared `useRipple` hook (`apps/web/src/components/ui/useRipple.ts`), remove the duplicated ripple JSX/CSS from `LabControls.tsx`/`LabControls.module.css`, use zero-specificity `:where(.rippleHost)` so absolute/custom-positioned buttons (e.g. password toggle) stay intact, and replace every interactive `<button>` across `DesignLabApp`, `LabControls`, `LabSnackbar`, `WorkbenchPrototypes`, and `MultiPagePrototypes` (with `rippleTone="light"` for gallery artwork thumbnails).

## Decision: Image Retention, Private R2 Storage & Admin Issues Architecture (`dec-009-image-retention-storage-and-issues`)

- **Date:** 2026-11-19
- **Scope:** workbench (`/`), gallery (`/gallery`), and admin console (`/admin` storage & issues modules)
- **Status:** integrated on `feat/image-storage-ui-integration` in `apps/web/src/App.tsx` and `apps/web/src/pages/{GalleryPage,AdminStoragePanel,AdminIssuesPanel}.tsx`
- **Context:** Backend added per-image/per-task retention expiry, independent admin storage policy & Cloudflare R2 private bucket configuration, dual-perspective bucket usage telemetry (application vs Cloudflare Analytics), and operational issue aggregation (`docs/IMAGE_STORAGE_FRONTEND_HANDOFF.md`).
- **Decision:**
  1. **User-Side Privacy & Retention Honesty (`/` & `/gallery`)**: Never expose storage location (`local` / `R2`), bucket identity, or fallback status to regular users. Display the top-level `retentionDays` policy even on an empty gallery, render each image/task's own `retentionDays` + local `expiresAt` promise (treating missing legacy fields as permanent without recalculating from `createdAt` or current policy), immediately drop stale previews upon image 404 while prompting list re-sync, and handle HTTP 410 on task recovery by clearing local pending submission without creating a new task.
  2. **Admin Storage & Dual Usage (`AdminStorageModule.tsx`)**: Keep `/api/admin/storage/settings` strictly separate from `/api/admin/settings` (quota/concurrency). Registering a new R2 bucket never auto-activates it; credential rotation omits untouched fields (never sending empty strings or masks) while offering an explicit `analyticsToken: null` clear toggle; bucket usage separates `application` (`imageCount`, `totalBytes`) from `cloudflare` (`payloadBytes`, `metadataBytes`, `objectCount`, `sampledAt`), rendering `—` rather than `0` for `not_configured` / `forbidden` / `no_data` / `unavailable`; deletion never infers safety from `imageCount === 0` and distinguishes HTTP 409 reference conflicts from retryable network failures.
  3. **Admin Operational Issues (`AdminIssuesModule.tsx`)**: Add live `openCount` badge on the `/admin` `问题日志` tab and header alert pill, filter by `open`/`resolved`/all with pagination, format Unix millisecond `firstSeen`/`lastSeen` timestamps, explain that `R2_FALLBACK` preserves user image access without retrying upstream, and make resolve/recurrence lifecycle interactive (`resolved` -> `open` with `occurrences + 1`).

## 设计决策：将 Cobalt Studio 接入生产路由（`dec-010-production-integration`）

- **日期：** 2026-11-20
- **状态：** 已在 `feat/design-lab-ui-integration` 集成。
- **范围：** 工作台、云端图库、自定义渠道、账号（登录与密码两条路由）和六栏站点管理。页面沿用现有后端契约。
- **组件归属：** 色阶、控件、预览转场、骨架、涟漪和 Snackbar 由生产页面与 Design Lab 共用。开发入口继续保存示例数据与场景开关；生产页面的加载、可用操作和结果取决于真实请求。
- **交互约束：** 模板只改参数，保留所选渠道与模型；待确认提交按原请求恢复。图库按任务整组删除，确认前说明对未选图片和任务历史的影响。权限导航跟随会话，强制改密时只开放密码页。
- **验证记录：** [运行入口、生产路由与验证结果](<README.md>)。

## 设计决策：自动高质量低占用缩略图与渐进原图 Lightbox（`dec-011-phase1-thumbnails-and-progressive-lightbox`）

- **日期：** 2026-12-04
- **状态：** Design Lab 原型待用户审核（分支 `lab/gallery-layout`，生产代码尚未修改）
- **范围：** 工作台主画布与任务胶卷（`/`）、云端图库与全屏预览（`/gallery`）、站点管理存储用量与问题日志（`/admin`）
- **背景：** 后端已完成高质量低占用 WebP 缩略图、原图真实像素宽高持久化、`THUMBNAIL_FAILED` 告警及按角色分口径统计。前端需要在不损失视觉纯净度与真实尺寸准确性的前提下，降低列表与画布流量并打磨全屏渐进看原图体验。
- **决策：**
  1. **默认缩略图与真实像素口径**：工作台主画布（`ResultPanel` 原型）、底部任务胶卷（`TaskRoll` 原型）与云端图库网格默认加载 `thumbnailUrl ?? url`；底部 Caption 严格依据后端原图 `width × height` 渲染并触发 OpenAI 输出尺寸告警检查（存量旧图缺失宽高时优雅回退至解码尺寸或文件体积，不报错、不裂图）；动图（GIF）跳过缩略图并以轻巧磨砂 `GIF` 角标保留原生动效。
  2. **工作台与图库统一的渐进式全屏 Lightbox（`ProgressiveLightbox`）**：点击工作台主画布作品或图库卡片均以纯粹的快速渐入渐出打开/关闭（打开 `140ms ease-out`、关闭 `110ms ease-in`，翻页仅轻快淡入 `110ms`，彻底移除容器变形/抛物线飞入飞出/缩放位移动画曲线，`prefers-reduced-motion` 下瞬切），首帧瞬时复用缩略图占位（零黑屏、零闪烁、无布局跳动），后台自动请求原图并以克制的 M3 磨砂胶囊呈现四态——`正在加载原图…`（钴蓝微旋转）、`原图 · 宽 × 高 · 体积`（交叉淡入高清原图）、`GIF 原图` / 存量旧图直出、以及`原图加载失败 · 当前显示缩略图`（保留缩略图不黑屏并支持一键「重试原图」）。所有下载按钮始终指向原图。全屏 Lightbox 翻页按钮统一采用左右视口垂直居中悬浮箭头（桌面 `48px` / 手机 `40px` 深色磨砂圆形按钮，移除右上角小胶囊翻页组以精简顶栏，仅在多图时出现，点击画面显隐 HUD 时同步淡出；生产组件 `apps/web/src/studio/ProgressiveLightbox.tsx` 在合并到 `main` 后同步更新）。
  3. **用户隐私与管理口径隔离**：普通用户在图库头部与卡片仅看到原图体积与尺寸，绝不暴露本地/R2/回退细节；管理后台「存储管理」在「本应用用量」旁明确标示`含原图与缩略图 · 作品数按原图计数`，并在 Cloudflare 卡片脚注说明对象数含缩略图对象；「问题日志」新增 `THUMBNAIL_FAILED`（「缩略图生成失败」）语义标签、按类型筛选与安全说明提示（原图已保留，不影响查看与下载）。
- **待用户审核要点：**
  1. 工作台主画布默认缩略图 + 悬停「查看大图 · 原图」提示 + 底部 Caption 与 OpenAI 尺寸告警视觉层次是否克制清晰。
  2. 全屏 Lightbox 在正常加载（350ms）、慢网渐进（1.6s）与加载失败降级（保留缩略图 + 一键重试）三种模拟模式下的 HUD 胶囊位置、动效节奏及手机 390px 适配。
  3. 动图（GIF）角标与存量旧图无缩略图/无宽高元数据回退表现。
  4. 站点管理「存储管理」含缩略图口径提示与「问题日志」`THUMBNAIL_FAILED` 卡片样式及筛选体验。

## 设计决策：图库参考图混排、默认延续、工作树分支预览与画布翻页增占比（`dec-012-phase2-gallery-refs-and-worktree-workbench`）

- **日期：** 2026-12-04
- **状态：** Design Lab 原型待用户审核（分支 `lab/gallery-layout`，生产代码尚未修改）
- **范围：** 创作工作台左侧参考图区、右侧主画布与翻页控件、右侧可折叠分支轨、2D 全局工作树预览、移动端工作树抽屉与图库参考图选择器
- **背景：** 后端已完成图库参考图混排提交、任务派生工作树（含 `deleted` 占位节点）、整树「只延不缩」续期及在途 `worktree_holds` 保护。前端需要解决连续改图需手动下载上传、多图平铺压缩画布占比以及缺乏分支脉络可视化的问题。
- **决策：**
  1. **左侧参考图双入口与「默认选用上一次生成的图片」开关**：提供「从图库添加」（`LabGalleryRefPicker` 弹层/移动端底抽屉，支持搜索、序号多选、自动屏蔽 GIF 并提示「GIF 暂不支持作参考图」、实时校验当前协议张数与总字节配额）与「上传本地图 / 拖拽上传」有序混排；开启默认延续开关时以显式条目自动锚定主画布当前帧（含多图当前翻页帧），明确标注首张站内图为「主分支父节点」、其余站内图为「附加引用」、本地图为「本地上传」，严格尊重用户手动 `×` 移除与排序调整。
  2. **主画布增占比与同任务多图翻页**：大幅收紧右侧舞台顶栏、留白与底注高度，让主画布作品占据最大可视比例且保留底部任务胶卷可见；同任务多图改为单张大图配合左右翻页箭头（`‹` / `›`）及下方缩略帧指示条，翻页同步更新尺寸告警、单帧原图下载、Lightbox 起始帧与自动参考帧。切换任意历史节点不覆盖左侧正在编辑的 Prompt 与参数，并提供一键「复用提示词与参数」按钮。
  3. **智能收折分支轨 + 一键展开 2D 全局工作树 + 移动端抽屉**：桌面端主画布右侧新增 `LabWorktreeRail`——孤立单节点（`treeNodeCount <= 1`）默认收折为轻巧竖向入口让主画布 100% 占宽，多节点工作树自动展开，顶部呈现统一整树有效期胶囊（含活跃续期与「在途续期保护」态）；节点严格区分 `succeeded`（缩略图 + 源自帧边标 + 快捷放大）、`queued`/`running`（动态显影生长卡）、`deleted`（极简虚线幽灵占位，零信息泄露），`failed` 任务不进入树视图而保留在底部任务胶卷。点击「全局展开」切换为 `LabWorktreeCanvas` 2D 节点连线图，支持拖拽平移、原生 `{ passive: false }` 滚轮监听（`preventDefault()` + `stopPropagation()` + `overscroll-behavior: contain` 严格阻断外层页面穿透滚动）、CAD 式鼠标锚点缩放（`pan` 与 `zoom` 原子更新，工具栏 `−`/`+` 以视口中心为锚点，点阵背景同步缩放平移）、适应全图、双击/点击放大开 `ProgressiveLightbox` 及底栏一键「在画布打开 / 查看大图 / 基于此节点继续分支」。手机 390px 收进顶栏「工作树」按钮与底抽屉。
- **待用户审核要点：**
  1. 右侧主画布收紧留白后的画面占比、4 图翻页手感及与左侧自动参考帧的联动体验。
  2. 「从图库添加」弹窗的 GIF 禁用提示、序号多选与混排顺序（`主分支父节点` / `附加引用` 实时切换）。
  3. 右侧分支轨在孤立单节点自动收起 vs 多分支自动展开的节奏，以及 `deleted` 幽灵占位与 `running` 节点的辨识度。
  4. 2D 全局工作树连线清晰度、缩放平移操作与移动端 390px 抽屉适配。
