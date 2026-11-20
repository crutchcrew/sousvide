---
title: 管理 CLI
description: 用于创建邀请、提升用户和重置密码的命令，适用于源代码安装和 Docker 镜像。
---

管理 CLI 用于在命令行中管理实例。它有三个命令。它直接操作位于 `SOUSVIDE_DATABASE_PATH` 的数据库，不会调用 Web 服务器。

## 运行 CLI

Docker 镜像中包含 `sousvide-admin`。对于仓库自带的 Compose 服务：

```sh
docker compose exec sousvide sousvide-admin <command>
```

对于用 `docker run` 启动、名为 `sousvide` 的容器：

```sh
docker exec sousvide sousvide-admin <command>
```

从源代码安装时，请在 `packages/app` 中使用与服务器相同的环境和数据库路径运行它：

```sh
bun run admin -- <command>
```

容器内的命令会继承容器的环境和持久卷。请以服务用户身份运行 CLI，这样生成的文件才能保持正确的所有权。错误的 `SOUSVIDE_DATABASE_PATH` 可能会创建一个单独的空数据库。从源代码运行时，为了重置密码，还必须使用与服务器相同的 `SOUSVIDE_DATA_DIR` 和 `SOUSVIDE_AUTH_SECRETS`。

不带命令或使用未知命令时，CLI 会打印用法并以状态码 1 退出。当用户不存在或没有提供用户名时，它也会以状态码 1 退出。

## create-invite

```sh
sousvide-admin create-invite
sousvide-admin create-invite --link
```

打印一个一次性的六字母邀请码，有效期为 72 小时。邀请码只显示一次；数据库中只保存它的带密钥哈希。同一时间最多可以有 20 个有效邀请；当未使用且未过期的邀请达到这个数量时，命令会失败。请私下把邀请码交给要注册的人，由对方在注册页面上输入。`--link` 会改为打印带有邀请码的注册链接（例如 `https://sousvide.example/signup?invitation=ABCDEF`）；它需要设置 `SOUSVIDE_PUBLIC_ORIGIN`。如果邀请码过期或已被使用，请创建一个新的。当 `SOUSVIDE_REGISTRATION` 为默认值 `invite` 时，邀请才有意义。

该命令需要实例的认证密钥，即 `SOUSVIDE_AUTH_SECRETS` 或 `SOUSVIDE_DATA_DIR` 中的 `auth-secret` 文件，因为哈希是用它作为密钥计算的。如果没有密钥，它会以状态码 1 退出，而不是创建一个服务器并不知道的密钥。请参阅[访问与账户](../configure/access.md#邀请码与管理命令行工具)。

## promote

```sh
sousvide-admin promote <username>
```

把一个现有用户提升为管理员。正在运行的服务器会在五分钟内察觉到这一变化。

## reset-password

```sh
sousvide-admin reset-password <username>
```

设置一个随机的临时密码并将其打印出来，同时撤销该用户的所有会话和 API 令牌（已连接的应用）。请私下发送这个密码，并让用户登录后修改它。正在运行的服务器在最多十分钟内仍会接受它已签发的访问令牌，因此已登录的浏览器会在该令牌过期时退出登录；它还会完成用户在过去十分钟内批准的电视登录，并在最多五分钟内接受缓存的 API 令牌或密码。重启服务器可以立即终止这些。没有通过电子邮件找回的步骤。

## 用户名

传给 `promote` 和 `reset-password` 的用户名会被去除首尾空白并转换为小写。

## 相关内容

- [访问与账户](../configure/access.md)：注册模式和第一个管理员。
- [环境变量](environment-variables.md)：`SOUSVIDE_DATABASE_PATH`、`SOUSVIDE_DATA_DIR` 和 `SOUSVIDE_AUTH_SECRETS`。
