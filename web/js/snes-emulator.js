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
        this._setAudioMuted = null;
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
        this._getSnesObjLayerW = null;
        this._getSnesObjLayerH = null;
        this._renderSnesObjLayer = null;
        this._getPpuBgMode = null;
        this._getM7PlanW = null;
        this._getM7PlanH = null;
        this._renderM7Plan = null;
        this._getM7ScreenW = null;
        this._getM7ScreenH = null;
        this._renderM7Screen = null;

        this._rgbaPtr = 0;
        this._rgbaCap = 0;
        this._imageData = null;
        this._blitW = 0;
        this._blitH = 0;
        this._blitCanvas = null;
        this._blitCtx = null;
        this._lastBlitW = 0;
        this._lastBlitH = 0;

        /** @type {null|(() => void)} */
        this._layoutObserverCleanup = null;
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
            if (typeof this.module._emulator_set_audio_muted === 'function') {
                this._setAudioMuted = this.module.cwrap('emulator_set_audio_muted', null, ['number']);
            }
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
                if (typeof this.module._emulator_render_snes_obj_layer_rgba === 'function') {
                    this._getSnesObjLayerW = this.module.cwrap('emulator_get_snes_obj_layer_width', 'number', []);
                    this._getSnesObjLayerH = this.module.cwrap('emulator_get_snes_obj_layer_height', 'number', []);
                    this._renderSnesObjLayer = this.module.cwrap('emulator_render_snes_obj_layer_rgba', 'number', ['number', 'number']);
                }
            }
            if (typeof this.module._emulator_render_mode7_plan_rgba === 'function') {
                this._getPpuBgMode = this.module.cwrap('emulator_get_ppu_bg_mode', 'number', []);
                this._getM7PlanW = this.module.cwrap('emulator_get_mode7_plan_width', 'number', []);
                this._getM7PlanH = this.module.cwrap('emulator_get_mode7_plan_height', 'number', []);
                this._renderM7Plan = this.module.cwrap('emulator_render_mode7_plan_rgba', 'number', ['number', 'number']);
            }
            if (typeof this.module._emulator_render_mode7_screen_rgba === 'function') {
                if (!this._getPpuBgMode) {
                    this._getPpuBgMode = this.module.cwrap('emulator_get_ppu_bg_mode', 'number', []);
                }
                this._getM7ScreenW = this.module.cwrap('emulator_get_mode7_screen_width', 'number', []);
                this._getM7ScreenH = this.module.cwrap('emulator_get_mode7_screen_height', 'number', []);
                this._renderM7Screen = this.module.cwrap('emulator_render_mode7_screen_rgba', 'number', ['number', 'number']);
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
        if (this._layoutObserverCleanup) {
            this._layoutObserverCleanup();
            this._layoutObserverCleanup = null;
        }
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.ctx.imageSmoothingEnabled = false;
        this._attachIntegerScaleLayoutObserver();
    }

    _computeGameViewAvail(bw, bh) {
        const pad = 48;
        const el = this.canvas && this.canvas.closest ? this.canvas.closest('.screen-container') : null;
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
        const baseW = el ? el.clientWidth : Math.min(960, vw);
        const availW = Math.max(bw, Math.floor(baseW - pad));
        const maxH = Math.floor(vh * 0.72);
        let availH = Math.max(bh, maxH);
        if (el && el.clientHeight > 120) {
            const byC = el.clientHeight - pad;
            if (byC > 0 && byC < availH) {
                availH = byC;
            }
        }
        return { w: Math.max(1, availW), h: Math.max(1, availH) };
    }

    _syncCanvasToIntegerGameScale(bw, bh) {
        if (!this.canvas || bw <= 0 || bh <= 0) {
            return 1;
        }
        const { w: aw, h: ah } = this._computeGameViewAvail(bw, bh);
        const scale = Math.max(1, Math.min(Math.floor(aw / bw), Math.floor(ah / bh)));
        const cw = bw * scale;
        const ch = bh * scale;
        if (this.canvas.width !== cw || this.canvas.height !== ch) {
            this.canvas.width = cw;
            this.canvas.height = ch;
            this.ctx = this.canvas.getContext('2d');
            this.ctx.imageSmoothingEnabled = false;
        }
        return scale;
    }

    _attachIntegerScaleLayoutObserver() {
        const container = this.canvas && this.canvas.closest ? this.canvas.closest('.screen-container') : null;
        if (!container || typeof ResizeObserver === 'undefined') {
            return;
        }
        const scheduleRedraw = () => {
            if (this.romLoaded && this.redrawFrame) {
                this.redrawFrame();
            }
        };
        const ro = new ResizeObserver(() => scheduleRedraw());
        ro.observe(container);
        const onWin = () => scheduleRedraw();
        window.addEventListener('resize', onWin);
        this._layoutObserverCleanup = () => {
            ro.disconnect();
            window.removeEventListener('resize', onWin);
        };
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

    /** @param {boolean} muted */
    setAudioMuted(muted) {
        if (this.wasmReady && this._setAudioMuted) {
            this._setAudioMuted(muted ? 1 : 0);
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

        const scale = this._syncCanvasToIntegerGameScale(bw, bh);
        this.ctx.fillStyle = '#000';
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        this.ctx.imageSmoothingEnabled = false;
        const drawW = bw * scale;
        const drawH = bh * scale;
        this.ctx.drawImage(this._blitCanvas, 0, 0, drawW, drawH);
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
        if (typeof snesDebug !== 'undefined' && snesDebug.onFrame) {
            snesDebug.onFrame(this);
        }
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

    /** OBJ 层（整屏，透明背景） */
    get snesObjLayerSupported() {
        return !!(this._renderSnesObjLayer && this._getSnesObjLayerW);
    }

    /** Mode 7 平面图导出 */
    get snesMode7PlanSupported() {
        return !!(this._renderM7Plan && this._getPpuBgMode);
    }

    /** Mode 7 屏幕预览（仿射重放） */
    get snesMode7ScreenSupported() {
        return !!(this._renderM7Screen && this._getPpuBgMode);
    }

    /** @returns {number} 当前 PPU.BGMode，未加载 ROM 时为 -1 */
    getPpuBgMode() {
        if (!this.wasmReady || !this.romLoaded || !this._getPpuBgMode) return -1;
        return this._getPpuBgMode();
    }

    /** @returns {{w: number, h: number}|null} */
    getMode7PlanSize() {
        if (!this.wasmReady || !this.romLoaded || !this._getM7PlanW) return null;
        const w = this._getM7PlanW();
        const h = this._getM7PlanH();
        if (w <= 0 || h <= 0) return null;
        return { w, h };
    }

    /** @returns {{w: number, h: number}|null} */
    getMode7ScreenSize() {
        if (!this.wasmReady || !this.romLoaded || !this._getM7ScreenW) return null;
        const w = this._getM7ScreenW();
        const h = this._getM7ScreenH();
        if (w <= 0 || h <= 0) return null;
        return { w, h };
    }

    /** @param {Uint8Array} outU8 */
    copyMode7ScreenRgba(outU8) {
        if (!this.wasmReady || !this.romLoaded || !this._renderM7Screen || !outU8) return false;
        const sz = this.getMode7ScreenSize();
        if (!sz) return false;
        const need = sz.w * sz.h * 4;
        if (outU8.byteLength < need) return false;
        const p = this._malloc(need);
        if (!p) return false;
        const ok = this._renderM7Screen(p, need) === 0;
        if (ok && !this._wasmHeapCopyTo(p, need, outU8)) {
            this._free(p);
            return false;
        }
        this._free(p);
        return ok;
    }

    /** @param {Uint8Array} outU8 */
    copyMode7PlanRgba(outU8) {
        if (!this.wasmReady || !this.romLoaded || !this._renderM7Plan || !outU8) return false;
        const sz = this.getMode7PlanSize();
        if (!sz) return false;
        const need = sz.w * sz.h * 4;
        if (outU8.byteLength < need) return false;
        const p = this._malloc(need);
        if (!p) return false;
        const ok = this._renderM7Plan(p, need) === 0;
        if (ok && !this._wasmHeapCopyTo(p, need, outU8)) {
            this._free(p);
            return false;
        }
        this._free(p);
        return ok;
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
     * 128 个 OAM 槽：16×8 格，从 PPU.OAMData 读字符与调色板，每格画首 8×8（OBJ 区 CGRAM 128+）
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

    /** @returns {{w: number, h: number}|null} */
    getSnesObjLayerSize() {
        if (!this.wasmReady || !this.romLoaded || !this._getSnesObjLayerW) return null;
        const w = this._getSnesObjLayerW();
        const h = this._getSnesObjLayerH();
        if (w <= 0 || h <= 0) return null;
        return { w, h };
    }

    /** @param {Uint8Array} outU8 RGBA8（透明背景） */
    copySnesObjLayerRgba(outU8) {
        if (!this.wasmReady || !this.romLoaded || !this._renderSnesObjLayer || !outU8) return false;
        const sz = this.getSnesObjLayerSize();
        if (!sz) return false;
        const need = sz.w * sz.h * 4;
        if (outU8.byteLength < need) return false;
        const p = this._malloc(need);
        if (!p) return false;
        const ok = this._renderSnesObjLayer(p, need) === 0;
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
