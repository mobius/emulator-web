# Genesis Plus GX — 历史补丁（已弃用）

**自 2026-03-23 起**：Web 端口相关改动已直接提交在 **`genesis-plus-gx` 子模块**内；构建**不再**应用本目录下的 patch。此处文件仅保留为与旧基准提交 **`c3df2d2b439c84d4ab4d2c58fb65101853485305`** 的 diff 对照。

## 曾用基准提交

- **提交**: `c3df2d2b439c84d4ab4d2c58fb65101853485305`
- **仓库**: https://github.com/ekeeke/Genesis-Plus-GX

## 补丁与内容概要（归档）

| 文件 | 内容概要 |
|------|------------|
| `0001-core-loadrom-c.patch` | `load_rom_from_memory`、`rom_apply_cartridge_filetype` 等 Web 内存加载 |
| `0002-core-loadrom-h.patch` | `load_rom_from_memory` 声明 |
| `0003-core-vdp_render-c.patch` | `EMSCRIPTEN_GFX_LAYERS` 与 `gfx_layers.h` 钩子 |
| `0004-sdl-sdl2-main-c.patch` | SDL2 小键盘常量名 `SDLK_KP_*` |

## 当前工作流

- 在子模块内开发与提交端口改动；超仓更新子模块指针。
- 若需对比纯净上游： `./scripts/reset-genesis-plus-gx-submodule.sh`；恢复端口树：在仓库根 `git submodule update --init genesis-plus-gx`。
