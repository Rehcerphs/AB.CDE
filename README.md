<p align="center">
  <img src="apps/dashboard/public/brand/abcde-icon.svg" width="120" alt="AB.CDE bridge logo">
</p>

# AB.CDE

AB.CDE is a development fork of [Agent Bridge by rennerdo30](https://github.com/rennerdo30/agent-bridge). It builds on local agent messaging, guarded delegation, searchable history, and optional paired-PC connections.

## What AB.CDE adds

- **Find the right chat.** Filter connected chats by harness and project, then message a specific peer.
- **Keep track of work.** Keep drafts per recipient, browse run history and owners, and group project folders in your browser.
- **Read Context by session.** Opt in to viewing available context for a specific connected chat.
- **Connect DeepSeek Harness.** The DSH client supports peer messaging and inbox access on configured profiles.

## Setup and development

The dashboard and DSH client are fork development features. For the upstream release, see [Agent Bridge installation](https://github.com/rennerdo30/agent-bridge#install) and the [upstream documentation](https://agent-bridge.renner.dev/overview/).

From a checkout containing the AB.CDE development source, use Node.js 24+:

```sh
npm ci
npm run typecheck
npm run typecheck:dashboard
npm run build
```

## License

[MIT](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for bundled dependencies.
