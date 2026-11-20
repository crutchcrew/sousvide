---
title: 快速入门
description: 用 Docker Compose 启动一个实例，创建第一个管理员账户，并了解接下来该做什么。
---

没有公共实例：你需要自己运行一个。本页使用 Docker Compose。如果你想用 `docker run`、从源代码构建，或者把服务部署到互联网上，请参考文末的链接。

## 开始之前

安装带有 Compose 插件的 Docker。CPU、内存、磁盘和网络方面的需求见[系统要求](requirements.md)。在 [GitHub Releases 页面](https://github.com/crutchcrew/sousvide/releases)上选择一个版本，使用去掉开头 `v` 的标签。请锁定一个明确的版本，这样重启时就不会悄悄换成新版本；[镜像标签](../install/docker.md)中，`latest` 指向最新的稳定版，`nightly` 指向 `main` 的最新构建。

## 启动实例

1. 把该版本的 `compose.yaml` 下载到一个新目录中：

   ```sh
   mkdir sousvide && cd sousvide
   curl -fsSLO "https://raw.githubusercontent.com/crutchcrew/sousvide/v<version>/compose.yaml"
   ```

2. 在同一目录下创建 `.env` 文件：

   ```dotenv
   SOUSVIDE_VERSION=<version>
   SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
   ```

3. 启动并检查它是否健康：

   ```sh
   docker compose up -d --wait
   curl --fail http://localhost:7676/healthz
   ```

   首次启动会创建数据库并执行迁移。在你设置 `SOUSVIDE_BIND_IP` 之前，端口只绑定到 `127.0.0.1`。

4. 打开 <http://localhost:7676> 并注册。在空实例上，第一个账户会成为管理员，无需邀请，在任何注册模式下都是如此。

请在只有你能访问该服务时完成这一步。在远程主机上，请使用 [Docker 和 Compose](../install/docker.md#创建第一个管理员账户) 中介绍的 SSH 隧道。

## 下一步

- 为其他人创建邀请：请参阅[访问与账户](../configure/access.md)。
- 迁移你的数据：请参阅[订阅](../use/subscriptions.md#导入你的数据)。
- 为实例加上 HTTPS：请参阅[反向代理与 HTTPS](../install/reverse-proxy.md)，然后查看[公共实例检查清单](../configure/public-instance.md)。
- 设置[备份](../operate/backups.md)和[监控](../operate/monitoring.md)。
- 借助 [Agent 技能](../ai/skills.md)让 AI 助手完成部署。
