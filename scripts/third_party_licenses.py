"""Write THIRD-PARTY-LICENSES.txt for the packaged app from the build manifests and installed packages.

Run after the frontend build (its Vite plugin writes build-meta/frontend-packages.json) and
before electron-builder, with the Python that PyInstaller packages the backend from (the
backend's runtime packages are read from its installed metadata):

    backend/.venv/bin/python scripts/third_party_licenses.py     # make electron-build
    python scripts/third_party_licenses.py                       # release.yml

Output: build-meta/THIRD-PARTY-LICENSES.txt (electron-builder.yml copies it into the app's
resources). What is listed:
- Interface: the npm packages whose code is in the bundle (from the Vite plugin, so only what
  Rollup kept), the CSS packages index.css imports, shadcn/ui's copied code, the Geist fonts.
- Desktop shell: Electron and the production dependencies of the root package.json (what
  electron-builder packs into app.asar).
- Backend: CPython, the PyInstaller bootloader, the runtime closure of backend/requirements.txt
  plus packages found in the frozen backend via PyInstaller and wheel records, and the
  native libraries those wheels carry (`.dylibs/`, `<name>.libs/`). A library in those directories
  that this script does not know fails the run. Add it to NATIVE_LIBS with its license text in
  scripts/licenses/. Review other linked libraries in build-meta/backend-packages.json.

Use the same PyInstaller environment that produced the backend.
"""

from __future__ import annotations

import argparse
import ast
import json
import platform
import re
import sys
import sysconfig
from dataclasses import dataclass, field
from importlib import metadata
from pathlib import Path

from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

ROOT = Path(__file__).resolve().parent.parent
TEXTS = ROOT / "scripts" / "licenses"
DEFAULT_OUT = ROOT / "build-meta" / "THIRD-PARTY-LICENSES.txt"

LICENSE_FILE = re.compile(r"^(LICEN[CS]E|COPYING|NOTICE|COPYRIGHT)([._-].*)?$", re.I)

# Native libraries bundled inside wheels, by file name -> (component, license, texts in TEXTS).
# Upstream texts, fetched once from each project's repository (see scripts/licenses/README.md).
NATIVE_LIBS: list[tuple[re.Pattern[str], str, str, tuple[str, ...]]] = [
    (re.compile(r"^libpq\b"), "libpq (PostgreSQL client library)", "PostgreSQL", ("postgresql.txt",)),
    (re.compile(r"^lib(ssl|crypto)\b"), "OpenSSL 3", "Apache-2.0", ("openssl.txt",)),
    (re.compile(r"^lib(krb5|krb5support|k5crypto|gssapi_krb5|com_err)\b"), "MIT Kerberos",
     "MIT and others (see text)", ("krb5.txt",)),
    (re.compile(r"^lib(ldap|lber)\b"), "OpenLDAP", "OLDAP-2.8",
     ("openldap-license.txt", "openldap-copyright.txt")),
    (re.compile(r"^libsasl2\b"), "Cyrus SASL", "BSD-Attribution-HPND-disclaimer", ("cyrus-sasl.txt",)),
    (re.compile(r"^libpcre\b"), "PCRE", "BSD-3-Clause", ("pcre.txt",)),
    (re.compile(r"^libcrypt\b"), "libxcrypt", "LGPL-2.1-or-later and others (see text)",
     ("libxcrypt-licensing.txt", "libxcrypt-copying.txt")),
    (re.compile(r"^libkeyutils\b"), "keyutils", "LGPL-2.1-or-later", ("keyutils.txt",)),
    (re.compile(r"^libselinux\b"), "libselinux", "Public domain", ("libselinux.txt",)),
    (re.compile(r"^(msvcp|vcruntime|concrt)140", re.I), "Microsoft Visual C++ runtime",
     "Microsoft Visual C++ Redistributable terms", ("msvc-runtime.txt",)),
]


@dataclass
class Entry:
    name: str
    version: str = ""
    license: str = ""
    source: str = ""
    note: str = ""
    texts: list[tuple[str, str]] = field(default_factory=list)  # (file name, text)


class Missing(Exception):
    pass


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8", errors="replace").strip()


def _license_files(folder: Path) -> list[tuple[str, str]]:
    return [(p.name, _read(p)) for p in sorted(folder.iterdir())
            if p.is_file() and LICENSE_FILE.match(p.name)]


# ── npm ─────────────────────────────────────────────────────────────

def _npm_license(pkg: dict) -> str:
    lic = pkg.get("license") or pkg.get("licenses") or ""
    if isinstance(lic, dict):
        lic = lic.get("type", "")
    if isinstance(lic, list):
        lic = " OR ".join(x.get("type", "") if isinstance(x, dict) else str(x) for x in lic)
    return str(lic)


def _npm_source(pkg: dict) -> str:
    repo = pkg.get("repository") or ""
    if isinstance(repo, dict):
        repo = repo.get("url", "")
    repo = re.sub(r"^git\+|\.git$", "", str(repo))
    if repo.startswith("github:"):
        repo = "https://github.com/" + repo[len("github:"):]
    elif re.fullmatch(r"[\w.-]+/[\w.-]+", repo):
        repo = "https://github.com/" + repo
    return repo or str(pkg.get("homepage") or "")


def npm_entry(folder: Path) -> Entry:
    pkg = json.loads((folder / "package.json").read_text(encoding="utf-8"))
    texts = _license_files(folder)
    return Entry(pkg["name"], pkg.get("version", ""), _npm_license(pkg), _npm_source(pkg), texts=texts)


def _resolve(name: str, start: Path, top: Path) -> Path | None:
    """Node's lookup: <dir>/node_modules/<name> from `start` up to `top`."""
    folder = start
    while True:
        candidate = folder / "node_modules" / name
        if (candidate / "package.json").is_file():
            return candidate
        if folder == top or folder.parent == folder:
            return None
        folder = folder.parent


def npm_production_tree(top: Path) -> list[Path]:
    """The production dependencies of top/package.json, as installed (what electron-builder packs)."""
    top = top.resolve()
    seen: dict[Path, None] = {}
    todo: list[tuple[str, Path, bool]] = []
    root_pkg = json.loads((top / "package.json").read_text(encoding="utf-8"))
    for key, optional in (("dependencies", False), ("optionalDependencies", True)):
        todo += [(n, top, optional) for n in root_pkg.get(key, {})]
    while todo:
        name, start, optional = todo.pop()
        folder = _resolve(name, start, top)
        if folder is None:
            if optional:
                continue
            raise Missing(f"npm package {name} (needed from {start}) is not installed; run npm ci")
        folder = folder.resolve()
        if folder in seen:
            continue
        seen[folder] = None
        pkg = json.loads((folder / "package.json").read_text(encoding="utf-8"))
        for key, opt in (("dependencies", False), ("optionalDependencies", True)):
            todo += [(n, folder, opt) for n in pkg.get(key, {})]
    return sorted(seen, key=lambda p: str(p).lower())


# ── Python ──────────────────────────────────────────────────────────

def python_runtime(requirements: Path) -> list[metadata.Distribution]:
    """The installed distributions backend/requirements.txt needs on this machine."""
    todo: list[tuple[Requirement, frozenset[str]]] = []
    for line in requirements.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if line:
            todo.append((Requirement(line), frozenset()))
    seen: dict[str, metadata.Distribution] = {}
    expanded: set[tuple[str, frozenset[str]]] = set()
    while todo:
        req, extras = todo.pop()
        if req.marker and not any(req.marker.evaluate({"extra": e}) for e in (extras or {""})):
            continue
        key = canonicalize_name(req.name)
        try:
            dist = seen.get(key) or metadata.distribution(req.name)
        except metadata.PackageNotFoundError as e:
            raise Missing(f"Python package {req.name} is not installed in {sys.prefix}") from e
        if not req.specifier.contains(dist.version, prereleases=True):
            raise Missing(f"Installed {req.name} {dist.version} does not satisfy {req}")
        seen[key] = dist
        context = (key, frozenset(req.extras))
        if context in expanded:
            continue
        expanded.add(context)
        todo += [(Requirement(r), context[1]) for r in dist.requires or []]
    return sorted(seen.values(), key=lambda d: canonicalize_name(d.metadata["Name"]))


def frozen_inputs(backend: Path) -> list[tuple[str, str, str]]:
    """Pair the actual embedded modules and onedir files with PyInstaller's recorded source paths."""
    from PyInstaller.archive.readers import CArchiveReader, PKG_ITEM_PYZ

    build = backend / "build/ohm-backend"
    dist = backend / "dist/ohm-backend"
    exe = dist / ("ohm-backend.exe" if sys.platform == "win32" else "ohm-backend")
    if not exe.is_file() or not (build / "PYZ-00.toc").is_file() or not (build / "COLLECT-00.toc").is_file():
        raise Missing("Build the backend first with scripts/build_backend.py")
    archive = CArchiveReader(str(exe))
    names = [name for name, row in archive.toc.items() if row[-1] == PKG_ITEM_PYZ]
    if len(names) != 1:
        raise Missing(f"Expected one embedded Python archive, found {names}")
    modules = set(archive.open_embedded_archive(names[0]).toc)
    _, pyz = ast.literal_eval(_read(build / "PYZ-00.toc"))
    (collected,) = ast.literal_eval(_read(build / "COLLECT-00.toc"))
    if not modules or modules != {name for name, _, _ in pyz}:
        raise Missing("Frozen backend modules differ from the PyInstaller manifest")
    if any(m == "duckdb.experimental.spark" or m.startswith("duckdb.experimental.spark.") for m in modules):
        raise Missing("Unexpected DuckDB Spark adapter in the frozen backend")
    for name, _, kind in collected:
        if kind in {"EXTENSION", "BINARY"} and not (dist / "_internal" / name).is_file():
            raise Missing(f"Missing frozen backend binary: {name}")
    return pyz + collected


def frozen_distributions(inputs: list[tuple[str, str, str]],
                         installed: list[metadata.Distribution]) -> list[metadata.Distribution]:
    """Find wheel owners even for optional imports absent from requirements.txt."""
    sources = {Path(src) for _, src, kind in inputs
               if src and kind != "SYMLINK" and {"site-packages", "dist-packages"}.intersection(Path(src).parts)}
    found = []
    for dist in installed:
        owned = {Path(dist.locate_file(f)) for f in dist.files or []}
        if sources.intersection(owned):
            found.append(dist)
            sources.difference_update(owned)
    if sources:
        raise Missing("No wheel record for frozen inputs: " + ", ".join(map(str, sorted(sources))))
    return found


def _dist_license(dist: metadata.Distribution) -> str:
    md = dist.metadata
    expr = md.get("License-Expression")
    if expr:
        return expr
    classifiers = [c.split(" :: ")[-1] for c in md.get_all("Classifier") or []
                   if c.startswith("License :: ") and c.count("::") >= 2]
    if classifiers:
        return " / ".join(classifiers)
    return (md.get("License") or "").strip().splitlines()[0] if md.get("License") else ""


def _dist_source(dist: metadata.Distribution) -> str:
    urls = dict(u.split(", ", 1) for u in dist.metadata.get_all("Project-URL") or [] if ", " in u)
    for key in ("Source", "Source Code", "Repository", "Code", "GitHub", "Homepage", "homepage"):
        if key in urls:
            return urls[key]
    return dist.metadata.get("Home-page") or ""


def python_entry(dist: metadata.Distribution) -> Entry:
    texts = []
    for f in dist.files or []:
        parts = f.parts
        if parts[:3] == ("duckdb", "experimental", "spark"):
            continue  # frozen_inputs verifies that this optional adapter was excluded.
        # Include notices for vendored code, e.g. setuptools/_vendor.
        if LICENSE_FILE.match(f.name) and parts[0] != "..":
            texts.append((f.as_posix(), _read(Path(dist.locate_file(f)))))
    return Entry(dist.metadata["Name"], dist.version, _dist_license(dist), _dist_source(dist),
                 texts=texts)


def native_component(file_name: str) -> str | None:
    """The NATIVE_LIBS component a bundled shared library belongs to (None = unknown)."""
    for pattern, component, _lic, _texts in NATIVE_LIBS:
        if pattern.search(file_name):
            return component
    return None


def native_libs(dists: list[metadata.Distribution]) -> tuple[dict[str, list[str]], list[str]]:
    """Shared libraries the wheels bundle, grouped by NATIVE_LIBS component; unknown file names."""
    found: dict[str, list[str]] = {}
    unknown: list[str] = []
    for dist in dists:
        for f in dist.files or []:
            folder = f.parts[-2] if len(f.parts) > 1 else ""
            if not (folder == ".dylibs" or folder.endswith(".libs")):
                continue
            if not re.search(r"\.(so(\.\d+)*|dylib|dll)$", f.name, re.I):
                continue
            component = native_component(f.name)
            if component:
                found.setdefault(component, []).append(f"{dist.metadata['Name']}: {f.name}")
            else:
                unknown.append(f"{dist.metadata['Name']}: {'/'.join(f.parts)}")
    return found, unknown


def cpython_license() -> Path:
    base = Path(sys.base_prefix)
    candidates = [base / "LICENSE.txt",
                  Path(sysconfig.get_path("stdlib", vars={"installed_base": str(base)})) / "LICENSE.txt",
                  base / "lib" / f"python{sys.version_info.major}.{sys.version_info.minor}" / "LICENSE.txt"]
    for c in candidates:
        if c.is_file():
            return c
    raise Missing(f"CPython's LICENSE.txt not found under {base}")


# ── Output ──────────────────────────────────────────────────────────

RULE = "=" * 78
THIN = "-" * 78


def render(sections: list[tuple[str, list[Entry]]]) -> str:
    head = [
        "Mimir Poker: third-party licenses",
        "",
        "The license texts of the third-party components this build of Mimir Poker bundles,",
        "listed by part of the app. NOTICE summarizes the main components. LICENSE is",
        "Mimir Poker's own license (AGPL-3.0-only).",
        f"Generated at build time for {platform.system()} {platform.machine()} by",
        "scripts/third_party_licenses.py.",
        "",
    ]
    for title, entries in sections:
        head.append(f"  {title}: {len(entries)} components")
    out = ["\n".join(head)]
    for title, entries in sections:
        out.append(f"\n\n{RULE}\n{title.upper()}\n{RULE}")
        for e in entries:
            lines = [f"\n{THIN}", f"{e.name} {e.version}".rstrip(), f"License: {e.license or 'see text'}"]
            if e.source:
                lines.append(f"Source: {e.source}")
            if e.note:
                lines.append(e.note)
            lines.append(THIN)
            for name, text in e.texts:
                if len(e.texts) > 1:
                    lines.append(f"\n[{name}]\n")
                lines.append(text)
            out.append("\n".join(lines))
    return "\n".join(out).rstrip() + "\n"


def collect() -> tuple[list[tuple[str, list[Entry]]], list[str]]:
    problems: list[str] = []

    # Interface
    meta = ROOT / "build-meta" / "frontend-packages.json"
    if not meta.is_file():
        raise Missing(f"{meta.relative_to(ROOT)} is missing: build the frontend first (npm run build)")
    interface = [Entry(**e) for e in json.loads(_read(meta)).get("entries", [])]
    if not interface:
        raise Missing("No interface notices. Rebuild the frontend with npm run build")

    # Desktop shell
    electron = npm_entry(ROOT / "node_modules" / "electron")
    electron.note = ("Electron ships Chromium and Node.js; their notices are in LICENSE.electron.txt and\n"
                     "LICENSES.chromium.html: next to this file on macOS, in the app's folder (one up from\n"
                     "resources/) on Windows and Linux.")
    shell = [electron] + [npm_entry(f) for f in npm_production_tree(ROOT)]

    # Backend
    inputs = frozen_inputs(ROOT / "backend")
    runtime = python_runtime(ROOT / "backend" / "requirements.txt")
    frozen = frozen_distributions(inputs, list(metadata.distributions()))
    by_name = {canonicalize_name(d.metadata["Name"]): d for d in runtime + frozen}
    dists = [by_name[name] for name in sorted(by_name)]
    # Keep a per-build inventory, including shared libraries linked from outside wheels.
    binaries = sorted(name for name, _, kind in inputs if kind in {"EXTENSION", "BINARY"})
    inventory = {
        "wheels": sorted(f"{d.metadata['Name']}=={d.version}" for d in frozen),
        "binaries": binaries,
    }
    (ROOT / "build-meta/backend-packages.json").write_text(
        json.dumps(inventory, indent=2) + "\n", encoding="utf-8")
    backend = [Entry("CPython", platform.python_version(), "PSF-2.0", "https://github.com/python/cpython",
                     texts=[("LICENSE.txt", _read(cpython_license()))])]
    try:
        pyinstaller = metadata.distribution("pyinstaller")
    except metadata.PackageNotFoundError as e:
        raise Missing("PyInstaller is not installed here; run with the Python that builds the backend") from e
    boot = python_entry(pyinstaller)
    boot.name, boot.license = "PyInstaller bootloader", "GPL-2.0-or-later WITH Bootloader-exception"
    boot.note = "Only the bootloader ships in the app; the exception allows that under any license."
    backend.append(boot)
    backend += [python_entry(d) for d in dists]
    found, unknown = native_libs(dists)
    wheel_components = set(found)
    for name in binaries:
        component = native_component(Path(name).name)
        if component and component not in wheel_components:
            found.setdefault(component, []).append(name)
    problems += [f"native library not in NATIVE_LIBS: {u}" for u in unknown]
    for pattern, component, lic, texts in NATIVE_LIBS:
        if component in found:
            backend.append(Entry(component, license=lic,
                                 note="Bundled as: " + ", ".join(sorted(found[component])),
                                 texts=[(t, _read(TEXTS / t)) for t in texts]))

    sections = [("Interface", interface), ("Desktop shell", shell), ("Backend", backend)]
    for _title, entries in sections:
        problems += [f"no license text: {e.name} {e.version} ({e.license or 'no license field'})"
                     for e in entries if not e.texts or any(not text.strip() for _, text in e.texts)]
    return sections, problems


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = ap.parse_args(argv)
    try:
        sections, problems = collect()
    except Missing as e:
        print(f"third_party_licenses: {e}", file=sys.stderr)
        return 1
    if problems:
        print("third_party_licenses: cannot write a complete file:", *problems, sep="\n  ", file=sys.stderr)
        return 1
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(render(sections), encoding="utf-8")
    count = sum(len(e) for _t, e in sections)
    print(f"third_party_licenses: {count} components -> {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
