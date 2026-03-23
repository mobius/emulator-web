# Genesis Plus GX 上游补丁

本目录补丁基于上游仓库 **固定提交**（打补丁前请在子模块内 `git checkout` 到该提交）：

- **提交**: `c3df2d2b439c84d4ab4d2c58fb65101853485305`
- **说明**: 与从 `https://github.com/ekeeke/Genesis-Plus-GX` 拉取的 `master` 在生成补丁时的快照一致；上游更新后需重新 `diff` 并调整补丁。

## 补丁列表

| 文件 | 内容概要 |
|------|------------|
| `0001-core-loadrom-c.patch` | `load_rom_from_memory`、`rom_apply_cartridge_filetype` 等 Web 内存加载 |
| `0002-core-loadrom-h.patch` | `load_rom_from_memory` 声明 |
| `0003-core-vdp_render-c.patch` | `EMSCRIPTEN_GFX_LAYERS` 与 `gfx_layers.h` 钩子 |
| `0004-sdl-sdl2-main-c.patch` | SDL2 桌面路径与本项目相关的微调（若有） |

应用后，`Makefile.emscripten` 中的 `-Iports/emscripten/genesis` 需与 `vdp_render.c` 中的 `#include "gfx_layers.h"` 一致。

## 应用方式

```bash
./scripts/apply-genesis-plus-gx-patches.sh
```

构建时 **`Makefile.emscripten` 会在编译前自动执行**上述脚本。脚本用 `genesis-plus-gx/.patches-applied.sum`（已加入根目录 `.gitignore`）记录「子模块 HEAD + 补丁内容」的校验和；一致则跳过，否则先 `git checkout -- .` 再按序打补丁，避免 BSD `patch` 二次 `-N` 不可靠的问题。

## 还原上游纯净树

```bash
./scripts/reset-genesis-plus-gx-submodule.sh
```

或在子模块内：`git checkout -- . && git clean -fd`（注意会删除未跟踪文件）。
