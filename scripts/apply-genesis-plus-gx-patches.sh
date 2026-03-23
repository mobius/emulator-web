#!/usr/bin/env bash
# 将 patches/genesis-plus-gx/*.patch 应用到子模块 genesis-plus-gx（需在固定上游提交上打补丁）
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
GPGX="$ROOT/genesis-plus-gx"
PATCH_DIR="$ROOT/patches/genesis-plus-gx"
MARKER="$GPGX/.patches-applied.sum"

if [[ ! -d "$GPGX" ]]; then
  echo "[apply-gpgx-patches] 错误: 未找到 $GPGX（请先 git submodule update --init）" >&2
  exit 1
fi

if [[ ! -d "$PATCH_DIR" ]]; then
  echo "[apply-gpgx-patches] 错误: 未找到 $PATCH_DIR" >&2
  exit 1
fi

shopt -s nullglob
patches=( "$PATCH_DIR"/*.patch )
if [[ ${#patches[@]} -eq 0 ]]; then
  echo "[apply-gpgx-patches] 无补丁文件，跳过"
  exit 0
fi

# 子模块 HEAD + 补丁内容变化时需重打（BSD patch 的 -N 二次应用不可靠）
GPGX_HEAD="$(git -C "$GPGX" rev-parse HEAD)"
CHECKSUM="$( ( printf '%s\n' "$GPGX_HEAD"; cat "${patches[@]}" ) | shasum -a 256 | awk '{print $1}')"
if [[ -f "$MARKER" ]] && [[ "$(cat "$MARKER")" == "$CHECKSUM" ]]; then
  echo "[apply-gpgx-patches] 已应用且校验一致，跳过"
  exit 0
fi

echo "[apply-gpgx-patches] 还原子模块已跟踪文件后打补丁…"
git -C "$GPGX" checkout -- .

cd "$GPGX"
for p in "${patches[@]}"; do
  echo "[apply-gpgx-patches] $(basename "$p")"
  patch -p1 < "$p"
done

printf '%s' "$CHECKSUM" > "$MARKER"
echo "[apply-gpgx-patches] 完成"
