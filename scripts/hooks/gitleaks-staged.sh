#!/bin/sh
# Pre-commit leak guard (reddoor-workspace P1-148): scans the staged changes
# with gitleaks and blocks the commit on a possible secret, so a key is stopped
# before it reaches a commit at all. CI runs the same scan (reddoorla/.github
# ci.yml) as the backstop.
#
# gitleaks is a Go binary, not an npm package, so this fetches a pinned
# release on first use into ~/.cache/reddoor-gitleaks and checks its sha256.
# Where it cannot (offline, an unknown platform), it says so and lets the
# commit through rather than blocking all work; CI still scans.
#
# Values are never printed: gitleaks runs with --redact.
set -eu

version=8.30.1
case "$(uname -s)_$(uname -m)" in
  Darwin_arm64) asset=darwin_arm64 sum=b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5 ;;
  Darwin_x86_64) asset=darwin_x64 sum=dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709 ;;
  Linux_x86_64) asset=linux_x64 sum=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;;
  Linux_aarch64 | Linux_arm64) asset=linux_arm64 sum=e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080 ;;
  *)
    echo "pre-commit: no gitleaks build for $(uname -s) $(uname -m), so the staged files were not scanned for secrets (CI still scans)"
    exit 0
    ;;
esac

root=$(git rev-parse --show-toplevel)
cache="${XDG_CACHE_HOME:-$HOME/.cache}/reddoor-gitleaks/$version"
bin="$cache/gitleaks"

if [ ! -x "$bin" ]; then
  mkdir -p "$cache"
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  url="https://github.com/gitleaks/gitleaks/releases/download/v$version/gitleaks_${version}_$asset.tar.gz"
  if ! curl -sSfL --retry 2 -o "$tmp/gitleaks.tar.gz" "$url" 2>/dev/null; then
    echo "pre-commit: could not download gitleaks $version, so the staged files were not scanned for secrets (CI still scans)"
    exit 0
  fi
  if command -v sha256sum >/dev/null 2>&1; then
    got=$(sha256sum "$tmp/gitleaks.tar.gz" | cut -d' ' -f1)
  else
    got=$(shasum -a 256 "$tmp/gitleaks.tar.gz" | cut -d' ' -f1)
  fi
  if [ "$got" != "$sum" ]; then
    echo "pre-commit: the gitleaks $version download did not match its pinned sha256; refusing to run it" >&2
    exit 1
  fi
  tar -xzf "$tmp/gitleaks.tar.gz" -C "$tmp" gitleaks
  mv "$tmp/gitleaks" "$bin"
fi

if ! "$bin" git --pre-commit --staged --redact --verbose --no-banner --log-level warn \
  --config "$root/.gitleaks.toml" "$root"; then
  echo "pre-commit: gitleaks found a possible secret in the staged changes (value withheld above)." >&2
  echo "pre-commit: unstage it and keep it in an environment variable. If it is public by design, add its Fingerprint line to .gitleaksignore." >&2
  exit 1
fi
