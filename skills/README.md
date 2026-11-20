# Agent Skills for sousvide

[Agent Skills](https://agentskills.io/specification) that help an AI coding agent deploy,
configure, operate and troubleshoot **your own sousvide instance**. They work with any agent that
supports the format (Claude Code, Codex, Cursor, OpenCode and others).

| Skill                                            | Use it to                                                                                                         |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| [`sousvide-deploy`](sousvide-deploy)             | Install with Compose, Docker or from source; check requirements; create the first admin; put it behind a proxy.   |
| [`sousvide-configure`](sousvide-configure)       | Change settings, access mode, registration, invites; run the public-instance checklist. Lists every env variable. |
| [`sousvide-operate`](sousvide-operate)           | Back up and restore, upgrade safely, set up monitoring (`/metrics`, Prometheus), read logs.                       |
| [`sousvide-troubleshoot`](sousvide-troubleshoot) | Diagnose playback failures, blocked IPs, proxy and origin errors, startup and migration problems.                 |

The skills ask before touching a running instance, back up before upgrades, never print secrets
(such as the `auth-secret` signing key) and read the instance's own version-matched docs first
(`<instance>/docs/<page>.md`, available to admins or when `SOUSVIDE_PUBLIC_DOCS=true`), falling back to the
website's docs (<https://sousvide.crutchcrew.org/docs>, <https://sousvide.crutchcrew.org/llms.txt>).

## Install

### With the `skills` CLI

```sh
npx skills add crutchcrew/sousvide                    # choose skills and agents interactively
npx skills add crutchcrew/sousvide --list             # list what is available
npx skills add crutchcrew/sousvide --skill sousvide-deploy --agent claude-code
npx skills add crutchcrew/sousvide -g                 # install for your user instead of the project
```

The CLI finds the `skills/` directory in this repository and installs into your agent's skills
directory (`.claude/skills/`, `.agents/skills/`, ...).

### As a Claude Code plugin

```text
/plugin marketplace add crutchcrew/sousvide
/plugin install sousvide@sousvide
```

Plugin skills are namespaced: `/sousvide:sousvide-deploy`, `/sousvide:sousvide-configure`, and so
on. Claude also invokes them on its own when your request matches a skill description. The plugin
has no pinned version, so `/plugin marketplace update sousvide` fetches the newest commit.

### Manual copy

Copy the skill directories you want into your agent's skills directory, keeping each directory
name (it must equal the skill's `name`):

```sh
git clone --depth 1 https://github.com/crutchcrew/sousvide.git /tmp/sousvide
mkdir -p .claude/skills .agents/skills
cp -R /tmp/sousvide/skills/sousvide-* .claude/skills/   # Claude Code
cp -R /tmp/sousvide/skills/sousvide-* .agents/skills/   # Codex, Cursor, OpenCode and other agents
```

Use `~/.claude/skills/` or `~/.agents/skills/` to install for your user rather than one project.

## Layout and maintenance

Each skill is `skills/<name>/SKILL.md` (frontmatter `name` equal to the directory, plus a
`description` saying what it does and when to use it) with optional `scripts/`, `references/` and
`assets/`. `SKILL.md` stays short; detail loads on demand.

- Facts come from the docs and from `packages/app/src/server/config.ts`. Never document an option
  that the schema does not read.
- `skills/sousvide-configure/references/environment.md` lists every variable of that schema. Update
  it together with `config.ts`.
- `packages/app/src/server/skills.spec.ts` checks the frontmatter, that every uppercase
  variable named in `skills/` exists, and that the reference covers the whole schema.
- Scripts are POSIX `sh`; check with `sh -n`.
