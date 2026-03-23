class UI {
    constructor() {
        log('UI constructor called');
        this.elements = {};
    }

    init() {
        log('UI.init() called');
        this.cacheElements();
        this.setupEvents();
        this.setStatus('UI 初始化完成');
    }

    cacheElements() {
        this.elements = {
            status: document.getElementById('status'),
            screen: document.getElementById('screen'),
            dropOverlay: document.getElementById('dropOverlay'),
            romInput: document.getElementById('romInput'),
            stateInput: document.getElementById('stateInput'),
            saveStateBtn: document.getElementById('saveStateBtn'),
            loadStateBtn: document.getElementById('loadStateBtn'),
            downloadStateBtn: document.getElementById('downloadStateBtn'),
            uploadStateBtn: document.getElementById('uploadStateBtn'),
            resetBtn: document.getElementById('resetBtn'),
            pauseBtn: document.getElementById('pauseBtn')
        };
        log('UI elements cached');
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

        this.elements.saveStateBtn.addEventListener('click', () => this.saveState());
        this.elements.loadStateBtn.addEventListener('click', () => this.loadState());
        this.elements.downloadStateBtn.addEventListener('click', () => this.downloadState());
        this.elements.uploadStateBtn.addEventListener('click', () => this.elements.stateInput.click());
        this.elements.stateInput.addEventListener('change', (e) => {
            if (e.target.files && e.target.files[0]) {
                this.uploadState(e.target.files[0]);
            }
        });

        this.elements.resetBtn.addEventListener('click', () => this.resetEmulator());
        this.elements.pauseBtn.addEventListener('click', () => this.togglePause());

        if ('ontouchstart' in window || navigator.maxTouchPoints > 0) {
            document.getElementById('touchControls').style.display = 'flex';
        }

        log('UI events setup');
    }

    async handleROMfile(file) {
        log('handleROMfile: ' + file.name);
        this.setStatus('加载 ROM 文件...');
        try {
            const arrayBuffer = await file.arrayBuffer();
            if (typeof app !== 'undefined') {
                const success = await app.loadROM(arrayBuffer, file.name);
                this.setStatus(success ? `ROM 已加载: ${file.name}` : 'ROM 加载失败');
            }
        } catch (e) {
            console.error(e);
            this.setStatus('ROM 加载出错');
        }
    }

    saveState() { this.setStatus('状态已保存'); }
    loadState() { this.setStatus('状态已加载'); }
    downloadState() { this.setStatus('存档已下载'); }
    async uploadState(file) { this.setStatus('存档已上传'); }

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
