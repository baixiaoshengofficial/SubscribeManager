#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
release=$(node -p 'require(process.argv[1]).base' "$root/config/agent-release.json")
digest=$(node -p 'require(process.argv[1]).artifactsSha256' "$root/config/agent-release.json")
target="$root/artifacts/agent"
mkdir -p "$(dirname "$target")"
stage=$(mktemp -d "$(dirname "$target")/.agent-download.XXXXXX")
trap 'rm -rf "$stage"' EXIT

if command -v curl >/dev/null 2>&1; then
  curl -fsSL --retry 2 -o "$stage/agent-artifacts.tar.gz" "$release/agent-artifacts.tar.gz"
else
  wget -qO "$stage/agent-artifacts.tar.gz" "$release/agent-artifacts.tar.gz"
fi
(cd "$stage" && printf '%s  agent-artifacts.tar.gz\n' "$digest" | sha256sum -c -)
mkdir "$stage/unpacked"
tar -xzf "$stage/agent-artifacts.tar.gz" -C "$stage/unpacked"
if [ -d "$target" ]; then mv "$target" "$stage/previous"; fi
if ! mv "$stage/unpacked" "$target"; then
  if [ -d "$stage/previous" ]; then mv "$stage/previous" "$target"; fi
  exit 1
fi
