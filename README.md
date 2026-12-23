# Devsync - Open-source Team Context Engine for human and AI teams

Devsync is an open-source, self-hosted Team Context Engine that keeps human teams, assistants, automations, and AI agents aligned through a local-first, Git-versioned project memory.

It turns scattered updates, decisions, resources, tasks, work files, and AI instructions into shared operational context stored in readable Markdown and JSON files.

![devsync](docs/screen-demo-drawing.png)

## Why Devsync

AI makes teams faster, but faster output creates a new bottleneck: keeping everyone aligned on the real state of the work.

Teams already have chat, tickets, docs, repositories, AI chats, and meetings. Each tool holds a fragment of truth, but none of them becomes a shared operational memory for people and agents.

Devsync gives the project a durable context layer:

- updates become activity log;
- long material becomes resources;
- next actions become tasks;
- generated output becomes work files;
- Assistant and automations operate on the same project memory;
- external AI clients can access context through MCP;
- the whole vault stays readable, portable, and Git-versioned.

## Getting Started / Try

Quick Docker trial:

```bash
docker run -p 127.0.0.1:4000:4000 \
  -v devsync-data:/data \
  -e AUTH_MODE=none \
  caporro/devsync:latest
```

Open:

```txt
http://127.0.0.1:4000
```

`AUTH_MODE=none` is only for private local use. For deployment, use password auth.

Full configuration: [docs/reference/env-vars.md](docs/reference/env-vars.md).

docker hub images: [https://hub.docker.com/r/caporro/devsync](https://hub.docker.com/r/caporro/devsync)

![screen edit md](docs/screen-demo-edit-md.png)

## Core Workflow

Devsync starts from a simple idea: teams should capture context while work happens, not reconstruct it later from fragments.

The workflow is:

1. **Capture** updates, decisions, tasks, resources, files, and outputs.
2. **Structure** them around a project/topic in a readable vault.
3. **Retrieve** the current state through UI, files, Assistant, automations, or MCP.
4. **Act** by creating tasks, updating work files, summarizing state, or running automations.

Practical rules:

- log = short timeline;
- resource = useful input/source material;
- tasks = operational work;
- work = produced or refined output;
- docs = team knowledge;
- vault = data source.

## Who It Is For

Devsync is built first for:

- AI-heavy software teams that need less status chasing and better shared context;
- solo founders managing multiple projects with AI agents;
- technical teams that prefer self-hosted, open-source, filesystem-first tools;
- teams that want AI assistants and automations to work on real project context, not copied prompts.

It can later fit any team that works by project and needs shared context between people and AI.

## What Devsync Is Not

Devsync is not another wiki, another AI chat, or a Jira replacement.

It does not need to replace your whole stack. It gives your stack a shared context layer.

- Use chat for conversation.
- Use issue trackers for workflow.
- Use Devsync for operational memory.

## Local Run

[Agent instructions](AGENTS.md) · [Open ADR gaps](ADR-GAPS.md) · [Critical proposals](ADR-CRITICAL-TASKS.md)

Use Node 24.24.0 and npm in a fresh checkout. For a first check without installation or server startup, follow [the agent guide](AGENTS.md#first-check-from-the-repository-root). Install the root and web dependencies before building.

```bash
npm ci
npm --prefix web ci
npm run build
```

Before starting the server, review [environment settings](docs/reference/env-vars.md) and any existing `.env`. Use a new data directory for tests. Startup can initialize a vault, run migrations and start scheduled automations. For private local use, create a root `.env` only if absent. For example, in a clean environment with no overrides or external integrations configured, use

```env
HOST=127.0.0.1
AUTH_MODE=none
DEVSYNC_VAULT_NAME=devsync-vault
```

Only use unauthenticated mode on a private loopback interface. Configure a model and its provider credentials separately if using AI features. With launch authorized, run `npm start` from the root and open [the local app](http://127.0.0.1:4000).

### Run Developing

Backend:

```bash
npm run dev:server
```

Override vault from CLI:

```bash
npm run dev:server -- --vault another-vault
```

Frontend:

```bash
npm run dev:web
```

Use `.env` in the repository root.

### Develop with Docker Compose

Requires Docker Compose 2.24 or newer. Start the development stack with:

```bash
docker compose -f docker-compose.dev.yml up --build
```

Open `http://127.0.0.1:5173`. The frontend proxies API and MCP requests to the backend; the backend is also available at `http://127.0.0.1:4000`.

This standalone configuration uses Node 24.24.0, mounts the checkout, restarts the backend with Node watch mode, and runs Vite with hot reload. Frontend polling is enabled for bind mounts. The existing `docker-compose.yml` and production image are unchanged.

Backend and frontend dependencies are installed inside separate Docker volumes on first startup. Later starts reuse them; after changing `package.json` or a lockfile, run:

```bash
docker compose -f docker-compose.dev.yml restart server web
```

The launcher reinstalls only the packages whose manifest, lockfile or runtime changed. An npm download cache is also kept in Docker. Host `node_modules` directories are hidden by these mounts.

The backend loads an optional root `.env` for model keys and authentication settings. Development defaults use local-only ports, `AUTH_MODE=none`, and the dedicated `data/devsync-dev-vault/` vault; Git repository bootstrap is disabled in this stack. Use `DEVSYNC_DEV_VAULT_NAME` to select another vault explicitly. The frontend URL is used for document share links.

Optional overrides in `.env` or your shell:

```env
DEVSYNC_DEV_WEB_PORT=5173
DEVSYNC_DEV_API_PORT=4000
DEVSYNC_DEV_DATA_DIR=./data
DEVSYNC_DEV_VAULT_NAME=devsync-dev-vault
```

Stop the stack with `docker compose -f docker-compose.dev.yml down`. Vault data remains in the local data folder and installed dependencies stay in Docker volumes. Native development commands remain available.

## Production Deploy

For production, use only the Docker image, persistent storage, password auth, and HTTPS.

Generate a password hash:

```bash
node scripts/hash-password.mjs
```

For a new installation, generate a session secret once and keep it with the deployment secrets for subsequent starts. Export the stored value as `AUTH_SESSION_SECRET` when running Docker. To generate the initial value in your shell, use

```bash
export AUTH_SESSION_SECRET="$(openssl rand -hex 32)"
```

Run:

```bash
docker run -d \
  --name devsync \
  -p 4000:4000 \
  -v devsync-data:/data \
  -e AUTH_MODE=password \
  -e 'AUTH_USERS=email@example.com|Name|scrypt$...' \
  -e AUTH_SESSION_SECRET \
  -e AUTH_COOKIE_SECURE=true \
  -e OPENAI_API_KEY='sk-...' \
  caporro/devsync:0.1.32
```

Notes:

- always mount persistent storage on `/data`;
- use `AUTH_COOKIE_SECURE=true` only behind HTTPS;
- put Devsync behind a reverse proxy if publicly exposed;
- do not use `AUTH_MODE=none` on shared servers.

Docker Compose:

```bash
docker compose up -d
```

### CI and Docker Hub releases

The GitHub workflow runs syntax checks, backend/frontend tests, lint, build, and dependency audits on pushes and pull requests. It then builds and tests the production AMD64 image without network access, and builds both `linux/amd64` and `linux/arm64` with Buildx. Node 24.24.0 is pinned in CI and both Docker stages, and builds pull fresh base images.

Publishing is limited to `v*` tags in `caporro/devsync`, after all checks pass. The tag must exactly match the version in both `package.json` files, for example `v0.1.32`. A stable release publishes `caporro/devsync:0.1.32`, `latest`, and a commit SHA tag, with SBOM and provenance attestations. Branches and pull requests never publish images.

Configure these GitHub Actions repository settings before publishing:

- variable `DOCKERHUB_USERNAME`: the Docker Hub account used to push to `caporro/devsync`;
- secret `DOCKERHUB_TOKEN`: a Docker Hub access token with permission to push that image.

Publishing an image does not update a running installation. Production must be updated separately to the chosen version or digest.

Authentication and dependency patch details: [security notes](docs/reference/security.md).

## Configure

Main variables:

```env
PORT=4000
HOST=0.0.0.0
DEVSYNC_VAULT_NAME=devsync-vault
DEVSYNC_DATA_ROOT=/data
AUTH_MODE=password
AUTH_USERS=email@example.com|Name|scrypt$...
# Set AUTH_SESSION_SECRET to the generated secret for this installation.
AUTH_COOKIE_SECURE=true
```

User format:

```txt
email|display name|password hash
```

Multiple users:

```env
AUTH_USERS=claudio@example.com|Claudio|scrypt$...,mario@example.com|Mario|scrypt$...
```

AI provider:

```env
DEVSYNC_AGENT_MODEL=openai:gpt-4.1-mini
OPENAI_API_KEY=sk-...
```

OpenAI-compatible:

```env
DEVSYNC_AGENT_MODEL=openai-compatible:model-name
OPENAI_API_KEY=...
OPENAI_BASE_URL=https://api.example.com/v1
```

Other supported providers:

```env
DEVSYNC_AGENT_MODEL=anthropic:claude-sonnet-4-5-20250929
ANTHROPIC_API_KEY=...

DEVSYNC_AGENT_MODEL=google-genai:gemini-2.5-flash
GOOGLE_API_KEY=...

DEVSYNC_AGENT_MODEL=mistralai:mistral-large-latest
MISTRAL_API_KEY=...

DEVSYNC_AGENT_MODEL=groq:openai/gpt-oss-120b
GROQ_API_KEY=...
```

Git vault sync:

```env
DEVSYNC_VAULT_REPO_URL=https://github.com/org/devsync-vault.git
DEVSYNC_GIT_USERNAME=oauth2
DEVSYNC_GIT_TOKEN=...
DEVSYNC_GIT_COMMIT_NAME=Devsync
DEVSYNC_GIT_COMMIT_EMAIL=devsync@example.invalid
```

Full reference: [docs/reference/env-vars.md](docs/reference/env-vars.md).

## Why Filesystem First

The vault is the source of truth.

This is a product decision, not only a technical one:

- your context stays in files your team owns;
- Markdown and JSON are readable by humans, agents, editors, shell tools, and Git;
- Git can version, diff, sync, and back up the project memory;
- Assistant, automations, and MCP can work on the same underlying context;
- the data remains usable outside the Devsync UI;
- no database is required until a derived index or enterprise layer is truly needed.

No database does not mean no structure. It means the structure lives in files.

## Vault Structure

Default local path:

```txt
data/devsync-vault/
```

Default Docker paths:

```txt
/data/devsync-vault/
/data/runtime/
/data/auth/
/data/system/
/data/users/
```

Layout:

```txt
data/<vault>/
  README.md
  assistant.md
  vault-plan.json
  config/
    skills.json
  skills/
  automations/
  docs/
  projects/
    project-id/
      project.json
      README.md
      assistant.md
      automations/
      resources/
      tasks/
      logs/
      work/
```

Assistant chat history is runtime data, not vault data:

```txt
data/runtime/<vault>/chats/
```

Meaning:

- project folder name is the project id/name shown in the UI;
- `project.json`: project metadata only; `name` is legacy and ignored;
- `README.md`: main notes;
- `logs/`: append-only activity log;
- `resources/`: raw material, inputs, sources, uploads, links, notes, images, PDFs, Excalidraw files;
- `tasks/`: self-contained Markdown tasks with status, owner, deadline and manual order; README is generated;
- `work/`: produced or refined material from Assistant, automations, or people;
- `assistant.md`: AI instructions;
- `config/skills.json`: disabled system skill config;
- `skills/`: vault Assistant skills;
- `automations/`: automations.

The vault can be versioned with Git. Git sync helps, but it does not replace a full backup.

Detailed layout: [docs/reference/vault-layout.md](docs/reference/vault-layout.md).

Task states are `backlog`, `todo`, `doing`, `pause`, `done`, `rejected`. Existing checklists migrate automatically to task metadata, preserving contents, assignments and order; originals are backed up inside each project's `tasks/.migration-v2/`. Run `npm run migrate:tasks` to migrate/verify the configured vault explicitly. Task writes require the current revision. See [tasks and migration](docs/reference/tasks.md).

## Automate

Devsync automates work through Assistant, skills, and automations.

Global Assistant:

```txt
data/<vault>/assistant.md
```

Project Assistant:

```txt
data/<vault>/projects/<project>/assistant.md
```

Instruction order:

```txt
base Devsync
+ vault assistant
+ project assistant
+ skill catalog
+ chat history
```

Vault skill config:

```json
{
  "disabledSystemSkills": []
}
```

Vault skill structure:

```txt
data/<vault>/skills/<skill-name>/SKILL.md
```

Assistant resolution details: [docs/reference/assistant.md](docs/reference/assistant.md).

Example `assistant.md`:

```md
---
title: "Project Operator"
model: openai:gpt-4.1-mini
tools:
  - filesystem
  - save_generated_markdown
  - append_activity_log
read:
  - "**/*"
write:
  - work/**
  - tasks/**
---
Work on the project. Write long outputs to work/.
```

Automation:

```md
---
title: "Update Situation"
trigger: manual
tools:
  - filesystem
read:
  - README.md
  - resources/**
  - logs/**
write:
  - work/situation.md
---
Update work/situation.md with status, blockers, and next actions.
```

Supported triggers:

- `manual`;
- `event`;
- `schedule`.

Supported events:

- `project_log.added`;
- `artifact.added`;
- `task.added`.

Task tools also publish `task.updated`, `task.status_changed`, `task.assigned`, `task.reordered` and `task.deleted`, consistently across UI, Assistant and MCP.

Schedule uses 5-field cron:

```yaml
trigger: schedule
cron: "0 18 * * 1-5"
```

Main tools:

- `filesystem`;
- `append_activity_log`;
- `save_generated_markdown`;
- `send_email_ses`;
- `list_tasks`;
- `read_task`;
- `create_task`;
- `update_task`;
- `append_task_comment`;
- `toggle_task`;
- `reorder_tasks`;
- `delete_task`.

## MCP

Devsync exposes MCP for external AI clients.

Endpoint:

```txt
/mcp
```

Local stdio:

```bash
npm run mcp
```

User token:

1. open the user menu;
2. create an MCP token;
3. configure the client with `Authorization: Bearer devsync_mcp_...`;
4. revoke the token when it is no longer needed.

Codex example:

```bash
export DEVSYNC_MCP_TOKEN=devsync_mcp_...
codex mcp add devsync --url http://127.0.0.1:4000/mcp --bearer-token-env-var DEVSYNC_MCP_TOKEN
```

MCP tools:

- `list_projects`;
- `create_project`;
- `get_project`;
- `list_system_log`;
- `append_log`;
- `search_files`;
- `read_file`;
- `create_document`;
- `update_document`;
- `list_tasks`;
- `read_task`;
- `create_task`;
- `update_task`;
- `append_task_comment`;
- `toggle_task`;
- `reorder_tasks`;
- `delete_task`.

Documents can be published to project `resources/` or `work/`, or a shared `docs/<folder>/` directory. Each Markdown document has a permanent five-character ID (`0-9 a-z`) in its frontmatter and a shareable UI link at `/d/<id>`. `read_file` accepts an ID, an HTTP share URL, `devsync://document/<id>`, or the existing project-relative path parameters.

Search uses SQLite FTS5 through Node's built-in `node:sqlite`, ranks by BM25, and requires every query word to match. It covers project notes, resources, work, tasks, activity logs and shared docs, with excerpts and filters for project, type, tag and author. Files remain the source of truth; the SQLite cache is rebuildable and excluded from Git.

MCP and REST writes accept optional `agentName` as a declared operational author; omitted or blank names use the authenticated user. The audit always keeps the authenticated identity in `authenticatedBy`, alongside the operational `actor`. Original creators remain immutable on edits. See [authorship and audit](docs/reference/documents.md#authorship-and-audit). `update_document` requires the `revision` returned by `read_file` as `expectedRevision`, rejecting stale updates. Deprecated `*_plan_item` MCP aliases have been removed.

Use `append_log` for project diaries and updates; long entries become linked Markdown resources. `list_tasks` supports creator/editor metadata, combined filters and optional `limit`/`cursor` pagination, with compact summaries by default. Existing unpaginated calls retain their response shape. See [task queries and filename repair](docs/reference/tasks.md) and [MCP activity updates](docs/reference/documents.md#activity-updates-over-mcp).

`create_project` creates the same filesystem project as REST. `list_system_log` and the REST/UI audit support separate filters for operational author and authenticated user. Task tags can be created/updated through MCP, REST and Assistant tools, edited in the UI, and filtered in task lists and Kanban. See [projects and audit](docs/reference/documents.md#project-creation-and-audit-queries) and [task tags](docs/reference/tasks.md#listing-filters-and-pagination).

`append_task_comment` adds a dated, attributed reply in the same task Markdown, without requiring a client revision. REST and the task UI expose the same operation. Existing comments are preserved through description/metadata edits and cannot be changed through those APIs. The UI displays the discussion separately from the description editor. See [task comments](docs/reference/tasks.md#comments).

See the [0.1.32 release notes](docs/releases/0.1.32.md) for the Node.js, Alpine and dependency updates. See the [0.1.31 release and upgrade notes](docs/releases/0.1.31.md) for security and reliability fixes. See the [0.1.30 release notes](docs/releases/0.1.30.md) for the timestamp-recognition fix in historical filename recovery, the [0.1.29 release notes](docs/releases/0.1.29.md) for comments, tags, MCP project creation and audit filters, and the [update for Marco](docs/releases/0.1.29-per-marco.md) for examples and the scope agreed after his proposals. The [0.1.28 upgrade notes](docs/releases/0.1.28.md) cover legacy migration and recovery of old truncated filenames.

Planning/Gantt has been removed. Tasks, My Tasks and task tools remain available. Existing `vault-plan.json` and `gantt.json` files are preserved unchanged and are no longer read or updated.

Details, migration and examples: [documents and search](docs/reference/documents.md).

## Operate

Healthcheck:

```bash
curl http://127.0.0.1:4000/api/health
```

Expected response:

```json
{ "ok": true, "authMode": "password" }
```

Docker logs:

```bash
docker logs -f devsync
```

Back up the entire mounted data root with all writers stopped, plus the vault parent if the legacy projects path is mounted separately. Keep the deployment configuration and current credentials in the installation’s protected backup system. Record the snapshot time so that subsequent account changes and MCP token revocations can be reconciled before reopening a restored copy. See the [backup and restore runbook](docs/reference/vault-layout.md#backup-and-restore) for archive commands, checksum checks and a repeatable offline drill.

System Log records events such as:

- project creation;
- metadata changes;
- resource creation;
- mention creation;
- automation runs;
- git pull/push.

Mentions use Markdown links:

```md
@[Claudio](devsync:user:claudio)
```

Mention notifications are stored as `mention.created` events in `data/system/events.ndjson`.
Unread state is per user only:

```txt
data/users/<userId>/inbox-state.json
```

Recommended upgrade flow:

1. complete the backup described above;
2. update the image;
3. restart;
4. check the healthcheck;
5. verify login;
6. open a project;
7. test Assistant if configured.

## Credits

Devsync uses and thanks:

- Node.js;
- Fastify;
- React;
- Vite;
- TypeScript;
- Tailwind CSS;
- shadcn/radix-ui;
- TanStack Query;
- Hugeicons;
- Excalidraw;
- Milkdown/Crepe;
- LangChain;
- DeepAgents;
- Model Context Protocol SDK.

## License

MIT. See [LICENSE](LICENSE).

## Contributing

Contributions are welcome: PRs, issues, ideas, discussions, bug reports, documentation, automation examples, plugins, and integrations.

Project philosophy:

- KISS;
- YAGNI;
- filesystem-first;
- minimal out-of-the-box functionality;
- no database until it is truly needed;
- advanced features should preferably live in plugins;
- operational UI, not decorative UI.

We are also looking for sponsors and feedback from teams that use AI every day on real projects.

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Security

Report vulnerabilities through [SECURITY.md](SECURITY.md).

Do not open public issues with secrets, reproducible exploits, or sensitive data.

## Responsibility

Devsync is provided "as is", without warranties. Whoever installs and uses it is responsible for configuration, security, backups, permissions, inserted data, AI outputs, and production use.

Outputs produced by Assistant, automations, or AI models must be reviewed before being used for operational, legal, financial, security, or production decisions.

## Next

Possible directions:

- Electron app;
- plugin system;
- subscription and conversation imports from tools such as Codex, Claude, and similar products;
- optional external integrations;
- marketplace/community automations;
- self-hosted deployment hardening.
