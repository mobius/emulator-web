# Genesis Plus GX WebAssembly 移植进展

## 状态概要

**最后更新**: 2026-03-23（**SNES Mode7/OBJ 调试收敛**：Mode7 读档直达场景已稳定（`load_state` 后同步 `LineMatrixData`，Mode7 取图与 `tileimpl.h` 对齐）；新增 **OBJ 整屏层** 调试导出（透明背景），并修复与主画面对齐及精灵内部拼块错位（按 `OBJSizeSelect`、`Name`、`H/VFlip`、每行 `BaseTile/TileX/TileLine` 规则绘制）。调试布局调整为 **第一排 BG1~BG4**、**第二排 OBJ 整屏 + OAM 图块**。新增逐线寄存器采样（`BGMODE/TM/TS/SETINI/CGWSEL/CGADSUB`），可直接判定 FF6 雪地场景为同帧按扫描线切 `BGMODE` 的分段渲染（示例：首变更行 `BG=84`）。）  
**当前阶段**: P1 — 音频/画面/输入已稳，存档与侧栏体验已落地，可继续做多游戏与性能验证  
**用户确认**: ✅ **声音**；✅ **画面**；✅ **键盘**；✅ **8 槽存档 + 导出/导入**（侧栏交互与密度已按反馈多轮调整）。

---

## 已完成工作

### 1. Emscripten 平台层 (`ports/emscripten/genesis/main.c`)

- 导出函数（与前端 `emulator.js` 的 `cwrap` 一致）：
  - `emulator_init()` — SDL、默认配置、SDL 音频设备、帧缓冲与 `bitmap` 绑定
  - `emulator_load_rom(data, size, filename)` — **三参数**；`filename` 为 UTF-8  basename（供扩展名识别）
  - `emulator_run_frame()` / `emulator_set_input()` / `emulator_reset()` 等
  - `emulator_get_screen_buffer()` — 返回 **`bitmap.data`**（与 VDP 实际写入一致）
  - `emulator_get_viewport_*` / `emulator_get_pitch()`

- **ROM 加载**：不再手写简化逻辑，改为调用核心 `load_rom_from_memory()`（见 `loadrom.c`），与桌面版一致处理：
  - 扩展名（`.smd` / `.mdx` / `.gg` / …）
  - 错序 ROM 自动交换、512 头 + **SMD 去交错**
  - `getrominfo` / `get_region` / `LSB_FIRST` 下 MD 字节交换

- **音频（关键修复）**：
  - 在 **`load_rom_from_memory` 成功之后、`system_init` 之前** 调用 `audio_init(SOUND_FREQUENCY, 0)`，与 `sdl2/main.c` 顺序一致，正确创建 Blip Buffer 与重采样率（此前缺失会导致声音严重异常）。
  - `sdl_sound_callback` 改为每回调只消费 `len` 字节，并用 `memmove` 前移剩余数据（修正原先 `do-while` 多次减 `len` 的 bug）。

- **画面相关**：
  - 已移除加载 ROM 后**强行**把 `bitmap.viewport` 写死为 320×224 的做法，避免与 VDP 复位后的真实模式（如先 256×192）不一致导致花屏/错位。

### 2. 核心 `loadrom.c`

- 抽取 `rom_apply_cartridge_filetype()`，供文件加载与内存加载共用。
- 新增 **`load_rom_from_memory(data, size, filename)`**，专供 Web 等无文件系统场景。

### 3. 构建 (`Makefile.emscripten`)

- `emcc` + `USE_SDL=2`、`WASM`、`USE_16BPP_RENDERING`、`LSB_FIRST` 等；输出 `web/js/genesis.js` + `genesis.wasm`。

#### 3.1 上游子模块与补丁（2026-03-23）

- **`genesis-plus-gx`**：Git **子模块**，固定上游提交 **`c3df2d2b439c84d4ab4d2c58fb65101853485305`**（与补丁基准一致；详见 `patches/genesis-plus-gx/README.md`）。
- **补丁**：`patches/genesis-plus-gx/*.patch` 覆盖相对上游的改动（`loadrom` 内存加载、`vdp_render` 的 `EMSCRIPTEN_GFX_LAYERS` 钩子、`sdl2/main.c` 等）。
- **应用**：`scripts/apply-genesis-plus-gx-patches.sh` 在构建前由 Makefile 调用；用子模块内 **`.patches-applied.sum`**（根 `.gitignore`）做幂等；**`scripts/reset-genesis-plus-gx-submodule.sh`** 可还原纯净上游树。
- **默认目标**：`Makefile.emscripten` 中设置 **`.DEFAULT_GOAL := all`**，避免 `apply-gpgx-patches` 写在 `all` 之前时，根 `Makefile` 子调用 `make -f Makefile.emscripten` 只执行补丁、不跑 `emcc`。

#### 3.2 SNES Web（Snes9x / `Makefile.snes.emscripten`，2026-03-23）

- **子模块**：`snes9x`（`git submodule update --init`）。
- **ROM 加载与 Emscripten**：核心在 `LoadROMInt` 后会 `S9xLoadCheatFile`（`fopen` / `ifstream`）。除 **`-s FILESYSTEM=1`** 外，须 **`-s FORCE_FILESYSTEM=1`**，否则链接阶段 `maybe_disable_filesystem` 仍可能将 **`SYSCALLS_REQUIRE_FILESYSTEM` 置 0**，触发 `Aborted(... operate on streams when !SYSCALLS_REQUIRE_FILESYSTEM)`。
- **前端**：`web/snes.html` 侧栏 `#currentRomLabel` + `snes-ui.js` 的 `updateCurrentRomLabel()`；`snes-app.js` 中 **`romBasename` 仅在 `loadROM` 成功时赋值**（与 `romHash` 一致）。`snes.html` 中 `snes.js` 使用 `?v=2` 等便于缓存刷新。
- **图形调试（对齐 MD）**：`ports/emscripten/snes/host.cpp` 导出 **`emulator_copy_snes_cgram`**、**`emulator_get_snes_pattern_atlas_width/height`**、**`emulator_render_snes_vram_atlas_rgba`**（VRAM 前 512 个 4bpp 图块 + 可选调色板行）；**`emulator_fill_debug_text`** 扩展为含 `$2100` 等 IO 与 CGRAM 样例。`web/js/snes-debug.js` 负责侧栏文本 + 主画面下 **16×16 CGRAM** 与 **图集**；`snes-emulator.js` 封装 `copySnesCgramToBuffer` / `getSnesPatternAtlasSize` / `copySnesVramAtlasRgba`。
- **BG / 精灵预览（2026-03-23）**：`host.cpp` 另导出 **`emulator_get_snes_bg_preview_width/height`**、**`emulator_render_snes_bg_preview_rgba`**、**`emulator_get_snes_obj_preview_width/height`**、**`emulator_render_snes_obj_preview_rgba`**（`Makefile.snes.emscripten` 的 `EXPORTED_FUNCTIONS` 已收录）。`snes-emulator.js`：`getSnesBgPreviewSize` / `copySnesBgPreviewRgba`、`getSnesObjPreviewSize` / `copySnesObjPreviewRgba`，以及 **`snesLayerPreviewSupported`**（与仅 CGRAM/图集的 `snesGfxAssetsSupported` 区分）。`snes.html` 主画面下 **BG1–BG4 + OBJ** 条带；`style.css` 中 **`.snes-gfx-layer-cell--obj`**（`grid-column: 1 / -1`）。显示异常修复：C 侧预览清屏改为 **不透明底色**（避免 RGBA 全 0 在 canvas 上透明叠黑底看似全黑）；精灵格同样；图块表 **`snes_vram_read_le16_at`**；精灵图块地址用 **`name & 0x1ff`** + **`name & 0x100`** 决定是否加 `OBJNameSelect`；JS 侧 **`_wasmHeapCopyTo`**（`HEAPU8.subarray`）与 **`putImageData` 前拷贝到独立 `Uint8ClampedArray`**。
- **样式**：`style.css` 中 `.current-rom-line`、`.snes-gfx-layer-strip`；全站 `style.css` 与 `snes.html` 脚本 `?v=` 随迭代递增（编写时约 **v=32** / **snes-emulator & snes-debug v=5**）。
- **Mode7 专区与读档稳定性（2026-03-23）**：`host.cpp` 导出 `emulator_get_mode7_screen_width/height` 与 `emulator_render_mode7_screen_rgba`，前端在 `web/snes.html` 增加独立 Mode7 区块，仅在 `PPU.BGMode==7` 时显示。读档后为避免 `LineMatrixData` 未刷新导致棋盘格：在 `emulator_load_state` 成功后用当前 PPU 的 Mode7 寄存器同步填充 `LineMatrixData[240]`；`snes_mode7_fetch_map_pixel` 在 `!PPU.Mode7Repeat` 时改为 10-bit 环绕取图（与 `tileimpl.h` 一致）。
- **静音与整数缩放（2026-03-23）**：新增 `emulator_set_audio_muted` 并接入 `snes-ui.js` 勾选项（本地持久化键 `snes9x_audio_muted`）。`emulator.js` 与 `snes-emulator.js` 改为按可用区域计算整数倍并动态设置 canvas `width/height`，`#screen` 去除固定 CSS 拉伸参数，避免非整数缩放造成糊边。
- **OBJ 整屏层调试（2026-03-23）**：`host.cpp` 新增 `emulator_get_snes_obj_layer_width/height` 与 `emulator_render_snes_obj_layer_rgba`（透明背景）；`snes-emulator.js` 新增 `snesObjLayerSupported` / `getSnesObjLayerSize` / `copySnesObjLayerRgba`；`snes-debug.js` 每帧绘制 OBJ 整屏层画布。对齐修复分两步：先统一到 `blit` 坐标系（`g_fb_w/g_fb_h` + 渲染区偏移），后按 `gfx.cpp::DrawOBJS` 规则重建精灵拼块（尺寸表、翻转、TileX 递进、逐线 `BaseTile`），解决“整体位置对但每块错位”的问题。
- **调试布局（2026-03-23）**：`snes.html` / `style.css` 将 SNES 图层条调整为固定两排：第一排 BG1~BG4，第二排 OBJ 整屏层 + OAM 图块；CGRAM 保持单独区域。Mode7 专区仍仅在 `BGMode==7` 时显示。
- **逐线寄存器轨迹（2026-03-23）**：在 `snes9x/gfx.cpp::RenderLine` 采样 `LineRegBGMODE/TM/TS/SETINI/CGWSEL/CGADSUB`，并在 `host.cpp` 调试文本输出分段采样与“HDMA 变更首行”。用于确认并解释 FF6 雪地远景：非 OBJ、非纯颜色，而是同帧内逐线切 `BGMODE`（如 `BG=84`）。

### 4. 前端

- `web/js/emulator.js`：ROM 与 UTF-8 文件名写入 Wasm 堆；RGB565→RGBA 绘制；视口尺寸按有符号 32 位处理；**`saveState` 成功条件改为 `result < 0` 为失败**（C 端 `emulator_save_state` 成功时返回写入字节数，原先用 `result !== 0` 误判为失败）；读档后 **`redrawFrame()`** 仅重绘不偷跑帧。
- `web/js/app.js`：传入 `fileName`；**`romBasename`**；**8 槽** `saveToSlot` / `loadFromSlot` / `exportSlot` / `importRawToSlot`；ROM 不一致时短确认文案；状态栏短文案。
- `web/js/saveSlots.js`：**IndexedDB**（`gpgx-web-savestates`）存槽位元数据 + 状态二进制拷贝；`formatMeta` 无档时为空白字符串（界面不出现「空」字）。
- `web/js/ui.js`：存档区 **保存/读取** → **导出/导入** → **1–8 槽位 tab（单行、默认槽 1 active）** → 当前槽摘要；文案缩短；**已移除清空槽位**。
- `web/index.html` / `web/css/style.css`：静态资源 **query 版本** 随迭代递增（编写时约 **v=19**）；**`section-save-slots`** 与 **`.save-slot-panel`** 收紧内边距/间距以匹配侧栏按钮尺度。

#### 4.1 Web 键盘/输入修复（**修复记录时间: 2026-03-23 10:32:06 +0800**）

**现象**: 页面上方向键与 Z/X/C 等无反应。

**原因简述**:
- `emulator.setInput()` 仅在 `wasmReady` 时调用 C 端；若在 Wasm 就绪前已按下键，`keyboardState` 与 C 侧 `input_state` 可能长期不同步。
- `controller.startPolling()` 原先仅空转 `requestAnimationFrame`，未每帧把当前按键状态推给模拟器。
- `app.init()` 可能被触发两次（`DOMContentLoaded` 与 `interactive`），存在重复初始化风险。

**改动**:
- `web/js/controller.js`：增加 `codeMap`，在 `window` 上以 **capture** 监听 `keydown`/`keyup`；`startPolling` 每帧调用 `updateState()`；`init()` 防重复。
- `web/js/app.js`：`init()` 使用 `_initDone` + `_initInFlight`；就绪与 `start()` 时补充 `controller.updateState()`。
- `web/index.html`：`#screen` 画布增加 `tabindex="0"` 与提示 `title`，便于获得键盘焦点。

**本地预览**: `cd web && python3 -m http.server 8080`，浏览器访问 `http://127.0.0.1:8080/`（勿用 `file://`）。

#### 4.2 即时存档（8 槽，IndexedDB，按 ROM 内容分桶）

- **存储**：每槽约 `STATE_SIZE` 量级（~1MB），浏览器 **IndexedDB**，非 `localStorage`。
- **ROM 分桶**：加载 ROM 时对 **整文件 `ArrayBuffer` 做 SHA-256**（`romSha256Hex`），`app.romHash` 作为键前缀；IndexedDB 键为 **`${romHash}:${slot}`**。切换不同 ROM 时自动显示该 ROM 下 8 槽的存档，互不覆盖。
- **DB 版本**：**v2** 起采用复合键；升级时会 **删除旧 `slots` 对象库并重建**（与 v1 按 0–7 数字键的存档 **不兼容**）。
- **交互**：当前 **active 槽**（默认 **1**）为 **1–8** tab；**保存 / 读取**、**导出 / 导入** 均针对 **当前 ROM + 当前槽**；无 `romHash`（如 Web Crypto 失败）时存读导入导出会提示不可用。
- **导出文件名**：含 ROM 哈希前 8 字符，如 `gpgx-<hash8>-s1-*.state`。
- **已不做**：槽位「清空」与按 basename 的读档确认（已由哈希分桶替代）。

#### 4.3 图形调试（VDP 文本 + 调色板 / 图案图集）

- **Wasm**（`ports/emscripten/genesis/main.c`）：除寄存器与视口相关导出外，另有 **`emulator_copy_cram`**、**`emulator_get_pattern_table_base`**、**`emulator_get_pattern_atlas_tile_count`**、**`emulator_render_pattern_atlas_rgba`**（MD Mode5，图案数据来自 VRAM **`(reg[4]&7)<<13`** 起最多 512 个 8×8 图块；调色板行 0–3 可选；像素 `0` 为棋盘格）。
- **Makefile.emscripten**：上述符号在 `EXPORTED_FUNCTIONS` 中。
- **前端**：`web/js/gfxDebug.js` + `emulator.getGraphicsDebugInfo()` / `copyCramToBuffer` / `copyPatternAtlasRgba` 等；勾选后 **侧栏仅 VDP 文本**，**调色板与图集在主游戏画面下方**全宽展示（`?v=` 已随迭代递增，编写时约 **v=28**）；`localStorage`：`gpgx_gfx_debug`。

#### 4.4 主窗口下 VDP 分层预览（`EMSCRIPTEN_GFX_LAYERS`）

- **核心**：`ports/emscripten/genesis/gfx_layers.c` + `vdp_render.c` 钩子；**Mode5 判定与 vdp 一致为 `reg[1]&0x04`**（勿用 `reg[12]&0x04`，否则 B/A+窗 曾被整屏清黑）。`gfx_layers.h` 通过 `Makefile.emscripten` 的 `-Iports/emscripten/genesis` 与 `#include "gfx_layers.h"` 解析。
- **前端**：`web/js/gfxLayerStrip.js` — Plane B、A+窗、背景合并、精灵差分；单层 `0x40` 在背景三格为棋盘格、精灵格为全透明；点击格子放大；`web/index.html` + `style.css` 布局。
- **状态**：分层与精灵差分仍为调试近似，见下表「已知问题」。

---

## 已知问题 / 待验证

| 项 | 说明 |
|----|------|
| **VDP 主窗口下分层预览** | Plane B / A+Window / 背景合并 / 精灵差分等为调试用途的近似（含 `0x40` 棋盘格、精灵与背景差分等），与完整合成或真机对照仍有差异，**本项暂记为未完全解决**，后续可继续收紧采集与显示逻辑。 |
| 画面 | 用户已确认**声音**正常；若仍有分辨率/扫描线问题，需结合具体 ROM 与 viewport 日志继续查 |
| 浏览器音频策略 | 部分环境需用户手势后才有声音；若无声可先点击页面 |
| 存档 | 前端 8 槽与导入/导出已通；**多游戏、大 ROM、CD 游戏** 上仍需扩大样本实测 |
| ~~键盘控制~~ | 已于 **2026-03-23** 修复并验证（见上文 4.1 节） |

---

## 待办事项（按优先级）

1. [ ] 画面：若仍有异常，对比首帧与稳定运行后的 `viewport` / `pitch`，必要时与 `sdl2/main.c` 单帧后状态对比  
2. [ ] 存档/读档：**多游戏**回归（含导出文件换机/换浏览器再导入）  
3. [ ] 性能：WebGL 或 `Uint16Array` 直读帧缓冲等优化  
4. [ ] Gamepad API（手柄）、全屏、帧率显示等体验项  

---

## 常用命令

```bash
# 首次克隆后拉取子模块
git submodule update --init --recursive

# 本地预览（勿用 file:// 打开 wasm；端口占用时可换 8765 等）
cd web && python3 -m http.server 8080

# 编译（示例 emsdk 路径；根目录 make 会先应用补丁再 emcc）
source ~/emsdk/emsdk_env.sh
make
# 或
make -f Makefile.emscripten
```

---

## 参考

- Genesis Plus GX: https://github.com/ekeeke/Genesis-Plus-GX  
- Emscripten: https://emscripten.org/docs/  
- SDL2 on Emscripten: https://emscripten.org/docs/porting/SDL.html  

---

## 备注

- **2026-03-23**：移除早期占位脚本 `misc/genesis-demo-stub.js`（假 `EmulatorModule`，从未接入 `index.html`）；正式前端仅依赖构建产物 `web/js/genesis.js` + `genesis.wasm`。
- **2026-03-23（SNES）**：若本地 `emcc` 链接报 `PermissionError`（`emscripten/cache/symbol_lists/*.lock`），需在非沙箱环境或保证对 emsdk 缓存目录可写。
- 桌面 SDL2 可正常运行同款 ROM，说明核心模拟器本体可靠；Web 侧问题曾集中在 **ROM 预处理缺失**、**未调用 `audio_init`**、**SDL 环形缓冲回调错误** 与 **错误覆盖 viewport**。当前音频路径已按用户反馈验证通过。
- 若改动了 `web/js` / `css` / `wasm`，请同步提高 `index.html` 里脚本与样式的 **`?v=`**，避免缓存仍用旧逻辑（尤其 **`emulator.saveState` 返回值判断**、槽位 UI、**`genesis.js`/`genesis.wasm`** 与图形调试导出）。
