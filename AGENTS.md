# AB.CDE agent rules

## This fork

- Read [TENETS.md](TENETS.md) for the feature contract and verification commands.
- Use [Rehcerphs/AB.CDE](https://github.com/Rehcerphs/AB.CDE) for branches and pull requests.
- Treat [Agent Bridge](https://github.com/rennerdo30/agent-bridge) as the archived upstream.
- Use Codex <codex@localhost> as the local fallback author until the user supplies a preferred identity.
- Refer to the owner as the user in handoffs.
- The current Codex session directs the work.
- Keep the installed server and host profiles intact.
- Run tests with isolated homes.

## Delegation

- Preserve delegation between all supported coding CLIs, including the same CLI.
- Never restrict targets by caller kind.
- Preserve depth, slot, ownership and hop guards.

## Changes and verification

- Keep generated `plugins/*/dist` bundles out of feature commits.
- Add focused tests for observable behavior.
- Include the file, test name, issue, owner and weekly review date for each entry in `test/known-flaky.json`.
- Run `node scripts/known-flaky.mjs validate` for changes to that file.
- Never rerun older CI runs that cancel the latest PR checks.
- If a merge queue exists, send follow-up fixes to the integration branch.
- Use Node.js 24 or later.
- Run the relevant checks in [TENETS.md](TENETS.md).
