---
title: 备份与恢复
description: 自动备份任务如何工作，如何手动制作一致的副本，以及如何从副本恢复。
---

## 备份

SQLite 以 WAL 模式运行。不要只复制正在运行的 `sousvide.db`：最近提交的数据可能仍在 `sousvide.db-wal` 中。请使用 SQLite 的备份机制，或者在复制数据目录之前停止所有写入数据库的进程。离线复制期间不要运行管理 CLI。

如果还没有任何备份，或者最新的备份已满 24 小时（且距启动至少一分钟），备份任务会在服务器启动一分钟后首次运行。之后它大约每 24 小时运行一次，带有 ±10% 的随机抖动。它使用 `VACUUM INTO` 制作一致的数据库副本，检查其完整性，并保留最近七份每日副本以及四份周日副本（这两组可能重叠）。副本写入 `SOUSVIDE_BACKUP_DIR`，默认是数据库旁边的 `backups` 目录。请检查日志中的备份失败信息，并在另一块磁盘或另一台主机上保留副本；放在同一个卷里的备份无法防止该卷丢失。这些数据库副本不包含签名密钥或配置。请同时备份数据库和完整的数据目录；当密钥在数据目录中生成时，其中包含 `SOUSVIDE_DATA_DIR/auth-secret`。

对于正在运行的源代码实例，请在主机上安装 `sqlite3` 命令并使用 `.backup`。在 `packages/app` 中运行，并把 `db` 设为你的 `SOUSVIDE_DATABASE_PATH`（[源代码指南](../install/source.md)中是 `.data/sousvide.db`）；如果想换一个备份路径，也请相应替换。加上 `mode=rw` 后，如果该文件不存在，`sqlite3` 会报错退出，而不是创建一个空数据库：

```sh
db=.data/sousvide.db
mkdir -p /srv/backups/sousvide
sqlite3 "file:$db?mode=rw" ".backup '/srv/backups/sousvide/sousvide.db'"
sqlite3 'file:/srv/backups/sousvide/sousvide.db?mode=rw' 'PRAGMA integrity_check; SELECT count(*) FROM users;'
```

检查应该先输出 `ok`，再输出账户数量。如果出现 `no such table: users` 之类的错误，说明副本是空的或来自错误的文件：请检查 `db` 并重新备份。如果 `SOUSVIDE_DATA_DIR/auth-secret` 是自动生成的，也请一并复制，并安全保存你的环境文件、已配置的 `SOUSVIDE_AUTH_SECRETS`、Compose 配置以及所有 TLS 文件。Docker 镜像不包含 `sqlite3` CLI。离线复制容器数据不需要额外工具：

```sh
backup_dir="./sousvide-backup-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$backup_dir"
docker compose stop sousvide
docker cp "$(docker compose ps --all --quiet sousvide):/data" "$backup_dir/data"
docker compose start sousvide
```

对于不使用 Compose、名为 `sousvide` 的容器，请使用 `docker stop sousvide`、`docker cp sousvide:/data "$backup_dir/data"` 和 `docker start sousvide`。请保留整个复制出来的目录，包括所有 WAL 和 SHM 文件。如果你的 `SOUSVIDE_DATA_DIR` 或 `SOUSVIDE_BACKUP_DIR` 位于 `/data` 之外，请单独备份。

## 恢复

1. 停止服务器和所有 CLI 进程。在替换任何内容之前，先保存一份当前数据的副本。
2. 使用创建该备份时的应用版本。对于 SQLite `.backup` 或自动生成的数据库副本，请替换 `SOUSVIDE_DATABASE_PATH`，并在启动之前删除旧目标位置的 `-wal` 和 `-shm` 文件。这些过时的文件属于被替换掉的数据库。对于离线目录副本，请替换整个目录，让相互匹配的数据库、WAL 和 SHM 文件保持在一起。
3. 恢复自动生成的 `auth-secret` 或已配置的 `SOUSVIDE_AUTH_SECRETS`，以及环境设置。把文件放回配置的路径。确保服务用户可以读写数据目录；Docker 以非 root 的 `sousvide` 用户运行，因此请保留其所有权和私钥权限。
4. 启动服务。检查 `/healthz`、`/readyz`、日志、登录、订阅和观看历史。

对于已停止的 Docker 容器，可以用 `docker cp` 把恢复的文件复制到 `/data` 中；它不会删除目标位置的旧文件，因此请先保存旧内容，再将其清空或移走。不要把备份的数据库与上一次安装留下的 WAL 文件混用。请定期在隔离的实例上测试恢复，确保备份确实可用。
