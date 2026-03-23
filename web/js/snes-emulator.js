/**
 * Snes9x WebAssembly 封装（与 genesis emulator.js 同构，仅保留 SNES 所需导出）
 */
class SnesEmulator {
    constructor() {
        this.module = null;
        this.initialized = false;
        this.wasmReady = false;
        this.paused = false;
        this.romLoaded = false;
        this.canvas = null;
        this.ctx = null;
        this.frameId = null;
        this.inputState = [0, 0];
        this.frameCount = 0;

        this._init = null;
        this._loadRom = null;
        this._runFrame = null;
        this._setInput = null;
        this._getBlitWidth = null;
        this._getBlitHeight = null;
        this._copyFrameRgba = null;
        this._saveState = null;
        this._loadState = null;
        this._getStateSize = null;
        this._reset = null;
        this._malloc = null;
        this._free = null;
        this._fillDebugText = null;
        this._copySnesCgram = null;
        this._getSnesAtlasW = null;
        this._getSnesAtlasH = null;
        this._renderSnesAtlas = null;
        this._getSnesBgPreviewW = null;
        this._getSnesBgPreviewH = null;
        this._renderSnesBgPreview = null;
        this._getSnesObjPreviewW = null;
        this._getSnesObjPreviewH = null;
        this._renderSnesObjPreview = null;

        this._rgbaPtr = 0;
        this._rgbaCap = 0;
        this._imageData = null;
        this._blitW = 0;
        this._blitH = 0;
        this._blitCanvas = null;
        this._blitCtx = null;
        this._lastBlitW = 0;
        this._lastBlitH = 0;
    }

    async init() {
        if (this.initialized) return true;
        log('[SnesEmulator] Initializing Wasm...');
        try {
            if (typeof SnesEmulatorModule === 'undefined') {
                log('[SnesEmulator] ERROR: SnesEmulatorModule not loaded (请先 make -f Makefile.snes.emscripten)');
                return false;
            }
            this.module = await SnesEmulatorModule();
            this._init = this.module.cwrap('emulator_init', 'number', []);
            this._loadRom = this.module.cwrap('emulator_load_rom', 'number', ['number', 'number', 'number']);
            this._runFrame = this.module.cwrap('emulator_run_frame', null, []);
            this._setInput = this.module.cwrap('emulator_set_input', null, ['number', 'number']);
            this._getBlitWidth = this.module.cwrap('emulator_get_blit_width', 'number', []);
            this._getBlitHeight = this.module.cwrap('emulator_get_blit_height', 'number', []);
            this._copyFrameRgba = this.module.cwrap('emulator_copy_frame_rgba', null, ['number', 'number']);
            this._saveState = this.module.cwrap('emulator_save_state', 'number', ['number', 'number']);
            this._loadState = this.module.cwrap('emulator_load_state', 'number', ['number', 'number']);
            this._getStateSize = this.module.cwrap('emulator_get_state_size', 'number', []);
            this._reset = this.module.cwrap('emulator_reset', null, []);
            this._malloc = this.module._malloc;
            this._free = this.module._free;
            if (typeof this.module._emulator_fill_debug_text === 'function') {
                this._fillDebugText = this.module.cwrap('emulator_fill_debug_text', 'number', ['number', 'number']);
            }
            if (typeof this.module._emulator_copy_snes_cgram === 'function') {
                this._copySnesCgram = this.module.cwrap('emulator_copy_snes_cgram', 'number', ['number', 'number']);
                this._getSnesAtlasW = this.module.cwrap('emulator_get_snes_pattern_atlas_width', 'number', ['number']);
                this._getSnesAtlasH = this.module.cwrap('emulator_get_snes_pattern_atlas_height', 'number', ['number']);
                this._renderSnesAtlas = this.module.cwrap('emulator_render_snes_vram_atlas_rgba', 'number', ['number', 'number', 'number', 'number']);
            }
            if (typeof this.module._emulator_render_snes_bg_preview_rgba === 'function') {
                this._getSnesBgPreviewW = this.module.cwrap('emulator_get_snes_bg_preview_width', 'number', ['number']);
                this._getSnesBgPreviewH = this.module.cwrap('emulator_get_snes_bg_preview_height', 'number', ['number']);
                this._renderSnesBgPreview = this.module.cwrap('emulator_render_snes_bg_preview_rgba', 'number', ['number', 'number', 'number']);
                this._getSnesObjPreviewW = this.module.cwrap('emulator_get_snes_obj_preview_width', 'number', []);
                this._getSnesObjPreviewH = this.module.cwrap('emulator_get_snes_obj_preview_height', 'number', []);
                this._renderSnesObjPreview = this.module.cwrap('emulator_render_snes_obj_preview_rgba', 'number', ['number', 'number']);
            }

            if (this._init() !== 0) {
                log('[SnesEmulator] emulator_init failed');
                return false;
            }
            this.wasmReady = true;
            this.initialized = true;
            log('[SnesEmulator] Ready');
            return true;
        } catch (e) {
            log('[SnesEmulator] Init error: ' + e.message);
            console.error(e);
            return false;
        }
    }

    setCanvas(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.ctx.imageSmoothingEnabled = false;
    }

    async loadROM(arrayBuffer, fileName) {
        if (!this.initialized) {
            const ok = await this.init();
            if (!ok) return false;
        }
        try {
            const romSize = arrayBuffer.byteLength;
            const romPtr = this._malloc(romSize);
            if (!romPtr) return false;
            this.module.HEAPU8.set(new Uint8Array(arrayBuffer), romPtr);
            const base = (fileName && String(fileName)) ? String(fileName).split(/[/\\]/).pop() : 'game.sfc';
            const enc = new TextEncoder();
            const nb = enc.encode(base);
            const namePtr = this._malloc(nb.length + 1);
            if (namePtr) {
                this.module.HEAPU8.set(nb, namePtr);
                this.module.HEAPU8[namePtr + nb.length] = 0;
            }
            const result = this._loadRom(romPtr, romSize, namePtr || 0);
            if (namePtr) this._free(namePtr);
            this._free(romPtr);
            if (result !== 0) {
                log('[SnesEmulator] load_rom failed: ' + result);
                return false;
            }
            this.romLoaded = true;
            if (this.ctx) {
                this._runFrame();
                this._renderFrame();
            }
            return true;
        } catch (e) {
            log('[SnesEmulator] loadROM: ' + e.message);
            return false;
        }
    }

    setInput(port, state) {
        this.inputState[port] = state;
        if (this.wasmReady) {
            this._setInput(port, state);
        }
    }

    runFrame() {
        if (!this.wasmReady || !this.romLoaded || this.paused) return;
        this._runFrame();
        this._renderFrame();
        this.frameCount++;
        if (typeof snesDebug !== 'undefined' && snesDebug.onFrame) {
            snesDebug.onFrame(this);
        }
    }

    _renderFrame() {
        if (!this.ctx || !this.wasmReady) return;
        const bw = this._getBlitWidth() | 0;
        const bh = this._getBlitHeight() | 0;
        if (bw <= 0 || bh <= 0) return;

        const need = bw * bh * 4;
        if (!this._rgbaPtr || this._rgbaCap < need) {
            if (this._rgbaPtr) this._free(this._rgbaPtr);
            this._rgbaPtr = this._malloc(need);
            if (!this._rgbaPtr) return;
            this._rgbaCap = need;
        }
        this._copyFrameRgba(this._rgbaPtr, bw * 4);

        if (!this._imageData || this._blitW !== bw || this._blitH !== bh) {
            this._imageData = new ImageData(bw, bh);
            this._blitW = bw;
            this._blitH = bh;
            this._blitCanvas = document.createElement('canvas');
            this._blitCanvas.width = bw;
            this._blitCanvas.height = bh;
            this._blitCtx = this._blitCanvas.getContext('2d');
        }
        const h8 = this.module.HEAPU8;
        this._imageData.data.set(new Uint8Array(h8.buffer, h8.byteOffset + this._rgbaPtr, need));
        this._blitCtx.putImageData(this._imageData, 0, 0);

        this.ctx.fillStyle = '#000';
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        const scale = Math.max(1, Math.floor(Math.min(this.canvas.width / bw, this.canvas.height / bh)));
        const drawW = bw * scale;
        const drawH = bh * scale;
        const drawX = (this.canvas.width - drawW) / 2;
        const drawY = (this.canvas.height - drawH) / 2;
        this.ctx.drawImage(this._blitCanvas, drawX, drawY, drawW, drawH);
    }

    start() {
        if (this.frameId) return;
        this.paused = false;
        const loop = () => {
            this.runFrame();
            this.frameId = requestAnimationFrame(loop);
        };
        loop();
    }

    pause() {
        this.paused = true;
        if (this.frameId) {
            cancelAnimationFrame(this.frameId);
            this.frameId = null;
        }
    }

    resume() {
        this.paused = false;
        this.start();
    }

    reset() {
        if (this.wasmReady) this._reset();
        this.frameCount = 0;
    }

    saveState() {
        if (!this.wasmReady || !this.romLoaded) return null;
        const stateSize = this._getStateSize();
        if (stateSize <= 0) return null;
        const bufPtr = this._malloc(stateSize);
        if (!bufPtr) return null;
        const result = this._saveState(bufPtr, stateSize);
        if (result < 0) {
            this._free(bufPtr);
            return null;
        }
        const n = result > 0 ? result : stateSize;
        const stateData = new Uint8Array(this.module.HEAPU8.buffer, bufPtr, n).slice();
        this._free(bufPtr);
        return stateData;
    }

    loadState(data) {
        if (!this.wasmReady || !this.romLoaded || !data) return false;
        const bufPtr = this._malloc(data.length);
        if (!bufPtr) return false;
        this.module.HEAPU8.set(data, bufPtr);
        const result = this._loadState(bufPtr, data.length);
        this._free(bufPtr);
        return result === 0;
    }

    redrawFrame() {
        if (!this.wasmReady || !this.romLoaded || !this.ctx) return;
        this._renderFrame();
    }

    /**
     * 从 Wasm 线性内存拷到 Uint8Array（用 HEAPU8.subarray，避免 buffer/byteOffset 与扩容边界问题）
     * @param {number} p
     * @param {number} need
     * @param {Uint8Array} outU8
     */
    _wasmHeapCopyTo(p, need, outU8) {
        const heap = this.module.HEAPU8;
        const start = p >>> 0;
        const n = need >>> 0;
        if (!heap || start + n > heap.byteLength) {
            return false;
        }
        outU8.set(heap.subarray(start, start + n));
        return true;
    }

    /** Wasm 是否包含 CGRAM / VRAM 图集导出（需重新 make SNES） */
    get snesGfxAssetsSupported() {
        return !!(this._copySnesCgram && this._getSnesAtlasW && this._renderSnesAtlas);
    }

    /** BG 地图条 + 精灵网格（需较新 Wasm 导出） */
    get snesLayerPreviewSupported() {
        return !!(this._renderSnesBgPreview && this._renderSnesObjPreview);
    }

    /**
     * @param {Uint8Array} outU8 至少 512 字节，写入 256×uint16 CGRAM（与 PPU.CGDATA 一致）
     */
    copySnesCgramToBuffer(outU8) {
        if (!this.wasmReady || !this.romLoaded || !this._copySnesCgram || !outU8 || outU8.byteLength < 512) {
            return false;
        }
        const p = this._malloc(512);
        if (!p) return false;
        const ok = this._copySnesCgram(p, 512) === 0;
        if (ok && !this._wasmHeapCopyTo(p, 512, outU8)) {
            this._free(p);
            return false;
        }
        this._free(p);
        return ok;
    }

    /**
     * @param {number} cols 每行图块数（如 32）
     * @returns {{w: number, h: number}|null}
     */
    getSnesPatternAtlasSize(cols) {
        if (!this.wasmReady || !this.romLoaded || !this._getSnesAtlasW) return null;
        const c = Math.max(1, cols | 0);
        const w = this._getSnesAtlasW(c);
        const h = this._getSnesAtlasH(c);
        if (w <= 0 || h <= 0) return null;
        return { w, h };
    }

    /**
     * @param {number} cols
     * @param {number} palLine 0..7（BG 16 色行）
     * @param {Uint8Array} outU8 RGBA8，长度 ≥ w*h*4
     */
    copySnesVramAtlasRgba(cols, palLine, outU8) {
        if (!this.wasmReady || !this.romLoaded || !this._renderSnesAtlas || !outU8) return false;
        const sz = this.getSnesPatternAtlasSize(cols);
        if (!sz) return false;
        const need = sz.w * sz.h * 4;
        if (outU8.byteLength < need) return false;
        const p = this._malloc(need);
        if (!p) return false;
        const line = Math.max(0, Math.min(7, palLine | 0));
        const ok = this._renderSnesAtlas(cols, line, p, need) === 0;
        if (ok && !this._wasmHeapCopyTo(p, need, outU8)) {
            this._free(p);
            return false;
        }
        this._free(p);
        return ok;
    }

    /**
     * @param {number} bg 0..3
     * @returns {{w: number, h: number}|null}
     */
    getSnesBgPreviewSize(bg) {
        if (!this.wasmReady || !this.romLoaded || !this._getSnesBgPreviewW) return null;
        const b = bg | 0;
        const w = this._getSnesBgPreviewW(b);
        const h = this._getSnesBgPreviewH(b);
        if (w <= 0 || h <= 0) return null;
        return { w, h };
    }

    /**
     * @param {number} bg 0..3
     * @param {Uint8Array} outU8 RGBA8
     */
    copySnesBgPreviewRgba(bg, outU8) {
        if (!this.wasmReady || !this.romLoaded || !this._renderSnesBgPreview || !outU8) return false;
        const sz = this.getSnesBgPreviewSize(bg);
        if (!sz) return false;
        const need = sz.w * sz.h * 4;
        if (outU8.byteLength < need) return false;
        const p = this._malloc(need);
        if (!p) return false;
        const ok = this._renderSnesBgPreview(bg | 0, p, need) === 0;
        if (ok && !this._wasmHeapCopyTo(p, need, outU8)) {
            this._free(p);
            return false;
        }
        this._free(p);
        return ok;
    }

    /** @returns {{w: number, h: number}|null} */
    getSnesObjPreviewSize() {
        if (!this.wasmReady || !this.romLoaded || !this._getSnesObjPreviewW) return null;
        const w = this._getSnesObjPreviewW();
        const h = this._getSnesObjPreviewH();
        if (w <= 0 || h <= 0) return null;
        return { w, h };
    }

    /**
     * 128 个精灵槽位：16×8 格，每格为首个 8×8 图块（OBJ 调色板 128+）
     * @param {Uint8Array} outU8 RGBA8
     */
    copySnesObjPreviewRgba(outU8) {
        if (!this.wasmReady || !this.romLoaded || !this._renderSnesObjPreview || !outU8) return false;
        const sz = this.getSnesObjPreviewSize();
        if (!sz) return false;
        const need = sz.w * sz.h * 4;
        if (outU8.byteLength < need) return false;
        const p = this._malloc(need);
        if (!p) return false;
        const ok = this._renderSnesObjPreview(p, need) === 0;
        if (ok && !this._wasmHeapCopyTo(p, need, outU8)) {
            this._free(p);
            return false;
        }
        this._free(p);
        return ok;
    }

    /** @returns {string|null} */
    getDebugText() {
        if (!this._fillDebugText || !this.wasmReady || !this.romLoaded) return null;
        const cap = 4096;
        const p = this._malloc(cap);
        if (!p) return null;
        const rc = this._fillDebugText(p, cap);
        let s = null;
        if (rc === 0) {
            const bytes = new Uint8Array(this.module.HEAPU8.buffer, this.module.HEAPU8.byteOffset + p, cap);
            let len = 0;
            while (len < cap && bytes[len] !== 0) len++;
            s = new TextDecoder().decode(bytes.subarray(0, len));
        }
        this._free(p);
        return s;
    }
}

log('Creating SnesEmulator instance');
const snesEmulator = new SnesEmulator();
/** @type {SnesEmulator} 与 ui.js / app.js 共用全局名 emulator */
const emulator = snesEmulator;
