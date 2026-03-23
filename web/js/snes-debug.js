/**
 * SNES PPU / IPPU 文本调试（依赖 Wasm emulator_fill_debug_text）
 */
const snesDebug = {
    _panel: null,
    _toggle: null,

    init() {
        this._panel = document.getElementById('snesDebugPanel');
        this._toggle = document.getElementById('snesDebugToggle');
        if (!this._toggle || !this._panel) return;
        const key = 'snes9x_gfx_debug';
        try {
            this._toggle.checked = localStorage.getItem(key) === '1';
        } catch (e) { /* ignore */ }
        this._sync();
        this._toggle.addEventListener('change', () => {
            try {
                localStorage.setItem(key, this._toggle.checked ? '1' : '0');
            } catch (e) { /* ignore */ }
            this._sync();
        });
    },

    _sync() {
        if (!this._panel || !this._toggle) return;
        this._panel.hidden = !this._toggle.checked;
    },

    onFrame(em) {
        if (!this._toggle || !this._toggle.checked || !this._panel || !em.getDebugText) return;
        const t = em.getDebugText();
        if (t) this._panel.textContent = t;
    }
};

log('snes-debug.js loaded');
