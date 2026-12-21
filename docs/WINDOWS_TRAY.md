# AB.CDE for the Windows notification area

Run **AB.CDE.Tray.exe** as your ordinary Windows user. The tray uses the Windows .NET Framework and Node.js 24 or later from Program Files. It runs in your desktop session. It does not install a Windows system service.

Left-click the bridge icon to open the local dashboard in your default browser. Right-click for controls. Check the hidden icons menu if Windows puts it there.

- **Refresh status** checks the broker without starting it. The top line reports the running version and the dashboard port reported by that process. The second line is the release and port selected for the next tray start.
- **Start server** starts a persistent local broker with a dashboard on the selected loopback port. A busy port fails instead of changing the address. A running broker is never replaced by Start.
- **Restart server** and **Stop server** ask the authenticated local daemon to drain. Close dashboard tabs and disconnect agents first. In-flight requests, job records marked running, paired PC links and active phone connections can prevent shutdown. A stale job label can also block shutdown. Review it before retrying. No process is killed. Servers older than 0.34.2 and embedded brokers require shutdown through their original host. An agent connecting later can start its own broker again.
- **Local settings** changes the port for future tray launches. A different port is a new browser origin with its own saved groups and file references. Existing phone configuration may require the original port. Launching the tray at sign-in and starting the server when the tray opens are separate, optional choices. Both default off.
- **Exit tray** leaves the server running. Reopen the executable to reconnect.

## Updates

Use **Install or update from ZIP** with the original AB.CDE three-host ZIP (0.34.2 or newer). Check the SHA-256 value against a trusted release source. A neighboring `.zip.sha256` file can fill the field. A checksum verifies matching bytes and does not authenticate a publisher. Installing a server means trusting its code, which runs with your user permissions.

Releases are unpacked under `%LOCALAPPDATA%\AB-CDE\tray\releases`. Only a validated release becomes the next selection in `tray\settings.json`. Use **Roll back on next start** to switch to the previous choice. Restart when safe. The selection controls the server launched from this tray. It leaves the Windows tray executable, broker data, running sessions, plugin installations and host profiles alone. Rollback does not undo database changes.

## Build and test

After the normal three-host package build, run the following from the repository root with PowerShell 7. Use an absolute path to the ZIP.

```powershell
./scripts/build-tray.ps1 -Bundle $zip -Tests
./.agent-bridge-test/tray-build/TrayChecks.exe $zip
```

The compiled executable includes the ZIP for first use. The fixture runs real local servers with a disposable Bridge home and checks ZIP rejection, update, rollback, port conflicts, shutdown guards, restart and stop. It never opens a user's dashboard. Run `node scripts/verify-dashboard.mjs` for web and port-selection coverage.
