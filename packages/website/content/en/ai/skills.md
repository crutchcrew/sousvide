---
title: Agent Skills
description: Install the sousvide Agent Skills so an AI coding assistant can deploy, configure, operate and troubleshoot an instance.
---

The repository ships Agent Skills in the [agentskills.io](https://agentskills.io) format. An AI
coding assistant that supports them reads a skill when your request matches it, so you can ask it to
set up or fix an instance in plain language.

## The skills

| Skill                   | Use it to                                            |
| ----------------------- | ---------------------------------------------------- |
| `sousvide-deploy`       | Install sousvide with Docker Compose or from source  |
| `sousvide-configure`    | Choose settings: access, registration, proxy, limits |
| `sousvide-operate`      | Run the instance: monitoring, backups, upgrades      |
| `sousvide-troubleshoot` | Diagnose playback, connectivity and startup problems |

## Install

With the `skills` command:

```sh
npx skills add crutchcrew/sousvide
```

With the Claude Code plugin marketplace:

```text
/plugin marketplace add crutchcrew/sousvide
/plugin install sousvide@sousvide
```

## Use them

Ask for the task in your own words, for example "deploy sousvide with Docker Compose behind Caddy"
or "why does playback stop after a minute". The assistant chooses the matching skill. Review the
commands it proposes before it runs them on a server, in particular anything that touches the data
volume.

For the documentation itself in a format assistants read well, see [llms.txt](llms-txt.md).
