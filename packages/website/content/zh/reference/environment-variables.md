---
title: 环境变量
description: 服务器读取的每一个变量，包括默认值以及何时需要修改。
---

在服务器进程上设置环境变量，然后重启它。源码安装可以使用 `packages/app/.env`；容器则需要在 Compose 服务的
`environment` 或 Docker 的 `--env` 选项中提供变量。根目录下 Compose 的 `.env` 为
[compose.yaml](https://github.com/crutchcrew/sousvide/blob/main/compose.yaml) 提供变量替换；在那里添加变量并不会把它传入容器，除非服务引用了它。

下面的表格涵盖了
[`config.ts`](https://github.com/crutchcrew/sousvide/blob/main/packages/app/src/server/config.ts) 读取的每一个变量。除非注明了镜像中的覆盖值，默认值均针对源码安装。空值视为未设置。无效配置会在生产环境中阻止启动；在非生产环境中则会记录一条警告，并对无效变量回退到默认值。除非是绝对路径，否则路径都相对于进程的工作目录。

## 存储与运行时

| 变量                         | 默认值                                                           | 用途及何时修改                                                                                                                                                                                                                                                     |
| ---------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SOUSVIDE_DATABASE_PATH`     | `sousvide.db`；镜像：`/data/sousvide.db`                         | SQLite 文件。修改它以把数据库放到持久存储上。请让其 WAL 和 SHM 文件与它放在一起。                                                                                                                                                                                  |
| `SOUSVIDE_MIGRATIONS_PATH`   | `src/db/migrations`；镜像：`/app/packages/app/src/db/migrations` | 迁移目录。仅在移动了内置迁移文件时才需修改。                                                                                                                                                                                                                       |
| `SOUSVIDE_DATA_DIR`          | 包含 `SOUSVIDE_DATABASE_PATH` 的目录（默认为 `.`）               | 应用数据，包括自动生成的 `auth-secret`。修改它以迁移这些数据的位置；请先创建一个可写目录。                                                                                                                                                                         |
| `SOUSVIDE_BACKUP_DIR`        | `<database directory>/backups`                                   | 服务器运行期间，大约每 24 小时（±10% 随机抖动）复制一次数据库；如果还没有备份，或最新的备份已满 24 小时，第一次备份会在启动一分钟后进行。备份不包含签名密钥；请单独备份 `SOUSVIDE_DATA_DIR`。如需把备份放在单独的存储上可修改它；与 `SOUSVIDE_DATA_DIR` 相互独立。 |
| `SOUSVIDE_IMAGE_CACHE_DIR`   | `<SOUSVIDE_DATA_DIR>/image-cache`                                | 转换后的缩略图在磁盘上的缓存位置，这样每张缩略图只需获取和重新编码一次。缓存在重启后仍然保留，可以安全删除。修改它以把缓存放到单独的存储上；请先创建一个可写目录。                                                                                                 |
| `SOUSVIDE_IMAGE_CACHE_BYTES` | `536870912`（512 MiB）                                           | 该缓存的大小上限，以字节为单位，为正整数。最久未使用的缩略图会最先被移除。媒体库较大时可调高，磁盘较小时可调低。                                                                                                                                                   |
| `SOUSVIDE_HOST`              | 未设置；镜像：`0.0.0.0`                                          | 监听地址。镜像监听所有网络接口；从源码运行时，除非设置了此项，服务器只监听 `localhost`。                                                                                                                                                                           |
| `SOUSVIDE_PORT`              | 配置中未设置；服务器和镜像：`7676`                               | 监听端口，1–65535 之间的整数。如需使用其他本地端口可修改；同时请更新端口映射和健康检查。                                                                                                                                                                           |
| `NODE_ENV`                   | 未设置；镜像：`production`                                       | `production` 会让无效配置成为致命错误。以源码方式在生产环境运行时请设置它；它也控制指标的访问权限。                                                                                                                                                                |

镜像绑定在 `0.0.0.0` 上；对于只应接受本地连接的源码服务器，请设置 `SOUSVIDE_HOST=127.0.0.1`。

## 访问与认证

| 变量                            | 默认值    | 用途及何时修改                                                                                                                                                                                                         |
| ------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_ACCESS`               | `private` | `private` 要求登录；`public` 允许匿名浏览和播放。仅在你打算为匿名用户提供服务时才修改。                                                                                                                                |
| `SOUSVIDE_REGISTRATION`         | `invite`  | `open`、`invite` 或 `closed`。决定在第一个管理员之后谁可以创建账户。                                                                                                                                                   |
| `SOUSVIDE_ENABLE_INVIDIOUS_API` | `off`     | 需手动启用（`on`/`off`）：为 Yattee、FreeTube 和 Materialious 提供 Invidious 兼容的 `/api/v1/*` API。关闭时返回 JSON 404。带签名的媒体路由无论开关与否都可用。请参阅 [Invidious 兼容 API](#invidious-兼容-api)。       |
| `SOUSVIDE_PUBLIC_DOCS`          | `false`   | `true` 会向所有人提供 `/docs`、`/llms.txt` 和 `/llms-full.txt`，包括私有实例上未登录的访客。否则只有管理员可以阅读。                                                                                                   |
| `SOUSVIDE_AUTH_SECRETS`         | 空列表    | 以逗号分隔的签名密钥，每个至少 32 个字符。未设置时会生成并持久保存 `SOUSVIDE_DATA_DIR/auth-secret`。需要托管密钥或轮换密钥时设置：第一个用于签名，所有密钥都用于验证。如果希望现有令牌继续有效，轮换时请保留现有密钥。 |

首个账户的设置、邀请码和恢复命令请参阅[访问与账户](../configure/access.md)，谁可以阅读文档请参阅[端点](endpoints.md#docs)。请妥善保管签名密钥；数据库备份不包含 `SOUSVIDE_DATA_DIR/auth-secret`，因此请同时备份数据库和整个数据目录。

## 公开 URL、代理与 HTTPS

| 变量                               | 默认值     | 用途及何时修改                                                                                                                                                                                                                                                       |
| ---------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_PUBLIC_ORIGIN`           | 未设置     | 浏览器所访问的确切 URL，包括协议和非默认端口。在反向代理之后是必需的，因为表单提交会以它为准进行校验。它也是 `/llms.txt`、`/llms-full.txt` 以及 `/docs` 下 Markdown 页面中绝对链接所用的源，因此只要实例通过其他名称访问，就应设置它。请使用不带路径和结尾斜杠的源。 |
| `SOUSVIDE_TRUST_PROXY`             | 空列表     | 以逗号分隔的代理 IP 或 CIDR，IPv4 或 IPv6 均可。只有列表中的连接对端才能为限制机制提供受信任的 `X-Forwarded-For` 地址。请设置为你的代理地址；避免信任无关的客户端。                                                                                                  |
| `SOUSVIDE_TLS_CERT_PATH`           | 未设置     | 内置 HTTPS 使用的 PEM 证书链。仅在由应用终止 TLS 时与 `SOUSVIDE_TLS_KEY_PATH` 一起设置。启动时两个文件都必须可读；续期后请重启。                                                                                                                                     |
| `SOUSVIDE_TLS_KEY_PATH`            | 未设置     | 内置 HTTPS 使用的 PEM 私钥。与 `SOUSVIDE_TLS_CERT_PATH` 一起设置。                                                                                                                                                                                                   |
| `SOUSVIDE_HTTP_REDIRECT_PORT`      | 未设置     | 可选的明文 HTTP 监听器，返回指向 `SOUSVIDE_PUBLIC_ORIGIN` 的 308 重定向。需要启用内置 TLS、使用 `https:` 公开源，且端口与 `SOUSVIDE_PORT` 不同；范围 1–65535。                                                                                                       |
| `SOUSVIDE_HSTS`                    | `on`       | 在 HTTPS 下（内置 TLS 或 HTTPS 公开源）发送 Strict-Transport-Security。如果你的代理已经发送该响应头，请设置为 `off`。                                                                                                                                                |
| `SOUSVIDE_HSTS_MAX_AGE`            | `31536000` | HSTS 有效期，以秒为单位，默认为一年；不能为负数。修改它以调整浏览器强制使用 HTTPS 的时长。                                                                                                                                                                           |
| `SOUSVIDE_HSTS_INCLUDE_SUBDOMAINS` | `false`    | 仅当每个子域名都使用 HTTPS 时，才设置为 `true` 以添加 `includeSubDomains`。                                                                                                                                                                                          |

完整的部署示例请参阅[反向代理与 HTTPS](../install/reverse-proxy.md)。

## 局域网通告（Bonjour）

| 变量                      | 默认值     | 用途与何时更改                                                                                                                                     |
| ------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_ENABLE_BONJOUR` | `off`      | 通过 IPv4 mDNS 通告实例。只有在 `SOUSVIDE_PUBLIC_ORIGIN` 为局域网可访问的 HTTP(S) 地址时才设为 `on`。规范化后的 TXT 条目 `origin=` 最多 255 字节。 |
| `SOUSVIDE_BONJOUR_NAME`   | `sousvide` | 向局域网通告的名称，长度为 1–63 个 UTF-8 字节。即使关闭 Bonjour，也不接受英文句点和控制字符。                                                      |

## 限制与监控

| 变量                            | 默认值                  | 用途及何时修改                                                                                                                                                                                             |
| ------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_PROXY_DAILY_BYTES`    | `53687091200`（50 GiB） | 正整数：每个用户（未登录时按 IP）每个 UTC 日可中转的视频字节数。请根据你的带宽预算修改。计数器在重启后重置。                                                                                               |
| `SOUSVIDE_PASSWORD_CONCURRENCY` | `2`                     | 正整数：同时运行的密码哈希和校验数量（登录、注册、修改密码）。每个大约占用 64 MiB，因此登录高峰不会耗尽内存；多出的尝试会排队等待，等待数超过 32 时返回 503 并附带 `Retry-After`。内存充裕的主机可以调高。 |
| `SOUSVIDE_METRICS_TOKEN`        | 未设置                  | 至少 32 个字符。启用通过 Bearer 令牌访问 `/metrics` 和详细的 `/readyz` 检查。生产环境的指标需要它；未设置时，生产环境返回 404，非生产环境仅允许回环地址访问。                                              |
| `SOUSVIDE_CANARY_WEBHOOK_URL`   | 未设置                  | 可选 URL。当某项金丝雀检查的状态发生变化时，每小时运行的金丝雀会向它 POST 一份 JSON 报告（`check`、`reason`、`at`、`sample`）。                                                                            |

请参阅[速率与大小限制](../operate/limits.md)、[监控](../operate/monitoring.md)、[备份](../operate/backups.md)和[升级](../operate/upgrades.md)。

## YouTube 出站代理

| 变量                                | 默认值 | 用途及何时修改                                                                                                                                                                                                                                                     |
| ----------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SOUSVIDE_YOUTUBE_PROXY`            | 未设置 | 支持 CONNECT 的 HTTP 代理的 `http://` 绝对 URL，不含凭据，例如 `http://proxy:3128`。所有发往 Google 和 YouTube 主机的请求都经由它发出。SponsorBlock、Return YouTube Dislike 和 AiSList 下载仍然直连。未设置时直接连接。                                            |
| `SOUSVIDE_YOUTUBE_PROXY_ROTATE_URL` | 未设置 | `http://` 或 `https://` 绝对 URL，不含凭据。当 YouTube 显示机器人检查，或在 15 分钟内没有人打开或播放视频时拒绝搜索，sousvide 会向它发送 POST 以获取新地址。需要 `SOUSVIDE_YOUTUBE_PROXY`。两次之间至少间隔 60 秒，30 分钟内最多三次。仅在代理能够更换地址时设置。 |

大多数安装两者都不需要。其中任何一个有误都会让 sousvide 在启动时停止，在非生产环境中也是如此：它不会退回到直接连接。关于代理需要做到什么以及轮换的作用，请参阅[在云地址上运行](../troubleshooting/connectivity.md#在云地址上运行)。

## SponsorBlock

| 变量                        | 默认值                     | 用途及何时修改                                                                                                                                                     |
| --------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SOUSVIDE_SPONSORBLOCK_URL` | `https://sponsor.ajay.app` | 提供片段数据的 SponsorBlock 服务器的基础 URL。可以指向你自己的镜像，或设置为空值以关闭该功能：此时实例不会发出任何请求，播放器设置中的 SponsorBlock 部分也会消失。 |

片段由服务器查询；浏览器从不直接连接 SponsorBlock。离开服务器的只有视频 ID 的 SHA-256 的前四个十六进制字符，不含任何用户数据，也不会回传任何内容。SponsorBlock 的数据采用
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) 许可，播放器设置中注明了这一出处。

## YouTube 点踩数

| 变量                                     | 默认值                                          | 用途及何时修改                                                                                                                                                                           |
| ---------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOUSVIDE_YOUTUBE_DISLIKES_ENABLED`      | `true`                                          | `true` 或 `false`。设置为 `false` 可关闭点踩数：此时实例永远不会连接点踩数据源，账户设置中的 Show dislikes 设置也会消失。                                                                |
| `SOUSVIDE_YOUTUBE_DISLIKES_URL_OVERRIDE` | 未设置（`https://returnyoutubedislikeapi.com`） | 以 Return YouTube Dislike 格式响应 `/votes?videoId=` 的服务器的基础 URL，例如你自己运行的缓存代理。未设置时使用 Return YouTube Dislike API。须为不带查询参数和片段标识的 `http(s)` URL。 |

点踩数由服务器查询；浏览器从不直接连接点踩数据源。离开服务器的只有视频 ID，不含任何用户数据。这些数字是来自
[Return YouTube Dislike](https://returnyoutubedislike.com) 的估算值；即使没有它们，点踩按钮仍然可以作为评分使用。

## AiSList 过滤器

| 变量                      | 默认值                                                                                         | 用途及何时修改                                                                                                                                                     |
| ------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SOUSVIDE_ENABLE_AISLIST` | `on`                                                                                           | `on` 或 `off`。关闭时，实例既不会下载该列表，也不会过滤推荐内容。开启时，每个用户都可以在 Settings → Recommendations 中为自己关闭该过滤器。                        |
| `SOUSVIDE_AISLIST_URL`    | `https://raw.githubusercontent.com/crutchcrew/sousvide/main/packages/aislist/data/aislist.csv` | 频道列表的 URL，是一个表头为 `handle,channelId` 的 CSV。把它指向你自己的副本，即可自行维护列表。如果实例还没有列表时下载失败，它会使用随版本附带的副本进行初始化。 |

[AiSList](https://github.com/Override92/AiSList) 是一份由社区维护的列表，收录了已确认发布 AI 生成内容的 YouTube 频道。该过滤器只会把这些频道排除在推荐内容之外：首页信息流、相关视频、`GET /api/v1/popular` 和 `GET /api/v1/trending`，以及 `GET /api/watch/:id` 的 `related` 部分和 `GET /api/v1/videos/:id` 的 `recommendedVideos`。你的订阅、搜索结果、频道页面和直接打开的视频链接永远不受影响。已登录用户可以在 Settings → Recommendations 中通过
**Hide AI-generated channels** 为自己关闭该过滤器；没有已登录用户的请求则遵循实例的设置。

实例大约每天下载一次该列表。仓库中的列表每天通过一个拉取请求（pull request）更新。它采用
[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) 许可：仅限非商业用途，因此商业服务的运营者应设置 `SOUSVIDE_ENABLE_AISLIST=off`。

## Invidious 兼容 API

`SOUSVIDE_ENABLE_INVIDIOUS_API=on` 会提供 `/api/v1/*` 以及 Invidious 客户端所需的未签名 DASH 清单。带签名的媒体路由（`/videoplayback`、`/vi`、`/ggpht`、`/sb`、签名清单）无论该开关如何设置都会提供，因为原生 API 也在使用它们。端点列在 [API 参考](api.md#invidious-兼容-api)中；客户端设置请参阅[连接应用](../use/apps.md)。

- **带宽。** 对于每个客户端，视频、HLS/DASH、字幕和图片都会经由本实例中转。请为这部分流量做好规划；公开模式允许在现有代理额度内进行匿名播放。
- **登录。** 客户端可以使用 `/login`、Basic 认证，或在 `/authorize_token` 授权的 API 令牌。修改密码会让已连接的应用退出登录。
- **令牌撤销。** 在 Settings → Security → Connected apps 中管理和撤销令牌。令牌闲置 180 天后过期；授权请求可以通过 `expire`（自授权起的秒数）设置一个绝对过期时间。
- **私有模式的限制。** Yattee 必须使用 Basic 认证，或者连接公开实例。Materialious 只在 `auth/*`
  上发送凭据，并且不支持 Basic 认证，因此它的读取端点在私有实例上会失败。
