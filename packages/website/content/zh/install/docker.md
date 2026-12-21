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

镜像以模式 `0700` 创建 `/data`，因此新的命名卷从一开始就是私有的；服务器以模式 `0600` 创建数据库及其 `-wal` 和 `-shm` 文件以及每个备份。它不会更改已存在的主机目录或卷的模式，包括为 `SOUSVIDE_BACKUP_DIR` 挂载的目录：请自行把它设为模式 `0700`。如果其他用户可以读取已有的备份目录，服务器会在日志中警告一次。手动恢复的数据库会保留所复制文件的模式，并把它传给新的 `-wal` 和 `-shm` 文件，因此请让恢复的文件保持 `0600`。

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

## 局域网通告（Bonjour）

在容器环境中设置 `SOUSVIDE_ENABLE_BONJOUR=on`，并将 `SOUSVIDE_PUBLIC_ORIGIN` 设为电视
可访问的地址，例如 `https://sousvide.home.arpa`。使用 HTTPS 时，证书必须对该名称有效，
并且受到电视信任。可通过 `SOUSVIDE_BONJOUR_NAME` 设置显示名称。Bonjour 默认关闭，仅在
使用 `bun run start` 或镜像启动时运行。参见[环境变量](../reference/environment-variables.md)。

仓库里的 `compose.yaml` 不会传递任何 Bonjour 设置，因此只在 `.env` 中写 `SOUSVIDE_ENABLE_BONJOUR=on` 不会通告任何内容。请在服务的 `environment:` 块中添加 `SOUSVIDE_ENABLE_BONJOUR: 'on'`，需要时再加 `SOUSVIDE_BONJOUR_NAME`，然后用 `docker compose up -d` 重新创建容器。

Bonjour 使用 IPv4 链路本地组播（`224.0.0.251`，UDP 5353）通告 `_sousvide._tcp`。
设备必须位于同一局域网。访客网络、Wi-Fi 客户端隔离和不同 VLAN 会阻止发现。主机有多个接口时，操作系统选择发出组播的接口。通告只包含服务器在该接口上的 IPv4 地址，因此接入多个网络（例如局域网、VPN 和 Docker 桥接网络）的主机只会通告这一个地址。如果操作系统无法确定该地址，则不发送地址记录。
如果容器内的 VPN 控制默认组播路由，请避免在该容器内运行 Bonjour。[RFC 6762](https://www.rfc-editor.org/rfc/rfc6762)

- **Docker 默认桥接网络。** 链路本地组播预计会留在 Docker 网络内。此配置未在实际局域网中测试。
- **Linux 主机网络。** 使用 `network_mode: host` 让容器接入局域网，并移除 Docker 在此模式下忽略的 `ports:`。应用直接在主机上监听。镜像设置了 `SOUSVIDE_HOST=0.0.0.0`，因此没有端口映射时应用会监听主机的所有接口：请用主机防火墙限制访问。不要把 `SOUSVIDE_HOST` 设为单个地址：镜像的健康检查请求的是 `localhost`，容器会变为 unhealthy，`docker compose up -d --wait` 会失败。如果仍要这样做，请覆盖 `healthcheck.test`，让它请求该地址，例如 `["CMD", "bun", "-e", "const r = await fetch('http://192.168.1.10:7676/healthz'); process.exit(r.ok ? 0 : 1)"]`。此覆盖未经测试，使用 TLS 时需要调整。此配置未测试。Mac 和 Windows 版 Docker Desktop 从 4.34 起可选择启用主机网络。它工作在第 4 层，无法直接访问主机接口，因此预计无法使用 Bonjour 发现实例。[Docker 主机网络](https://docs.docker.com/engine/network/drivers/host/)
- **mDNS 反射器。** 在 Linux Docker 主机上，Avahi 的 `enable-reflector=yes` 可在 Docker 桥接网络和局域网之间转发 mDNS，但这并不能让实例变得可访问：应用位于 Docker 桥接网络时，地址是在容器内查找的，因此通告的 A 记录是容器在桥接网络上的地址，局域网无法访问。反射器会转发数据包，但不会改变这个地址。请在 Linux 上使用主机网络，或在主机上使用 Avahi 静态服务文件，它会通告主机自己的地址。此配置未测试。[Avahi 守护进程配置](https://linux.die.net/man/5/avahi-daemon.conf)
- **在主机上或使用主机网络的容器中运行 Avahi。** 保持 `SOUSVIDE_ENABLE_BONJOUR=off`，并通过 `/etc/avahi/services/` 下的静态文件发布 `_sousvide._tcp`。请填入相应实例的端口和 TXT 值。此示例未测试。[Avahi 静态服务文件](https://github.com/avahi/avahi/blob/master/man/avahi.service.5.xml.in)

```xml
<service-group>
  <name>Living Room</name>
  <service>
    <type>_sousvide._tcp</type>
    <port>7676</port>
    <txt-record>origin=https://sousvide.home.arpa</txt-record>
    <txt-record>name=Living Room</txt-record>
  </service>
</service-group>
```

仅在原型阶段的隔离网络命名空间中检查过与同一主机上的 Avahi 共存。未测试 Apple TV、
macOS mDNSResponder 或实际局域网。如果启动时名称已被占用，DNS 标签会加上数字后缀，
显示名称保持原样。同时探测时不会仲裁冲突。通告后发生冲突只会发出警告。只响应从 UDP 端口 5353 发出的查询；来自其他端口的传统单播查询不会得到回复。如果服务器监听的是由操作系统选择的端口（`PORT=0`），则不会通告任何内容。

启用 Bonjour 会向局域网设备公开源地址、显示名称和服务器地址。DNS 目标使用生成的名称，
不会发送系统主机名或软件版本。局域网中的任何人都可以通告伪造实例。客户端必须像对待手动输入的地址一样对待发现的地址：在配对前调用 `GET /api/instance`。客户端发现不属于本版本。
