class Controller {
    constructor() {
        log('Controller constructor called');
        this.buttons = { UP:0x01, DOWN:0x02, LEFT:0x04, RIGHT:0x08, A:0x10, B:0x20, C:0x40, START:0x80 };
        this.keyMap = {
            'ArrowUp':this.buttons.UP, 'ArrowDown':this.buttons.DOWN,
            'ArrowLeft':this.buttons.LEFT, 'ArrowRight':this.buttons.RIGHT,
            'w':this.buttons.UP, 's':this.buttons.DOWN, 'a':this.buttons.LEFT, 'd':this.buttons.RIGHT,
            'W':this.buttons.UP, 'S':this.buttons.DOWN, 'A':this.buttons.LEFT, 'D':this.buttons.RIGHT,
            'z':this.buttons.A, 'Z':this.buttons.A,
            'x':this.buttons.B, 'X':this.buttons.B,
            'c':this.buttons.C, 'C':this.buttons.C,
            'Enter':this.buttons.START, ' ':this.buttons.START
        };
        /* 部分浏览器/布局下 e.key 不可靠，用 e.code 兜底 */
        this.codeMap = {
            ArrowUp: this.buttons.UP, ArrowDown: this.buttons.DOWN,
            ArrowLeft: this.buttons.LEFT, ArrowRight: this.buttons.RIGHT,
            KeyW: this.buttons.UP, KeyS: this.buttons.DOWN, KeyA: this.buttons.LEFT, KeyD: this.buttons.RIGHT,
            KeyZ: this.buttons.A, KeyX: this.buttons.B, KeyC: this.buttons.C,
            Enter: this.buttons.START, Space: this.buttons.START, NumpadEnter: this.buttons.START
        };
        this.touchMap = { 'up':this.buttons.UP, 'down':this.buttons.DOWN, 'left':this.buttons.LEFT, 'right':this.buttons.RIGHT, 'a':this.buttons.A, 'b':this.buttons.B, 'c':this.buttons.C, 'start':this.buttons.START };
        this.inputState = this.gamepadState = this.keyboardState = this.touchState = 0;
    }

    init() {
        if (this._inited) return;
        this._inited = true;
        log('Controller.init() called');
        this.setupKeyboard();
        this.setupTouch();
        this.startPolling();
    }

    _bitForKeyEvent(e, down) {
        let bit = this.keyMap[e.key];
        if (bit === undefined && e.code) {
            bit = this.codeMap[e.code];
        }
        if (bit === undefined) return false;
        if (down) this.keyboardState |= bit;
        else this.keyboardState &= ~bit;
        return true;
    }

    setupKeyboard() {
        const onDown = (e) => {
            if (this._bitForKeyEvent(e, true)) {
                e.preventDefault();
                e.stopPropagation();
            }
            this.updateState();
        };
        const onUp = (e) => {
            if (this._bitForKeyEvent(e, false)) {
                e.preventDefault();
                e.stopPropagation();
            }
            this.updateState();
        };
        /* capture: 先于子元素处理，避免被页面内控件吃掉 */
        window.addEventListener('keydown', onDown, true);
        window.addEventListener('keyup', onUp, true);
    }

    setupTouch() {
        document.querySelectorAll('.touch-btn').forEach(btn => {
            const key = btn.dataset.key;
            const activate = (e) => {
                e.preventDefault();
                log('Touch activate: ' + key);
                if (this.touchMap[key] !== undefined) {
                    this.touchState |= this.touchMap[key];
                    btn.classList.add('active');
                }
                this.updateState();
            };
            const deactivate = (e) => {
                e.preventDefault();
                log('Touch deactivate: ' + key);
                if (this.touchMap[key] !== undefined) {
                    this.touchState &= ~this.touchMap[key];
                    btn.classList.remove('active');
                }
                this.updateState();
            };
            btn.addEventListener('touchstart', activate);
            btn.addEventListener('touchend', deactivate);
            btn.addEventListener('touchcancel', deactivate);
            btn.addEventListener('mousedown', activate);
            btn.addEventListener('mouseup', deactivate);
            btn.addEventListener('mouseleave', deactivate);
        });
    }

    updateState() {
        this.inputState = this.keyboardState | this.touchState;
        if (typeof emulator !== 'undefined') {
            emulator.setInput(0, this.inputState);
        }
    }

    /** 每帧把当前按键状态推给 Wasm（解决「先按键后 Wasm 就绪」导致永不同步） */
    startPolling() {
        const poll = () => {
            this.updateState();
            requestAnimationFrame(poll);
        };
        requestAnimationFrame(poll);
    }
}

log('Creating controller instance');
const controller = new Controller();
