---
title: 连接应用
description: 通过可选开启的 Invidious 兼容 API，在你的实例上使用 Yattee、Clipious 和 FreeTube 等 Invidious 应用。
---

sousvide 目前还没有自己的移动端或电视应用；原生 iOS 和 tvOS 应用已在计划中。在此之前，为 [Invidious](https://invidious.io) 编写的应用可以使用你的实例：它可以响应这些应用所使用的 Invidious API，而这些应用会像 Web 应用一样通过你的服务器串流视频。

## 开启 API

Invidious 兼容 API 默认关闭。管理员通过 `SOUSVIDE_ENABLE_INVIDIOUS_API=on` 开启它（请参阅[配置](../reference/environment-variables.md#invidious-兼容-api)）。如果使用仓库中的 Compose 文件，请把它添加到服务的 `environment` 下：

```yaml
services:
  sousvide:
    environment:
      SOUSVIDE_ENABLE_INVIDIOUS_API: 'on'
```

然后重新创建容器（单纯重启会保留旧的环境变量），等待它报告健康状态，并检查 API 是否有响应：

```sh
docker compose up -d --wait && curl -fsS https://sousvide.example.com/api/v1/stats
```

API 开启时，`curl` 会输出一个包含 `"branch":"sousvide"` 的简短 JSON 文档；API 关闭时，它会以 404 失败。如果使用 `docker run`，请添加 `-e SOUSVIDE_ENABLE_INVIDIOUS_API=on`，并以同样的方式重新创建容器。

开启之前，请先了解以下几点：

- **每一个字节都经过你的服务器。** 无论哪个应用，视频、字幕和缩略图都会像浏览器访问时一样被中继，因此请为带宽做好规划。
- **它遵循你的访问模式。** 在私有实例上，应用必须用 sousvide 账户登录。在公开实例上，应用无需登录即可浏览和播放，但受通常的[限制](../operate/limits.md)约束。
- **并非每个视频都能在应用中播放。** 应用需要 Invidious API 所描述的直接视频格式。如果 YouTube 只通过 SABR 提供某个视频（Web 播放器能处理这种情况），它在应用中会以 "No playable direct formats" 失败；请改用浏览器打开。直播也可能以同样的方式失败；如果 API 为直播返回了 HLS URL，支持 HLS 的应用就能播放它。

## 设置应用

使用你在浏览器中打开的地址，例如 `https://sousvide.example.com`。

| 应用         | 位置                                                    | 说明                                                                                            |
| ------------ | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Yattee       | Locations、Add Location、Invidious，然后填入实例 URL    | 在私有实例上，请添加你的 sousvide 用户名和密码（Basic 认证）。                                  |
| Clipious     | Settings、Servers、Add server，然后填入实例 URL         | 在私有实例上，请使用 Basic 认证，填入你的 sousvide 用户名和密码；仅靠令牌登录无法读取私有实例。 |
| FreeTube     | Settings、General、API: Backend Invidious，然后填入 URL | 通过 Basic 认证支持私有实例。                                                                   |
| Materialious | 在其环境变量或设置中配置 Invidious 实例                 | 仅支持公开实例：它只在读取你账户自己的数据时才发送凭据。                                        |
| LibRedirect  | YouTube 服务、Invidious，然后把 URL 填为自定义实例      | 把 YouTube 链接转到 sousvide 自己的页面；无论是否开启 API 都可以使用。                          |

## 管理已连接的应用

API 开启后，**Settings → Security → Connected apps** 会列出你用令牌登录过的应用，以及每个应用的最后使用时间。在那里撤销其中一个即可让它退出登录。令牌在 180 天未使用后也会过期，修改密码会让所有已连接的应用退出登录。使用 Basic 认证的应用则会在每个请求中发送你的密码，因此不会出现在列表中；修改密码同样会让它们退出登录。

## 支持哪些功能

应用可以搜索，打开频道、播放列表、评论和热门内容，播放视频和直播，并且在登录后读取和修改你的订阅、播放列表和观看历史。有少数 Invidious 功能被有意不提供，例如偏好设置同步和数据导出；[API 参考](../reference/api.md#invidious-兼容-api)列出了每个端点及其与 Invidious 的差异。
