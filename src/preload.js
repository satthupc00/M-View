const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (ch, ...a) => ipcRenderer.invoke(ch, ...a);
const on = (ch, fn) => ipcRenderer.on(ch, (_e, ...a) => fn(...a));

contextBridge.exposeInMainWorld('mv', {
  init: () => call('init'),
  listDir: f => call('list-dir', f),
  fileInfo: f => call('file-info', f),
  decode: (f, bg) => call('decode', f, !!bg),
  fileStat: f => { try { const st = require('fs').statSync(f); return { size: st.size, mtime: st.mtimeMs }; } catch { return null; } },
  totalMem: () => require('os').totalmem(),
  setSettings: p => call('settings-set', p),
  copyImage: d => call('copy-image', d),
  copyText: t => call('copy-text', t),
  showInFolder: f => call('show-in-folder', f),
  openWith: f => call('open-with', f),
  trash: f => call('trash', f),
  newWindow: f => call('new-window', f),
  closeWindow: () => call('close-window'),
  convertBase: (src, ext) => call('convert-base', src, ext),
  writeFiles: (dir, files) => call('write-files', dir, files),
  fullscreen: on => call('fullscreen', on),
  fitWindow: r => call('fit-window', r),
  openDialog: () => call('open-dialog'),
  whatsNew: () => call('whatsnew'),
  assocStatus: () => call('assoc-status'),
  assocPick: ext => call('assoc-pick', ext),
  assocSet: exts => call('assoc-set', exts),
  openDefaultApps: () => call('open-default-apps'),
  updateCheck: () => call('update-check'),
  updateState: () => call('update-state'),
  updateDownload: () => call('update-download'),
  updateInstall: () => call('update-install'),
  pathForFile: file => webUtils.getPathForFile(file),
  fileUrl: p => 'mview://f/' + encodeURIComponent(p),
  // đường dẫn tuyệt đối (dùng tìm texture cạnh model 3D)
  exists: p => { try { return require('fs').statSync(p).isFile(); } catch { return false; } },
  readText: p => { try { return require('fs').readFileSync(p, 'utf8'); } catch { return null; } },
  dirOf: p => require('path').dirname(p),
  join: (...a) => require('path').join(...a),
  onOpenFile: fn => on('open-file', fn),
  onFullscreen: fn => on('fullscreen', fn),
  onUpdateState: fn => on('update-state', fn),
  onAssocRefresh: fn => on('assoc-refresh', fn)
});
