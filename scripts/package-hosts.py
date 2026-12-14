"""Package clean, relocatable AB.CDE builds without installed host configuration."""
from pathlib import Path
import argparse, hashlib, json, shutil, subprocess, zipfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT / "package.json").read_text())["version"]
REPO = "https://github.com/Rehcerphs/AB.CDE"


def write(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def package(out):
    out = out.resolve()
    if out.is_relative_to(ROOT):
        raise ValueError("Choose a new directory outside the checkout")
    out.mkdir(parents=True, exist_ok=False)
    stage = out / "hosts"
    for host in ("codex", "antigravity", "dsh"):
        source = ROOT / "plugins" / host
        dest = stage / host
        paths = subprocess.check_output(["git", "ls-files", "-z", "--", "."], cwd=source).decode().split("\0")
        for rel in filter(None, paths):
            if rel.startswith("dist/"):
                continue
            (dest / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source / rel, dest / rel)
        if host != "dsh":
            dist = dest / "dist"
            for file in (source / "dist").glob("*.mjs"):
                dist.mkdir(exist_ok=True)
                shutil.copyfile(file, dist / file.name)
            shutil.copytree(source / "dist/chunks", dist / "chunks")
            shutil.copyfile(source / "dist/THIRD_PARTY_NOTICES.md", dist / "THIRD_PARTY_NOTICES.md")
            # The plugin output can contain assets retained for older live sessions.
            shutil.copytree(ROOT / "node_modules/.cache/dashboard-web", dist / "dashboard",
                            ignore=shutil.ignore_patterns("*.map"))
            if (dist / "dashboard/index.html").read_bytes() != (source / "dist/dashboard/index.html").read_bytes():
                raise RuntimeError("Rebuild all hosts before packaging")
            for required in ("server.mjs", "worker.mjs", "cli.mjs", "antigravity-sidecar.mjs"):
                subprocess.run(["node", "--check", str(dist / required)], check=True)
        manifest = dest / (".codex-plugin/plugin.json" if host == "codex" else "plugin.json")
        plugin = json.loads(manifest.read_text(encoding="utf-8"))
        if plugin["version"] != VERSION:
            raise ValueError(host + " version mismatch")
        plugin["name"] = "ab.cde"
        if host == "codex":
            plugin["homepage"] = plugin["repository"] = REPO
            plugin["interface"].update(displayName="AB.CDE", websiteURL=REPO,
                shortDescription="Coordinate local coding sessions across harnesses")
            for group in plugin["hooks"]["hooks"].values():
                for row in group:
                    for hook in row["hooks"]:
                        if hook.get("server") == "agent-bridge":
                            hook["server"] = "ab-cde"
            config = dest / ".mcp.json"
            data = json.loads(config.read_text())
            servers = data["mcpServers"]
            servers["ab-cde"] = servers.pop("agent-bridge")
            write(config, data)
        write(manifest, plugin)
    for name in ("LICENSE", "README.md", "README.agent-bridge.md", "THIRD_PARTY_NOTICES.md"):
        shutil.copyfile(ROOT / name, stage / name)
    shutil.copyfile(ROOT / "docs/ANTIGRAVITY_WAKER.md", stage / "ANTIGRAVITY_WAKER.md")
    archive = out / f"AB.CDE-{VERSION}-three-host-builds.zip"
    with zipfile.ZipFile(archive, "x", zipfile.ZIP_DEFLATED) as z:
        for path in sorted(stage.rglob("*")):
            if path.is_file():
                z.write(path, path.relative_to(stage).as_posix())
    with zipfile.ZipFile(archive) as z:
        if z.testzip() is not None:
            raise RuntimeError("Archive verification failed")
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    archive.with_suffix(".zip.sha256").write_text(f"{digest}  {archive.name}\n")
    print(archive, digest)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    package(parser.parse_args().output)
