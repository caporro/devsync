# Vault Layout Reference

Complete vault layout.

```txt
data/<vault>/
  README.md
  assistant.md
  vault-plan.json
  config/
    skills.json
  .devsync/
    .gitignore
    search.sqlite
  skills/
    project-status/
      SKILL.md
  automations/
    update-situation.md
  docs/
    onboarding/
      README.md
  projects/
    project-id/
      project.json
      README.md
      assistant.md
      automations/
        daily-digest.md
      resources/
        2026-05-24-note.md
        architecture.png
        sketch.excalidraw
      tasks/
        README.md
        2026-05-24-configure-proxy.md
      logs/
        activity/
          000001.md
      work/
        situation.md
```

Assistant chat runtime is outside the vault:

```txt
data/runtime/<vault>/chats/
```

## Root

| Path | Purpose |
| --- | --- |
| `README.md` | General vault notes. |
| `assistant.md` | Global Assistant instructions. |
| `vault-plan.json`, `gantt.json` | Historical Planning/Gantt files, if present. Preserved unchanged; no longer read or updated by Devsync. |
| `config/skills.json` | Vault skill config, including disabled system skills. |
| `skills/` | Vault Assistant skills. |
| `automations/` | Global automations. |
| `docs/` | Team documentation not tied to a single project. |
| `.devsync/search.sqlite` | Derived SQLite FTS5 search index and document ID-to-path map. Excluded from Git; rebuildable from Markdown files. |
| `projects/` | Projects. |

## Project

| Path | Purpose |
| --- | --- |
| `project.json` | Project metadata. |
| `README.md` | Main project notes. |
| `assistant.md` | Project Assistant instructions. |
| `automations/` | Project-specific automations. |
| `resources/` | Raw material, inputs, sources, uploads, links, and notes. |
| `tasks/` | Project tasks. |
| `logs/` | Project logs. |
| `work/` | Produced or refined material from Assistant, automations, or people. |

## Special Files

| File | Notes |
| --- | --- |
| `tasks/README.md` | Generated task index; status and manual order live in each task's frontmatter. |
| `logs/activity/000001.md`, … | Numbered activity log segments. The legacy single-file input is `logs/activity.md`. |
| `work/*.md` | Assistant/automation/person-produced outputs. |

Assistant resolution details: [assistant.md](assistant.md).

## Legacy Compatibility

Markdown documents in project README/resources/work/tasks/logs and shared docs receive an `id` frontmatter field with five lowercase alphanumeric characters. The ID is preserved across edits and moves. See [documents and search](documents.md) for initialization and reindexing.

The code supports some legacy paths:

- `system.md` as the old global assistant file;
- `agents.md` as the old project assistant file;
- `agents/*.md` or `agents/<name>/AGENT.md`;
- `plan/` as the old task area;
- `artifacts/` as the old resources area;
- `generated/` as the old work area.

Use the modern paths for new vaults.

## Backup and restore

### Capture a consistent copy

1. Record the UTC snapshot time, running image digest or application version, vault name and the actual host path or volume behind each mount. The default Compose mount is `./data:/data`. With `DEVSYNC_DATA_DIR`, the projects directory can live elsewhere. Include its whole parent vault (shared docs, skills, configuration and hidden files) if it falls outside `DEVSYNC_DATA_ROOT`.
2. Capture every vault sharing the data root and all its siblings. `runtime/<vault>/chats/` contains per-user thread JSON and attachment bytes. `auth/<vault>/mcp-tokens.json` stores personal token hashes. `system/events.ndjson` stores audit events. `users/*/inbox-state.json` stores read positions. These paths can be absent on a fresh installation. Capture the vault's hidden files, including Git history and migration backups.
3. In the deployment's protected configuration or secret manager, retain the matching mount map and configuration versions. These include `AUTH_USERS` (email, name and password hash), `AUTH_SESSION_SECRET`, `AUTH_MODE`, public URL and cookie settings, static `DEVSYNC_API_TOKEN`, and the Git, AI or mail credentials used by that installation. Keep these outside Devsync and the vault Git repository. Record how an authorized operator retrieves the current configuration and backup decryption key.
4. Drain in-flight writes, then stop every Devsync writer sharing those mounts, including HTTP workers with scheduled jobs, standalone MCP processes, CLI migrations/reindex jobs, and external editors or Git jobs. For the default Compose service use `docker compose stop devsync`. Take all mount snapshots during the same pause. Resume writers once the complete cold copy is safe.

Example for one filesystem-backed mount on Linux. Set `DATA_ROOT` to its absolute host path and `BACKUP_PARENT` to a private backup location outside every source mount. Run with a backup account that can read the entire mount and preserve ownership and permissions. Repeat the archive and checksum for each separately mounted legacy vault, using its own archive name. Preserve ACLs or extended attributes with the installation’s backup tool if the deployment relies on them.

```sh
set -eu
umask 077
backup=$(mktemp -d "${BACKUP_PARENT:?}/devsync-XXXXXXXX")
tar -cpf "$backup/data.tar" -C "${DATA_ROOT:?}" .
(cd "$backup" && sha256sum data.tar > data.tar.sha256)
```

At capture time also record a sample document ID and its relative Markdown path, task path and comment ID, chat owner's email, thread ID and attachment ID. For example, set `DOC_REL` and `ATTACHMENT_REL` to the document and attachment paths relative to this mount, then run the following while writers are stopped. For an external vault, make a separate manifest relative to that vault. Store the archives, manifests and sample identifiers together in restricted backup storage, encrypted according to the installation's policy.

```sh
(cd "$DATA_ROOT" && sha256sum -- "${DOC_REL:?}" "${ATTACHMENT_REL:?}") > "$backup/samples.sha256"
```

### Restore into isolation

1. Use a fresh staging directory outside all live mounts with enough space, the same application version and the stored image/configuration mapping. Keep all HTTP, MCP, automation and Git writers stopped. Restore into empty directories so that later or stale files cannot mix with the snapshot.
2. For the layout above, set `backup` to the retrieved backup directory and `RESTORE_PARENT` to private staging storage. Verify the archive before extracting, then verify the sampled bytes before reindexing. Repeat for any other mount. Check ownership and modes against the production service UID/GID.

   ```sh
   set -eu
   umask 077
   (cd "${backup:?}" && sha256sum -c data.tar.sha256)
   restored=$(mktemp -d "${RESTORE_PARENT:?}/devsync-XXXXXXXX")
   tar -xpf "$backup/data.tar" -C "$restored"
   (cd "$restored" && sha256sum -c "$backup/samples.sha256")
   ```

3. Set `DEVSYNC_DATA_ROOT` to the extracted data root, `DEVSYNC_VAULT_NAME` to the recorded name and `DEVSYNC_DATA_DIR` to the restored legacy projects path, or explicitly empty for a standard layout. Supply the current authorized user/configuration set from the protected source. Verify account email addresses and owners. The email determines which runtime chat directory a user can open.
4. From the matching application checkout, reindex each restored vault. Supply the previously recorded paths and IDs in the environment for the following offline checks. `TASK_OWNER` may be empty for an unassigned task. Compare a known audit event and user inbox timestamp with their captured values. Keep the untouched archive available throughout these checks.

   ```sh
   export DEVSYNC_DATA_ROOT="${restored:?}" DEVSYNC_VAULT_NAME="${SAVED_VAULT:?}"
   export DEVSYNC_DATA_DIR="${RESTORED_LEGACY_PROJECTS:-}"
   npm run reindex
   node --input-type=module <<'JS'
   import assert from "node:assert/strict"
   import { createHash } from "node:crypto"
   import { createAuth } from "./server/src/auth.js"
   import { documentIndex, readDocument, readTask } from "./server/src/storage.js"
   import { getAgentThread, hashThreadUserKey, readAgentThreadAttachment } from "./server/src/agent-store.js"
   const e = process.env
   try {
     assert.equal((await readDocument({ ref: e.DOC_ID })).id, e.DOC_ID)
     const task = await readTask(e.PROJECT_ID, e.TASK_PATH)
     assert.equal(task.owner, e.TASK_OWNER)
     assert.ok(task.comments.some((comment) => comment.id === e.COMMENT_ID))
     assert.ok(createAuth().users().some((user) => user.email === e.CHAT_OWNER))
     const key = hashThreadUserKey(e.CHAT_OWNER)
     const chat = await getAgentThread(e.THREAD_ID, key)
     assert.ok(chat.attachments.some((file) => file.id === e.ATTACHMENT_ID))
     const file = await readAgentThreadAttachment(e.THREAD_ID, e.ATTACHMENT_ID, key)
     const hash = createHash("sha256")
     for await (const chunk of file.openStream()) hash.update(chunk)
     assert.equal(hash.digest("hex"), e.ATTACHMENT_SHA256)
   } finally {
     await documentIndex.close()
   }
   JS
   ```
5. Reconcile credentials **before exposing the restored service**. Personal token deletion removes its record. A snapshot predating a revocation contains the older active record. With writers stopped, replace each restored token registry with a trustworthy current copy from the same vault, or reconcile against an authoritative list of active token IDs and owners. Compare with current account removals, password changes and credential rotations as well. If the current token state cannot be established, move the restored token registry to protected quarantine outside the data mount and have authorized users issue fresh personal tokens. A missing registry starts empty. Rotating `AUTH_SESSION_SECRET` invalidates signed sessions if prior session validity cannot be trusted. The static API token is configured separately and needs its current value or a coordinated rotation.
6. Record archive identity, snapshot time, checksum results, recovered IDs, credential reconciliation and elapsed recovery time. Before cutover, confirm the restored point in time and any writes lost since it with the operator. Keep the original mounts available for rollback and use only one writable instance on the restored mounts.

### Repeat the offline drill

Run the drill from a checkout with its dependencies, a supported Node version and `tar`.

```sh
node --test scripts/restore.test.mjs
```

The drill creates synthetic data and a separate password configuration under a temporary directory. It archives the mount, extracts it into an empty replacement, rebuilds search with the restored cache moved aside and resolves a document by its pre-backup ID. It checks document and attachment SHA-256, task owner and comment, chat message and attachment link, login identity, audit bytes and inbox state. It also revokes a personal token after the snapshot and verifies rejection after replacing the stale registry. To qualify an installation’s backup, repeat the staging procedure with an actual retained archive and the operator’s protected configuration.
