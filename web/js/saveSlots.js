/**
 * 浏览器内即时存档：按 ROM 内容 SHA-256 分桶，每 ROM 8 槽（IndexedDB）
 */
const saveSlotStore = {
    DB_NAME: 'gpgx-web-savestates',
    /** v2：键由数字槽位改为 `${romHash}:${slot}`，与 v1 不兼容 */
    DB_VERSION: 2,
    STORE: 'slots',
    SLOT_COUNT: 8,

    _dbPromise: null,

    _storeKey(romHash, slot) {
        if (!romHash || typeof romHash !== 'string') {
            throw new Error('romHash required');
        }
        return `${romHash}:${slot}`;
    },

    _openDB() {
        if (!this._dbPromise) {
            this._dbPromise = new Promise((resolve, reject) => {
                const req = indexedDB.open(this.DB_NAME, this.DB_VERSION);
                req.onerror = () => reject(req.error);
                req.onsuccess = () => resolve(req.result);
                req.onupgradeneeded = (e) => {
                    const db = e.target.result;
                    const old = e.oldVersion;
                    if (!db.objectStoreNames.contains(this.STORE)) {
                        db.createObjectStore(this.STORE);
                    } else if (old < 2) {
                        db.deleteObjectStore(this.STORE);
                        db.createObjectStore(this.STORE);
                    }
                };
            });
        }
        return this._dbPromise;
    },

    /**
     * @param {string} romHash SHA-256 十六进制小写
     * @param {number} slot 0..7
     * @param {{ romKey: string, data: Uint8Array }} rec
     */
    async put(romHash, slot, rec) {
        if (!romHash) throw new Error('romHash required');
        if (slot < 0 || slot >= this.SLOT_COUNT) throw new RangeError('slot');
        const db = await this._openDB();
        const src = rec.data instanceof Uint8Array ? rec.data : new Uint8Array(rec.data);
        const copy = new Uint8Array(src.byteLength);
        copy.set(src);
        const record = {
            romKey: rec.romKey || '',
            romHash,
            savedAt: Date.now(),
            data: copy
        };
        const key = this._storeKey(romHash, slot);
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.STORE, 'readwrite');
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.objectStore(this.STORE).put(record, key);
        });
    },

    /**
     * @param {string} romHash
     * @param {number} slot
     * @returns {Promise<{ romKey: string, romHash?: string, savedAt: number, data: Uint8Array } | null>}
     */
    async get(romHash, slot) {
        if (!romHash) return null;
        if (slot < 0 || slot >= this.SLOT_COUNT) return null;
        const db = await this._openDB();
        const key = this._storeKey(romHash, slot);
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.STORE, 'readonly');
            const r = tx.objectStore(this.STORE).get(key);
            r.onsuccess = () => resolve(r.result || null);
            r.onerror = () => reject(r.error);
        });
    },

    formatMeta(rec) {
        if (!rec || !rec.data) return '';
        const len = rec.data.byteLength || 0;
        if (len === 0) return '';
        const kb = (len / 1024).toFixed(0);
        const t = new Date(rec.savedAt);
        const time = t.toLocaleString(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
        const rom = rec.romKey ? rec.romKey.slice(0, 18) + (rec.romKey.length > 18 ? '…' : '') : '?';
        return `${kb} KB · ${time} · ${rom}`;
    }
};

/**
 * @param {ArrayBuffer} arrayBuffer
 * @returns {Promise<string>} 64 位小写十六进制 SHA-256
 */
async function romSha256Hex(arrayBuffer) {
    if (!globalThis.crypto?.subtle) {
        throw new Error('Web Crypto 不可用');
    }
    const digest = await crypto.subtle.digest('SHA-256', arrayBuffer);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

log('saveSlots.js loaded');
