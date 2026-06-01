/**
 * electron-main.js — RazorRobot Simulator Desktop App
 *
 * Electron main process:
 *  - โหลด index.html เป็น local file (ไม่ต้องการ internet)
 *  - webSecurity: false เพื่อให้ fetch local files ได้ใน renderer
 *  - ปิด menu bar (ใช้ UI ของ app เอง)
 */

'use strict';

const { app, BrowserWindow, shell } = require('electron');
const path = require('path');

// ตั้ง userDataPath ใน .appdata ภายในโปรเจกต์ เพื่อแก้ "Access denied" บาง OS
app.setPath('userData', path.join(__dirname, '.appdata'));

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width:    1440,
    height:   900,
    minWidth: 1024,
    minHeight:600,
    title:    'RazorRobot Simulator',
    icon:     path.join(__dirname, 'assets', 'icon.png'),

    webPreferences: {
      nodeIntegration:  false,   // ความปลอดภัย
      contextIsolation: true,
      webSecurity:      false,   // อนุญาต file:// URL + local vendor libs
    },

    autoHideMenuBar: true,       // ซ่อน menu bar (กด Alt เพื่อแสดง)
    show: false,                 // รอ ready-to-show ก่อน show เพื่อไม่กระพริบ
  });

  // โหลด index.html จาก local filesystem
  mainWindow.loadFile('index.html');

  // แสดง window เมื่อพร้อมแล้ว — maximize เต็มจอทันที
  mainWindow.once('ready-to-show', () => {
    mainWindow.maximize();
    mainWindow.show();
    mainWindow.focus();
  });

  // เปิด external link ใน browser แทน Electron window
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// เริ่ม app
app.whenReady().then(async () => {
  // ล้าง cache ทุกครั้งที่เปิด — ให้โหลด JS ล่าสุดเสมอ (สำคัญสำหรับ dev)
  const { session } = require('electron');
  await session.defaultSession.clearCache();
  createWindow();

  // macOS: สร้าง window ใหม่เมื่อคลิก dock icon
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// ปิด app เมื่อปิด window ทุกบาน (Windows / Linux)
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
