# Agent Bridge — DSH client plugin (additive, opt-in)

A third-party client for the local [Agent Bridge](https://github.com/rennerdo30/agent-bridge) broker
that runs inside the DSH profile. Upstream agent-bridge 0.33.1 has adapters for Claude Code, Codex,
opencode, Antigravity and Muse, and deliberately does **not** install into DSH
(`src/cli/installer.ts:149`: `if (step.kind === "dsh") continue;`). This directory is the missing
DSH side, written against the fork's own wire protocol.

It is additive: shared parent files (`src/`, `scripts/`, `plugins/*`) are untouched, and nothing is
bundled into the fork's build. Four files, no dependencies beyond Node >= 18 built-ins.

| file | role |
| --- | --- |
| `server.mjs` | MCP stdio server for DSH: `bridge_send`, `bridge_inbox`, `bridge_peers`, `bridge_ping` |
| `cli.mjs` | one-shot operator commands: `whoami`, `ping`, `peers`, `send`, `inbox`, `ack` |
| `client.mjs` | one explicit connection to the broker: handshake, one request per call, no reconnect loop |
| `protocol.mjs` | protocol 2 frames, endpoint derivation, `BridgeError` |
| `identity.mjs` | this DSH session's bridge identity (never a shell or a spawned child) |
| `test.mjs` | offline suite against a fake broker on a private endpoint |

## Boundaries (what it will not do)

- **No implicit credentials.** The token is read only from `--token-file PATH`, `--home DIR`
  (that directory's `token`), or `AB_DSH_TOKEN_FILE`. It never opens `~/.agent-bridge/token` on its own.
- **No background work.** No poll loop, no timer after the one per-request deadline, no wake request,
  no job dispatch, no auto-reply. Every network action is caused by one tool call.
- **Disabled until used.** The MCP server connects on the first `bridge_*` tool call, not on startup;
  `initialize` and `tools/list` cause no connection at all (test 32).
- **No host writes.** It writes nothing to the DSH profile, the bridge home or the fork.
- **No wake flags.** The peer announces `autoWake: false`, `wakeOnDirect: false`, `wakeAvailable: false`,
  so the bridge never launches a process on this session's behalf.
- Messages are delivered to the bridge; if no peer holds the name the broker queues them
  (`queuedFor`). This client never retries a send by itself.

## Identity

The peer name is derived from the DSH session, so two DSH sessions in one folder never collide:

```
dsh-<workspace folder slug>-<first 8 hex of sha256(session id)>
```

Environment inputs: `DSH_SESSION_ID`, `DSH_WORKSPACE`, `DSH_SESSION_TITLE`; overrides
`--name`, `--session-id`, `AGENT_BRIDGE_NAME`. The hello payload also carries
`sessionId`, `cwd`, `title`, `agent: "dsh"` and `version: "dsh-plugin-0.34.0"`.

## Commands

```bash
# who this session looks like on the bridge (no connection is opened)
node cli.mjs whoami

# with credentials and an endpoint
export AB_DSH_TOKEN_FILE=/path/to/isolated-home/token
export AGENT_BRIDGE_PIPE=...            # or --home DIR / --pipe PATH

node cli.mjs ping                       # broker pid + protocol
node cli.mjs peers
node cli.mjs send --to codex --body "one line"
node cli.mjs inbox --json --ack
```

Exit code 1 with the error code on stderr on any failure (`unauthorized`, `unknown_target`,
`timeout`, ...). A missing token is refused before any connection is attempted.

## Binding it into DSH

DSH mounts MCP servers through its in-box MCP client bridge, `@deepseek-ai/dsh-mcp-client`
(the row `windows-mcp-bridge` in the desktop profile is the same plugin, configured for
Windows-MCP). Tool names become `mcp__<serverName>__<ToolName>`.

Rows are read at boot from `$DSH_HOME/profiles/<profile>/cordis.patch.yml`. Add this block, then
restart DSH — a patch replaces the whole `config`, and a running DSH has no
mid-session bind path:

```yaml
- insert:
    - id: ab.cde
      name: "@deepseek-ai/dsh-mcp-client"
      disabled: false
      config:
        serverName: ab-cde
        transport: stdio
        command: 'C:\Program Files\nodejs\node.exe'
        args:
          - 'C:\path\to\AB.CDE\plugins\dsh\server.mjs'
          - '--home'
          - 'C:\path\to\isolated-bridge-home'
        toolCallTimeoutMs: 30000
        failOnStartupError: false
```

Then the session gains `mcp__ab-cde__bridge_send`, `mcp__ab-cde__bridge_inbox`,
`mcp__ab-cde__bridge_peers`, `mcp__ab-cde__bridge_ping`.

Other MCP clients (Claude Code, Cursor, Codex) can mount the same server from
[`.mcp.json`](.mcp.json); nothing in this package is DSH-specific except the identity variables.

### Two facts that decide whether it works

1. **The broker must already be running** for the endpoint this client derives: with `--home DIR`
   the endpoint is `\\.\pipe\agent-bridge-<sha256(DIR lowercase)[0:12]>-p2` on Windows and
   `DIR/bridge-p2.sock` elsewhere, exactly like `resolvePipePath()` in
   `src/core/paths.ts:35-51`. The broker is started by agent-bridge itself; this plugin never starts it.
2. **A duplicate name retires the older connection.** The broker lets a newer connection take over a
   name and its queued mail (`src/core/broker.ts:2427`), sending `replaced` to the old one. The MCP
   server reconnects on the next call after that (tests 35-37), so a concurrent `cli.mjs` run costs
   one reconnection, not a dead server.

## Verification

```bash
node test.mjs
```

38 checks, no network, no real keys, no port 4777: protocol frames, endpoint derivation, handshake,
send/inbox/ack, offline queueing, error-code mapping, unauthorized token, missing broker, the CLI in
subprocesses, and the MCP server over stdio (lazy connect, tools/list, tool calls, retirement and
reconnect). The fake broker enforces the same protocol version and token rules as the real one and is
served on a private pipe/socket in the temp directory.

## Known limitations

- **No live binding in a running session.** The row is evaluated at boot; a session that is already
  running cannot gain these tools without a DSH restart. `agent-bridge install` will not add the row
  either (it skips `dsh` on purpose), so binding is this manual profile edit.
- **Not tested against a live broker.** The suite runs offline; the first live call should be
  `node cli.mjs ping` against the operator's isolated home. The wire shapes come from the fork's
  `RequestMap` (`src/core/protocol.ts:272-350`), but a version mismatch would surface as
  `protocol_mismatch` at handshake.
- **Text bodies only**, one message per call, no attachments, conversations, reply threading,
  jobs, approvals or sibling delegation — those ops exist in the protocol and are deliberately not
  exposed here.
- **No mailbox drain on startup**: unread mail is read only when a tool call asks for it.
