"""
serve.py — RazorIDE Dev Server (no-cache)
เรียกใช้: python serve.py
หรือ start.bat จะเรียกอัตโนมัติ
"""
import http.server, os, sys

PORT = int(os.environ.get('PORT', 8000))

class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    """ส่ง Cache-Control: no-store ทุก response — ป้องกันเบราว์เซอร์แคช JS/CSS"""

    def end_headers(self):
        # บังคับไม่แคชทุกครั้ง — สำหรับ dev server เท่านั้น
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()

    def log_message(self, fmt, *args):
        # แสดงเฉพาะ request ที่ไม่ใช่ 304 เพื่อไม่ spam terminal
        code = args[1] if len(args) > 1 else ''
        if code not in ('304',):
            super().log_message(fmt, *args)

if __name__ == '__main__':
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    print('\n  ========================================')
    print('   RazorIDE Dev Server (no-cache)')
    print('   http://localhost:%d' % PORT)
    print('   Ctrl+C to stop')
    print('  ========================================\n')
    http.server.test(HandlerClass=NoCacheHandler, port=PORT, bind='127.0.0.1')
