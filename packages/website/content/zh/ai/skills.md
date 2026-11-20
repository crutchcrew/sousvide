---
title: Agent 技能
description: 安装 sousvide 的 Agent 技能，让 AI 编程助手能够部署、配置、运维实例并排查其故障。
---

仓库附带 [agentskills.io](https://agentskills.io) 格式的 Agent 技能。支持它们的 AI 编程助手会在你的请求与某个技能匹配时读取该技能，因此你可以用日常语言让它部署或修复一个实例。

## 技能列表

| 技能                    | 用途                                      |
| ----------------------- | ----------------------------------------- |
| `sousvide-deploy`       | 用 Docker Compose 或从源代码安装 sousvide |
| `sousvide-configure`    | 选择设置：访问权限、注册、代理、限制      |
| `sousvide-operate`      | 运行实例：监控、备份、升级                |
| `sousvide-troubleshoot` | 诊断播放、连接和启动问题                  |

## 安装

使用 `skills` 命令：

```sh
npx skills add crutchcrew/sousvide
```

使用 Claude Code 插件市场：

```text
/plugin marketplace add crutchcrew/sousvide
/plugin install sousvide@sousvide
```

## 使用

用你自己的话描述任务，例如“用 Docker Compose 部署 sousvide，放在 Caddy 后面”，或者“为什么播放一分钟后就停止了”。助手会选择匹配的技能。在它于服务器上执行命令之前，请先审查它提出的命令，尤其是任何涉及数据卷的操作。

如果需要助手易于阅读的格式的文档本身，请参阅 [llms.txt](llms-txt.md)。
