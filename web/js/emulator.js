/**
 * Genesis Plus GX WebAssembly Emulator Wrapper
 * Interfaces with the compiled Wasm module
 */

class Emulator {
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

        // Cached Wasm function wrappers
        this._init = null;
        this._loadRom = null;
        this._runFrame = null;
        this._setInput = null;
        this._getScreenBuffer = null;
        this._getViewportWidth = null;
        this._getViewportHeight = null;
        this._getViewportX = null;
        this._getViewportY = null;
        this._getScreenWidth = null;
        this._saveState = null;
        this._loadState = null;
        this._getStateSize = null;
        this._reset = null;
        this._malloc = null;
        this._free = null;

        // Frame blit (SDL/libretro-sized rect, RGBA filled in Wasm)
        this._imageData = null;
        this._blitW = 0;
        this._blitH = 0;
        this._blitCanvas = null;
        this._blitCtx = null;
        this._rgbaPtr = 0;
        this._rgbaCap = 0;

        this._gfxSupported = false;
        this._getSystemHw = null;
        this._getVdpReg = null;
        this._getVdpStatus = null;
        this._getVdpHCounter = null;
        this._getVdpVCounter = null;
        this._getVdpLinesPerFrame = null;
        this._getVdpInterlaced = null;
        this._getVdpPalVideo = null;
        this._getVdpNtab = null;
        this._getVdpNtbb = null;
        this._getVdpNtwb = null;
        this._getVdpSatb = null;
        this._getVdpHscb = null;
        this._getVdpMaxSpritePixels = null;
        this._copyGfxLayerRgba = null;
        this._layerBufPtr = 0;
        this._layerBufCap = 0;

        this._gfxAssetsSupported = false;
        this._copyCram = null;
        this._getPatternTableBase = null;
        this._getPatternAtlasTileCount = null;
        this._renderPatternAtlasRgba = null;
        this._atlasScratchPtr = 0;
        this._atlasScratchCap = 0;

        /** @type {null|(() => void)} */
        this._layoutObserverCleanup = null;
    }

    async init() {
        if (this.initialized) return true;

        log('[Emulator] Initializing Wasm module...');

        try {
            // EmulatorModule is loaded from genesis.js (MODULARIZE=1)
            if (typeof EmulatorModule === 'undefined') {
                log('[Emulator] ERROR: EmulatorModule not loaded!');
                return false;
            }

            this.module = await EmulatorModule();
            log('[Emulator] Wasm module instantiated');

            // Wrap exported functions
            this._init = this.module.cwrap('emulator_init', 'number', []);
            this._loadRom = this.module.cwrap('emulator_load_rom', 'number', ['number', 'number', 'number']);
            this._runFrame = this.module.cwrap('emulator_run_frame', null, []);
            this._setInput = this.module.cwrap('emulator_set_input', null, ['number', 'number']);
            this._getScreenBuffer = this.module.cwrap('emulator_get_screen_buffer', 'number', []);
            this._getViewportWidth = this.module.cwrap('emulator_get_viewport_width', 'number', []);
            this._getViewportHeight = this.module.cwrap('emulator_get_viewport_height', 'number', []);
            this._getViewportX = this.module.cwrap('emulator_get_viewport_x', 'number', []);
            this._getViewportY = this.module.cwrap('emulator_get_viewport_y', 'number', []);
            this._getScreenWidth = this.module.cwrap('emulator_get_screen_width', 'number', []);
            this._getPitch = this.module.cwrap('emulator_get_pitch', 'number', []);
            this._getBlitWidth = this.module.cwrap('emulator_get_blit_width', 'number', []);
            this._getBlitHeight = this.module.cwrap('emulator_get_blit_height', 'number', []);
            this._copyFrameRgba = this.module.cwrap('emulator_copy_frame_rgba', null, ['number', 'number']);
            this._saveState = this.module.cwrap('emulator_save_state', 'number', ['number', 'number']);
            this._loadState = this.module.cwrap('emulator_load_state', 'number', ['number', 'number']);
            this._getStateSize = this.module.cwrap('emulator_get_state_size', 'number', []);
            this._reset = this.module.cwrap('emulator_reset', null, []);
            this._malloc = this.module._malloc;
            this._free = this.module._free;

            if (typeof this.module._emulator_get_vdp_reg === 'function') {
                this._gfxSupported = true;
                this._getSystemHw = this.module.cwrap('emulator_get_system_hw', 'number', []);
                this._getVdpReg = this.module.cwrap('emulator_get_vdp_reg', 'number', ['number']);
                this._getVdpStatus = this.module.cwrap('emulator_get_vdp_status', 'number', []);
                this._getVdpHCounter = this.module.cwrap('emulator_get_vdp_h_counter', 'number', []);
                this._getVdpVCounter = this.module.cwrap('emulator_get_vdp_v_counter', 'number', []);
                this._getVdpLinesPerFrame = this.module.cwrap('emulator_get_vdp_lines_per_frame', 'number', []);
                this._getVdpInterlaced = this.module.cwrap('emulator_get_vdp_interlaced', 'number', []);
                this._getVdpPalVideo = this.module.cwrap('emulator_get_vdp_pal_video', 'number', []);
                this._getVdpNtab = this.module.cwrap('emulator_get_vdp_ntab', 'number', []);
                this._getVdpNtbb = this.module.cwrap('emulator_get_vdp_ntbb', 'number', []);
                this._getVdpNtwb = this.module.cwrap('emulator_get_vdp_ntwb', 'number', []);
                this._getVdpSatb = this.module.cwrap('emulator_get_vdp_satb', 'number', []);
                this._getVdpHscb = this.module.cwrap('emulator_get_vdp_hscb', 'number', []);
                this._getVdpMaxSpritePixels = this.module.cwrap('emulator_get_vdp_max_sprite_pixels', 'number', []);
                log('[Emulator] Graphics debug exports OK');
            }

            if (typeof this.module._emulator_copy_gfx_layer_rgba === 'function') {
                this._copyGfxLayerRgba = this.module.cwrap('emulator_copy_gfx_layer_rgba', null, ['number', 'number', 'number']);
                log('[Emulator] Layer RGBA export OK');
            }

            if (typeof this.module._emulator_copy_cram === 'function') {
                this._gfxAssetsSupported = true;
                this._copyCram = this.module.cwrap('emulator_copy_cram', 'number', ['number', 'number']);
                this._getPatternTableBase = this.module.cwrap('emulator_get_pattern_table_base', 'number', []);
                this._getPatternAtlasTileCount = this.module.cwrap('emulator_get_pattern_atlas_tile_count', 'number', []);
                this._renderPatternAtlasRgba = this.module.cwrap('emulator_render_pattern_atlas_rgba', null, [
                    'number',
                    'number',
                    'number',
                    'number'
                ]);
                log('[Emulator] CRAM / pattern atlas exports OK');
            }

            // Call emulator_init()
            const result = this._init();
            if (result !== 0) {
                log('[Emulator] emulator_init() failed: ' + result);
                return false;
            }

            this.wasmReady = true;
            this.initialized = true;
            log('[Emulator] Ready!');
            return true;

        } catch (e) {
            log('[Emulator] Init error: ' + e.message);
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
        log('[Emulator] Canvas set (' + canvas.width + 'x' + canvas.height + ')');
    }

    /**
     * 主游戏区可用像素（用于整数倍缩放，避免 CSS 二次拉伸）
     * @param {number} bw
     * @param {number} bh
     */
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

    /**
     * 将 #screen 画布 backing store 设为 bw×scale，使 1 个游戏像素对应 scale 个物理像素，无小数缩放。
     * @param {number} bw
     * @param {number} bh
     * @returns {number} scale
     */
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
            log('[Emulator] Loading ROM: ' + romSize + ' bytes');

            // Allocate memory in Wasm heap for ROM data
            const romPtr = this._malloc(romSize);
            if (!romPtr) {
                log('[Emulator] malloc failed for ROM');
                return false;
            }

            // Copy ROM bytes to Wasm memory (use fresh HEAPU8 reference)
            const romBytes = new Uint8Array(arrayBuffer);
            const heap = this.module.HEAPU8;
            heap.set(romBytes, romPtr);

            let namePtr = 0;
            const base = (fileName && String(fileName)) ? String(fileName).split(/[/\\]/).pop() : 'game.bin';
            const enc = new TextEncoder();
            const nameBytes = enc.encode(base);
            namePtr = this._malloc(nameBytes.length + 1);
            if (namePtr) {
                heap.set(nameBytes, namePtr);
                heap[namePtr + nameBytes.length] = 0;
            }

            // Call emulator_load_rom(data, size, utf8 filename or NULL)
            const result = this._loadRom(romPtr, romSize, namePtr || 0);
            if (namePtr) this._free(namePtr);
            this._free(romPtr);

            if (result !== 0) {
                log('[Emulator] emulator_load_rom() failed: ' + result);
                return false;
            }

            this.romLoaded = true;
            log('[Emulator] ROM loaded successfully');

            // Render first frame
            if (this.ctx) {
                this._runFrame();
                this._renderFrame();
            }

            return true;

        } catch (e) {
            log('[Emulator] loadROM error: ' + e.message);
            console.error(e);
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
        if (typeof gfxDebug !== 'undefined' && gfxDebug.isEnabled()) {
            gfxDebug.onFrame(this);
        }
        if (typeof gfxLayerStrip !== 'undefined' && gfxLayerStrip.isEnabled()) {
            gfxLayerStrip.onFrame(this);
        }
    }

    _renderFrame() {
        if (!this.ctx || !this.wasmReady) return;

        /* Match desktop SDL: full bitmap from (0,0), size (w+2*x) × (h+2*y); RGB565→RGBA in Wasm */
        const bw = this._getBlitWidth() | 0;
        const bh = this._getBlitHeight() | 0;
        const pitch = this._getPitch() | 0;
        if (bw <= 0 || bh <= 0 || pitch <= 0) return;

        const vpW = this._getViewportWidth() | 0;
        const vpH = this._getViewportHeight() | 0;

        if (this.frameCount % 60 === 0) {
            console.log('[Emulator] blit', bw, 'x', bh, 'game', vpW, 'x', vpH, 'pitch', pitch);
        }
        if (!this._lastBlitW || this._lastBlitW !== bw || this._lastBlitH !== bh) {
            log('[Emulator] Blit: ' + bw + 'x' + bh + ' (viewport game ' + vpW + 'x' + vpH + ') pitch=' + pitch);
            this._lastBlitW = bw;
            this._lastBlitH = bh;
        }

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
        this._imageData.data.set(
            new Uint8Array(h8.buffer, h8.byteOffset + this._rgbaPtr, need)
        );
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
        log('[Emulator] Main loop started');
    }

    pause() {
        this.paused = true;
        if (this.frameId) {
            cancelAnimationFrame(this.frameId);
            this.frameId = null;
        }
        log('[Emulator] Paused');
    }

    resume() {
        this.paused = false;
        this.start();
        log('[Emulator] Resumed');
    }

    reset() {
        if (this.wasmReady) {
            this._reset();
        }
        this.frameCount = 0;
        log('[Emulator] Reset');
    }

    saveState() {
        if (!this.wasmReady || !this.romLoaded) return null;

        const stateSize = this._getStateSize();
        const bufPtr = this._malloc(stateSize);
        if (!bufPtr) return null;

        // emulator_save_state(buffer, *size) - allocate size ptr too
        const sizePtrBuf = this._malloc(4);
        this.module.setValue(sizePtrBuf, stateSize, 'i32');

        /* C 端成功时返回 state_save 写入的字节数（>0），失败为 -1 */
        const result = this._saveState(bufPtr, sizePtrBuf);
        if (result < 0) {
            this._free(bufPtr);
            this._free(sizePtrBuf);
            log('[Emulator] saveState failed: ' + result);
            return null;
        }

        const actualSize = result > 0 ? result : this.module.getValue(sizePtrBuf, 'i32');
        const stateData = new Uint8Array(this.module.HEAPU8.buffer, bufPtr, actualSize).slice();

        this._free(bufPtr);
        this._free(sizePtrBuf);

        log('[Emulator] State saved (' + actualSize + ' bytes)');
        return stateData;
    }

    loadState(data) {
        if (!this.wasmReady || !this.romLoaded || !data) return false;

        const bufPtr = this._malloc(data.length);
        if (!bufPtr) return false;

        this.module.HEAPU8.set(data, bufPtr);
        const result = this._loadState(bufPtr, data.length);
        this._free(bufPtr);

        if (result !== 0) {
            log('[Emulator] loadState failed: ' + result);
            return false;
        }

        log('[Emulator] State loaded');
        return true;
    }

    /** 读档后刷新画面（不推进一帧模拟） */
    redrawFrame() {
        if (!this.wasmReady || !this.romLoaded || !this.ctx) return;
        this._renderFrame();
    }

    /**
     * 图形调试快照（需新编译的 Wasm 导出 VDP 符号）
     * @returns {object|null}
     */
    getGraphicsDebugInfo() {
        if (!this.wasmReady || !this.romLoaded || !this._gfxSupported) {
            return null;
        }
        const reg = [];
        for (let i = 0; i < 32; i++) {
            const v = this._getVdpReg(i);
            reg.push(v < 0 ? 0 : (v & 0xff));
        }
        const u16n = (x) => (x < 0 ? 0 : (x & 0xffff));
        return {
            systemHw: this._getSystemHw(),
            frameCount: this.frameCount,
            blitW: this._getBlitWidth() | 0,
            blitH: this._getBlitHeight() | 0,
            vpW: this._getViewportWidth() | 0,
            vpH: this._getViewportHeight() | 0,
            vpX: this._getViewportX() | 0,
            vpY: this._getViewportY() | 0,
            pitch: this._getPitch() | 0,
            vdpStatus: u16n(this._getVdpStatus()),
            hCounter: this._getVdpHCounter(),
            vCounter: this._getVdpVCounter(),
            linesPerFrame: this._getVdpLinesPerFrame(),
            interlaced: this._getVdpInterlaced(),
            palVideo: this._getVdpPalVideo(),
            ntab: u16n(this._getVdpNtab()),
            ntbb: u16n(this._getVdpNtbb()),
            ntwb: u16n(this._getVdpNtwb()),
            satb: u16n(this._getVdpSatb()),
            hscb: u16n(this._getVdpHscb()),
            maxSpritePixels: u16n(this._getVdpMaxSpritePixels()),
            regs: reg,
            patternTableBase: this._getPatternTableBase ? this._getPatternTableBase() : -1,
            patternAtlasTiles: this._getPatternAtlasTileCount ? this._getPatternAtlasTileCount() : 0
        };
    }

    /** 复制 CRAM 64 色（128 字节）到 out（长度≥128） */
    copyCramToBuffer(out) {
        if (!this.wasmReady || !this.romLoaded || !this._copyCram || !out || out.byteLength < 128) {
            return false;
        }
        const p = this._malloc(128);
        if (!p) {
            return false;
        }
        const rc = this._copyCram(p, 128);
        if (rc !== 0) {
            this._free(p);
            return false;
        }
        const h8 = this.module.HEAPU8;
        out.set(new Uint8Array(h8.buffer, h8.byteOffset + p, 128));
        this._free(p);
        return true;
    }

    /**
     * MD Mode5 图案表图集尺寸（cols 为每行图块数）
     * @returns {{ w: number, h: number, tiles: number } | null}
     */
    getPatternAtlasSize(cols) {
        if (!this.wasmReady || !this.romLoaded || !this._getPatternAtlasTileCount) {
            return null;
        }
        const tiles = this._getPatternAtlasTileCount() | 0;
        if (tiles < 1 || cols < 1) {
            return null;
        }
        const rowTiles = cols;
        const rows = Math.ceil(tiles / rowTiles);
        return { w: cols * 8, h: rows * 8, tiles };
    }

    /**
     * 渲染图案表为 RGBA 到 out（长度≥ w*h*4）
     * @returns {boolean}
     */
    copyPatternAtlasRgba(cols, palLine, out) {
        if (!this.wasmReady || !this.romLoaded || !this._renderPatternAtlasRgba) {
            return false;
        }
        const sz = this.getPatternAtlasSize(cols);
        if (!sz) {
            return false;
        }
        const need = sz.w * sz.h * 4;
        if (!out || out.byteLength < need) {
            return false;
        }
        if (!this._atlasScratchPtr || this._atlasScratchCap < need) {
            if (this._atlasScratchPtr) {
                this._free(this._atlasScratchPtr);
            }
            this._atlasScratchPtr = this._malloc(need);
            this._atlasScratchCap = this._atlasScratchPtr ? need : 0;
        }
        if (!this._atlasScratchPtr) {
            return false;
        }
        this._renderPatternAtlasRgba(this._atlasScratchPtr, sz.w * 4, cols, palLine | 0);
        const h8 = this.module.HEAPU8;
        out.set(new Uint8Array(h8.buffer, h8.byteOffset + this._atlasScratchPtr, need));
        return true;
    }

    /**
     * 将调试层（0=B 1=A+窗 2=合并背景 3=精灵差分）写入已有 Uint8Array（RGBA，w×h×4）
     */
    copyGfxLayerToRgbaBuffer(layer, outBytes) {
        if (!this.wasmReady || !this.romLoaded || !this._copyGfxLayerRgba) {
            return false;
        }
        const w = this._getViewportWidth() | 0;
        const h = this._getViewportHeight() | 0;
        const need = w * h * 4;
        if (w < 1 || h < 1 || outBytes.byteLength < need) {
            return false;
        }
        if (!this._layerBufPtr || this._layerBufCap < need) {
            if (this._layerBufPtr) {
                this._free(this._layerBufPtr);
            }
            this._layerBufPtr = this._malloc(need);
            this._layerBufCap = this._layerBufPtr ? need : 0;
        }
        if (!this._layerBufPtr) {
            return false;
        }
        this._copyGfxLayerRgba(layer, this._layerBufPtr, w * 4);
        outBytes.set(
            new Uint8Array(this.module.HEAPU8.buffer, this.module.HEAPU8.byteOffset + this._layerBufPtr, need)
        );
        return true;
    }
}

log('Creating emulator instance');
const emulator = new Emulator();
