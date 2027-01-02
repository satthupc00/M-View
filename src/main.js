// M View - main process
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, nativeImage, Menu, protocol, net, screen } = require('electron');
// Giữ thư mục dữ liệu từ trước khi đổi tên app, để không mất cài đặt và dữ liệu cũ (KEEP-OLD)
app.setPath('userData', require('path').join(app.getPath('appData'), 'Mon View')); // KEEP-OLD
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const { pathToFileURL } = require('url');
const { execFile } = require('child_process');
const { Worker } = require('worker_threads');

const EXTS = ['png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'ico', 'bmp', 'psd', 'psb', 'tga', 'tif', 'tiff'];
const DECODED = new Set(['psd', 'psb', 'tga', 'tif', 'tiff']);
const extOf = p => path.extname(p).slice(1).toLowerCase();
const MODEL_EXTS = ['fbx', 'obj', 'glb', 'gltf'];
const isImage = p => EXTS.includes(extOf(p)) || MODEL_EXTS.includes(extOf(p)); // ảnh + model 3D
const ASSOC_DIR = path.join(os.tmpdir(), 'MonView-assoc');
const inAssocDir = p => path.resolve(p).toLowerCase().startsWith(ASSOC_DIR.toLowerCase());

function fileArgs(argv, cwd) {
  const out = [];
  for (const a of argv.slice(1)) {
    if (!a || a.startsWith('-') || a === '.') continue;
    const p = path.resolve(cwd || process.cwd(), a);
    try { if (fs.statSync(p).isFile() && isImage(p)) out.push(p); } catch {}
  }
  return out;
}

// "--new-window": lệnh "Mở bằng M View (cửa sổ mới)" trong menu chuột phải của Explorer
const gotLock = app.requestSingleInstanceLock({ newWindow: process.argv.includes('--new-window'), files: fileArgs(process.argv) });
if (!gotLock) { app.quit(); return; }

app.setAppUserModelId('com.mondiro.monview');
protocol.registerSchemesAsPrivileged([{ scheme: 'mview', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

// ---- Settings ----
const SETTINGS_FILE = path.join(app.getPath('userData'), 'settings.json');
const DEFAULTS = { bounds: null, maximized: false, bg: '#2B2D31', alpha: true, upscale: false, noLoop: false, pixel: true, view3d: 'matcap', overlay3d: false, noTex3d: false, modelColor: '#A9AEB8', wireColor: '#000000', wireWidth: 1.2 };
let settings = { ...DEFAULTS };
try { settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) }; } catch {}
let saveTimer = null;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSettings, 300);
}
function flushSettings() { saveTimer = null; try { fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2)); } catch {} }

// ---- Windows ----
const pending = new Map(); // webContents.id -> file
let lastFocused = null;

function boundsVisible(b) {
  return screen.getAllDisplays().some(d => {
    const a = d.workArea;
    return b.x + 80 < a.x + a.width && b.x + b.width - 80 > a.x && b.y >= a.y - 10 && b.y + 40 < a.y + a.height;
  });
}

// Đưa cửa sổ lên trước và nhận bàn phím. Windows chặn app tự giành focus,
// nên bật "luôn trên cùng" trong chốc lát để cửa sổ chắc chắn nổi lên.
function bringToFront(win) {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.setAlwaysOnTop(true);
  win.focus(); win.moveTop();
  win.webContents.focus();
  setTimeout(() => { if (!win.isDestroyed()) { win.setAlwaysOnTop(false); win.focus(); win.webContents.focus(); } }, 150);
}

const MIN_W = 640, MIN_H = 440; // nhỏ hơn thì header và màn hình hướng dẫn bị chật, đè nhau
function createWindow(file, { cascade = false } = {}) {
  let b = { width: 1200, height: 800 };
  if (settings.bounds && boundsVisible(settings.bounds)) b = { ...settings.bounds };
  const from = cascade && lastFocused && !lastFocused.isDestroyed() ? lastFocused : null;
  if (from) { const p = from.getNormalBounds(); b = { x: p.x + 32, y: p.y + 32, width: p.width, height: p.height }; }

  const win = new BrowserWindow({
    ...b, minWidth: MIN_W, minHeight: MIN_H, show: false,
    title: 'M View', backgroundColor: '#1F2126',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#1F2126', symbolColor: '#FFFFFF', height: 58 },
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false, spellcheck: false }
  });
  if (settings.maximized && !from) win.maximize();
  pending.set(win.webContents.id, file || null);
  win.once('ready-to-show', () => bringToFront(win));
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  const remember = () => {
    if (win.isDestroyed() || win.isFullScreen()) return;
    settings.maximized = win.isMaximized();
    if (!win.isMaximized() && !win.isMinimized()) settings.bounds = win.getNormalBounds();
    saveSettings();
  };
  win.on('resize', remember); win.on('move', remember); win.on('close', remember);
  win.on('focus', () => { lastFocused = win; });
  win.on('enter-full-screen', () => win.webContents.send('fullscreen', true));
  win.on('leave-full-screen', () => win.webContents.send('fullscreen', false));
  lastFocused = win;
  return win;
}

function openFile(file, newWindow) {
  if (inAssocDir(file)) { BrowserWindow.getAllWindows().forEach(w => w.webContents.send('assoc-refresh')); return; }
  const target = !newWindow && lastFocused && !lastFocused.isDestroyed() ? lastFocused : null;
  if (target) {
    target.webContents.send('open-file', file);
    bringToFront(target);
  } else createWindow(file, { cascade: !!newWindow });
}

app.on('second-instance', (_e, argv, cwd, data) => {
  const files = data && Array.isArray(data.files) ? data.files : fileArgs(argv, cwd);
  const newWin = (data && data.newWindow) || argv.includes('--new-window');
  if (!files.length) {
    if (newWin || !lastFocused || lastFocused.isDestroyed()) createWindow(null, { cascade: true });
    else bringToFront(lastFocused);
    return;
  }
  openFile(files[0], newWin);
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null); // bỏ menu mặc định (Ctrl+0, Ctrl+= của Electron)
  protocol.handle('mview', async req => {
    try {
      const p = decodeURIComponent(new URL(req.url).pathname.slice(1));
      const res = await net.fetch(pathToFileURL(p).toString());
      const h = new Headers(res.headers); h.set('access-control-allow-origin', '*');
      return new Response(res.body, { status: res.status, headers: h });
    } catch { return new Response('', { status: 404 }); }
  });
  const files = fileArgs(process.argv);
  const first = files.find(f => !inAssocDir(f));
  createWindow(first || null);
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { if (saveTimer) { clearTimeout(saveTimer); flushSettings(); } }); // tắt app ngay sau khi đổi cài đặt vẫn lưu kịp

// ---- Thông tin file ----
function gifFrames(buf) {
  if (buf.toString('ascii', 0, 3) !== 'GIF') return 0;
  let p = 13; const f0 = buf[10];
  if (f0 & 0x80) p += 3 * (1 << ((f0 & 7) + 1));
  let n = 0;
  const skipBlocks = () => { while (p < buf.length) { const s = buf[p++]; if (!s) break; p += s; } };
  while (p < buf.length) {
    const b = buf[p++];
    if (b === 0x2C) {
      n++; p += 8; const f = buf[p++];
      if (f & 0x80) p += 3 * (1 << ((f & 7) + 1));
      p++; skipBlocks();
    } else if (b === 0x21) { p++; skipBlocks(); } else break;
  }
  return n;
}
function webpFrames(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return 0;
  let p = 12, n = 0;
  while (p + 8 <= buf.length) {
    const id = buf.toString('ascii', p, p + 4), len = buf.readUInt32LE(p + 4);
    if (id === 'ANMF') n++;
    p += 8 + len + (len & 1);
  }
  return n;
}

ipcMain.handle('init', e => ({
  file: pending.get(e.sender.id) || null,
  version: app.getVersion(),
  settings: { bg: settings.bg, alpha: settings.alpha, upscale: settings.upscale, noLoop: settings.noLoop, pixel: settings.pixel, view3d: settings.view3d, matcapIntro: settings.matcapIntro, overlay3d: settings.overlay3d, noTex3d: settings.noTex3d, modelColor: settings.modelColor, wireColor: settings.wireColor, wireWidth: settings.wireWidth },
  fullscreen: BrowserWindow.fromWebContents(e.sender)?.isFullScreen() || false
}));

ipcMain.handle('list-dir', async (_e, file) => {
  try {
    const dir = path.dirname(file);
    const names = (await fsp.readdir(dir, { withFileTypes: true })).filter(d => d.isFile() && isImage(d.name)).map(d => d.name);
    const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    names.sort(coll.compare);
    return names.map(n => path.join(dir, n));
  } catch { return [file]; }
});

ipcMain.handle('file-info', async (_e, file) => {
  const st = await fsp.stat(file);
  const ext = extOf(file);
  const info = { size: st.size, mtime: st.mtimeMs, ext, decoded: DECODED.has(ext), model: MODEL_EXTS.includes(ext) };
  if (ext === 'gif' || ext === 'webp') {
    const buf = await fsp.readFile(file);
    info.frames = ext === 'gif' ? gifFrames(buf) : webpFrames(buf);
  }
  if (!info.decoded && !info.model) { try { info.dims = await imageDims(file, ext); } catch {} }
  return info;
});

// Đọc kích thước ảnh từ phần đầu file (không giải mã) để biết trước ảnh có quá lớn hay không
async function imageDims(file, ext) {
  const fh = await fsp.open(file, 'r');
  try {
    const head = Buffer.alloc(64);
    await fh.read(head, 0, 64, 0);
    if (head.readUInt32BE(0) === 0x89504e47) return { w: head.readUInt32BE(16), h: head.readUInt32BE(20) };
    if (head.toString('latin1', 0, 3) === 'GIF') return { w: head.readUInt16LE(6), h: head.readUInt16LE(8) };
    if (head.toString('latin1', 0, 2) === 'BM') return { w: Math.abs(head.readInt32LE(18)), h: Math.abs(head.readInt32LE(22)) };
    if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP') {
      const t = head.toString('latin1', 12, 16);
      if (t === 'VP8X') return { w: 1 + head.readUIntLE(24, 3), h: 1 + head.readUIntLE(27, 3) };
      if (t === 'VP8 ') return { w: head.readUInt16LE(26) & 0x3fff, h: head.readUInt16LE(28) & 0x3fff };
      if (t === 'VP8L') { const b = head.readUInt32LE(21); return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 }; }
      return null;
    }
    if (head[0] === 0xff && head[1] === 0xd8) {
      // JPEG: đi qua các marker tới SOFn (EXIF có thể dài nên đọc từng đoạn)
      let pos = 2; const b = Buffer.alloc(10);
      for (let i = 0; i < 500; i++) {
        const { bytesRead } = await fh.read(b, 0, 10, pos);
        if (bytesRead < 4 || b[0] !== 0xff) return null;
        const m = b[1];
        if (m === 0xff) { pos++; continue; }
        if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { pos += 2; continue; }
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: b.readUInt16BE(7), h: b.readUInt16BE(5) };
        pos += 2 + b.readUInt16BE(2);
      }
    }
    return null;
  } finally { await fh.close(); }
}

// ---- Giải mã PSD/PSB/TIFF/TGA trong worker riêng ----
// 2 worker: 'fg' cho ảnh đang mở, 'bg' để đọc sẵn ảnh kế tiếp mà không chặn ảnh đang mở
const workers = {}, jobs = new Map();
let jobId = 0;
function getWorker(kind) {
  if (workers[kind]) return workers[kind];
  const w = workers[kind] = new Worker(path.join(__dirname, 'decoder.js'));
  const fail = err => { for (const [id, j] of jobs) if (j.kind === kind) { j.reject(err); jobs.delete(id); } workers[kind] = null; };
  w.on('message', m => { const j = jobs.get(m.id); if (!j) return; jobs.delete(m.id); m.error ? j.reject(new Error(m.error)) : j.resolve(m); });
  w.on('error', fail);
  w.on('exit', () => fail(new Error('DECODER_EXITED')));
  return w;
}
ipcMain.handle('decode', (_e, file, bg) => new Promise((resolve, reject) => {
  const id = ++jobId, kind = bg ? 'bg' : 'fg'; jobs.set(id, { resolve, reject, kind });
  getWorker(kind).postMessage({ id, file });
}).then(({ id, ...rest }) => rest));

// ---- Lệnh ----
ipcMain.handle('settings-set', (_e, patch) => { Object.assign(settings, patch); saveSettings(); });
ipcMain.handle('copy-image', (_e, dataUrl) => clipboard.writeImage(nativeImage.createFromDataURL(dataUrl)));
ipcMain.handle('copy-text', (_e, t) => clipboard.writeText(t));
ipcMain.handle('show-in-folder', (_e, f) => shell.showItemInFolder(f));
ipcMain.handle('open-with', (_e, f) => { execFile('rundll32.exe', ['shell32.dll,OpenAs_RunDLL', f]); });
ipcMain.handle('trash', async (_e, f) => { await shell.trashItem(f); return true; });
ipcMain.handle('new-window', (_e, f) => { createWindow(f || null, { cascade: true }); });
ipcMain.handle('close-window', e => BrowserWindow.fromWebContents(e.sender)?.close());
// Khung app vừa ảnh (Ctrl+F): đổi cỡ cửa sổ cho vừa ảnh, ảnh lớn hơn màn hình thì thu lại vừa màn hình.
// Trả về hệ số k (1 = đúng cỡ yêu cầu, <1 = đã thu nhỏ cho vừa màn hình)
ipcMain.handle('fit-window', (e, r) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w || w.isFullScreen()) return null;
  const wasMax = w.isMaximized();
  if (wasMax) w.unmaximize();
  const ob = w.getBounds(), cb = w.getContentBounds();
  const fw = Math.max(0, ob.width - cb.width), fh = Math.max(0, ob.height - cb.height); // viền cửa sổ
  const wa = screen.getDisplayMatching(ob).workArea;
  const k = Math.min(1, (wa.width - fw - r.chromeW) / r.imgW, (wa.height - fh - r.chromeH) / r.imgH);
  const W = Math.max(MIN_W, Math.round(r.imgW * k + r.chromeW + fw)), H = Math.max(MIN_H, Math.round(r.imgH * k + r.chromeH + fh));
  const cx = wasMax ? wa.x + wa.width / 2 : ob.x + ob.width / 2, cy = wasMax ? wa.y + wa.height / 2 : ob.y + ob.height / 2;
  const x = Math.round(Math.min(Math.max(wa.x, cx - W / 2), wa.x + wa.width - W));
  const y = Math.round(Math.min(Math.max(wa.y, cy - H / 2), wa.y + wa.height - H));
  w.setBounds({ x, y, width: W, height: H });
  return k;
});
ipcMain.handle('fullscreen', (e, on) => { const w = BrowserWindow.fromWebContents(e.sender); w.setFullScreen(on == null ? !w.isFullScreen() : !!on); });
ipcMain.handle('open-dialog', async e => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
    title: 'Mở ảnh', properties: ['openFile'],
    filters: [{ name: 'Ảnh và model 3D', extensions: [...EXTS, ...MODEL_EXTS] }, { name: 'Ảnh', extensions: EXTS }, { name: 'Model 3D', extensions: MODEL_EXTS }, { name: 'Tất cả', extensions: ['*'] }]
  });
  return r.canceled ? null : r.filePaths[0];
});
// ---- Chuyển đổi model 3D: lưu cạnh file gốc, trùng tên thì thêm _1, _2…
ipcMain.handle('convert-base', (_e, src, ext) => {
  const dir = path.dirname(src), name = path.basename(src, path.extname(src));
  const taken = b => fs.existsSync(path.join(dir, `${b}.${ext}`)) || (ext === 'obj' && fs.existsSync(path.join(dir, `${b}.mtl`)));
  let base = name, n = 0;
  while (taken(base)) base = `${name}_${++n}`;
  return { dir, base };
});
ipcMain.handle('write-files', async (_e, dir, files) => {
  for (const f of files) await fsp.writeFile(path.join(dir, path.basename(f.name)), Buffer.from(f.data));
  return path.join(dir, path.basename(files[0].name));
});

// ---- App mặc định (Windows 10 chỉ cho người dùng tự chọn) ----
function reg(args) {
  return new Promise(res => execFile('reg.exe', args, { windowsHide: true }, (err, out) => res(err ? '' : out)));
}
const regValue = (out, name) => {
  const line = out.split(/\r?\n/).find(l => l.trim().startsWith(name));
  return line ? line.trim().split(/\s{2,}|\t/).slice(2).join(' ').trim() : '';
};
const ASSOC_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'psd', 'psb', 'tga', 'tif', 'tiff'];
ipcMain.handle('assoc-status', async () => {
  if (process.platform !== 'win32') return {};
  const exe = path.basename(process.execPath).toLowerCase();
  const out = {};
  await Promise.all(ASSOC_EXTS.map(async ext => {
    let prog = regValue(await reg(['query', `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.${ext}\\UserChoice`, '/v', 'ProgId']), 'ProgId');
    if (!prog) prog = regValue(await reg(['query', `HKCR\\.${ext}`, '/ve']), '(');
    let cmd = prog ? regValue(await reg(['query', `HKCR\\${prog}\\shell\\open\\command`, '/ve']), '(') : '';
    out[ext] = !!cmd && cmd.toLowerCase().includes(exe);
  }));
  return out;
});
ipcMain.handle('assoc-pick', async (_e, ext) => {
  await fsp.mkdir(ASSOC_DIR, { recursive: true });
  const f = path.join(ASSOC_DIR, `M View.${ext}`);
  await fsp.writeFile(f, Buffer.alloc(0));
  execFile('rundll32.exe', ['shell32.dll,OpenAs_RunDLL', f]);
});
ipcMain.handle('open-default-apps', () => shell.openExternal('ms-settings:defaultapps'));

// Đặt mặc định trực tiếp (không cần hộp thoại "Open with") bằng Set-FTA của PS-SFTA
const PROGID = { jpeg: 'jpg', jfif: 'jpg', tiff: 'tif' };
ipcMain.handle('assoc-set', (_e, exts) => new Promise(resolve => {
  if (process.platform !== 'win32') return resolve({ ok: [], failed: exts });
  const list = exts.includes('jpg') && !exts.includes('jfif') && exts.length > 1 ? [...exts, 'jfif'] : exts;
  const pairs = list.map(e => `MonView.${PROGID[e] || e}=.${e}`).join(';');
  // PowerShell không đọc được file trong app.asar, script nằm ở app.asar.unpacked
  const script = path.join(__dirname, 'set-default.ps1').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Pairs', pairs],
    { windowsHide: true, timeout: 90000 }, (err, out) => {
      const ok = [], failed = [];
      for (const e of exts) (new RegExp(`^OK \\.${e}\\s*$`, 'm').test(out || '') ? ok : failed).push(e);
      resolve({ ok, failed, error: err ? String(err.message || err) : '' });
    });
}));

// ---- Tự cập nhật (GitHub Releases) ----
let updater = null, updState = { state: 'idle' };
function sendUpd(s) { updState = s; BrowserWindow.getAllWindows().forEach(w => w.webContents.send('update-state', s)); }
function getUpdater() {
  if (updater || !app.isPackaged) return updater;
  updater = require('electron-updater').autoUpdater;
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = true;
  updater.on('checking-for-update', () => sendUpd({ state: 'checking' }));
  updater.on('update-available', i => sendUpd({ state: 'available', version: i.version }));
  updater.on('update-not-available', () => sendUpd({ state: 'latest' }));
  updater.on('download-progress', p => sendUpd({ state: 'downloading', version: updState.version, percent: Math.round(p.percent) }));
  updater.on('update-downloaded', i => sendUpd({ state: 'ready', version: i.version }));
  updater.on('error', err => sendUpd({ state: 'error', manual: updState.manual, message: String(err && err.message || err) }));
  return updater;
}
async function checkUpdate(manual) {
  const u = getUpdater();
  if (!u) { sendUpd({ state: 'latest', dev: true, manual }); return; }
  if (['downloading', 'ready'].includes(updState.state)) { sendUpd(updState); return; }
  updState.manual = manual;
  try { await u.checkForUpdates(); } catch (err) { sendUpd({ state: 'error', manual, message: String(err.message || err) }); }
}
ipcMain.handle('update-check', () => checkUpdate(true));
ipcMain.handle('update-state', () => updState);
ipcMain.handle('update-download', () => getUpdater()?.downloadUpdate());
ipcMain.handle('update-install', () => getUpdater()?.quitAndInstall(true, true));

// Mất shortcut trong Start Menu thì tạo lại khi mở app, để gõ tên trong Start là tìm ra.
// (Bộ cài không tạo lại shortcut khi cập nhật.) Chỉ chạy với bản đã cài, bỏ qua bản DEV / portable.
require('electron').app.whenReady().then(() => {
  const { app, shell } = require('electron'), fs = require('fs'), path = require('path');
  if (process.platform !== 'win32' || !app.isPackaged) return;
  try {
    const dir = path.dirname(process.execPath), name = 'M View.lnk';
    if (!fs.readdirSync(dir).some(f => /^uninstall .*\.exe$/i.test(f))) return;
    const menus = [app.getPath('appData'), process.env.ProgramData || 'C:\\ProgramData']
      .map(d => path.join(d, 'Microsoft', 'Windows', 'Start Menu', 'Programs'));
    const has = (d, deep) => {
      try { return fs.readdirSync(d, { withFileTypes: true }).some(e => e.isDirectory() ? deep && has(path.join(d, e.name), false) : e.name.toLowerCase() === name.toLowerCase()); } catch { return false; }
    };
    if (menus.some(d => has(d, true))) return;
    fs.mkdirSync(menus[0], { recursive: true });
    shell.writeShortcutLink(path.join(menus[0], name), 'create', { target: process.execPath, cwd: dir, appUserModelId: 'com.mondiro.monview' });
  } catch (e) { console.error('start menu shortcut:', e); }
});
