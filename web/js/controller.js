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
        this.touchMap = { 'up':this.buttons.UP, 'down':this.buttons.DOWN, 'left':this.buttons.LEFT, 'right':this.buttons.RIGHT, 'a':this.buttons.A, 'b':this.buttons.B, 'c':this.buttons.C, 'start':this.buttons.START };
        this.inputState = this.gamepadState = this.keyboardState = this.touchState = 0;
    }

    init() {
        log('Controller.init() called');
        this.setupKeyboard();
        this.setupTouch();
        this.startPolling();
    }

    setupKeyboard() {
        document.addEventListener('keydown', (e) => {
            if (this.keyMap[e.key] !== undefined) {
                log('Key down: ' + e.key);
                this.keyboardState |= this.keyMap[e.key];
                e.preventDefault();
            }
            this.updateState();
        });

        document.addEventListener('keyup', (e) => {
            if (this.keyMap[e.key] !== undefined) {
                log('Key up: ' + e.key);
                this.keyboardState &= ~this.keyMap[e.key];
                e.preventDefault();
            }
            this.updateState();
        });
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

    startPolling() {
        const poll = () => requestAnimationFrame(poll);
        poll();
    }
}

log('Creating controller instance');
const controller = new Controller();
