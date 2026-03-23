/**
 * 早期占位用假 EmulatorModule（无 Wasm）。当前产品使用 web/js/genesis.js。
 * 仅供本地调试参考，未接入 index.html。
 */
var EmulatorModule = (function() {
    var exports = {
        _malloc: function(size) { console.log('[Demo] malloc', size); return 0; },
        _free: function(ptr) { console.log('[Demo] free', ptr); },
        HEAPU8: new Uint8Array(1024 * 1024),
        ccall: function(func, ret, args, vals) {
            console.log('[Demo] ccall', func, vals);
            return 0;
        },
        cwrap: function() { return function() {}; },
        getValue: function() { return 0; },
        setValue: function() {},
        FS: {
            createDataFile: function() {},
            createLazyFile: function() {},
            mount: function() {},
            unmount: function() {},
            syncfs: function() {}
        }
    };
    return function() { return Promise.resolve(exports); };
})();
