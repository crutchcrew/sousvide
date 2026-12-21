---
title: 从源代码安装
description: 用 Bun 构建 sousvide，以生产模式启动它，并作为 Linux systemd 服务运行。
---

请使用 **Bun 1.4.5**，即 [`package.json`](https://github.com/crutchcrew/sousvide/blob/main/package.json) 中锁定的版本。开始之前请先安装 Git 和 Bun。作为规划估算，构建时请至少预留 2 GB 内存。请以普通用户身份运行应用命令。

## 克隆并构建

```sh
git clone https://github.com/crutchcrew/sousvide.git
cd sousvide
git checkout "v<version>"
bun --version
bun install --frozen-lockfile
bun run build:app
```

在 [GitHub Releases 页面](https://github.com/crutchcrew/sousvide/releases)上选择一个版本，把 `<version>` 替换为该版本标签去掉开头 `v` 后的版本号。请在仓库根目录安装：一个 lockfile 涵盖所有 workspace 包。根目录的构建命令会构建 `packages/app` 中的 Web 应用。

## 配置并运行

切换到应用目录并创建它的环境文件：

```sh
cd packages/app
cp .env.example .env
mkdir -p .data
chmod 700 .data
chmod 600 .env
```

在 `.env` 中写入以下初始设置，并保留你需要的其他设置：

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=.data/sousvide.db
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

Bun 会从工作目录加载 `.env`。数据库和迁移的相对路径都相对于该目录解析。对于这种目录结构，请保持 `SOUSVIDE_MIGRATIONS_PATH=src/db/migrations` 不变。数据目录默认是数据库所在的目录，因此 `.data` 中存放着数据库和自动生成的签名密钥；数据库备份默认存放在 `.data/backups` 中。如果还没有任何备份，或者最新的备份已满 24 小时，备份任务会在服务器启动一分钟后首次运行，之后在服务器运行期间大约每 24 小时运行一次，带有 ±10% 的随机抖动。这些数据库备份不包含签名密钥；请保留数据库备份，同时为 `.data` 做一份完整副本，其中包含该密钥。

无论进程的 umask 是什么，服务器都会让自己创建的内容保持私有：缺失的数据目录或备份目录以模式 `0700` 创建，数据库及其 `-wal` 和 `-shm` 文件以及每个备份以模式 `0600` 创建。它不会更改已存在的目录或文件的模式，因此请把你自己管理的路径（例如放在另一块磁盘上的 `SOUSVIDE_BACKUP_DIR`）交给服务用户，并设为模式 `0700`。如果其他用户可以读取已有的备份目录，服务器会在日志中警告一次。手动恢复的数据库会保留所复制文件的模式，并把它传给新的 `-wal` 和 `-shm` 文件，因此请让恢复的文件保持 `0600`。

```sh
bun run start
```

启动时会创建数据库并执行迁移。在另一个终端中运行 `curl --fail http://localhost:7676/healthz` 进行检查，然后打开 `http://localhost:7676` 并注册。第一个账户无需邀请即成为管理员，即使注册已关闭也是如此。在远程主机上，请在对外开放服务之前，使用 [SSH 隧道示例](docker.md#创建第一个管理员账户)完成注册。

注册完成后，把 `SOUSVIDE_PUBLIC_ORIGIN` 设置为面向浏览器的 URL，然后重启。如果反向代理运行在同一台主机上，请保留回环地址绑定。[反向代理指南](reverse-proxy.md)介绍了 HTTPS 和转发头。进行管理操作时，请在 `packages/app` 中针对同一个 `.env` 和数据库运行 `bun run admin -- promote <username>`。

## Linux systemd 服务

这个示例使用专用的 `sousvide` 用户，已构建的检出目录位于 `/opt/sousvide`，Bun 位于 `/usr/local/bin/bun`，数据位于 `/var/lib/sousvide`。请运行 `command -v bun` 进行确认，并把 `ExecStart` 调整为服务用户可读取的可执行文件绝对路径。安装在你自己主目录下的 Bun，服务用户可能无法访问。

在启用服务之前，请按上文所述构建检出目录。请确保检出目录及其依赖对服务用户可读。创建用户和数据目录：

```sh
sudo useradd --system --home-dir /var/lib/sousvide --shell /usr/sbin/nologin sousvide
sudo install -d -o sousvide -g sousvide -m 0700 /var/lib/sousvide
```

创建 `/etc/sousvide.env`，所有者为 root，权限为 `0600`：

```dotenv
NODE_ENV=production
SOUSVIDE_HOST=127.0.0.1
SOUSVIDE_PORT=7676
SOUSVIDE_DATABASE_PATH=/var/lib/sousvide/sousvide.db
SOUSVIDE_MIGRATIONS_PATH=/opt/sousvide/packages/app/src/db/migrations
SOUSVIDE_DATA_DIR=/var/lib/sousvide
SOUSVIDE_BACKUP_DIR=/var/lib/sousvide/backups
SOUSVIDE_PUBLIC_ORIGIN=http://localhost:7676
SOUSVIDE_ACCESS=private
SOUSVIDE_REGISTRATION=invite
```

创建 `/etc/systemd/system/sousvide.service`：

```ini
[Unit]
Description=sousvide
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
User=sousvide
Group=sousvide
WorkingDirectory=/opt/sousvide/packages/app
EnvironmentFile=/etc/sousvide.env
ExecStart=/usr/local/bin/bun run start
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

启动服务并查看其日志：

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now sousvide
sudo systemctl status sousvide
sudo journalctl -u sousvide -n 100 --no-pager
curl --fail http://localhost:7676/healthz
```

请按上文所述，在仅限本机访问时注册第一个管理员。如果你已经通过手动方式完成了注册，请在启动 systemd 之前停止那个进程，并把其 `.data` 目录中的内容（数据库及其 `-wal` 和 `-shm` 文件，以及 `auth-secret` 签名密钥）直接移动到 `/var/lib/sousvide` 中，而不是移动 `.data` 目录本身。然后把所有权改为 `sousvide`。不要让两个服务器同时使用同一个数据库。配置外部访问时，请在 `/etc/sousvide.env` 中设置最终的 `SOUSVIDE_PUBLIC_ORIGIN`，然后运行 `sudo systemctl restart sousvide`。
