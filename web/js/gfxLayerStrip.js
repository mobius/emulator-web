/**
 * 主画面下方：VDP 分层缩略图（需 Wasm emulator_copy_gfx_layer_rgba）
 */
const gfxLayerStrip = {
    LS_KEY: 'gpgx_gfx_layer_strip',
    _enabled: false,
    _wrap: null,
    _toggle: null,
    _note: null,
    _canvases: [],
    _scratch: null,
    _lastW: 0,
    _lastH: 0,
    /** @type {HTMLElement | null} */
    _expandedCell: null,
    /** 放大倍数（显示像素），受视口宽度限制 */
    _expandScale: 3,

    init() {
        this._wrap = document.getElementById('gfxLayerStripWrap');
        this._toggle = document.getElementById('gfxLayerStripToggle');
        this._note = document.getElementById('gfxLayerNote');
        if (!this._wrap || !this._toggle) {
            return;
        }
        this._canvases = Array.from(this._wrap.querySelectorAll('canvas[data-layer]'));
        this._enabled = localStorage.getItem(this.LS_KEY) === '1';
        this._toggle.checked = this._enabled;
        this._syncVisibility();
        this._toggle.addEventListener('change', () => {
            this._enabled = this._toggle.checked;
            localStorage.setItem(this.LS_KEY, this._enabled ? '1' : '0');
            this._collapseExpanded();
            this._syncVisibility();
            if (this._enabled && typeof emulator !== 'undefined') {
                this.onFrame(emulator);
            }
        });

        this._wrap.addEventListener('click', (e) => {
            if (!this._enabled) {
                return;
            }
            const cell = e.target.closest('.gfx-layer-cell');
            if (!cell || !this._wrap.contains(cell)) {
                return;
            }
            if (this._expandedCell === cell) {
                cell.classList.remove('gfx-layer-expanded');
                this._expandedCell = null;
            } else {
                if (this._expandedCell) {
                    this._expandedCell.classList.remove('gfx-layer-expanded');
                }
                cell.classList.add('gfx-layer-expanded');
                this._expandedCell = cell;
            }
            if (typeof emulator !== 'undefined') {
                this.onFrame(emulator);
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape' || !this._expandedCell) {
                return;
            }
            this._collapseExpanded();
            if (typeof emulator !== 'undefined') {
                this.onFrame(emulator);
            }
        });
    },

    _collapseExpanded() {
        if (this._expandedCell) {
            this._expandedCell.classList.remove('gfx-layer-expanded');
            this._expandedCell = null;
        }
    },

    _applyExpandedCanvasCss(bitmapW, bitmapH) {
        const scale = this._expandScale;
        const maxW = Math.min(typeof window !== 'undefined' ? window.innerWidth - 48 : 1200, 1280);
        for (let i = 0; i < this._canvases.length; i++) {
            const cvs = this._canvases[i];
            const cell = cvs.closest('.gfx-layer-cell');
            const expanded = cell && cell.classList.contains('gfx-layer-expanded');
            if (expanded && bitmapW > 0 && bitmapH > 0) {
                const dw = Math.min(bitmapW * scale, maxW);
                const dh = (dw * bitmapH) / bitmapW;
                cvs.style.width = `${dw}px`;
                cvs.style.height = `${dh}px`;
                cvs.style.maxWidth = '100%';
            } else {
                cvs.style.width = '';
                cvs.style.height = '';
                cvs.style.maxWidth = '';
            }
        }
    },

    _syncVisibility() {
        const on = this._enabled;
        if (this._wrap) {
            this._wrap.hidden = !on;
        }
        if (this._note) {
            this._note.hidden = !on;
        }
    },

    isEnabled() {
        return this._enabled;
    },

    onFrame(emulator) {
        if (!this._enabled || !emulator || !this._canvases.length) {
            return;
        }
        if (!emulator.romLoaded || !emulator._copyGfxLayerRgba) {
            return;
        }

        const w = emulator._getViewportWidth() | 0;
        const h = emulator._getViewportHeight() | 0;
        if (w < 1 || h < 1) {
            return;
        }

        const need = w * h * 4;
        if (!this._scratch || this._scratch.byteLength < need) {
            this._scratch = new Uint8Array(need);
        }

        for (let i = 0; i < this._canvases.length; i++) {
            const cvs = this._canvases[i];
            const layer = parseInt(cvs.getAttribute('data-layer'), 10);
            if (Number.isNaN(layer)) {
                continue;
            }
            if (cvs.width !== w || cvs.height !== h) {
                cvs.width = w;
                cvs.height = h;
            }
            const ok = emulator.copyGfxLayerToRgbaBuffer(layer, this._scratch);
            if (!ok) {
                continue;
            }
            const ctx = cvs.getContext('2d');
            const img = new ImageData(new Uint8ClampedArray(this._scratch.buffer, 0, need), w, h);
            ctx.putImageData(img, 0, 0);
        }

        this._applyExpandedCanvasCss(w, h);
        this._lastW = w;
        this._lastH = h;
    }
};

log('gfxLayerStrip.js loaded');
