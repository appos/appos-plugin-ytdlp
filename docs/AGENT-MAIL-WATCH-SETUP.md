# Set up the AppOS Agent Mail inbox watch

During active work, the session owner runs one Agent Mail watch for SilverKite.
The watcher sleeps 75 seconds between polls, fetches up to 20 inbox headers, and
exits when it sees a message ID the owner has yet to triage. The owner checks
the inbox, records the triaged IDs, and re-arms the watch. The local launchd
job runs the Agent Mail service and `holdctl` keeps the watcher alive if the
coding session disconnects. [Factory setup](</Users/d/infra/factories/AppOS-plugins/docs/AGENT-MAIL-WATCH-SETUP.md>)

This is the Factory's mail-only check system adapted to this repository's
canonical project and SilverKite identity. It uses the same installed startup
helper, 75-second sleep, 20-entry inbox window, 90-second poll timeout, retained
triaged-ID baseline, and exit-on-new-ID behavior. Failed polls retry without
changing the baseline. The tracked implementation is
[`scripts/agent-mail-watch.py`](../scripts/agent-mail-watch.py).

An ongoing check requires both the durable watcher and a session owner to
monitor its result. `holdctl` keeps the process alive across a client disconnect;
it does not wake a coding agent, triage mail, or automatically restart a watcher
that has reported new IDs. The owner follows the triage-and-re-arm loop below,
just as the Factory conductor does. After reboot, restart the hold explicitly.

## Confirm the project and inbox

Run these commands from this checkout or a linked worktree. The two Git
commands should return the same common directory.

```sh
canonical_repo=/Users/d/Documents/GitHub/AppOS/appos-plugin-ytdlp
mail_python=/opt/homebrew/bin/python3
pilot_startup=/Users/d/infra/agent-mail/scripts/start-pilot-session.py

git -C "$canonical_repo" rev-parse --path-format=absolute --git-common-dir
git rev-parse --path-format=absolute --git-common-dir
"$mail_python" -B "$pilot_startup" --limit 20
```

Verify `project_key` matches `canonical_repo` and `agent_name` is `SilverKite`.
In the coding client, use the installed `appos_agent_mail` MCP server at
`http://127.0.0.1:8765/mcp/`. Run `health_check` and `whois` for this project and
identity with `include_recent_commits: false`. Peers can address
`SilverKite@/Users/d/Documents/GitHub/AppOS/appos-plugin-ytdlp`. Keep one active
session under SilverKite and give concurrent workers distinct identities.
[Shared coordination policy](</Users/d/infra/agent-mail/templates/AGENTS.coordination.md>)

On first use, only the assigned sole owner activates the bootstrap identity.
Replace the placeholders with the actual client program and verified active
model. The helper uses the private service configuration and saves the
registration credential in owner-only state. If activation is interrupted,
use ordinary startup for mail and have the operator reconcile the pending
record before another activation attempt.

```sh
"$mail_python" -B "$pilot_startup" --activate --program "<actual-client>" --model "<verified-model>"
```

Check the inbox at session startup, before selecting work or editing shared
contracts, after each task closes, and before handoff. Run the startup command
above or use MCP `fetch_inbox` with `limit: 20`, `include_bodies: false`, and
`mark_read: false`. Both preserve unread status. Open relevant bodies on demand
and acknowledge requested receipts deliberately. Reconcile handoffs with the
owning Flow task. The 20-entry window can miss older mail during a burst. Use a
wider manual inbox check when catching up.

## Prepare private state and start the watch

Read the [agent-hold runbook](</Users/d/Documents/GitHub/_system/agent-hold/README.md>)
before first use. Run `holdctl` from a local shell with access to tmux, process
inspection, and the loopback service. If the helper fails in the coding client's
sandbox while MCP `health_check` is green, verify the helper from the local shell
before arming the watch.

Use one state directory in the canonical checkout for the inbox across linked
worktrees. Confirm the ignore check succeeds before creating or using it.

```sh
watch_state="$canonical_repo/.flow/tmp/agent-mail-watch"
git -C "$canonical_repo" check-ignore -- .flow/tmp/agent-mail-watch/ &&
  (umask 077 && mkdir -p "$watch_state" && chmod 700 "$watch_state")
```

On first setup, triage the initial inbox and create `seen.json`. For an empty
inbox use `[]`. For a nonempty inbox, substitute a JSON list of the positive
integer IDs you have already triaged. This command refuses to overwrite an
existing baseline.

```sh
(umask 077; set -C; printf '%s\n' '[]' > "$watch_state/seen.json")
```

If a hold already exists, run the status command below first and resume
monitoring a running hold. To start a fresh hold, run both commands. The
watcher runs the installed startup helper from the canonical checkout and
bounds each poll to 90 seconds.

```sh
holdctl start --name agent-mail-watch --state-dir "$watch_state" \
  --cwd "$canonical_repo" --stdin null -- \
  "$mail_python" -B "$canonical_repo/scripts/agent-mail-watch.py" "$watch_state/seen.json"
holdctl status --name agent-mail-watch --state-dir "$watch_state"
```

## Triage and re-arm

1. Check `holdctl status` and open the private log path shown in its status
   record during active work and at handoff, including while the hold is
   running. A successful mail
   signal looks like `MAIL new IDs: 101 102`. A failed poll logs one diagnostic
   per failure streak, leaves the baseline intact, and retries after the next
   sleep. An invalid baseline exits with an error.
   A `running` status proves process liveness. If `MAIL poll failed` appears
   without a later `MAIL polling resumed`, run the startup helper directly
   and verify the expected project and identity before treating the inbox
   check as healthy. Successful polls without new IDs are quiet.
2. For a mail signal, fetch and triage the inbox. Add the newly triaged IDs to
   `seen.json`, retaining the previous IDs so old messages do not trigger again.
   Keep that file owner-only.
3. Repeat `holdctl start` and check for `running`. At handoff, pass ownership of
   the existing hold and baseline to the next session owner. To stop the watch
   when ending work without a handoff, run the command below if the hold is
   running. After a reboot or `lost` status, check the inbox and start a new
   hold with the retained baseline.

```sh
holdctl terminate --yes --name agent-mail-watch --state-dir "$watch_state"
```

For a live smoke check, arrange for an authorized peer with an approved contact
route to deliver one test message. Verify the hold exits and reports its ID,
then check that an ordinary inbox fetch still shows it as unread. Triage it,
add the ID and re-arm. The next hold should still be running after its first
poll if no further mail arrives.

The Factory also watches its Flow spec and workflow journals. Its setup guide
describes how to add those signals for a session with its own spec and run IDs.
[Factory Flow and journal setup](</Users/d/infra/factories/AppOS-plugins/docs/AGENT-MAIL-WATCH-SETUP.md#retain-the-optional-flow-and-journal-signals>)
