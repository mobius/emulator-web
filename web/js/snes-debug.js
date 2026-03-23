/**
 * SNES 图形调试：侧栏 PPU / IO 文本；CGRAM 与 VRAM 4bpp 图集在主画面下方（对齐 MD 页 gfxDebug 布局）
 */
const snesDebug = {
    LS_KEY: 'snes9x_gfx_debug',
    ATLAS_COLS: 32,
    ATLAS_TILES: 512,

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
    _bgRgbaScratch: null,
    _objRgbaScratch: null,
    _objLayerScratch: null,
    _bgCanvases: null,
    _objCanvas: null,
    _objLayerCanvas: null,
    _m7Zone: null,
    _m7ScreenCanvas: null,
    _m7PlanCanvas: null,
    _m7ScreenScratch: null,
    _m7PlanScratch: null,

    init() {
        this._panel = document.getElementById('snesGfxDebugPanel');
        this._wrap = document.getElementById('snesGfxDebugWrap');
        this._assetsBelow = document.getElementById('snesGfxDebugAssetsBelow');
        this._toggle = document.getElementById('snesGfxDebugToggle');
        this._palCanvas = document.getElementById('snesGfxPaletteCanvas');
        this._atlasCanvas = document.getElementById('snesGfxPatternAtlasCanvas');
        this._palSelect = document.getElementById('snesGfxPalLineSelect');
        this._assetsNote = document.getElementById('snesGfxDebugAssetsNote');
        this._bgCanvases = [
            document.getElementById('snesGfxBg0'),
            document.getElementById('snesGfxBg1'),
            document.getElementById('snesGfxBg2'),
            document.getElementById('snesGfxBg3')
        ];
        this._objCanvas = document.getElementById('snesGfxObj');
        this._objLayerCanvas = document.getElementById('snesGfxObjLayer');
        this._m7Zone = document.getElementById('snesGfxM7Zone');
        this._m7ScreenCanvas = document.getElementById('snesGfxM7ScreenCanvas');
        this._m7PlanCanvas = document.getElementById('snesGfxM7PlanCanvas');
        if (!this._panel || !this._toggle || !this._wrap || !this._assetsBelow) {
            return;
        }
        try {
            this._enabled = localStorage.getItem(this.LS_KEY) === '1';
        } catch (e) { /* ignore */ }
        this._toggle.checked = this._enabled;
        this._syncVisibility();
        this._toggle.addEventListener('change', () => {
            this._enabled = this._toggle.checked;
            try {
                localStorage.setItem(this.LS_KEY, this._enabled ? '1' : '0');
            } catch (e) { /* ignore */ }
            this._syncVisibility();
            if (this._enabled && typeof emulator !== 'undefined') {
                this.onFrame(emulator);
            }
        });
        this._palSelect?.addEventListener('change', () => {
            if (this._enabled && typeof emulator !== 'undefined') {
                this.onFrame(emulator);
            }
        });
    },

    _syncVisibility() {
        const on = this._enabled;
        this._wrap.hidden = !on;
        this._assetsBelow.hidden = !on;
    },

    isEnabled() {
        return this._enabled;
    },

    /** SNES CGRAM 字（15 位 xBGR）→ sRGB */
    _cgramWordToRgb(w) {
        const c = w & 0x7fff;
        const r = Math.round((c & 0x1f) * (255 / 31));
        const g = Math.round(((c >> 5) & 0x1f) * (255 / 31));
        const b = Math.round(((c >> 10) & 0x1f) * (255 / 31));
        return [r, g, b];
    },

    _drawPalette(em) {
        if (!this._palCanvas || !em.copySnesCgramToBuffer) {
            return;
        }
        if (!this._cramScratch || this._cramScratch.byteLength < 512) {
            this._cramScratch = new Uint8Array(512);
        }
        if (!em.copySnesCgramToBuffer(this._cramScratch)) {
            return;
        }
        const sw = 18;
        const sh = 18;
        this._palCanvas.width = 16 * sw;
        this._palCanvas.height = 16 * sh;
        const ctx = this._palCanvas.getContext('2d');
        const dv = new DataView(this._cramScratch.buffer, this._cramScratch.byteOffset, 512);
        for (let row = 0; row < 16; row++) {
            for (let col = 0; col < 16; col++) {
                const idx = row * 16 + col;
                const word = dv.getUint16(idx * 2, true);
                const [r, g, b] = this._cgramWordToRgb(word);
                ctx.fillStyle = `rgb(${r},${g},${b})`;
                ctx.fillRect(col * sw, row * sh, sw - 1, sh - 1);
            }
        }
    },

    _drawAtlas(em) {
        if (!this._atlasCanvas || !em.copySnesVramAtlasRgba) {
            return;
        }
        const cols = this.ATLAS_COLS;
        const palLine = this._palSelect ? parseInt(this._palSelect.value, 10) || 0 : 0;
        const sz = em.getSnesPatternAtlasSize(cols);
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
        if (!em.copySnesVramAtlasRgba(cols, palLine, this._atlasRgba)) {
            return;
        }
        this._atlasCanvas.width = sz.w;
        this._atlasCanvas.height = sz.h;
        const img = new ImageData(
            new Uint8ClampedArray(this._atlasRgba.buffer, this._atlasRgba.byteOffset, need),
            sz.w,
            sz.h
        );
        ctx.putImageData(img, 0, 0);
    },

    _drawBgAndObjPreviews(em) {
        if (!em.snesLayerPreviewSupported || !this._bgCanvases) {
            return;
        }
        const maxBgBytes = 512 * 448 * 4;
        if (!this._bgRgbaScratch || this._bgRgbaScratch.byteLength < maxBgBytes) {
            this._bgRgbaScratch = new Uint8Array(maxBgBytes);
        }
        const m7 = em.getPpuBgMode && em.getPpuBgMode() === 7;
        for (let bg = 0; bg < 4; bg++) {
            const cv = this._bgCanvases[bg];
            if (!cv) continue;
            const ctx = cv.getContext('2d');
            const sz = em.getSnesBgPreviewSize(bg);
            if (!sz) {
                cv.width = 96;
                cv.height = 36;
                ctx.fillStyle = '#16161f';
                ctx.fillRect(0, 0, cv.width, cv.height);
                ctx.fillStyle = '#5a5a68';
                ctx.font = '11px ui-monospace, monospace';
                if (m7 && bg === 0) {
                    ctx.fillText('Mode 7 → 上方专区', 4, 16);
                    ctx.fillText('（非 tilemap）', 4, 30);
                } else {
                    ctx.fillText('当前模式无此层', 4, 18);
                }
                continue;
            }
            const need = sz.w * sz.h * 4;
            if (!em.copySnesBgPreviewRgba(bg, this._bgRgbaScratch.subarray(0, need))) {
                continue;
            }
            cv.width = sz.w;
            cv.height = sz.h;
            const rgba = this._bgRgbaScratch.subarray(0, need);
            const clamped = new Uint8ClampedArray(need);
            clamped.set(rgba);
            ctx.putImageData(new ImageData(clamped, sz.w, sz.h), 0, 0);
        }

        if (!this._objCanvas) return;
        const osz = em.getSnesObjPreviewSize();
        if (!osz) return;
        const oneed = osz.w * osz.h * 4;
        if (!this._objRgbaScratch || this._objRgbaScratch.byteLength < oneed) {
            this._objRgbaScratch = new Uint8Array(oneed);
        }
        if (!em.copySnesObjPreviewRgba(this._objRgbaScratch)) return;
        this._objCanvas.width = osz.w;
        this._objCanvas.height = osz.h;
        const octx = this._objCanvas.getContext('2d');
        const rgbaO = this._objRgbaScratch.subarray(0, oneed);
        const clampedO = new Uint8ClampedArray(oneed);
        clampedO.set(rgbaO);
        octx.putImageData(new ImageData(clampedO, osz.w, osz.h), 0, 0);

        if (!this._objLayerCanvas || !em.snesObjLayerSupported || !em.copySnesObjLayerRgba) return;
        const lsz = em.getSnesObjLayerSize();
        if (!lsz) return;
        const lneed = lsz.w * lsz.h * 4;
        if (!this._objLayerScratch || this._objLayerScratch.byteLength < lneed) {
            this._objLayerScratch = new Uint8Array(lneed);
        }
        if (!em.copySnesObjLayerRgba(this._objLayerScratch)) return;
        this._objLayerCanvas.width = lsz.w;
        this._objLayerCanvas.height = lsz.h;
        const lctx = this._objLayerCanvas.getContext('2d');
        const clampedL = new Uint8ClampedArray(lneed);
        clampedL.set(this._objLayerScratch.subarray(0, lneed));
        lctx.putImageData(new ImageData(clampedL, lsz.w, lsz.h), 0, 0);
    },

    _drawMode7Zone(em) {
        if (!this._m7Zone) return;
        const mode7Active = em.romLoaded && em.getPpuBgMode && em.getPpuBgMode() === 7;
        const supported = em.snesMode7ScreenSupported || em.snesMode7PlanSupported;
        this._m7Zone.hidden = !(mode7Active && supported);
        if (this._m7Zone.hidden) return;

        if (this._m7ScreenCanvas && em.snesMode7ScreenSupported && em.copyMode7ScreenRgba) {
            const ssz = em.getMode7ScreenSize();
            if (ssz) {
                const need = ssz.w * ssz.h * 4;
                if (!this._m7ScreenScratch || this._m7ScreenScratch.byteLength < need) {
                    this._m7ScreenScratch = new Uint8Array(need);
                }
                const ctx = this._m7ScreenCanvas.getContext('2d');
                if (em.copyMode7ScreenRgba(this._m7ScreenScratch)) {
                    this._m7ScreenCanvas.width = ssz.w;
                    this._m7ScreenCanvas.height = ssz.h;
                    const clamped = new Uint8ClampedArray(need);
                    clamped.set(this._m7ScreenScratch.subarray(0, need));
                    ctx.putImageData(new ImageData(clamped, ssz.w, ssz.h), 0, 0);
                }
            }
        }

        if (this._m7PlanCanvas && em.snesMode7PlanSupported && em.copyMode7PlanRgba) {
            const psz = em.getMode7PlanSize();
            if (psz) {
                const need = psz.w * psz.h * 4;
                if (!this._m7PlanScratch || this._m7PlanScratch.byteLength < need) {
                    this._m7PlanScratch = new Uint8Array(need);
                }
                if (em.copyMode7PlanRgba(this._m7PlanScratch)) {
                    const ctx = this._m7PlanCanvas.getContext('2d');
                    this._m7PlanCanvas.width = psz.w;
                    this._m7PlanCanvas.height = psz.h;
                    const clamped = new Uint8ClampedArray(need);
                    clamped.set(this._m7PlanScratch.subarray(0, need));
                    ctx.putImageData(new ImageData(clamped, psz.w, psz.h), 0, 0);
                }
            }
        }
    },

    _updateAssetsNote(em) {
        if (!this._assetsNote) return;
        if (!em.snesGfxAssetsSupported) {
            this._assetsNote.textContent =
                '调色板/图集需 Wasm 导出 emulator_copy_snes_cgram 等，请 make -f Makefile.snes.emscripten 后刷新。';
            return;
        }
        let extra = '';
        if (!em.snesLayerPreviewSupported) {
            extra = ' BG/精灵条需重新链接 Wasm（Makefile.snes.emscripten 已增加 BG/OBJ 导出）。';
        }
        if (!em.snesMode7PlanSupported && !em.snesMode7ScreenSupported) {
            extra += ' Mode 7 专区需最新 Wasm（emulator_render_mode7_screen_rgba / plan 等）。';
        }
        if (!em.snesObjLayerSupported) {
            extra += ' OBJ 整屏层需最新 Wasm（emulator_render_snes_obj_layer_rgba）。';
        }
        this._assetsNote.textContent =
            `图集：VRAM 按 4bpp 解码前 ${this.ATLAS_TILES} 块（每块 32 字节），每行 ${this.ATLAS_COLS} 块；调色板行 0–7 对应 BG 的 16 色行。索引 0 为棋盘格。Mode 7 时仿射层单独显示在上方专区（屏幕 256×224 + 平面图）；直接色看 $2130 bit0。${extra}`;
    },

    onFrame(em) {
        if (!this._enabled || !this._panel || !em) {
            return;
        }
        const t = em.getDebugText && em.getDebugText();
        if (t) {
            this._panel.textContent = t;
        } else {
            this._panel.textContent = em.romLoaded
                ? '调试文本不可用（请更新 SNES Wasm）'
                : '加载 ROM 后显示';
        }

        if (!this._assetsBelow || this._assetsBelow.hidden) {
            return;
        }
        if (!em.romLoaded) {
            if (this._assetsNote) this._assetsNote.textContent = '';
            return;
        }
        this._drawPalette(em);
        this._drawAtlas(em);
        this._drawBgAndObjPreviews(em);
        this._drawMode7Zone(em);
        this._updateAssetsNote(em);
    }
};

log('snes-debug.js loaded');
