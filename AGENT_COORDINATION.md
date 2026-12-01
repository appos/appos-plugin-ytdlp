<!-- BEGIN APPOS AGENT COORDINATION -->
## AppOS development coordination

- Project key: `/Users/d/Documents/GitHub/AppOS/appos-plugin-ytdlp`
- Mailbox: `SilverKite`
- MCP server: `appos_agent_mail`
- Shared inventory: `/Users/d/infra/agent-mail/inventory.json`
- Shared policy: `/Users/d/infra/agent-mail/templates/AGENTS.coordination.md`

Check inbox metadata at startup, before choosing work or editing a shared
contract, after closing each task, and before handing off. Run this from the
checkout or a linked worktree.

```sh
/opt/homebrew/bin/python3 -B /Users/d/infra/agent-mail/scripts/start-pilot-session.py --limit 20
```

During active work, the session owner starts or resumes the 75-second inbox
watch and re-arms it after triaging a signal. Follow the
[Agent Mail watch runbook](docs/AGENT-MAIL-WATCH-SETUP.md).

The assigned session owner follows the shared policy for first-use activation.
Concurrent workers use distinct identities and an explicit handoff. For
cross-project mail, peers can address
`SilverKite@/Users/d/Documents/GitHub/AppOS/appos-plugin-ytdlp`.
Use the owning Flow task for task acceptance and release decisions.

The local operator can renew the plugin's scoped AppOS contact links with:

```sh
/opt/homebrew/bin/python3 -B /Users/d/infra/agent-mail/scripts/bootstrap-and-test.py --root /Users/d/infra/agent-mail --mode bootstrap --extension-repo appos-plugin-ytdlp
```
<!-- END APPOS AGENT COORDINATION -->
