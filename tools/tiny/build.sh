#!/bin/bash
# 받아쓰기(TinyASR)를 브라우저에서 도는 파일로 만든다. 판을 올리거나 kiosk.patch 를 고쳤을 때만 돌리면 된다.
# Rust 가 있어야 한다: rustup target add wasm32-unknown-unknown
set -euo pipefail
cd "$(dirname "$0")"
VERSION=82df8aaa266baacd80f54f80459028dd24e55b31
FROM=target/tinyasr
if [ "$(git -C $FROM rev-parse HEAD 2>/dev/null)" != $VERSION ]; then
  rm -rf $FROM
  git clone --quiet --filter=blob:none --no-checkout https://github.com/dkaraush/tinyasr $FROM
  git -C $FROM sparse-checkout set --no-cone '/src/' '/include/' '/Cargo.toml' '/README.md' '/LICENSE'
  git -C $FROM checkout --quiet $VERSION
fi
git -C $FROM reset --quiet --hard
git -C $FROM clean -fdq
git -C $FROM apply "$PWD/kiosk.patch"

build() {
  RUSTFLAGS="-C target-feature=$1 --remap-path-prefix=$HOME=~" cargo build --release --target wasm32-unknown-unknown --target-dir "target/$2"
  cp "target/$2/wasm32-unknown-unknown/release/tiny.wasm" "../../src/devices/$2.wasm"
}
build +simd128 tiny
# 빠른 셈(relaxed SIMD)을 아는 브라우저에서는 이것을 쓴다
build +simd128,+relaxed-simd tiny-relaxed
ls -l ../../src/devices/*.wasm
