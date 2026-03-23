# Sega Mega Drive WebAssembly 模拟器

将 Sega Mega Drive (Genesis) 模拟器移植到 Web 浏览器，使用 WebAssembly 技术。

基于 [Genesis Plus GX](https://github.com/ekeeke/Genesis-Plus-GX)，一个高精度的 Mega Drive/Genesis/Master System/Game Gear 模拟器。

## 功能特性

- 🎮 运行 Mega Drive ROM 文件
- 💾 存档/读档功能
- 🎯 键盘 + 游戏手柄支持
- 📱 触屏控制（移动端）
- 🎵 音效支持（构建后启用）

## 项目结构

```
.
├── genesis-plus-gx/          # Git 子模块：Genesis Plus GX 上游（固定提交见 patches/genesis-plus-gx/README.md）
├── patches/genesis-plus-gx/  # 相对上游的补丁（构建前由 Makefile 自动应用）
├── ports/
│   └── emscripten/
│       ├── genesis/          # MD Web 平台层：main.c、gfx_layers（本项目维护）
│       └── snes/             # SNES Web 宿主 host.cpp（需子模块 snes9x + Makefile.snes.emscripten）
├── web/                      # 静态前端（可直接 http.server 托管）
│   ├── index.html            # 入口导航
│   ├── megadrive.html        # Mega Drive 模拟器
│   ├── snes.html             # SNES 模拟器
│   ├── css/style.css
│   └── js/
│       ├── genesis.js / genesis.wasm   # Emscripten 产出（需构建或随仓库提供）
│       ├── emulator.js / app.js / ui.js / controller.js
├── build/                    # emcc 中间输出（.gitignore，make 会复制到 web/js/）
├── misc/                     # 非运行必需（如旧 demo stub）
├── Makefile                  # 入口，转发到 Makefile.emscripten
├── Makefile.emscripten       # MD Wasm 构建
├── Makefile.snes.emscripten  # SNES Wasm（可选，需 snes9x）
├── PROGRESS.md               # 移植进展记录
└── README.md
```

## 快速开始

### 1. 前置要求

- [Emscripten SDK](https://emscripten.org/docs/getting_started/downloads.html)
- Make
- Git
- Python 3（用于本地服务器）

### 2. 安装 Emscripten

```bash
# 克隆 Emscripten SDK
git clone https://github.com/emscripten-core/emsdk.git
cd emsdk

# 安装并激活最新版本
./emsdk install latest
./emsdk activate latest

# 设置环境变量
source ./emsdk_env.sh
```

若 SDK 已安装在用户主目录（例如 `~/emsdk`），每次开新终端构建前执行：`source ~/emsdk/emsdk_env.sh` 即可。

### 3. 获取子模块与构建模拟器

```bash
# 回到项目目录
cd /path/to/project

# 拉取子模块（含 genesis-plus-gx、snes9x 等）
git submodule update --init --recursive

# 构建 WebAssembly 模块（会先对 genesis-plus-gx 应用 patches/genesis-plus-gx/*.patch）
# 根目录 `make` 等价于下面一条
make -f Makefile.emscripten
# 或
make
```

若需将 `genesis-plus-gx` 恢复为纯净上游树（丢弃补丁产生的修改），可执行 `./scripts/reset-genesis-plus-gx-submodule.sh`，再按需重新 `make`。

### 4. 运行

```bash
# 启动本地服务器（根目录也可: make serve）
cd web
python3 -m http.server 8080
```

然后在浏览器中打开，例如：
- `http://localhost:8080/` — 导航页
- `http://localhost:8080/megadrive.html` — Mega Drive
- `http://localhost:8080/snes.html` — SNES（需已构建 `web/js/snes.js`）

### 5. 演示 / 占位

完整体验需先构建出 `web/js/genesis.js` 与 `genesis.wasm`。旧版无 Wasm 的占位脚本已移至 `misc/genesis-demo-stub.js`（未接入页面）。

## 控制说明

### 键盘

| 按键 | 功能 |
|------|------|
| ↑ ↓ ← → | 方向 |
| Z | A |
| X | B |
| C | C |
| Enter / 空格 | Start |
| W/A/S/D | 方向 (备选) |

### 游戏手柄

标准 USB 游戏手柄都支持，按键会自动映射。

### 触屏

在移动设备上会显示虚拟控制按钮。

## ROM 构建说明

### 使用 Makefile.emscripten

`Makefile.emscripten` 是主要的构建脚本，它会：

1. 编译所有核心模拟器代码
2. 使用 Emscripten 编译到 WebAssembly
3. 将输出文件复制到 `web/js/` 目录

### 构建选项

```bash
# 清理构建
make -f Makefile.emscripten clean

# 显示帮助
make -f Makefile.emscripten help
```

## 技术细节

### Emscripten 平台层

我们在 `ports/emscripten/genesis/main.c` 中实现了 Emscripten 特定的平台层（与上游 `genesis-plus-gx` 分离，便于维护），它：

- 替换了传统的 `while(1)` 主循环为 `emscripten_set_main_loop()`
- 使用 Emscripten 的 FS API 处理文件 I/O
- 暴露 C 函数供 JavaScript 调用
- 处理渲染、输入和音频

### 导出的函数

- `emulator_init()` - 初始化模拟器
- `emulator_load_rom(data, size)` - 加载 ROM
- `emulator_run_frame()` - 运行一帧
- `emulator_set_input(port, state)` - 设置输入状态
- `emulator_get_screen_buffer()` - 获取屏幕缓冲区
- `emulator_save_state()` / `emulator_load_state()` - 保存/加载状态
- `emulator_reset()` - 重置模拟器

## 开发

### 项目设置

本项目使用 Genesis Plus GX 作为模拟器核心。主要修改：

1. 添加 Emscripten 平台层 (`ports/emscripten/genesis/`)
2. Web 前端 (`web/`)
3. 构建脚本 (`Makefile.emscripten`)

### 调试

使用 Chrome DevTools：

- **Performance** 标签：分析帧率
- **Memory** 标签：检查内存使用
- **Console**：查看日志输出

## 已知问题

- 音效可能需要额外调整
- 某些特殊的 ROM 可能有兼容性问题

## 许可证

本项目是基于 Genesis Plus GX，遵循其原始许可证。

## 致谢

- [Genesis Plus GX](https://github.com/ekeeke/Genesis-Plus-GX) 团队
- [Emscripten](https://emscripten.org) 团队
