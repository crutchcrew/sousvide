---
title: 升级
description: 先备份，再更新镜像或检出目录，升级失败时进行回滚。
---

## 升级之前

先在 [GitHub Releases 页面](https://github.com/crutchcrew/sousvide/releases)上阅读目标版本的发布说明，并对数据、密钥和配置做一次一致的备份。记下你当前运行的版本（见下文）。在 v1 之前，某个版本可能会以需要全新数据库并重新导入 Takeout 的方式修改 schema；不要假定每个版本都支持原地升级。

### 查看正在运行的版本

- `GET /healthz` 会返回 `ok v<version>`。
- 页面页脚中的源代码链接显示为“Release v<version> and source code”。已登录用户可以在侧边栏底部找到它。
- 要查看镜像标签，请运行 `docker compose images sousvide` 或 `docker inspect --format '{{.Config.Image}}' sousvide`。

## 升级

对于 Compose，请把根目录 `.env` 中的 `SOUSVIDE_VERSION` 更新为所选版本去掉 `v` 后的标签，然后运行：

```sh
docker compose pull sousvide
docker compose up -d sousvide
docker compose logs --tail 100 sousvide
```

迁移会在启动时执行。使用 `docker run` 时，请拉取 `ghcr.io/crutchcrew/sousvide:<version>`，停止并删除旧容器，然后按照 [Docker 指南](../install/docker.md)使用相同的卷和环境重新创建容器。不要删除数据卷。从源代码安装时，请检出该版本，用锁定的 Bun 版本安装依赖，重新构建，然后按照[源代码指南](../install/source.md)重启。

## 验证

1. 等待容器报告 `healthy`：使用 Compose 时运行 `docker compose ps sousvide`，使用 `docker run` 时运行 `docker inspect --format '{{.State.Health.Status}}' sousvide`。
2. 确认 `curl --fail http://localhost:7676/healthz` 显示新版本，并且 `curl --fail http://localhost:7676/readyz` 返回 200。
3. 查看启动日志中是否有错误，然后登录并打开你的订阅和历史记录。

## 回滚

如果升级在修改数据库之后失败，请恢复升级前的备份（见[恢复](backups.md#恢复)），并在启动之前把 `SOUSVIDE_VERSION` 改回之前的标签。在已迁移的数据库上运行旧镜像并不是可靠的回滚方式。
