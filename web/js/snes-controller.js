/**
 * SNES 按键位（与 emscripten-snes/host.cpp input_state 一致）
 * bit0 Up bit1 Down bit2 Left bit3 Right
 * bit4 B bit5 Y bit6 Select bit7 Start
 * bit8 A bit9 X bit10 L bit11 R
 */
class SnesController {
    constructor() {
        this.buttons = {
            UP: 0x0001,
            DOWN: 0x0002,
            LEFT: 0x0004,
            RIGHT: 0x0008,
            B: 0x0010,
            Y: 0x0020,
            SELECT: 0x0040,
            START: 0x0080,
            A: 0x0100,
            X: 0x0200,
            L: 0x0400,
            R: 0x0800
        };
        this.keyMap = {
            ArrowUp: this.buttons.UP,
            ArrowDown: this.buttons.DOWN,
            ArrowLeft: this.buttons.LEFT,
            ArrowRight: this.buttons.RIGHT,
            KeyW: this.buttons.UP,
            KeyS: this.buttons.DOWN,
            KeyA: this.buttons.LEFT,
            KeyD: this.buttons.RIGHT,
            KeyZ: this.buttons.B,
            KeyX: this.buttons.Y,
            KeyC: this.buttons.A,
            KeyV: this.buttons.SELECT,
            Enter: this.buttons.START,
            ' ': this.buttons.START,
            KeyQ: this.buttons.L,
            KeyE: this.buttons.R
        };
        this.codeMap = this.keyMap;
        this.touchMap = {
            up: this.buttons.UP,
            down: this.buttons.DOWN,
            left: this.buttons.LEFT,
            right: this.buttons.RIGHT,
            b: this.buttons.B,
            y: this.buttons.Y,
            a: this.buttons.A,
            x: this.buttons.X,
            select: this.buttons.SELECT,
            start: this.buttons.START,
            l: this.buttons.L,
            r: this.buttons.R
        };
        this.inputState = this.keyboardState = this.touchState = 0;
    }

    init() {
        if (this._inited) return;
        this._inited = true;
        this.setupKeyboard();
        this.setupTouch();
        this.startPolling();
    }

    _bitForKeyEvent(e, down) {
        let bit = this.keyMap[e.code];
        if (bit === undefined && e.key) {
            bit = this.keyMap[e.key];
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
        window.addEventListener('keydown', onDown, true);
        window.addEventListener('keyup', onUp, true);
    }

    setupTouch() {
        document.querySelectorAll('.touch-btn').forEach((btn) => {
            const key = btn.dataset.key;
            const activate = (e) => {
                e.preventDefault();
                if (this.touchMap[key] !== undefined) {
                    this.touchState |= this.touchMap[key];
                    btn.classList.add('active');
                }
                this.updateState();
            };
            const deactivate = (e) => {
                e.preventDefault();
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

    startPolling() {
        const poll = () => {
            this.updateState();
            requestAnimationFrame(poll);
        };
        requestAnimationFrame(poll);
    }
}

const controller = new SnesController();
