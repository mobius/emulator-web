#!/usr/bin/env bash
# 已废弃：Web 端口改动已直接提交在 genesis-plus-gx 子模块内；Makefile.emscripten 不再调用本脚本。
# 保留本文件仅为避免旧文档/习惯命令报错；`patches/genesis-plus-gx/*.patch` 仅作历史对照。
set -euo pipefail
echo "[apply-gpgx-patches] 已废弃：无需打补丁，请确保子模块为超仓记录的提交（git submodule update --init）。" >&2
exit 0
