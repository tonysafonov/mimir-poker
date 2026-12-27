# Sources for bundled license texts

`frontend/scripts/bundled-packages.ts` reads the installed npm package notices for
each Vite build. Both builds add the CSS imports, adapted shadcn/ui components and
the two font credits in `frontend/src/assets/fonts/OFL.txt`. See the
[asset inventory](../../docs/specs/ASSETS.md) for regeneration instructions.

The landing build needs access to the repository root, including `LICENSE`, `NOTICE`,
`package.json` and this directory. A Vercel project rooted at `frontend/` must include
files outside that directory. The source link uses `VERCEL_GIT_COMMIT_SHA` or the
local Git commit. Local previews from archives without a revision link to the
repository root. Deploy from a clean checkout of a publicly available commit.
The build checks the four text files in `dist-landing/` after writing them.

The desktop build passes the interface notices to `scripts/third_party_licenses.py`
in `build-meta/frontend-packages.json`. Use `make electron-build` or, after setup,
`npm run build` on the target OS. Both rebuild the frontend, freeze the backend
with `scripts/build_backend.py` and regenerate the notices before packaging.
The backend check matches the embedded modules to the PyInstaller manifest and
looks up wheel owners of the collected files. Inspect `build-meta/backend-packages.json`
on each OS for changes to the wheels and binary names. Libraries linked statically
inside an extension and the redistribution terms of system libraries still require
separate review. The electron-builder hook checks the copied notices, Electron and
Chromium license files and the absence of npm dependencies in the shell archive.

## Vendored files

These two archives are no longer dependencies in the frontend lockfile.
To verify the copies, check the npm tarball integrity values below, then
compare the extracted files.

* [geist 1.7.0](https://registry.npmjs.org/geist/-/geist-1.7.0.tgz) —
  `sha512-ZaoiZwkSf0DwwB1ncdLKp+ggAldqxl5L1+SXaNIBGkPAqcu+xjVJLxlf3/S8vLt9UHx1xu5fz3lbzKCj5iOVdQ==`.
  The two WOFF2 files in `frontend/src/assets/fonts/` match
  `package/dist/fonts/geist-sans/Geist-Variable.woff2` and
  `package/dist/fonts/geist-mono/GeistMono-Variable.woff2` byte for byte.
  `OFL.txt` preserves `package/LICENSE.txt` with its 2023 Vercel and
  basement.studio credit and adds the 2024 Geist Project Authors credit
  from both font name tables.
* [shadcn 3.8.4](https://registry.npmjs.org/shadcn/-/shadcn-3.8.4.tgz) —
  `sha512-pSad/m1+PGzB0aLsRBV0EkyGg9al1nJqYUuucg6d8v8xZspPZ5/ehGNEp5M4b1KQYqdO5/gGPbkhVbgmXqG9Pw==`.
  `shadcn-ui.txt` matches `package/LICENSE.md`. The body of
  `frontend/src/shadcn-tailwind.css` after the four-line header matches
  `package/dist/tailwind.css`.

## Supplemental notices

The files below supplement installed package notices. The upstream texts were
collected in November 2026. The links identify their repositories, with the
original source revisions unrecorded.

| File | Component | Source |
|---|---|---|
| `postgresql.txt` | libpq | https://github.com/postgres/postgres/blob/master/COPYRIGHT |
| `openssl.txt` | OpenSSL 3 | https://github.com/openssl/openssl/blob/master/LICENSE.txt |
| `krb5.txt` | MIT Kerberos | https://github.com/krb5/krb5/blob/master/NOTICE |
| `openldap-license.txt`, `openldap-copyright.txt` | OpenLDAP | https://github.com/openldap/openldap (`LICENSE`, `COPYRIGHT`) |
| `cyrus-sasl.txt` | Cyrus SASL (Linux) | https://github.com/cyrusimap/cyrus-sasl/blob/master/COPYING |
| `pcre.txt` | PCRE 8 (Linux) | `LICENCE` in pcre-8.45.tar.gz, https://sourceforge.net/projects/pcre/ |
| `libxcrypt-licensing.txt`, `libxcrypt-copying.txt` | libxcrypt (Linux) | https://github.com/besser82/libxcrypt (`LICENSING`, `COPYING.LIB`) |
| `keyutils.txt` | keyutils (Linux) | https://git.kernel.org/pub/scm/linux/kernel/git/dhowells/keyutils.git (`LICENCE.LGPL`) |
| `libselinux.txt` | libselinux (Linux) | https://github.com/SELinuxProject/selinux/blob/main/libselinux/LICENSE |
| `msvc-runtime.txt` | MSVC runtime (Windows, pyarrow) | written here, links Microsoft's redistribution terms |
| `react-remove-scroll-bar.txt` | react-remove-scroll-bar 2.3.8 (npm package has no file) | https://github.com/theKashey/react-remove-scroll-bar/blob/master/LICENSE |
| `lazy-val.txt` | lazy-val (older builds with electron-updater) | MIT as its package.json declares, author from package.json |

The libpq-related entries above cover older builds that shipped a PostgreSQL client.
On Windows, pyarrow includes the MSVC runtime. A new library makes the script fail
until it is added to `NATIVE_LIBS` with its text here.
