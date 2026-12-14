"""Export committed source + filtered Git history without installs or live state.

Usage: python scripts/package-migration.py --output C:\\Migration\\AB-CDE
Requires Python 3.11+ and Git. Never exports uncommitted files or the stash.
"""
import argparse
import csv
import hashlib
import io
import json
from pathlib import Path
import shutil
import stat
import subprocess
import tarfile
import tempfile
import zipfile


EXCLUDES = [
    ":(exclude,glob)plugins/*/dist/**",
    ":(exclude,glob)test/.*/**",
    ":(exclude,glob)**/node_modules/**",
    ":(exclude,glob)**/.env",
    ":(exclude,glob)**/.env.local",
    ":(exclude,glob)**/token",
    ":(exclude,glob)**/dashboard-key",
]


def git(repo, *args, **kwargs):
    return subprocess.run(["git", "-C", str(repo), *args], check=True,
                          stdout=kwargs.pop("stdout", subprocess.PIPE),
                          stderr=subprocess.PIPE, **kwargs)


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def original_marks(path):
    result = {}
    commit = False
    mark = None
    with path.open("rb") as stream:
        while line := stream.readline():
            if line.startswith(b"data "):
                stream.seek(int(line[5:].strip()), 1)
            elif line.startswith(b"commit "):
                commit, mark = True, None
            elif line == b"blob\n":
                commit = False
            elif commit and line.startswith(b"mark "):
                mark = line.split()[1].decode()
            elif commit and mark and line.startswith(b"original-oid "):
                result[mark] = line.split()[1].decode()
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    repo = Path(__file__).resolve().parents[1]
    output = args.output.resolve()
    if output == repo or repo in output.parents:
        raise SystemExit("Output must be outside the source repository.")
    output.mkdir(parents=True, exist_ok=True)
    archive = output / "AB-CDE-migration.zip"
    if archive.exists():
        raise SystemExit("Migration archive already exists; choose a fresh output directory.")
    if git(repo, "status", "--porcelain").stdout.strip():
        raise SystemExit("Commit/checkpoint changes first; migration exports committed source only.")
    branch = git(repo, "branch", "--show-current").stdout.decode().strip()
    if not branch:
        raise SystemExit("A named source branch is required.")
    original = git(repo, "rev-parse", "HEAD").stdout.decode().strip()
    temp_base = Path(tempfile.gettempdir()).resolve()
    stage = Path(tempfile.mkdtemp(prefix="abcde-migration-", dir=temp_base)).resolve()
    try:
        bare = stage / "history.git"
        git(stage, "init", "--bare", str(bare))
        export = stage / "source.export"
        with export.open("wb") as stream:
            git(repo, "fast-export", "--show-original-ids", branch, "--", ".", *EXCLUDES, stdout=stream)
        imported = stage / "imported.marks"
        with export.open("rb") as stream:
            git(bare, "fast-import", "--quiet", "--export-marks=" + str(imported), stdin=stream)
        portable = git(bare, "rev-parse", "refs/heads/" + branch).stdout.decode().strip()
        git(bare, "symbolic-ref", "HEAD", "refs/heads/" + branch)
        bundle = output / "source-history.bundle"
        git(bare, "bundle", "create", str(bundle), branch)
        git(bare, "bundle", "verify", str(bundle))
        restore = stage / "restore-check"
        git(stage, "clone", "--quiet", "--no-checkout", "--branch", branch, str(bundle), str(restore))
        restored = git(restore, "rev-parse", "HEAD").stdout.decode().strip()
        if restored != portable:
            raise RuntimeError("Bundle restoration differs from exported commit.")
        before = original_marks(export)
        after = dict(line.split() for line in imported.read_text().splitlines())
        mapping = output / "COMMIT_MAP.csv"
        with mapping.open("w", newline="", encoding="utf-8") as stream:
            writer = csv.writer(stream)
            writer.writerow(["original_commit", "portable_commit"])
            writer.writerows((value, after[key]) for key, value in before.items() if key in after)
        manifest = {
            "project": "AB:CDE", "source_branch": branch,
            "original_commit": original, "portable_commit": portable,
            "fork": "https://github.com/Rehcerphs/agent-bridge",
            "excluded_pathspecs": EXCLUDES,
            "history": "Filtered current branch ancestry; rewritten IDs mapped in COMMIT_MAP.csv; no stash or unrelated branches.",
            "live_state": "No installed profiles, default Bridge home, credentials, account state, dependencies or running-process state are imported.",
            "fixtures": "Shipped upstream test fixtures (including fixture SQLite databases/certificates) are retained; test-run scratch directories are excluded.",
            "dsh": "Draft package, 38 offline checks passed, unreviewed and not installed. Live selected-session exchange unproved.",
            "bundle_restore_check": "passed", "zip_crc_check": "pending",
            "bundle_sha256": sha(bundle),
        }
        readme = output / "MIGRATION.md"
        readme.write_text('''# AB:CDE migration

Start with `source/docs/handoff/2026-11-28/START_HERE.md`.
This is a development-source migration, not a deployed or installed release.

## Restore Git history (recommended)

Run from the extracted package, choosing an empty destination outside any active server:

```powershell
git clone --branch feat/context-workspace .\\source-history.bundle C:\\YourNewLocation\\agent-bridge
Set-Location C:\\YourNewLocation\\agent-bridge
git remote rename origin migration-bundle
git remote add origin https://github.com/Rehcerphs/agent-bridge.git
git remote add upstream https://github.com/rennerdo30/agent-bridge.git
npm ci
npm run typecheck
npm run typecheck:dashboard
node scripts/test.mjs all test/communication-view.test.ts test/context-dashboard.test.ts test/dashboard-assets.test.ts test/extensions-dashboard.test.ts test/extension-settings-page.test.ts test/extensions.test.ts
node plugins/dsh/test.mjs
npm run build
```

Use Node 24+ and Git; the preparing host used Node24.21.0 / npm11.19.0.
Python3.11+ is needed only to recreate this migration package.
Dependencies must be downloaded through npm on the destination.
For a source-only restore, `source/` is the same filtered tip tree without Git metadata.
The exported history omits generated plugin bundles and tracked test-run scratch
state, so commit IDs differ from GitHub. COMMIT_MAP.csv preserves original IDs.
Do not force-push this rewritten branch over the original fork.
Keep the old checkout intact until the new one is independently validated.

## Open an isolated preview

```powershell
node scripts/fork-preview.mjs --lifetime-ms=3600000
```

Open the login URL printed locally. It is ephemeral and is not included here.
The preview has synthetic peers, fake model/account readers, a private home and
a temporary port. It does not install into any host or migrate live conversations.
No server starts during extraction, Git restoration, dependency install or build.

## DSH and real test

The DSH client is a checkpointed draft, not accepted, bundled, or installed.
Read plugins/dsh/README.md and the handoff before configuring a profile.
Update all example absolute paths for the new machine. Do not copy tokens from
the old default Bridge home or assume profile activation is per-session consent.
The selected live session was session-7bb3a591-463b-4c09-9cb8-085e119bb6e3;
its continued existence and supported binding must be rechecked after migration.
No DSH restart or ARM activation is authorized by this package.

Installed server at4777 and other host state remain on the old machine and were
not migrated. Use fresh credentials only in an explicitly chosen new runtime.
Project linking and agent action drawers remain unfinished.
''', encoding="utf-8")
        tar_path = stage / "source.tar"
        with tar_path.open("wb") as stream:
            git(bare, "archive", "--format=tar", branch, stdout=stream)
        hashes = []
        with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as target:
            with tarfile.open(tar_path) as source:
                for member in source:
                    if member.isdir():
                        continue
                    if not member.isfile() or member.name.startswith("/") or ".." in Path(member.name).parts:
                        raise RuntimeError("Unsupported source archive entry: " + member.name)
                    content = source.extractfile(member).read()
                    name = "source/" + member.name
                    target.writestr(name, content)
                    hashes.append((name, hashlib.sha256(content).hexdigest()))
            for file in [bundle, mapping, readme]:
                target.write(file, file.name)
                hashes.append((file.name, sha(file)))
            manifest["source_file_count"] = len(hashes) - 3
            manifest["zip_crc_check"] = "passed after archive validation"
            target.writestr("MANIFEST.json", json.dumps(manifest, indent=2) + "\n")
            target.writestr("FILES.sha256", "".join(digest + "  " + name + "\n" for name, digest in hashes))
        with zipfile.ZipFile(archive) as verify:
            if verify.testzip() is not None:
                raise RuntimeError("ZIP CRC check failed.")
            for name, digest in hashes:
                if hashlib.sha256(verify.read(name)).hexdigest() != digest:
                    raise RuntimeError("ZIP content hash mismatch: " + name)
        (output / "MANIFEST.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        digest = sha(archive)
        (output / "SHA256SUMS.txt").write_text(digest + "  " + archive.name + "\n", encoding="ascii")
        print(json.dumps({"archive": str(archive), "bytes": archive.stat().st_size,
                          "sha256": digest, "original_commit": original,
                          "portable_commit": portable, "source_files": manifest["source_file_count"],
                          "restore": "passed", "archive_hashes": "passed"}))
    finally:
        # Delete only the verified, uniquely created temporary staging directory.
        if stage.parent == temp_base and stage.name.startswith("abcde-migration-"):
            def remove_readonly(function, name, error):
                owned = Path(name).resolve()
                if stage not in owned.parents or not isinstance(error[1], PermissionError):
                    raise error[1]
                # Git pack files are read-only on Windows, including our own clone.
                owned.chmod(owned.stat().st_mode | stat.S_IWUSR)
                function(name)
            shutil.rmtree(stage, onerror=remove_readonly)


if __name__ == "__main__":
    main()
