# LAYU Art Workspace 文档索引

本目录维护与当前代码一致的系统文档，供开发者、运维人员及协作 Agent 查阅。所有文档以仓库当前代码为准，不保留过时的历史计划、一次性交接单或阶段性草稿。

## 文档导航

| 文档 | 适用对象 | 核心内容（单一事实源） |
| --- | --- | --- |
| [快速开始](../README.md) | 首次上手用户 | 产品简介、Docker Compose 一键部署、首次配置出图与基础开发命令 |
| [系统架构与数据模型](ARCHITECTURE.md) | 开发者 / 架构与集成 | 技术栈、整体链路、前后端模块划分、路由结构、数据库表结构与后台调度任务 |
| [HTTP API 契约](API.md) | 前后端开发与联调 | `/api` 认证与 CSRF 规则、错误格式、全量接口路径、请求/响应字段与状态码语义 |
| [功能与运行边界](REFERENCE.md) | 产品、研发与排查 | 工作台与渠道语义、账号权限与隐私边界、额度与排队机制、持久化恢复与数值上限 |
| [本地开发与测试](DEVELOPMENT.md) | 开发者 | 环境依赖、Monorepo 脚本、前后端启动、VS Code 调试、Design Lab 与自动化测试 |
| [生产部署与运维](DEPLOYMENT.md) | 运维 / 自托管部署 | Docker Compose、HTTPS 反向代理、管理员 CLI、R2 私有桶运维、备份恢复与容量调优 |

## 相关开发参考

- [Design Lab 说明](../design-lab/README.md) — 独立原型开发入口（`/design-lab.html`）、交互验收与设计状态记录。
- [环境变量模板](../.env.example) / [后端环境示例](../apps/api/.env.example) / [前端环境示例](../apps/web/.env.example) — 容器与本地运行变量说明。
