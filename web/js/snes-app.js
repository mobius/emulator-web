class App {
    constructor() {
        log('App constructor called');
        this.isRunning = false;
        this.isPaused = false;
        this.currentState = null;
        /** @type {string} 当前 ROM 文件名（槽位元数据展示） */
        this.romBasename = '';
        /** @type {string} 当前 ROM 内容 SHA-256 十六进制（存档分桶键，与加载的 ROM 一致） */
        this.romHash = '';
    }

    async init() {
        if (this._initDone) return;
        if (this._initInFlight) return;
        this._initInFlight = true;
        log('App.init() called');

        try {
        if (typeof ui !== 'undefined') {
            log('Initializing UI...');
            ui.init();
            if (ui.refreshSaveSlots) {
                ui.refreshSaveSlots();
            }
        }

        if (typeof controller !== 'undefined') {
            log('Initializing controller...');
            controller.init();
        }

        if (typeof emulator !== 'undefined') {
            log('Setting up emulator...');
            const canvas = ui ? ui.getCanvas() : document.getElementById('screen');
            if (canvas) {
                log('Got canvas, setting on emulator...');
                emulator.setCanvas(canvas);
            }

            log('Initializing emulator...');
            const success = await emulator.init();
            if (success) {
                log('Emulator initialized successfully');
                if (ui) {
                    ui.setStatus('就绪 - 请加载 ROM 文件');
                    if (ui.syncAudioMuteToCore) ui.syncAudioMuteToCore();
                }
            }
        }

        this.isRunning = true;
        this._initDone = true;
        if (typeof controller !== 'undefined') {
            controller.updateState();
        }
        log('App ready!');
        } finally {
            this._initInFlight = false;
        }
    }

    async loadROM(arrayBuffer, fileName) {
        log('App.loadROM() called');
        if (!emulator) return false;
        const base = (fileName && String(fileName).split(/[/\\]/).pop()) || 'game.bin';

        let hash = '';
        try {
            hash = await romSha256Hex(arrayBuffer);
        } catch (e) {
            log('romSha256Hex: ' + e);
            if (typeof ui !== 'undefined') {
                ui.setStatus('无法计算 ROM 校验（存档将不可用）');
            }
        }

        const success = await emulator.loadROM(arrayBuffer, fileName);
        if (success) {
            this.romBasename = base;
            this.romHash = hash;
            this.start();
            if (typeof ui !== 'undefined' && ui.refreshSaveSlots) {
                ui.refreshSaveSlots();
            }
        } else {
            this.romHash = '';
        }
        return success;
    }

    start() {
        log('App.start() called');
        if (!emulator) return;
        this.isPaused = false;
        if (typeof controller !== 'undefined') {
            controller.updateState();
        }
        emulator.start();
        if (ui) {
            ui.elements.pauseBtn.textContent = '暂停';
            ui.elements.screen.classList.remove('paused');
        }
    }

    pause() {
        log('App.pause() called');
        if (!emulator) return;
        this.isPaused = true;
        emulator.pause();
    }

    resume() {
        log('App.resume() called');
        if (!emulator) return;
        this.isPaused = false;
        emulator.resume();
    }

    togglePause() {
        log('App.togglePause() called');
        this.isPaused ? this.resume() : this.pause();
        return this.isPaused;
    }

    reset() {
        log('App.reset() called');
        if (!emulator) return;
        emulator.reset();
    }

    saveState() {
        if (!emulator) return false;
        this.currentState = emulator.saveState();
        return !!this.currentState;
    }

    loadState() {
        if (!emulator || !this.currentState) return false;
        return emulator.loadState(this.currentState);
    }

    getStateData() { return this.currentState; }
    loadStateFromData(data) {
        if (!emulator) return false;
        this.currentState = data;
        return emulator.loadState(data);
    }

    async saveToSlot(slot) {
        if (typeof saveSlotStore === 'undefined') return false;
        if (!emulator || !emulator.romLoaded) {
            if (typeof ui !== 'undefined') ui.setStatus('请先加载 ROM');
            return false;
        }
        if (!this.romHash) {
            if (typeof ui !== 'undefined') ui.setStatus('无 ROM 校验，无法存档');
            return false;
        }
        const wasPaused = this.isPaused;
        if (!wasPaused) emulator.pause();
        try {
            const data = emulator.saveState();
            if (!data) {
                if (typeof ui !== 'undefined') ui.setStatus('存档失败');
                return false;
            }
            await saveSlotStore.put(this.romHash, slot, { romKey: this.romBasename, data });
            if (typeof ui !== 'undefined') {
                ui.setStatus('已保存');
                await ui.refreshSaveSlots();
            }
            return true;
        } catch (e) {
            log('saveToSlot: ' + e);
            if (typeof ui !== 'undefined') ui.setStatus('存档失败: ' + (e.message || String(e)));
            return false;
        } finally {
            if (!wasPaused) emulator.resume();
        }
    }

    async loadFromSlot(slot) {
        if (typeof saveSlotStore === 'undefined') return false;
        if (!emulator || !emulator.romLoaded) {
            if (typeof ui !== 'undefined') ui.setStatus('请先加载 ROM');
            return false;
        }
        if (!this.romHash) {
            if (typeof ui !== 'undefined') ui.setStatus('无 ROM 校验，无法读档');
            return false;
        }
        let rec;
        try {
            rec = await saveSlotStore.get(this.romHash, slot);
        } catch (e) {
            log('loadFromSlot get: ' + e);
            if (typeof ui !== 'undefined') ui.setStatus('读取槽位失败');
            return false;
        }
        if (!rec || !rec.data || !rec.data.byteLength) {
            if (typeof ui !== 'undefined') ui.setStatus('无档');
            return false;
        }
        const wasPaused = this.isPaused;
        if (!wasPaused) emulator.pause();
        try {
            const u8 = rec.data instanceof Uint8Array ? rec.data : new Uint8Array(rec.data);
            const loaded = emulator.loadState(u8);
            if (!loaded) {
                if (typeof ui !== 'undefined') ui.setStatus('读档失败（数据无效）');
                return false;
            }
            emulator.redrawFrame();
            if (typeof ui !== 'undefined') {
                ui.setStatus('已读取');
            }
            return true;
        } finally {
            if (!wasPaused) emulator.resume();
        }
    }

    /** 仅写入浏览器槽位，不立即载入模拟器 */
    async importRawToSlot(slot, uint8) {
        if (typeof saveSlotStore === 'undefined') return false;
        if (!this.romHash) {
            if (typeof ui !== 'undefined') ui.setStatus('请先加载 ROM');
            return false;
        }
        if (!uint8 || !uint8.byteLength) {
            if (typeof ui !== 'undefined') ui.setStatus('无数据');
            return false;
        }
        try {
            await saveSlotStore.put(this.romHash, slot, { romKey: this.romBasename || 'import', data: uint8 });
            if (typeof ui !== 'undefined') {
                ui.setStatus('已导入');
                await ui.refreshSaveSlots();
            }
            return true;
        } catch (e) {
            log('importRawToSlot: ' + e);
            if (typeof ui !== 'undefined') ui.setStatus('导入失败: ' + (e.message || String(e)));
            return false;
        }
    }

    async exportSlot(slot) {
        if (typeof saveSlotStore === 'undefined') return false;
        if (!this.romHash) {
            if (typeof ui !== 'undefined') ui.setStatus('请先加载 ROM');
            return false;
        }
        let rec;
        try {
            rec = await saveSlotStore.get(this.romHash, slot);
        } catch (e) {
            if (typeof ui !== 'undefined') ui.setStatus('读取槽位失败');
            return false;
        }
        if (!rec || !rec.data || !rec.data.byteLength) {
            if (typeof ui !== 'undefined') ui.setStatus('无档');
            return false;
        }
        const u8 = rec.data instanceof Uint8Array ? rec.data : new Uint8Array(rec.data);
        const blob = new Blob([u8], { type: 'application/octet-stream' });
        const safe = (this.romBasename || 'game').replace(/[^\w.-]+/g, '_');
        const h8 = this.romHash.slice(0, 8);
        const name = `snes9x-${h8}-s${slot + 1}-${safe}-${rec.savedAt}.state`;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        a.click();
        URL.revokeObjectURL(a.href);
        if (typeof ui !== 'undefined') ui.setStatus('已导出');
        return true;
    }

}

log('Creating app instance');
const app = new App();

log('Setting up DOMContentLoaded listener');
document.addEventListener('DOMContentLoaded', () => {
    log('DOMContentLoaded fired');
    app.init();
});

if (document.readyState === 'complete' || document.readyState === 'interactive') {
    log('Document already ready, initializing soon');
    setTimeout(() => app.init(), 0);
}

log('app.js loaded');
