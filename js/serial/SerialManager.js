/* ============================================================
 *  SerialManager.js — Web Serial API wrapper
 *  ใช้ Chrome 89+ (Web Serial API)
 * ============================================================ */
class SerialManager {
  constructor() {
    this.port          = null;
    this._reader       = null;
    this._readLoopDone = null;
    this.connected     = false;
    this._onData       = null;
    this._onConnect    = null;
    this._onDisconnect = null;
  }

  get supported() { return 'serial' in navigator; }

  // ── Connect ──────────────────────────────────────────────
  async connect(baudRate = 115200) {
    if (!this.supported)
      throw new Error('Web Serial API ไม่รองรับ — ต้องใช้ Chrome 89+');
    if (this.connected) await this.disconnect();
    const port = await navigator.serial.requestPort();
    await port.open({ baudRate });
    this.port      = port;
    this.connected = true;
    this._readLoopDone = this._startReading();
    this._onConnect?.();
  }

  // ── Disconnect ────────────────────────────────────────────
  async disconnect() {
    if (!this.port) return;
    this.connected = false;
    try { await this._reader?.cancel(); } catch {}
    try { await this._readLoopDone;     } catch {}
    try { await this.port.close();      } catch {}
    this.port   = null;
    this._reader = null;
    this._onDisconnect?.();
  }

  // ── Send text ─────────────────────────────────────────────
  async send(text) {
    if (!this.connected || !this.port?.writable) return;
    const writer = this.port.writable.getWriter();
    try {
      await writer.write(new TextEncoder().encode(text));
    } finally {
      writer.releaseLock();
    }
  }

  // ── Read loop ─────────────────────────────────────────────
  async _startReading() {
    const dec   = new TextDecoderStream();
    const pipe  = this.port.readable.pipeTo(dec.writable);
    const rdr   = dec.readable.getReader();
    this._reader = rdr;
    let buf = '';
    try {
      while (this.connected) {
        const { value, done } = await rdr.read();
        if (done) break;
        buf += value;
        const parts = buf.split(/\r?\n/);
        buf = parts.pop();              // เก็บ partial line
        for (const ln of parts) this._onData?.(ln + '\n');
      }
    } catch {
      if (this.connected) { this.connected = false; this._onDisconnect?.(); }
    } finally {
      rdr.releaseLock();
    }
  }

  onData(cb)       { this._onData = cb; }
  onConnect(cb)    { this._onConnect = cb; }
  onDisconnect(cb) { this._onDisconnect = cb; }
}
