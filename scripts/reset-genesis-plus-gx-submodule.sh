#!/usr/bin/env bash
# 将 genesis-plus-gx 子模块检出到上游基准提交（丢弃本地未提交修改），用于对比上游纯净树。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
GPGX="$ROOT/genesis-plus-gx"
# 原补丁基准；本仓库 Web 端口改动在子模块内单独提交，超仓通过子模块指针引用。
GPGX_UPSTREAM_BASE="c3df2d2b439c84d4ab4d2c58fb65101853485305"

cd "$ROOT"
if [[ ! -d "$GPGX/.git" ]] && [[ ! -f "$GPGX/.git" ]]; then
  echo "[reset-gpgx] 请先: git submodule update --init genesis-plus-gx" >&2
  exit 1
fi

git -C "$GPGX" fetch --depth 1 origin "$GPGX_UPSTREAM_BASE" 2>/dev/null || true
git -C "$GPGX" checkout "$GPGX_UPSTREAM_BASE"
git -C "$GPGX" checkout -- .
git -C "$GPGX" clean -fd
rm -f "$GPGX/.patches-applied.sum"
echo "[reset-gpgx] 已检出上游基准 $GPGX_UPSTREAM_BASE。恢复本仓库端口树请在仓库根执行: git submodule update --init genesis-plus-gx"
