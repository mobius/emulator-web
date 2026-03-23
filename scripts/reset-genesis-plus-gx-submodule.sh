#!/usr/bin/env bash
# 将 genesis-plus-gx 子模块恢复为上游纯净树（丢弃本地补丁产生的修改）
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
GPGX="$ROOT/genesis-plus-gx"
GPGX_BASE="c3df2d2b439c84d4ab4d2c58fb65101853485305"

cd "$ROOT"
if [[ ! -d "$GPGX/.git" ]] && [[ ! -f "$GPGX/.git" ]]; then
  echo "[reset-gpgx] 请先: git submodule update --init genesis-plus-gx" >&2
  exit 1
fi

git -C "$GPGX" fetch --depth 1 origin "$GPGX_BASE" 2>/dev/null || true
git -C "$GPGX" checkout "$GPGX_BASE"
git -C "$GPGX" checkout -- .
git -C "$GPGX" clean -fd
rm -f "$GPGX/.patches-applied.sum"
echo "[reset-gpgx] 已重置为 $GPGX_BASE，可重新运行 apply-genesis-plus-gx-patches.sh"
