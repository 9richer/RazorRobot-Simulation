#!/usr/bin/env node
/* ============================================================
 *  RazorBot Arduino Bridge  v1.0
 *  รัน: node server.js
 *  ต้องการ: Node.js 14+, arduino-cli ใน PATH
 * ============================================================ */
'use strict';
const http = require('http');
const { exec, execSync } = require('child_process');
const os   = require('os');
const fs   = require('fs');
const path = require('path');

const PORT = 8267;

// ── Find arduino-cli ──────────────────────────────────────
function findCLI() {
  const candidates = [
    'arduino-cli',
    path.join(os.homedir(), 'bin', 'arduino-cli'),
    path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'arduino-cli', 'arduino-cli.exe'),
    'C:\\Program Files\\Arduino CLI\\arduino-cli.exe',
    '/usr/local/bin/arduino-cli',
    '/opt/homebrew/bin/arduino-cli',
  ];
  for (const c of candidates) {
    try { execSync(`"${c}" version`, { stdio: 'pipe', timeout: 3000 }); return c; }
    catch {}
  }
  return null;
}
const CLI = findCLI();

const BOARD_NAMES = {
  'arduino:avr:uno'   : 'Arduino Uno',
  'arduino:avr:nano'  : 'Arduino Nano',
  'arduino:avr:mega'  : 'Arduino Mega 2560',
  'arduino:avr:pro'   : 'Arduino Pro Mini',
  'arduino:avr:leonardo': 'Arduino Leonardo',
};

// ── CORS ──────────────────────────────────────────────────
const CORS = {
  'Access-Control-Allow-Origin' : '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

// ── HTTP Server ───────────────────────────────────────────
http.createServer((req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  const url = req.url.split('?')[0];

  // GET /ping
  if (url === '/ping') {
    res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, version: '1.0', cli: CLI ?? 'not found' }));
  }

  // GET /ports
  if (url === '/ports') {
    if (!CLI) {
      res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' });
      return res.end('[]');
    }
    exec(`"${CLI}" board list --format json`, { timeout: 8000 }, (err, out) => {
      res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' });
      try {
        const data  = JSON.parse(out || '{}');
        const ports = (data.detected_ports ?? [])
          .filter(p => p.port?.address)
          .map(p => ({
            path: p.port.address,
            name: p.matching_boards?.[0]?.name ?? 'Unknown',
          }));
        res.end(JSON.stringify(ports));
      } catch { res.end('[]'); }
    });
    return;
  }

  // POST /upload
  if (url === '/upload' && req.method === 'POST') {
    let body = '';
    req.on('data', d => body += d);
    req.on('end', () => {
      let code, port, board;
      try { ({ code, port, board } = JSON.parse(body)); }
      catch { res.writeHead(400, CORS); return res.end('Bad JSON'); }

      // SSE
      res.writeHead(200, {
        ...CORS,
        'Content-Type' : 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection'   : 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      const sse = msg => res.write(`data: ${msg}\n\n`);

      if (!CLI) {
        sse('❌ arduino-cli ไม่พบ — ดาวน์โหลด: https://arduino.github.io/arduino-cli/');
        return res.end();
      }

      // สร้าง temp sketch
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'razorbot-'));
      const skDir  = path.join(tmpDir, 'sketch');
      fs.mkdirSync(skDir);
      fs.writeFileSync(path.join(skDir, 'sketch.ino'), code, 'utf8');

      sse(`[1/2] Compiling for ${BOARD_NAMES[board] ?? board}...`);

      exec(`"${CLI}" compile --fqbn "${board}" "${skDir}"`,
        { timeout: 60000 },
        (err, _out, stderr) => {
          if (err) {
            sse('❌ Compile Error:');
            (stderr || _out || err.message).split('\n')
              .filter(l => l.trim())
              .forEach(l => sse('  ' + l));
            res.end(); return rm();
          }
          sse('[2/2] Uploading...');
          exec(`"${CLI}" upload --fqbn "${board}" --port "${port}" "${skDir}"`,
            { timeout: 30000 },
            (err2, _o, se2) => {
              if (err2) {
                sse('❌ Upload Error:');
                (se2 || err2.message).split('\n').filter(l=>l.trim()).forEach(l=>sse('  '+l));
              } else {
                sse('✅ Upload สำเร็จ! หุ่นยนต์กำลัง Reboot...');
              }
              res.end(); rm();
            });
        });

      function rm() {
        try { fs.rmSync(tmpDir, { recursive:true, force:true }); } catch {}
      }
    });
    return;
  }

  res.writeHead(404, CORS);
  res.end('Not found');

}).listen(PORT, '127.0.0.1', () => {
  console.log('\n╔══════════════════════════════════════╗');
  console.log('║   🤖  RazorBot Arduino Bridge v1.0   ║');
  console.log('╠══════════════════════════════════════╣');
  console.log(`║  🌐  http://localhost:${PORT}            ║`);
  console.log(`║  🔧  arduino-cli: ${CLI ? '✅ พร้อมใช้งาน    ' : '❌ ไม่พบ — ดู README'}  ║`);
  console.log('╠══════════════════════════════════════╣');
  console.log('║  กด Ctrl+C เพื่อปิด                  ║');
  console.log('╚══════════════════════════════════════╝\n');
  if (!CLI) {
    console.log('⚠️  arduino-cli ไม่พบใน PATH');
    console.log('   ดาวน์โหลด: https://arduino.github.io/arduino-cli/');
    console.log('   จากนั้น restart bridge\n');
  }
});
