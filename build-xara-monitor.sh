#!/bin/sh
# Builds xara-monitor, the receive-only VARA HF decoder that varac-monitor.py uses, and installs
# it to /usr/local/bin. Source: https://github.com/Tom-Neverwinter/xara-streisand (MIT license),
# at a fixed commit. Needs git, pkg-config, libasound2-dev and Rust 1.85 or newer (rustup.rs).
#
# One change: xara-monitor holds every result back for 10 s to put late ones in order.
# 1 + 1 s lost nothing on two recordings of 9 minutes (14105 and 7105 kHz, 1 Jan 2027).
set -eu
COMMIT=b0b8a65e8528226b647735f3b453c16ce17c2c17
REPO=https://github.com/Tom-Neverwinter/xara-streisand
DEST=${DEST:-/usr/local/bin}
command -v cargo >/dev/null || { [ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"; }
command -v cargo >/dev/null || { echo "Rust is missing, see https://rustup.rs" >&2; exit 1; }

dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
git -C "$dir" init -q
git -C "$dir" fetch -q --depth 1 "$REPO" "$COMMIT"
git -C "$dir" checkout -q FETCH_HEAD
f=$dir/crates/xara/src/monitor.rs
sed -i 's/^const DELAY3: i64 = 6 \* S3;$/const DELAY3: i64 = S3;/; s/^const HOLD3: i64 = 4 \* S3;$/const HOLD3: i64 = S3;/' "$f"
[ "$(grep -c '^const \(DELAY3\|HOLD3\): i64 = S3;$' "$f")" = 2 ] || { echo "The delay could not be changed" >&2; exit 1; }
cd "$dir"
cargo build --release --locked -p xara --bin xara-monitor --no-default-features --features alsa
SUDO=; [ -w "$DEST" ] || SUDO=sudo
$SUDO install -m 755 target/release/xara-monitor "$DEST/"
echo "Installed $DEST/xara-monitor"
