"""scripts/third_party_licenses.py: the license texts packed into every build.

The native library names below are the ones psycopg2-binary 2.9.13 and pyarrow 25.0.1 wheels carry
on each OS (listed from the wheels, Nov 2026); every one must map to a component with a text.
"""

import importlib.util
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location("third_party_licenses", ROOT / "scripts/third_party_licenses.py")
tpl = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = tpl  # dataclasses look the module up
_spec.loader.exec_module(tpl)

WHEEL_LIBS = {
    # macOS (arm64 and x86_64): psycopg2/.dylibs
    "libcom_err.3.0.dylib": "MIT Kerberos", "libldap.2.dylib": "OpenLDAP", "libpq.5.dylib": "libpq (PostgreSQL client library)",
    "libssl.3.dylib": "OpenSSL 3", "libcrypto.3.dylib": "OpenSSL 3", "libgssapi_krb5.2.2.dylib": "MIT Kerberos",
    "liblber.2.dylib": "OpenLDAP", "libkrb5.3.3.dylib": "MIT Kerberos", "libkrb5support.1.1.dylib": "MIT Kerberos",
    "libk5crypto.3.1.dylib": "MIT Kerberos",
    # Linux (manylinux2014): psycopg2_binary.libs
    "libcom_err-2abe824b.so.2.1": "MIT Kerberos", "libcrypt-bc2db45e.so.1": "libxcrypt",
    "libcrypto-fb8d5b21.so.3": "OpenSSL 3", "libgssapi_krb5-497db0c6.so.2.2": "MIT Kerberos",
    "libk5crypto-b1f99d5c.so.3.1": "MIT Kerberos", "libkeyutils-dfe70bd6.so.1.5": "keyutils",
    "libkrb5-fcafa220.so.3.3": "MIT Kerberos", "libkrb5support-d0bcff84.so.0.1": "MIT Kerberos",
    "liblber-2f335fb0.so.2.0.200": "OpenLDAP", "libldap-d3931cbf.so.2.0.200": "OpenLDAP",
    "libpcre-9513aab5.so.1.2.0": "PCRE", "libpq-a17e3caa.so.5.17": "libpq (PostgreSQL client library)",
    "libsasl2-84219a89.so.3.0.0": "Cyrus SASL", "libselinux-0922c95c.so.1": "libselinux",
    "libssl-8bd944e8.so.3": "OpenSSL 3",
    # Windows: psycopg2_binary.libs, pyarrow.libs
    "libcrypto-3-x64-c1e69c503b8c5d65b13a1737b1a377b0.dll": "OpenSSL 3",
    "libpq-57aee3db831886809f66008e8c98c08b.dll": "libpq (PostgreSQL client library)",
    "libssl-3-x64-e8b9c47c1fb3f52edd82b1663f074db2.dll": "OpenSSL 3",
    "msvcp140-d448dcabdad98c14abc6ff2741df95cd.dll": "Microsoft Visual C++ runtime",
    "msvcp140_atomic_wait-4bec1bd7c3f445519c6c93c879884a89.dll": "Microsoft Visual C++ runtime",
}


@pytest.mark.parametrize("name,component", sorted(WHEEL_LIBS.items()))
def test_every_wheel_library_has_a_component(name, component):
    assert tpl.native_component(name) == component


def test_unknown_library_is_not_guessed():
    assert tpl.native_component("libzstd-1a2b3c.so.1") is None


def test_every_license_text_file_exists():
    names = {t for *_x, texts in tpl.NATIVE_LIBS for t in texts}
    for name in names:
        assert (tpl.TEXTS / name).read_text(encoding="utf-8").strip(), name


def test_backend_runtime_is_requirements_closure():
    names = {d.metadata["Name"].lower().replace("_", "-") for d in tpl.python_runtime(ROOT / "backend/requirements.txt")}
    assert {"fastapi", "duckdb", "pyarrow", "starlette", "pydantic-core", "tzdata"} <= names
    # Build and test tools never ship
    assert not names & {"psycopg2-binary", "pyinstaller", "setuptools", "pytest", "packaging", "altgraph"}


def test_every_backend_package_has_its_license_text():
    for dist in tpl.python_runtime(ROOT / "backend/requirements.txt"):
        entry = tpl.python_entry(dist)
        assert entry.texts, entry.name
        assert entry.license, entry.name


def test_frozen_wheels_include_implicit_imports_and_binaries(tmp_path):
    site = tmp_path / "site-packages"
    sources = [
        ("extra.module", str(site / "extra/module.py"), "PYMODULE"),
        ("native/lib.so", str(site / "native/lib.so"), "BINARY"),
        ("stdlib", str(tmp_path / "lib/stdlib.py"), "PYMODULE"),
        ("namespace", "-", "PYMODULE"),
    ]
    for name, file in (("extra", "extra/module.py"), ("native", "native/lib.so"), ("other", "other.py")):
        info = site / f"{name}-1.dist-info"
        info.mkdir(parents=True)
        # importlib.metadata filters missing files out of a wheel's RECORD.
        (site / file).parent.mkdir(parents=True, exist_ok=True)
        (site / file).touch()
        (info / "METADATA").write_text(f"Name: {name}\nVersion: 1\n")
        (info / "RECORD").write_text(f"{file},,\n")
    installed = list(tpl.metadata.distributions(path=[str(site)]))
    assert {d.name for d in tpl.frozen_distributions(sources, installed)} == {"extra", "native"}
    with pytest.raises(tpl.Missing, match=r"lib\.so"):
        tpl.frozen_distributions(sources, [d for d in installed if d.name != "native"])
    with pytest.raises(tpl.Missing, match="No wheel record"):
        tpl.frozen_distributions(sources, [])


def test_runtime_revisits_a_dependency_requested_with_extras(tmp_path, monkeypatch):
    from types import SimpleNamespace
    deps = {"a": ['extra-package; extra == "optional"'], "extra-package": []}
    monkeypatch.setattr(tpl.metadata, "distribution", lambda name: SimpleNamespace(
        version="1", metadata={"Name": name}, requires=deps[name]))
    req = tmp_path / "requirements.txt"
    req.write_text("a[optional]\na\n")
    assert len(tpl.python_runtime(req)) == 2
    req.write_text("a>=2\na\n")
    with pytest.raises(tpl.Missing, match="does not satisfy"):
        tpl.python_runtime(req)
