# 本地开发与测试指南

本文档面向参与开发的工程师与协作 Agent，介绍本地环境搭建、脚本命令、调试入口及测试约定。架构细节见 [系统架构与数据模型](ARCHITECTURE.md)，接口定义见 [HTTP API 契约](API.md)。

## 1. 环境准备

| 依赖 | 最低版本 | 用途 |
| --- | --- | --- |
| JDK | 21 | 编译与运行 Spring Boot 后端 |
| Maven | 3.9+ | 后端构建与测试 |
| Node.js | 22.18+ | 前端构建、测试与 Monorepo 脚本入口 |
| PostgreSQL | 17 | 本地运行后端所需数据库（可用 Docker Compose 单独启动 `db`） |
| `libwebp`（`cwebp`） | 可选（推荐） | 本地运行后端自动生成 WebP 缩略图；可通过 `STUDIO_CWEBP_PATH` 指定可执行文件路径，缺失时自动降级保留原图并记录 `THUMBNAIL_FAILED` 告警 |

仓库使用 npm workspaces（根 [package.json](../package.json) 与 [package-lock.json](../package-lock.json)）管理三个工作区：

- `@nanobanana/web`（`apps/web`）：React + Vite 前端应用
- `@nanobanana/api`（`apps/api`）：Java/Maven 命令封装（仅调用 `mvn`/`java`，无 Node 运行时依赖）
- `@nanobanana/shared`（`apps/api/contracts`）：供前端复用的 TypeScript 类型与参数工具

## 2. 本地启动流程

### 2.1 安装前端与根依赖

```sh
npm ci
```

### 2.2 启动 PostgreSQL

本地未单独安装 PostgreSQL 时，可先配置根 `.env` 中的 `DATABASE_PASSWORD`，然后仅启动数据库容器（监听 `127.0.0.1:5432`）：

```sh
docker compose up -d db
```

### 2.3 启动 Java 后端

> 直接运行 Maven / Spring Boot **不会自动读取根目录 `.env`**，需在当前终端导出环境变量（完整变量见 [apps/api/.env.example](../apps/api/.env.example)）。

**Linux / macOS：**

```sh
export DATABASE_URL=jdbc:postgresql://localhost:5432/studio
export DATABASE_USER=studio
export DATABASE_PASSWORD=your-password
# 首次初始化管理员（可选）：
# export BOOTSTRAP_ADMIN_USERNAME=admin
# export BOOTSTRAP_ADMIN_PASSWORD=your-strong-password-123
npm run dev:api
```

**Windows PowerShell：**

```powershell
$env:DATABASE_URL="jdbc:postgresql://localhost:5432/studio"
$env:DATABASE_USER="studio"
$env:DATABASE_PASSWORD="your-password"
# 首次初始化管理员（可选）：
# $env:BOOTSTRAP_ADMIN_USERNAME="admin"
# $env:BOOTSTRAP_ADMIN_PASSWORD="your-strong-password-123"
npm run dev:api
```

后端默认监听 `http://127.0.0.1:3001`，本地数据目录默认位于 `apps/api/data-java`（由 `DATA_DIR=./data-java` 相对 `apps/api` 解析）。**切勿对同一数据库与数据目录并行启动两个 API 实例**，文件写锁会拒绝第二个实例。

### 2.4 启动前端开发服务器

另开终端执行：

```sh
npm run dev:web
```

- 生产应用开发地址：`http://127.0.0.1:5173/`（Vite 自动将 `/api` 代理至 `VITE_API_PROXY_TARGET`，默认 `http://127.0.0.1:3001`）。
- **Design Lab 原型入口**：`http://127.0.0.1:5173/design-lab.html`（内置模拟数据，**无需启动后端与数据库**，详见 [design-lab/README.md](../design-lab/README.md)）。

## 3. 常用命令速查

| 命令 | 实际行为与用途 |
| --- | --- |
| `npm run dev:api` | 运行 `mvn spring-boot:run` 启动后端 |
| `npm run debug:api` | 开启 JDWP（`127.0.0.1:5005`）启动后端，供 IDE 附加调试 |
| `npm run dev:web` | 启动 Vite 开发服务器（端口 `5173`） |
| `npm run build` | 依次打包后端可执行 JAR 与前端生产静态资源 |
| `npm run build:api` | 仅打包后端 JAR（`apps/api/target/studio-api-1.0.0.jar`） |
| `npm run build:web` | 执行前端 TypeScript 构建检查并输出 `apps/web/dist` |
| `npm run start:api` | 运行已打包的后端 JAR（不同时提供前端静态文件） |
| `npm run start:web` | 启动 Vite 预览服务器（端口 `4173`，仅本地验证，正式部署使用 Caddy） |
| `npm run test` | 运行后端全部测试与前端全部单元测试 |
| `npm run test:api` | 运行 Java 后端测试套件 |
| `npm run test:contracts` | 仅运行后端上游协议适配测试（`ProviderServiceTest`） |
| `npm run test:web` | 运行前端单元测试（提交恢复、UI 逻辑、存储与有效期、工作树与混合参考图） |
| `npm run typecheck` | 执行后端编译检查与前端/契约包 TypeScript 类型检查 |
| `npm run lint:web` | 运行前端 ESLint 检查 |
| `npm run lint:api` | 运行后端 Maven 编译检查（不含额外 Java 静态风格规则） |

## 4. 调试与测试约定

- **VS Code 调试**：仓库已提供 [.vscode/launch.json](../.vscode/launch.json)。后端调试先运行 `npm run debug:api`，再启动 `API: Java 调试` 附加到 `127.0.0.1:5005`；前端调试先运行 `npm run dev:web`，再启动 `Web: 调试前端`。
- **按变更范围选择测试**：日常改动优先运行最小相关测试集，全量回归或集成前再运行 `npm run test`、`npm run typecheck` 与 `npm run build`。
  - 单独跑某个 Java 测试类：`mvn -f apps/api/pom.xml -Dtest=TaskStoreTest test`
  - 后端测试列表涵盖：HTTP API、安全与鉴权、模型目录、上游协议适配、任务与团队并发、工作树分支/续期/迁移（`WorktreeTest`、`WorktreeMigrationTest`）、缩略图编码（`ThumbnailEncoderTest`）、存储配置、R2 客户端、图片存储与问题日志。
- **不调用真实付费上游**：后端测试使用 H2（PostgreSQL 兼容模式）与本地模拟服务，不会调用真实 AI 供应商或真实 Cloudflare R2；相应地，容器编排、真实 PostgreSQL 迁移与 HTTPS 反代行为仍需在 Docker / 生产环境验收。
