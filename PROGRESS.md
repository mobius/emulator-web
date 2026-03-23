# Genesis Plus GX WebAssembly 移植进展

## 状态概要

**最后更新**: 2026-03-23 **10:32:06 +0800**（Web 键盘输入修复落档并提交）  
**当前阶段**: P1 — 音频已验证正常，画面与体验持续打磨  
**用户确认**: ✅ **声音已正确**；✅ **画面已完全正确**；✅ **键盘控制已可用**（2026-03-23 **10:32:06 +0800** 前已验证通过）。

---

## 已完成工作

### 1. Emscripten 平台层 (`genesis-plus-gx/sdl/emscripten/main.c`)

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

### 4. 前端

- `web/js/emulator.js`：ROM 与 UTF-8 文件名写入 Wasm 堆；RGB565→RGBA 绘制；视口尺寸按有符号 32 位处理。
- `web/js/app.js`：将用户选择的 `fileName` 传入模拟器。
- `web/index.html`：脚本带版本查询参数（当前 **v=10**）减轻缓存导致的「改了 wasm 仍像旧版」问题。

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

---

## 已知问题 / 待验证

| 项 | 说明 |
|----|------|
| 画面 | 用户已确认**声音**正常；若仍有分辨率/扫描线问题，需结合具体 ROM 与 viewport 日志继续查 |
| 浏览器音频策略 | 部分环境需用户手势后才有声音；若无声可先点击页面 |
| 存档 | `state_save` / `state_load` 需在更多游戏上实测 |
| ~~键盘控制~~ | 已于 **2026-03-23** 修复并验证（见上文 4.1 节） |

---

## 待办事项（按优先级）

1. [ ] 画面：若仍有异常，对比首帧与稳定运行后的 `viewport` / `pitch`，必要时与 `sdl2/main.c` 单帧后状态对比  
2. [ ] 存档/读档全流程测试（含下载/上传）  
3. [ ] 性能：WebGL 或 `Uint16Array` 直读帧缓冲等优化  
4. [ ] Gamepad API（手柄）、全屏、帧率显示等体验项  

---

## 常用命令

```bash
# 本地预览（勿用 file:// 打开 wasm）
cd web && python3 -m http.server 8080

# 编译（示例 emsdk 路径）
source ~/emsdk/emsdk_env.sh
make -f Makefile.emscripten
```

---

## 参考

- Genesis Plus GX: https://github.com/ekeeke/Genesis-Plus-GX  
- Emscripten: https://emscripten.org/docs/  
- SDL2 on Emscripten: https://emscripten.org/docs/porting/SDL.html  

---

## 备注

- 桌面 SDL2 可正常运行同款 ROM，说明核心模拟器本体可靠；Web 侧问题曾集中在 **ROM 预处理缺失**、**未调用 `audio_init`**、**SDL 环形缓冲回调错误** 与 **错误覆盖 viewport**。当前音频路径已按用户反馈验证通过。
