/* ============================================================
 *  ArduinoBridge.js — ติดต่อ Local Bridge Server (port 8267)
 *  Bridge เป็น Node.js script ที่รัน arduino-cli
 * ============================================================ */
class ArduinoBridge {
  static BASE    = 'http://localhost:8267';
  static version = null;

  static async ping() {
    try {
      const r = await fetch(`${this.BASE}/ping`,
        { signal: AbortSignal.timeout(1800) });
      if (r.ok) {
        const d = await r.json();
        this.version = d.version ?? '?';
        return true;
      }
    } catch {}
    return false;
  }

  static async listPorts() {
    try {
      const r = await fetch(`${this.BASE}/ports`,
        { signal: AbortSignal.timeout(5000) });
      return await r.json();
    } catch { return []; }
  }

  /** Compile + Upload — progress via SSE stream
   *  onLine(string) เรียกทุก line ที่ bridge ส่งมา */
  static async compileAndUpload(code, port, board, onLine) {
    const r = await fetch(`${this.BASE}/upload`, {
      method : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body   : JSON.stringify({ code, port, board }),
      signal : AbortSignal.timeout(90000),
    });
    if (!r.ok) throw new Error(`Bridge HTTP ${r.status}`);
    const reader  = r.body.getReader();
    const decoder = new TextDecoder();
    let   buf     = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const ln of lines) {
        const m = ln.match(/^data:\s*(.*)/);
        if (m) onLine?.(m[1]);
      }
    }
  }
}
