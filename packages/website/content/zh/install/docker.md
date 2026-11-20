---
title: Docker 和 Compose
description: 用 docker run 或 Compose 运行 sousvide，把数据保存在卷上，并创建第一个管理员账户。
---

镜像为 `ghcr.io/crutchcrew/sousvide:<version>`，支持 `linux/amd64` 和 `linux/arm64`。在 [GitHub Releases 页面](https://github.com/crutchcrew/sousvide/releases)上选择一个版本，使用去掉开头 `v` 的标签。镜像标签如下：

| 标签              | 指向                                                  |
| ----------------- | ----------------------------------------------------- |
| `0.1.0`           | 该版本本身。请锁定这种标签。                          |
| `0.1`             | 0.1 的最新补丁版本                                    |
| `latest`          | 最新的稳定版本                                        |
| `0.1.1-nightly.3` | 单个 nightly 预发布版本，由一次合并到 `main` 构建而来 |
| `nightly`         | 最新的 nightly 预发布版本：尚未发布、可能出问题的改动 |
| `sha-<commit>`    | 某个提交的 nightly 构建，用提交哈希的前七个字符标识   |

请锁定一个明确的版本，这样重启时就不会悄悄换成新版本。

镜像监听 **7676** 端口，以非 root 用户运行，并把 SQLite 数据库存放在 `/data/sousvide.db`。挂载到 `/data` 的命名卷可以在替换容器时保留数据库、自动生成的签名密钥、图片缓存和[备份](../operate/backups.md)。Docker 会按照镜像中目录的所有权初始化新的命名卷。如果你改用主机目录，请先让镜像的用户对它有写权限。

## 使用 docker run

1. 安装 Docker，并从 GitHub Releases 选择镜像版本：

   ```sh
   export SOUSVIDE_VERSION="<version>"
   docker pull "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

2. 以持久化存储、仅限本机访问的方式启动容器：

   ```sh
   docker run -d \
     --name sousvide \
     --restart unless-stopped \
     -p 127.0.0.1:7676:7676 \
     -v sousvide:/data \
     -e SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676 \
     -e SOUSVIDE_ACCESS=private \
     -e SOUSVIDE_REGISTRATION=invite \
     "ghcr.io/crutchcrew/sousvide:$SOUSVIDE_VERSION"
   ```

3. 检查启动情况：

   ```sh
   docker logs sousvide
   docker inspect --format '{{.State.Health.Status}}' sousvide
   curl --fail http://localhost:7676/healthz
   ```

   首次启动会创建数据库并执行迁移。镜像每 30 秒检查一次 `/healthz`，启动宽限期为 10 秒，超时为 5 秒，重试三次。请等到状态变为 `healthy`；如果启动失败，请查看日志。请保留镜像内置的健康检查。

4. 按照下文的[创建第一个管理员账户](#创建第一个管理员账户)继续操作。

## 使用 Compose

1. 安装 Docker Engine 和 Docker Compose 插件。为这次安装新建一个目录，把你所选版本的 `compose.yaml` 下载进去：

   ```sh
   mkdir sousvide && cd sousvide
   curl -fsSLO "https://raw.githubusercontent.com/crutchcrew/sousvide/v<version>/compose.yaml"
   ```

2. 在 `compose.yaml` 旁边创建 `.env` 文件：

   ```dotenv
   SOUSVIDE_VERSION=<version>
   SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
   SOUSVIDE_ACCESS=private
   SOUSVIDE_REGISTRATION=invite
   ```

   Compose 用这个文件填充服务设置。`private` 要求登录；`public` 允许匿名浏览和播放。注册模式可以是 `invite`、`open` 或 `closed`。第一个账户在任何模式下都能注册，并成为管理员。

3. 拉取并启动：

   ```sh
   docker compose config
   docker compose pull
   docker compose up -d --wait
   docker compose ps
   docker compose logs sousvide
   curl --fail http://localhost:7676/healthz
   ```

   该服务沿用镜像的健康检查，并为 `/data` 使用命名卷。`docker compose down` 会保留这个卷。`docker compose down --volumes` 会删除它，连同你的账户、媒体库、签名密钥和备份一起移除；只有在要彻底丢弃实例时才使用它。

4. 按照下文设置账户。

## 创建第一个管理员账户

打开 `http://localhost:7676` 并注册你的账户。在空实例上无需邀请。第一个账户会成为管理员。请在只有你能访问该服务时完成这一步。

在远程主机上，请保留回环地址绑定，从你的电脑通过 SSH 隧道连接：

```sh
ssh -N -L 7676:127.0.0.1:7676 user@your-server
```

然后在你的电脑上打开 `http://localhost:7676` 并在那里注册。

注册完成后，把 `SOUSVIDE_PUBLIC_ORIGIN` 设置为浏览器将要使用的确切 URL，包括协议和端口。表单提交会以它为准进行校验；在反向代理之后，这项设置是必需的。如果要在 Compose 下通过局域网访问，请把 `SOUSVIDE_BIND_IP` 设置为服务器的局域网 IP，然后用 `docker compose up -d` 重新创建服务。如果使用 `docker run`，请停止并删除容器，然后带上局域网绑定和 origin 重新执行 run 命令，并继续使用同一个命名卷。

在通过互联网发送凭据之前，请先启用 HTTPS。如果你添加了反向代理，请在 `SOUSVIDE_TRUST_PROXY` 中只配置它用于连接的 IP 或 CIDR，并转发 `Host`、`X-Forwarded-Proto` 和 `X-Forwarded-For`。[反向代理与 HTTPS 指南](reverse-proxy.md)包含了部署细节。
