# 生产部署与运维指南

本文档覆盖 Docker Compose 生产部署、宿主机 HTTPS 反向代理、管理员离线 CLI、私有 Cloudflare R2 存储运维及数据备份恢复。

## 1. Docker Compose 部署

### 1.1 前置要求与端口拓扑

- 需要 **Docker Engine** 与 **Docker Compose v2**。
- [compose.yaml](../compose.yaml) 启动三个服务：
  - `db`：PostgreSQL 17，仅映射 `127.0.0.1:${POSTGRES_PORT:-5432}:5432`，数据持久化在卷 `postgres_data`。
  - `api`：Java 21 Spring Boot 后端，不暴露宿主机端口，数据持久化在卷 `studio_data`（容器内 `/app/data`），优雅停机宽限期 `stop_grace_period: 11m`。
  - `web`：Caddy 2 静态资源与同源 `/api/*` 反代（见 [deploy/Caddyfile](../deploy/Caddyfile)），仅监听容器内 HTTP 80，映射宿主机 `127.0.0.1:${WEB_PORT:-8080}:80`。
- 若宿主机反代（如 Nginx）运行在另一台机器或另一独立容器，不可直接使用 `127.0.0.1`，需改用受限内网入口或共享容器网络。

### 1.2 环境变量配置（`.env`）

复制模板 [.env.example](../.env.example) 为仓库根目录 `.env`：

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `DATABASE_PASSWORD` | 是 | — | PostgreSQL 高强度密码 |
| `BOOTSTRAP_ADMIN_USERNAME` | 首次 | — | 初始管理员用户名（`3–64` 位 `[A-Za-z0-9_.-]`），无内置默认账号 |
| `BOOTSTRAP_ADMIN_PASSWORD` | 首次 | — | 初始管理员密码（`12–1024` 字符） |
| `COOKIE_SECURE` | 建议 | `true` | 公网 HTTPS 访问必须为 `true`；仅本机 `http://localhost:8080` 试用时设为 `false` |
| `WEB_PORT` | 否 | `8080` | 宿主机回环 HTTP 监听端口 |
| `POSTGRES_PORT` | 否 | `5432` | 宿主机回环数据库端口 |
| `ENCRYPTION_KEY` | 否 | 空 | 32 字节 Base64 主密钥；留空时自动在 `studio_data/master.key` 生成持久化密钥 |
| `PROVIDER_TIMEOUT_SECONDS` | 否 | `600` | 上游生图总超时（`1–600` 秒） |
| `STUDIO_CWEBP_PATH` | 否 | `cwebp` | WebP 缩略图编码器路径；API 生产镜像已内置 `libwebp-tools`（`/usr/bin/cwebp`） |
| `JAVA_TOOL_OPTIONS` | 否 | `-XX:MaxRAMPercentage=70.0 -XX:+ExitOnOutOfMemoryError` | JVM 内存与 OOM 策略 |

### 1.3 启动与首次初始化

```sh
docker compose up -d --build
docker compose logs --tail=100 api
```

1. 确认初始化管理员可正常登录后，立即清空 `.env` 中的 `BOOTSTRAP_ADMIN_USERNAME` 与 `BOOTSTRAP_ADMIN_PASSWORD`，执行 `docker compose up -d api` 重建 API 容器，避免明文初始密码长期驻留环境变量。
2. 在 `/admin` 中完成站点初始化：添加共享渠道 → 拉取或手填并勾选启用模型 → 配置「默认日任务额度」（未配置时共享生图默认关闭）→ 按需签发邀请码。

---

## 2. HTTPS 反向代理（Nginx / 宝塔）

容器内 Caddy 仅提供内部 HTTP 80，公网域名与 SSL 证书由宿主机 Nginx 终止：

1. 创建域名站点、配置 SSL 证书并开启强制 HTTPS，保持 `.env` 中 `COOKIE_SECURE=true`。
2. 整站反代至 `http://127.0.0.1:8080`（无需单独拆出 `/api` 指向 Java 端口），关闭代理缓存，避免缓存会话 Cookie 或私有作品。
3. 在 HTTPS `server` 块内提高上传上限（覆盖应用 `44 MiB` JSON 任务体）与读取超时（覆盖上游模型目录多页刷新）；将以下 `location /` 替换或合并到既有代理块，勿重复添加：

```nginx
# 放在 HTTPS server 块内、location 块外
client_max_body_size 50m;

location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_connect_timeout 10s;
    proxy_send_timeout 200s;
    proxy_read_timeout 200s;
    proxy_cache off;
}
```

### 部署后验收

1. 本机健康检查：`curl -I http://127.0.0.1:8080/` 与 `curl http://127.0.0.1:8080/api/health`（应返回 `{"ok":true}`）。
2. 通过公网 HTTPS 域名完成：管理员登录、刷新 `/gallery` 与 `/admin` 验证 SPA 回退、上传参考图并生成图片、下载原图。
3. 若登录成功但刷新立即掉线，优先核对公网是否走 HTTPS 以及 `COOKIE_SECURE=true`。

---

## 3. 管理员离线维护 CLI

管理员账号创建与密码恢复通过离线 CLI（`AdminCli`）直接操作数据库，**不启动 Web/任务线程，也不争用数据目录写锁**。执行前请确保主服务已启动过并完成 Flyway 迁移。密码仅通过 `ADMIN_PASSWORD` 环境变量传入，禁止写在命令行参数中。

**Linux / macOS（Bash）：**

```sh
read -rs -p 'New administrator password: ' ADMIN_PASSWORD; echo
export ADMIN_PASSWORD
docker compose exec -e ADMIN_PASSWORD api java -jar /app/studio-api.jar --admin-command=create-admin --admin-username=your-admin
unset ADMIN_PASSWORD
```

**Windows PowerShell：**

```powershell
$env:ADMIN_PASSWORD = Read-Host -MaskInput "New administrator password"
docker compose exec -e ADMIN_PASSWORD api java -jar /app/studio-api.jar --admin-command=create-admin --admin-username=your-admin
Remove-Item Env:ADMIN_PASSWORD
```

- 重置已有管理员密码并撤销其会话：将命令参数改为 `--admin-command=reset-admin`。
- CLI 不会将同名普通用户提升为管理员；普通用户密码重置请在网页管理台 `/admin` 完成。

---

## 4. 图片存储与私有 Cloudflare R2 运维

- **本地存储**：默认保存在 `<DATA_DIR>/images`（Compose 中为 `/app/data/images`），永久保留。即使启用了 R2，**仍必须保留可写的本地卷空间**，用于回退写入与完成收据恢复。
- **接入私有 R2 桶**：
  1. 在 Cloudflare 提前创建好私有 R2 桶（**不要开启公开访问或公开自定义域名**），创建仅限该桶对象读/写/删权限的 S3 凭据。
  2. 在 `/admin` →「存储管理」中登记桶信息与凭据，应用原图与 `.thumb.webp` 缩略图统一写入 `layu/images/` 前缀（与原图同桶存储、同步清理）。新建配置不会自动启用，需显式保存存储策略切换为写入目标。
  3. 如需在后台对比 Cloudflare 官方整桶统计，另行配置仅具备 `Account → Account Analytics → Read` 权限的 API Token；不配置不影响图片存取。后台「本应用用量」中的 `totalBytes` 计入原图与缩略图，`imageCount` 按原图作品张数计数。
- **保留期与清理注意**：
  - 保留天数（`1–3650` 天）作用于之后保存的新图及活跃工作树续期；切换桶不迁移旧图，调短保留期绝不会缩短已有工作树的到期承诺；当用户基于某工作树成功派生新任务时，该树（及附加引用树）按「只延不缩」规则刷新到期时间，在途子任务期间通过保护记录暂缓自动清理。
  - **不要在 Cloudflare 侧设置短于应用保留期的桶生命周期规则，也不要启用禁止到期删除的对象锁（Object Lock）**。
  - **不要提前删除旧桶或吊销旧桶密钥**：只要旧桶仍有有效图片、在途写入或待删/待复查对象，应用会拒绝移除桶配置（`409`）。对写入结果不确定的 R2 对象，清理队列会在首次删除后保留约一天再做二次核查。

---

## 5. 持久化、备份与容量规划

### 5.1 必须备份的资产

| 资产 | 包含内容 | 备份要点 |
| --- | --- | --- |
| `postgres_data` 卷 | 账号、会话、渠道、模型目录、模板、偏好、任务、额度、图库索引、R2 桶配置（密文）、待删队列、问题日志 | 与图片卷做一致性备份 |
| `studio_data` 卷 | 本地与回退图片、完成收据、自动生成的 `master.key` | 若使用默认自动密钥，丢失 `master.key` 将导致无法解密数据库密钥且后端拒绝启动 |
| 外部 `ENCRYPTION_KEY` | 若通过环境变量显式指定主密钥 | 须独立于数据库安全保管 |
| 私有 R2 桶对象 | 历史仍被引用的云端图片 | 仅恢复数据库与本地卷无法找回 R2 对象，须独立保护 |
| 宿主机 Nginx 配置与证书 | 域名反代与 SSL 证书 | 按宿主机/宝塔机制单独备份 |

### 5.2 一致性备份与运行约束

1. 备份前建议先停止新提交，等待执行中任务收尾，再停止 `api` 容器（`docker compose stop api`）执行数据库导出与卷备份。
2. 普通 `docker compose down` 不会清理数据卷；**切勿对含生产数据的环境执行 `docker compose down -v`**。
3. **单实例约束**：仅支持单个 API 实例运行，禁止水平扩容 `api` 副本（受数据目录写锁与单写者恢复模型约束）。
4. **内存与并发调优**：单任务最多输出 10 张、每张最高 25 MiB；解析大体积 Base64/JSON 响应时 JVM 堆内会短时存在多份副本。建议从低并发起步，结合宿主机内存调整 `JAVA_TOOL_OPTIONS` 与管理台「全站/单人并发」设置。
