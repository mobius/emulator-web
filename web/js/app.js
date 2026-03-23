class App {
    constructor() {
        log('App constructor called');
        this.isRunning = false;
        this.isPaused = false;
        this.currentState = null;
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
                if (ui) ui.setStatus('就绪 - 请加载 ROM 文件');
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
        const success = await emulator.loadROM(arrayBuffer, fileName);
        if (success) this.start();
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
