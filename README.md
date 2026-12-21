<p align="center">
  <img src="apps/dashboard/public/brand/abcde-icon.svg" width="120" alt="AB.CDE bridge logo">
</p>

# AB.CDE

AB.CDE gives you one local dashboard to find coding agents by project, exchange messages, and follow delegated work. It is a development fork of [Agent Bridge by rennerdo30](https://github.com/rennerdo30/agent-bridge), which provides the broker, local and paired-PC messaging, guarded delegation, and searchable history.

The original project was archived on December 9, 2026. This fork continues development independently. AB.CDE 0.34.2 includes the [Windows tray](docs/WINDOWS_TRAY.md) for dashboard access, server controls and local updates.

[Read the original Agent Bridge README](README.agent-bridge.md)

## The dashboard

These screenshots show an earlier dashboard with sample data. The instructions use the current navigation.

### Find a chat

Choose a harness and active project on **Agents**, then open the exact chat you want to message. A project appears after one of its chats connects. If it is missing, **Project missing?** gives you a connection prompt to use in a chat in that project.

![Agents page with harness and active project filters and four sample sessions](docs/images/abcde/agents.jpg)

### Send a message

**Bridge** keeps drafts by recipient so you can switch between chats without losing your place. A send receipt shows that Bridge stored the message. For older messages, the timestamp includes the date. Choose **Inbox** and select a session to see incoming messages without marking them read.

![Communication page showing a conversation, recipient selector, and message draft](docs/images/abcde/communication.jpg)

### Follow a run

**Development** shows recorded runs, their status and owner, and older history. Open a run to see its details or message a local owner. **Collaboration** links project folders and controls read-only context sharing for selected sessions. **Workspace** shows file and folder references, Git changes and worktrees.

![Tasks page showing a running review, its owner, and completed runs](docs/images/abcde/tasks.jpg)

## Try it locally

Use **Node.js 24 or newer** and npm.

```sh
git clone https://github.com/Rehcerphs/AB.CDE.git
cd AB.CDE
npm ci
npm run build:dashboard
node scripts/fork-preview.mjs
```

Open the local URL printed by the preview. It uses sample peers and its own temporary data directory, so you can try the interface before connecting real chats.

## Connect a real chat

1. Run `npm run build` from the AB.CDE development checkout to build the dashboard and host bundles.
2. Start the dashboard with the built CLI. This Windows PowerShell example uses a separate AB.CDE data directory and port.

   ```powershell
   $env:AGENT_BRIDGE_HOME = Join-Path $env:LOCALAPPDATA 'AB-CDE'
   node plugins/codex/dist/cli.mjs ui --port=4778
   ```

3. Point the host's AB.CDE plugin at the same `AGENT_BRIDGE_HOME`. Reloading or opening a new chat may be required for the host to pick up its MCP configuration. DeepSeek Harness has its own profile-based setup in [plugins/dsh](plugins/dsh/README.md).
4. Open a chat in the project, check its AB.CDE connection, then select the harness and project in **Agents**.

For the original release's installation steps, host support matrix, and security guidance, see the [original README](README.agent-bridge.md) and [upstream documentation](https://agent-bridge.renner.dev/overview/).

## License and credit

AB.CDE builds on rennerdo30's Agent Bridge and retains its [MIT license](LICENSE). See the [third-party notices](THIRD_PARTY_NOTICES.md) for bundled dependencies.
