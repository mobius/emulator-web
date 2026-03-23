/**
 * 图形调试：侧栏 VDP 文本；调色板与 MD Mode5 图案图集在主游戏画面下方（依赖 Wasm 导出）
 */
const gfxDebug = {
    LS_KEY: 'gpgx_gfx_debug',
    /** 图集每行图块数 */
    ATLAS_COLS: 32,

    _enabled: false,
    _panel: null,
    _wrap: null,
    _assetsBelow: null,
    _toggle: null,
    _palCanvas: null,
    _atlasCanvas: null,
    _palSelect: null,
    _assetsNote: null,
    _cramScratch: null,
    _atlasRgba: null,

    SYSTEM_HW_NAMES: {
        0x01: 'SG',
        0x02: 'SGII',
        0x10: 'MarkIII',
        0x20: 'SMS',
        0x21: 'SMS2',
        0x40: 'GG',
        0x41: 'GGMS',
        0x80: 'MD',
        0x81: 'PBC',
        0x82: 'PICO',
        0x84: 'MCD'
    },

    init() {
        this._panel = document.getElementById('gfxDebugPanel');
        this._wrap = document.getElementById('gfxDebugWrap');
        this._assetsBelow = document.getElementById('gfxDebugAssetsBelow');
        this._toggle = document.getElementById('gfxDebugToggle');
        this._palCanvas = document.getElementById('gfxPaletteCanvas');
        this._atlasCanvas = document.getElementById('gfxPatternAtlasCanvas');
        this._palSelect = document.getElementById('gfxPalLineSelect');
        this._assetsNote = document.getElementById('gfxDebugAssetsNote');
        if (!this._panel || !this._toggle || !this._wrap || !this._assetsBelow) {
            return;
        }
        this._enabled = localStorage.getItem(this.LS_KEY) === '1';
        this._toggle.checked = this._enabled;
        this._syncPanelVisibility();
        this._toggle.addEventListener('change', () => {
            this._enabled = this._toggle.checked;
            localStorage.setItem(this.LS_KEY, this._enabled ? '1' : '0');
            this._syncPanelVisibility();
            if (this._enabled && typeof emulator !== 'undefined') {
                this.onFrame(emulator);
            }
        });
    },

    _syncPanelVisibility() {
        const on = this._enabled;
        this._wrap.hidden = !on;
        this._assetsBelow.hidden = !on;
    },

    isEnabled() {
        return this._enabled;
    },

    _hex2(n) {
        return (n & 0xff).toString(16).toUpperCase().padStart(2, '0');
    },

    _hex4(n) {
        return (n & 0xffff).toString(16).toUpperCase().padStart(4, '0');
    },

    _systemLabel(hw) {
        if (hw < 0) {
            return '--';
        }
        const name = this.SYSTEM_HW_NAMES[hw] || '?';
        return `${name} 0x${hw.toString(16)}`;
    },

    _formatRegs(regs) {
        const lines = [];
        for (let row = 0; row < 4; row++) {
            const parts = [];
            for (let c = 0; c < 8; c++) {
                const i = row * 8 + c;
                if (i >= regs.length) {
                    break;
                }
                parts.push(this._hex2(regs[i]));
            }
            lines.push(`R${(row * 8).toString(16).toUpperCase().padStart(2, '0')}+  ${parts.join(' ')}`);
        }
        return lines.join('\n');
    },

    /** VDP CRAM 字（9 位 BBBGGGRRR）→ sRGB */
    _cramWordToRgb(w) {
        const v = w & 0x1ff;
        const r = Math.round((v & 7) * (255 / 7));
        const g = Math.round(((v >> 3) & 7) * (255 / 7));
        const b = Math.round(((v >> 6) & 7) * (255 / 7));
        return [r, g, b];
    },

    _drawPalette(emulator) {
        if (!this._palCanvas || !emulator.copyCramToBuffer) {
            return;
        }
        if (!this._cramScratch) {
            this._cramScratch = new Uint8Array(128);
        }
        if (!emulator.copyCramToBuffer(this._cramScratch)) {
            return;
        }
        const sw = 20;
        const sh = 20;
        this._palCanvas.width = 16 * sw;
        this._palCanvas.height = 4 * sh;
        const ctx = this._palCanvas.getContext('2d');
        const dv = new DataView(this._cramScratch.buffer, this._cramScratch.byteOffset, 128);
        for (let row = 0; row < 4; row++) {
            for (let col = 0; col < 16; col++) {
                const idx = row * 16 + col;
                const word = dv.getUint16(idx * 2, true);
                const [r, g, b] = this._cramWordToRgb(word);
                ctx.fillStyle = `rgb(${r},${g},${b})`;
                ctx.fillRect(col * sw, row * sh, sw - 1, sh - 1);
            }
        }
    },

    _drawAtlas(emulator) {
        if (!this._atlasCanvas || !emulator.getPatternAtlasSize || !emulator.copyPatternAtlasRgba) {
            return;
        }
        const cols = this.ATLAS_COLS;
        const palLine = this._palSelect ? parseInt(this._palSelect.value, 10) || 0 : 0;
        const sz = emulator.getPatternAtlasSize(cols);
        const ctx = this._atlasCanvas.getContext('2d');
        if (!sz) {
            this._atlasCanvas.width = 32;
            this._atlasCanvas.height = 32;
            ctx.fillStyle = '#2a2a36';
            ctx.fillRect(0, 0, 32, 32);
            return;
        }
        const need = sz.w * sz.h * 4;
        if (!this._atlasRgba || this._atlasRgba.byteLength < need) {
            this._atlasRgba = new Uint8Array(need);
        }
        if (!emulator.copyPatternAtlasRgba(cols, palLine, this._atlasRgba)) {
            return;
        }
        this._atlasCanvas.width = sz.w;
        this._atlasCanvas.height = sz.h;
        const img = new ImageData(new Uint8ClampedArray(this._atlasRgba.buffer, this._atlasRgba.byteOffset, need), sz.w, sz.h);
        ctx.putImageData(img, 0, 0);
    },

    _updateAssetsNote(emulator, info) {
        if (!this._assetsNote) {
            return;
        }
        if (!emulator._gfxAssetsSupported) {
            this._assetsNote.textContent =
                '调色板/图集需 Wasm 导出 emulator_copy_cram 等符号，请执行 make -f Makefile.megadrive.emscripten 后刷新。';
            return;
        }
        const tiles = info.patternAtlasTiles | 0;
        const base = info.patternTableBase | 0;
        if (tiles > 0) {
            this._assetsNote.textContent = `图集：图案基址 VRAM 0x${this._hex4(base)}，共 ${tiles} 块（每行 ${this.ATLAS_COLS} 块）。索引 0 的像素显示为棋盘格。`;
        } else {
            this._assetsNote.textContent =
                '图集：当前非 MD Mode5 或未加载 ROM 时不生成（SMS/Mode4 仅显示上方 CRAM）。调色板为实时 CRAM。';
        }
    },

    onFrame(emulator) {
        if (!this._enabled || !this._panel || !emulator) {
            return;
        }
        const info = emulator.getGraphicsDebugInfo();
        if (!info) {
            this._panel.textContent = emulator.romLoaded
                ? '当前 Wasm 未包含图形调试导出，请执行 make -f Makefile.megadrive.emscripten'
                : '加载 ROM 后显示';
            if (this._assetsNote) {
                this._assetsNote.textContent = '';
            }
            return;
        }

        const patB = info.patternTableBase;
        const patLine =
            patB >= 0
                ? `图案表 VRAM 0x${this._hex4(patB)}  图块(调试) ${info.patternAtlasTiles}`
                : '图案表 —（非 Mode5）';

        const lines = [
            `帧 #${info.frameCount}`,
            `机型 ${this._systemLabel(info.systemHw)}`,
            `Blit ${info.blitW}×${info.blitH}  viewport ${info.vpW}×${info.vpH}  边距 +(${info.vpX},${info.vpY})`,
            `pitch ${info.pitch}  bytes`,
            `视频 ${info.palVideo ? 'PAL' : 'NTSC'}  隔行 ${info.interlaced}  每帧行 ${info.linesPerFrame}`,
            `扫描 H=${info.hCounter}  V=${info.vCounter}`,
            `VDP status 0x${this._hex4(info.vdpStatus)}`,
            `NTAB 0x${this._hex4(info.ntab)}  NTBB 0x${this._hex4(info.ntbb)}  NTWB 0x${this._hex4(info.ntwb)}`,
            `SATB 0x${this._hex4(info.satb)}  HSCB 0x${this._hex4(info.hscb)}`,
            `行最大精灵像素 ${info.maxSpritePixels}`,
            patLine,
            '',
            this._formatRegs(info.regs)
        ];
        this._panel.textContent = lines.join('\n');

        this._drawPalette(emulator);
        this._drawAtlas(emulator);
        this._updateAssetsNote(emulator, info);
    }
};

log('gfxDebug.js loaded');
