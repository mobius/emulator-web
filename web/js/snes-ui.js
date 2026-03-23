const SNES_AUDIO_MUTE_LS = 'snes9x_audio_muted';

class UI {
    constructor() {
        log('UI constructor called');
        this.elements = {};
        /** @type {number} 当前选中的槽位索引 0..7，默认 0（槽位 1） */
        this._activeSlotIndex = 0;
    }

    init() {
        log('UI.init() called');
        this.cacheElements();
        this.buildSaveSlotPanel();
        this.cacheSlotPanelElements();
        this.updateCurrentRomLabel();
        this.setupAudioMuteControl();
        this.setupEvents();
        this.setupSaveSlotEvents();
        this.setActiveSlotIndex(0, false);
        this.updateActiveSlotMeta();
        if (typeof snesDebug !== 'undefined' && snesDebug.init) {
            snesDebug.init();
        }
        this.setStatus('UI 初始化完成');
    }

    buildSaveSlotPanel() {
        const root = document.getElementById('saveSlots');
        if (!root || root.dataset.panelBuilt === '1') return;
        root.dataset.panelBuilt = '1';

        let tabs = '';
        for (let i = 0; i < saveSlotStore.SLOT_COUNT; i++) {
            const n = i + 1;
            const selected = i === 0 ? 'true' : 'false';
            const cls = i === 0 ? 'slot-tab active' : 'slot-tab';
            tabs += `<button type="button" class="${cls}" data-slot="${i}" role="tab" aria-selected="${selected}" aria-label="槽位 ${n}">${n}</button>`;
        }

        root.innerHTML = `
            <div class="save-slot-panel">
                <div class="slot-save-load-row">
                    <button type="button" id="slotSaveBtn" class="btn btn-secondary">保存</button>
                    <button type="button" id="slotLoadBtn" class="btn btn-secondary">读取</button>
                </div>
                <div class="slot-save-load-row">
                    <button type="button" id="slotExportBtn" class="btn btn-secondary">导出</button>
                    <button type="button" id="slotImportBtn" class="btn btn-secondary">导入</button>
                </div>
                <div id="slotTabStrip" class="slot-tab-strip" role="tablist" aria-label="槽位 1–8">${tabs}</div>
                <div id="activeSlotMeta" class="slot-meta-line">…</div>
            </div>
        `;
    }

    cacheElements() {
        this.elements = {
            status: document.getElementById('status'),
            screen: document.getElementById('screen'),
            dropOverlay: document.getElementById('dropOverlay'),
            romInput: document.getElementById('romInput'),
            currentRomLabel: document.getElementById('currentRomLabel'),
            slotImportInput: document.getElementById('slotImportInput'),
            resetBtn: document.getElementById('resetBtn'),
            pauseBtn: document.getElementById('pauseBtn'),
            audioMuteToggle: document.getElementById('snesAudioMuteToggle')
        };
        log('UI elements cached');
    }

    setupAudioMuteControl() {
        const el = this.elements.audioMuteToggle;
        if (!el) return;
        try {
            el.checked = localStorage.getItem(SNES_AUDIO_MUTE_LS) === '1';
        } catch (e) { /* ignore */ }
        el.addEventListener('change', () => {
            const on = !!el.checked;
            try {
                localStorage.setItem(SNES_AUDIO_MUTE_LS, on ? '1' : '0');
            } catch (e) { /* ignore */ }
            this.syncAudioMuteToCore();
        });
    }

    /** 将侧栏静音勾选同步到 Wasm（emulator 就绪后调用） */
    syncAudioMuteToCore() {
        const el = this.elements.audioMuteToggle;
        if (!el || typeof emulator === 'undefined' || !emulator.setAudioMuted) return;
        emulator.setAudioMuted(!!el.checked);
    }

    cacheSlotPanelElements() {
        Object.assign(this.elements, {
            slotTabStrip: document.getElementById('slotTabStrip'),
            activeSlotMeta: document.getElementById('activeSlotMeta'),
            slotSaveBtn: document.getElementById('slotSaveBtn'),
            slotLoadBtn: document.getElementById('slotLoadBtn'),
            slotExportBtn: document.getElementById('slotExportBtn'),
            slotImportBtn: document.getElementById('slotImportBtn')
        });
    }

    getActiveSlotIndex() {
        return this._activeSlotIndex;
    }

    /** @returns {string} 当前 ROM 的存档桶键，未加载或无校验时为空 */
    getRomHashForSlots() {
        return (typeof app !== 'undefined' && app.romHash) ? app.romHash : '';
    }

    /**
     * @param {number} index 0..7
     * @param {boolean} refreshMeta 是否刷新当前槽说明（初始化第二步会单独调 meta）
     */
    setActiveSlotIndex(index, refreshMeta = true) {
        if (typeof saveSlotStore !== 'undefined') {
            index = Math.max(0, Math.min(saveSlotStore.SLOT_COUNT - 1, index | 0));
        } else {
            index = Math.max(0, Math.min(7, index | 0));
        }
        this._activeSlotIndex = index;

        const strip = this.elements.slotTabStrip;
        if (strip) {
            strip.querySelectorAll('.slot-tab').forEach((el) => {
                const i = parseInt(el.getAttribute('data-slot'), 10);
                const on = i === index;
                el.classList.toggle('active', on);
                el.setAttribute('aria-selected', on ? 'true' : 'false');
            });
        }

        if (refreshMeta) {
            this.updateActiveSlotMeta();
        }
    }

    async updateActiveSlotMeta() {
        const el = this.elements.activeSlotMeta;
        if (!el || typeof saveSlotStore === 'undefined') return;
        const romHash = this.getRomHashForSlots();
        const i = this.getActiveSlotIndex();
        if (!romHash) {
            el.textContent = '';
            return;
        }
        try {
            const rec = await saveSlotStore.get(romHash, i);
            el.textContent = saveSlotStore.formatMeta(rec);
        } catch (e) {
            el.textContent = '读取失败';
        }
    }

    async updateSlotTabUsedState() {
        const strip = this.elements.slotTabStrip;
        if (!strip || typeof saveSlotStore === 'undefined') return;
        const tabs = strip.querySelectorAll('.slot-tab');
        const romHash = this.getRomHashForSlots();
        for (let i = 0; i < tabs.length; i++) {
            if (!romHash) {
                tabs[i].classList.remove('slot-tab--used');
                continue;
            }
            try {
                const rec = await saveSlotStore.get(romHash, i);
                const used = !!(rec && rec.data && rec.data.byteLength);
                tabs[i].classList.toggle('slot-tab--used', used);
            } catch (e) {
                tabs[i].classList.remove('slot-tab--used');
            }
        }
    }

    async refreshSaveSlots() {
        await this.updateSlotTabUsedState();
        await this.updateActiveSlotMeta();
    }

    setupSaveSlotEvents() {
        this.elements.slotTabStrip?.addEventListener('click', (e) => {
            const tab = e.target.closest('.slot-tab');
            if (!tab) return;
            e.preventDefault();
            const i = parseInt(tab.getAttribute('data-slot'), 10);
            if (Number.isNaN(i)) return;
            this.setActiveSlotIndex(i);
        });

        this.elements.slotSaveBtn?.addEventListener('click', () => {
            if (typeof app !== 'undefined') app.saveToSlot(this.getActiveSlotIndex());
        });
        this.elements.slotLoadBtn?.addEventListener('click', () => {
            if (typeof app !== 'undefined') app.loadFromSlot(this.getActiveSlotIndex());
        });
        this.elements.slotExportBtn?.addEventListener('click', () => {
            if (typeof app !== 'undefined') app.exportSlot(this.getActiveSlotIndex());
        });
        this.elements.slotImportBtn?.addEventListener('click', () => {
            this.elements.slotImportInput?.click();
        });

        if (this.elements.slotImportInput) {
            this.elements.slotImportInput.addEventListener('change', async (e) => {
                const file = e.target.files && e.target.files[0];
                e.target.value = '';
                if (!file || typeof app === 'undefined') return;
                const slot = this.getActiveSlotIndex();
                try {
                    const buf = await file.arrayBuffer();
                    await app.importRawToSlot(slot, new Uint8Array(buf));
                } catch (err) {
                    console.error(err);
                    this.setStatus('导入文件失败');
                }
            });
        }
    }

    setupEvents() {
        document.addEventListener('dragover', (e) => {
            e.preventDefault();
            this.elements.dropOverlay.classList.add('active');
        });

        document.addEventListener('dragleave', () => {
            this.elements.dropOverlay.classList.remove('active');
        });

        document.addEventListener('drop', (e) => {
            e.preventDefault();
            this.elements.dropOverlay.classList.remove('active');
            if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                this.handleROMfile(e.dataTransfer.files[0]);
            }
        });

        this.elements.romInput.addEventListener('change', (e) => {
            if (e.target.files && e.target.files[0]) {
                this.handleROMfile(e.target.files[0]);
            }
        });

        this.elements.resetBtn.addEventListener('click', () => this.resetEmulator());
        this.elements.pauseBtn.addEventListener('click', () => this.togglePause());

        if ('ontouchstart' in window || navigator.maxTouchPoints > 0) {
            document.getElementById('touchControls').style.display = 'flex';
        }

        log('UI events setup');
    }

    /** 侧栏固定展示当前已加载 ROM 文件名（顶栏 #status 数秒后会恢复为「就绪」） */
    updateCurrentRomLabel() {
        const el = this.elements.currentRomLabel;
        if (!el) return;
        const loaded = typeof emulator !== 'undefined' && emulator.romLoaded;
        const name = (typeof app !== 'undefined' && app.romBasename) ? app.romBasename : '';
        if (loaded && name) {
            el.textContent = '当前 ROM：' + name;
        } else {
            el.textContent = '未加载 ROM';
        }
    }

    async handleROMfile(file) {
        log('handleROMfile: ' + file.name);
        this.setStatus('加载 ROM 文件...');
        try {
            const arrayBuffer = await file.arrayBuffer();
            if (typeof app !== 'undefined') {
                const success = await app.loadROM(arrayBuffer, file.name);
                this.setStatus(success ? `ROM 已加载: ${file.name}` : 'ROM 加载失败');
                this.updateCurrentRomLabel();
            }
        } catch (e) {
            console.error(e);
            this.setStatus('ROM 加载出错');
            this.updateCurrentRomLabel();
        }
    }

    resetEmulator() {
        log('resetEmulator called');
        if (typeof app !== 'undefined') app.reset();
        this.setStatus('模拟器已重置');
    }

    togglePause() {
        log('togglePause called');
        if (typeof app !== 'undefined') {
            const isPaused = app.togglePause();
            this.elements.pauseBtn.textContent = isPaused ? '继续' : '暂停';
            this.elements.screen.classList.toggle('paused', isPaused);
            this.setStatus(isPaused ? '已暂停' : '运行中');
        }
    }

    setStatus(message, timeout = 3000) {
        this.elements.status.textContent = message;
        if (this.statusTimeout) clearTimeout(this.statusTimeout);
        this.statusTimeout = timeout ? setTimeout(() => {
            if (this.elements.status.textContent === message) {
                this.elements.status.textContent = '就绪';
            }
        }, timeout) : null;
    }

    getCanvas() { return this.elements.screen; }
}

log('Creating UI instance');
const ui = new UI();
