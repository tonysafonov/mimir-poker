"""Public release contract shared by the monitor and the local statistics job."""

REPO = "tonysafonov/mimir-poker"

# Keep in sync with electron-builder.yml and .github/workflows/release.yml.
DISTRIBUTIONS = {
    "Mimir-Poker-arm64.dmg": "macOS",
    "Mimir-Poker-arm64.zip": "macOS",
    "Mimir-Poker-x64.dmg": "macOS",
    "Mimir-Poker-x64.zip": "macOS",
    "Mimir-Poker-Setup.exe": "Windows",
    "Mimir-Poker.AppImage": "Linux",
}
