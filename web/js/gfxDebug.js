/**
 * 侧栏图形调试：VDP 寄存器、视口、扫描计数（依赖 Wasm 导出）
 */
const gfxDebug = {
    LS_KEY: 'gpgx_gfx_debug',
    _enabled: false,
    _panel: null,
    _toggle: null,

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
        this._toggle = document.getElementById('gfxDebugToggle');
        if (!this._panel || !this._toggle) {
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
        if (this._panel) {
            this._panel.style.display = this._enabled ? 'block' : 'none';
        }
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
        if (hw < 0) return '--';
        const name = this.SYSTEM_HW_NAMES[hw] || '?';
        return `${name} 0x${hw.toString(16)}`;
    },

    _formatRegs(regs) {
        const lines = [];
        for (let row = 0; row < 4; row++) {
            const parts = [];
            for (let c = 0; c < 8; c++) {
                const i = row * 8 + c;
                if (i >= regs.length) break;
                parts.push(this._hex2(regs[i]));
            }
            lines.push(`R${(row * 8).toString(16).toUpperCase().padStart(2, '0')}+  ${parts.join(' ')}`);
        }
        return lines.join('\n');
    },

    onFrame(emulator) {
        if (!this._enabled || !this._panel || !emulator) {
            return;
        }
        const info = emulator.getGraphicsDebugInfo();
        if (!info) {
            this._panel.textContent = emulator.romLoaded
                ? '当前 Wasm 未包含图形调试导出，请执行 make -f Makefile.emscripten'
                : '加载 ROM 后显示';
            return;
        }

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
            '',
            this._formatRegs(info.regs)
        ];
        this._panel.textContent = lines.join('\n');
    }
};

log('gfxDebug.js loaded');
