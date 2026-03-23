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
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.ctx.imageSmoothingEnabled = false;
        log('[Emulator] Canvas set (' + canvas.width + 'x' + canvas.height + ')');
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

        this.ctx.fillStyle = '#000';
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        this.ctx.imageSmoothingEnabled = false;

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
}

log('Creating emulator instance');
const emulator = new Emulator();
