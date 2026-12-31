// Mon View - renderer
const $ = s => document.querySelector(s);
const stage = $('#stage'), wrap = $('#wrap');
const BGS = ['#2B2D31', '#1F2126', '#000000', '#808080', '#FFFFFF', '#E8E2D6'];
const NAMES = { jpg: 'JPG', jpeg: 'JPG', jfif: 'JPG', tif: 'TIFF', tiff: 'TIFF' };

const S = { bg: BGS[0], alpha: true, upscale: false, pixel: true, view3d: 'matcap', overlay3d: false, noTex3d: false, modelColor: '#A9AEB8', wireColor: '#000000', wireWidth: 1.2 };
const VIEWS = { matcap: 'Matcap', lit: 'Lit', unlit: 'Unlit', wire: 'Wire' };
const MODEL_COLORS = ['#A9AEB8', '#FFFFFF', '#8D929C', '#E8C39E', '#7FB2FF', '#E5383B'];
const WIRE_COLORS = ['#000000', '#FFFFFF', '#E5383B', '#3D9BFF', '#3DDC8A', '#F2B84B'];
let list = [], idx = -1, file = null, info = null, dec = null;
let el = null, iw = 0, ih = 0, rot = 0, rotAcc = 0, scale = 1, tx = 0, ty = 0, mode = 'fit', token = 0;
// ds/dx/dy: giá trị đang vẽ, chạy mượt dần tới scale/tx/ty (animation zoom)
let ds = 1, dx = 0, dy = 0, zRaf = 0, zLast = 0;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
// trình xem 3D: chỉ nạp module khi mở file 3D đầu tiên
let v3 = null, v3Promise = null, is3D = false, m3 = null;
const MODELS = ['fbx', 'obj', 'glb', 'gltf'];
let version = '';

/* ---------- tiện ích ---------- */
const baseName = p => p.split(/[\\/]/).pop();
const extOf = p => (p.split('.').pop() || '').toLowerCase();
const fmtSize = b => b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(0) + ' KB' : (b / 1048576).toFixed(1) + ' MB';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let toastT = 0;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  t.style.animation = 'none'; void t.offsetWidth; t.style.animation = '';
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2200);
}

/* ---------- hiển thị ---------- */
const effW = () => (rot % 180 ? ih : iw), effH = () => (rot % 180 ? iw : ih);
function stageSize() { const r = stage.getBoundingClientRect(); return { w: r.width, h: r.height }; }
// fill = true: luôn phóng ảnh cho vừa khung app, kể cả ảnh nhỏ (giữ chuột trái + bấm chuột phải)
function fitScale(fill) { const { w, h } = stageSize(); return Math.min(w / effW(), h / effH(), fill || S.upscale ? Infinity : 1); }
function center() { const { w, h } = stageSize(); tx = (w - effW() * scale) / 2; ty = (h - effH() * scale) / 2; }
function clampPan() {
  const { w, h } = stageSize(), W = effW() * scale, H = effH() * scale;
  tx = W <= w ? (w - W) / 2 : Math.min(0, Math.max(w - W, tx));
  ty = H <= h ? (h - H) / 2 : Math.min(0, Math.max(h - H, ty));
}
function layoutEl() {
  if (!el) return;
  wrap.style.width = effW() + 'px'; wrap.style.height = effH() + 'px';
  Object.assign(el.style, { width: iw + 'px', height: ih + 'px', left: (effW() - iw) / 2 + 'px', top: (effH() - ih) / 2 + 'px', transform: `rotate(${rotAcc}deg)` });
}
function draw() {
  wrap.style.transform = `translate(${dx}px,${dy}px) scale(${ds})`;
  wrap.style.setProperty('--ck', (16 / ds) + 'px');
}
function zoomStep(now) {
  const a = 1 - Math.exp(-(now - zLast) / 55); zLast = now;
  ds = Math.exp(Math.log(ds) + (Math.log(scale) - Math.log(ds)) * a);
  dx += (tx - dx) * a; dy += (ty - dy) * a;
  if (Math.abs(ds - scale) < scale * 1e-3 && Math.abs(dx - tx) < .4 && Math.abs(dy - ty) < .4) { ds = scale; dx = tx; dy = ty; zRaf = 0; }
  else zRaf = requestAnimationFrame(zoomStep);
  draw();
}
function apply(anim) {
  if (!el) return;
  if (anim && !reduceMotion.matches) { if (!zRaf) { zLast = performance.now(); zRaf = requestAnimationFrame(zoomStep); } }
  else { cancelAnimationFrame(zRaf); zRaf = 0; ds = scale; dx = tx; dy = ty; draw(); }
  wrap.classList.toggle('pixel', S.pixel && scale >= 2);
  wrap.classList.toggle('checker', S.alpha);
  const { w, h } = stageSize();
  stage.classList.toggle('pan', effW() * scale > w + 1 || effH() * scale > h + 1);
  const z = Math.round(scale * 100 / (dec?.scaled || 1)) + '%';
  $('#zVal').textContent = z; $('#ztip').textContent = z;
  renderMeta();
}
function flashZoom() { const t = $('#ztip'); t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 280); }
// Tự vừa khung (phím 0): mọi ảnh, kể cả ảnh nhỏ, đều phóng vừa khung cửa sổ, giữ khi chuyển ảnh
function setAutoFit(on, quiet) {
  S.upscale = on; mv.setSettings({ upscale: on }); markAutoFit();
  if (el && !is3D) setFit(true);
  if (!quiet) toast(on ? 'Tự vừa khung: BẬT (phím 0 để tắt)' : 'Tự vừa khung: TẮT, ảnh nhỏ giữ nguyên 100%');
}
function markAutoFit() { $('#zVal').classList.toggle('on', S.upscale); $('#zVal').title = S.upscale ? 'Đang tự vừa khung (phím 0 để tắt) · Fit ⇄ 1:1 (Ctrl+0)' : 'Fit ⇄ 1:1 (Ctrl+0) · Phím 0: tự vừa khung'; }
// Khung app vừa ảnh (Ctrl+F): đang vừa khung thì lấy ảnh cỡ 100%, đang zoom thì giữ đúng mức zoom đó
async function fitWindow() {
  if (is3D || !el) { toast('Mở một ảnh để dùng "Khung app vừa ảnh"'); return; }
  if (document.body.classList.contains('fs')) { toast('Thoát toàn màn hình trước khi chỉnh khung app'); return; }
  const fitMode = mode === 'fit' || mode === 'fill', z = fitMode ? 1 : scale;
  const { w, h } = stageSize();
  const resized = new Promise(res => { let n = 0; const ro = new ResizeObserver(() => { if (++n > 1) { ro.disconnect(); res(); } }); ro.observe(stage); setTimeout(() => { ro.disconnect(); res(); }, 500); }); // lần gọi đầu là lúc bắt đầu theo dõi
  const k = await mv.fitWindow({ imgW: effW() * z, imgH: effH() * z, chromeW: innerWidth - w, chromeH: innerHeight - h });
  if (k == null) return;
  await resized; await new Promise(r => requestAnimationFrame(r));
  if (fitMode) setFit(false); else { scale = z * k; if (k < 1) mode = 'free'; center(); apply(false); }
  toast(k < 1 ? `Khung app vừa ảnh (ảnh lớn hơn màn hình, thu còn ${Math.round(z * k * 100 / (dec?.scaled || 1))}%)` : 'Khung app vừa ảnh');
}
function setFit(anim, fill) { if (is3D) { v3.frame(anim); return; } mode = fill ? 'fill' : 'fit'; scale = fitScale(fill); center(); apply(anim); }
const refit = anim => setFit(anim, mode === 'fill');
function zoomAt(f, cx, cy, anim) {
  if (is3D) { v3.zoom(f); return; }
  if (!el) return;
  const { w, h } = stageSize(); if (cx == null) { cx = w / 2; cy = h / 2; }
  const ns = Math.min(32, Math.max(0.01, scale * f));
  tx = cx - (cx - tx) * ns / scale; ty = cy - (cy - ty) * ns / scale; scale = ns; mode = 'free';
  clampPan(); apply(anim); flashZoom();
}
function toggle11(cx, cy) {
  if (is3D) { v3.frame(true); return; }
  if (!el) return;
  if (mode === 'one') setFit(true);
  else {
    if (cx != null) { zoomAt(1 / scale, cx, cy, true); } else { scale = 1; center(); clampPan(); apply(true); flashZoom(); }
    mode = 'one';
  }
  flashZoom();
}
function rotate(d) {
  if (!el || is3D) return;
  const ow = effW(), oh = effH();
  rot = (rot + d + 360) % 360; rotAcc += d;
  el.classList.add('rotating'); clearTimeout(el._rt); el._rt = setTimeout(() => el.classList.remove('rotating'), 320);
  layoutEl();
  // giữ tâm ảnh đứng yên khi khung đổi chiều, rồi trượt mượt tới vị trí mới
  dx -= ds * (effW() - ow) / 2; dy -= ds * (effH() - oh) / 2; draw();
  if (mode === 'fit' || mode === 'fill') refit(true); else { center(); clampPan(); apply(true); }
}

function renderMeta() {
  if (!file || !info) { $('#fmeta').innerHTML = ''; return; }
  const ext = extOf(file), parts = [];
  if (is3D && m3) {
    const k = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : n;
    parts.push(`<span class="tag">${ext.toUpperCase()}</span>`, `<span><b>${k(m3.tris)}</b> tam giác</span>`, `<span>${k(m3.verts)} đỉnh</span>`, `<span>${m3.meshes} mesh</span>`);
    if (m3.bones) parts.push(`<span>${m3.bones} xương</span>`);
    if (m3.clips) parts.push(`<span>${m3.clips} animation</span>`);
    parts.push(`<span>${fmtSize(info.size)}</span>`);
    $('#fmeta').innerHTML = parts.join(''); return;
  }
  if (!el) { $('#fmeta').innerHTML = `<span class="tag">${NAMES[ext] || ext.toUpperCase()}</span><span>${fmtSize(info.size)}</span>`; return; }
  const W = dec ? dec.fullW : iw, H = dec ? dec.fullH : ih;
  parts.push(`<span><b>${W} × ${H}</b></span>`, `<span class="tag">${NAMES[ext] || ext.toUpperCase()}</span>`);
  if (info.frames > 1) parts.push(`<span>${info.frames} frame</span>`);
  if (dec?.layers) parts.push(`<span>${dec.layers} layer</span>`);
  if (dec?.pages > 1) parts.push(`<span>${dec.pages} trang</span>`);
  if (dec?.cached) parts.push(`<span title="Ảnh đã được giữ trong bộ nhớ tạm, không cần đọc lại">từ bộ nhớ tạm</span>`);
  if (dec?.scaled > 1) parts.push(`<span title="Ảnh quá lớn, đang hiển thị bản thu nhỏ">xem thu nhỏ 1/${dec.scaled}</span>`);
  if (rot) parts.push(`<span>xoay ${rot}°</span>`);
  parts.push(`<span>${fmtSize(info.size)}</span>`, `<span>Zoom <b>${$('#zVal').textContent}</b></span>`);
  $('#fmeta').innerHTML = parts.join('');
}
function renderHeader() {
  const has = !!file;
  $('#fileInfo').hidden = !has; $('#empty').hidden = has || !!$('#msg').textContent && !$('#msg').hidden;
  $('#fname').textContent = has ? baseName(file) : '';
  document.title = has ? `${baseName(file)} - Mon View` : 'Mon View'; // tên ảnh hiện trên taskbar
  $('#fidx').textContent = has && list.length ? `${idx + 1} / ${list.length}` : '';
  $('#fpath').textContent = has ? file : 'Chưa mở ảnh';
  $('#fpath').title = has ? file : '';
  stage.classList.toggle('single', list.length < 2);
  markLoop();
  ['#zOut', '#zIn', '#zVal', '#bRotL', '#bRotR'].forEach(s => { $(s).disabled = !el && !is3D; });
  if (is3D) $('#zVal').textContent = '3D'; else if (!el) $('#zVal').textContent = '–';
}
function showMsg(title, sub, detail) {
  const m = $('#msg');
  if (!title) { m.hidden = true; m.textContent = ''; return; }
  m.innerHTML = `<b>${esc(title)}</b><span>${esc(sub || '')}</span>` + (detail ? `<code class="detail" title="Chi tiết lỗi (chọn để sao chép)">${esc(detail)}</code>` : ''); m.hidden = false;
}

/* ---------- bộ nhớ tạm ảnh nặng (PSD/PSB/TIFF/TGA) ----------
   Ảnh đã giải mã được giữ lại tới khi tắt cửa sổ, giống QuickView của ACDSee.
   Giới hạn theo RAM máy (tối đa 2.5 GB hoặc 25% RAM); vượt thì bỏ ảnh xem lâu nhất. */
const DEC_EXTS = ['psd', 'psb', 'tga', 'tif', 'tiff'];
const CACHE_BUDGET = Math.min(2.5 * 2 ** 30, (mv.totalMem?.() || 8 * 2 ** 30) * 0.25);
const decCache = new Map(), pendingDec = new Map();
let cacheBytes = 0, lastDir = 1, prefetching = false;
const cacheKey = (p, st) => `${p.toLowerCase()}|${st.size}|${st.mtime}`;
function cacheGet(key) {
  const e = decCache.get(key); if (!e) return null;
  decCache.delete(key); decCache.set(key, e); // dùng gần nhất xuống cuối
  return e;
}
function cachePut(key, e) {
  if (e.bytes > CACHE_BUDGET) return;
  if (decCache.has(key)) { cacheBytes -= decCache.get(key).bytes; decCache.delete(key); }
  decCache.set(key, e); cacheBytes += e.bytes;
  for (const [k, old] of decCache) {
    if (cacheBytes <= CACHE_BUDGET) break;
    if (old.canvas === el || k === key) continue; // không bỏ ảnh đang xem
    decCache.delete(k); cacheBytes -= old.bytes; old.canvas.width = old.canvas.height = 0; // trả RAM
  }
}
/* Ảnh rất lớn: <img> của Chromium chỉ giải mã được tới ~8192 px mỗi cạnh, còn canvas
   vẽ được tới 16384 px (Chromium tự chia nhỏ khi GPU không đủ). */
const IMG_MAX = 8192, BIG_SIDE = 16384, BIG_AREA = 160e6;
function makeCanvas(w, h, paint) { const c = document.createElement('canvas'); c.width = w; c.height = h; paint(c.getContext('2d')); return c; }
// PNG/JPG/WEBP/BMP/GIF quá lớn cho <img>: giải mã bằng createImageBitmap, quá giới hạn thì thu nhỏ
async function decodeBig(p, dims) {
  const blob = await (await fetch(mv.fileUrl(p))).blob();
  const k = dims ? Math.ceil(Math.max(dims.w / BIG_SIDE, dims.h / BIG_SIDE, Math.sqrt(dims.w * dims.h / BIG_AREA), 1)) : 1;
  const bm = k > 1
    ? await createImageBitmap(blob, { resizeWidth: Math.max(1, Math.round(dims.w / k)), resizeHeight: Math.max(1, Math.round(dims.h / k)), resizeQuality: 'high' })
    : await createImageBitmap(blob);
  const w = bm.width, h = bm.height;
  try {
    const node = makeCanvas(w, h, ctx => ctx.drawImage(bm, 0, 0));
    return { node, meta: { width: w, height: h, fullW: dims?.w || w, fullH: dims?.h || h, scaled: k } };
  } finally { bm.close(); }
}
const needsBig = d => !!d && (Math.max(d.w, d.h) > IMG_MAX || d.w * d.h > BIG_AREA);
function getDecoded(p, st, bg) {
  const key = cacheKey(p, st);
  if (pendingDec.has(key)) return pendingDec.get(key);
  const job = (async () => {
    if (!DEC_EXTS.includes(extOf(p))) { // ảnh thường nhưng quá lớn
      const r = await decodeBig(p, st.dims);
      const e = { canvas: r.node, meta: r.meta, bytes: r.meta.width * r.meta.height * 4 };
      cachePut(key, e); return e;
    }
    const d = await mv.decode(p, bg);
    const img = new ImageData(new Uint8ClampedArray(d.data.buffer, d.data.byteOffset, d.data.byteLength), d.width, d.height);
    const c = makeCanvas(d.width, d.height, ctx => ctx.putImageData(img, 0, 0));
    d.data = null;
    const e = { canvas: c, meta: d, bytes: d.width * d.height * 4 };
    cachePut(key, e);
    return e;
  })().finally(() => pendingDec.delete(key));
  pendingDec.set(key, job);
  return job;
}
// đọc sẵn ảnh nặng kế tiếp theo chiều đang lướt (luồng nền riêng, không chặn ảnh đang xem)
async function prefetchHeavy() {
  if (prefetching || list.length < 2) return;
  for (const step of [lastDir, -lastDir]) {
    const p = list[(idx + step + list.length) % list.length];
    if (!p || p === file || !DEC_EXTS.includes(extOf(p))) continue;
    const st = mv.fileStat(p);
    if (!st || st.size > CACHE_BUDGET / 2) continue;
    const key = cacheKey(p, st);
    if (decCache.has(key) || pendingDec.has(key)) continue;
    prefetching = true;
    try { await getDecoded(p, st, true); } catch {} finally { prefetching = false; }
    return;
  }
}

/* ---------- mở ảnh ---------- */
const preloadCache = new Map();
function preloadNeighbors() {
  if (list.length < 2) return;
  const want = [list[(idx + 1) % list.length], list[(idx - 1 + list.length) % list.length]].filter(p => !['psd', 'psb', 'tga', 'tif', 'tiff', ...MODELS].includes(extOf(p)));
  for (const k of [...preloadCache.keys()]) if (!want.includes(k)) preloadCache.delete(k);
  for (const p of want) if (!preloadCache.has(p)) { const im = new Image(); im.crossOrigin = 'anonymous'; im.src = mv.fileUrl(p); preloadCache.set(p, im); }
}

async function load(p) {
  const my = ++token;
  delete $('#fmeta').dataset.f;
  file = p; info = null;
  if (is3D && !MODELS.includes(extOf(p))) v3.stop(); // rời 3D: dừng vẽ ngay để ảnh mới hiện nhanh
  const ldT = setTimeout(() => { if (my === token && $('#prog').hidden) $('#loading').hidden = false; }, 150);
  renderHeader();
  try {
    info = await mv.fileInfo(p);
    if (info.model) { await show3D(p, my); return; }
    let node, d = null;
    if (info.decoded || needsBig(info.dims)) {
      // ảnh nặng: lấy từ bộ nhớ tạm nếu đã đọc trong phiên này (hoặc đang được đọc sẵn)
      const key = cacheKey(p, info), hit = cacheGet(key);
      const what = info.decoded ? extOf(p).toUpperCase() : `ảnh lớn ${info.dims.w} × ${info.dims.h}`;
      if (!hit && !pendingDec.has(key)) progT = setTimeout(() => { if (my === token) showProg(`Đang đọc ${what}…`, null, info.size > 1048576 ? mb(info.size) : ''); }, 300);
      else if (!hit) progT = setTimeout(() => { if (my === token) showProg(`Đang đọc ${what}…`, null, 'Đã đọc sẵn một phần, sắp xong'); }, 300);
      const entry = hit || await getDecoded(p, info, false);
      if (my !== token) return;
      node = entry.canvas; d = { ...entry.meta, cached: !!hit };
    } else {
      node = new Image(); node.crossOrigin = 'anonymous'; node.decoding = 'async'; node.draggable = false;
      node.src = mv.fileUrl(p);
      try { await node.decode(); }
      catch (e) { // <img> từ chối (thường do ảnh quá lớn): thử lại bằng đường đọc ảnh lớn
        if (my !== token) return;
        const r = await decodeBig(p, info.dims).catch(() => { throw e; });
        node = r.node; d = r.meta;
      }
      if (my !== token) return;
    }
    leave3D();
    dec = d; el = node; iw = d ? d.width : node.naturalWidth; ih = d ? d.height : node.naturalHeight; rot = 0; rotAcc = 0;
    wrap.replaceChildren(el); wrap.hidden = false; showMsg(null);
    layoutEl(); setFit(false);
    $('#fmeta').dataset.f = p; // ảnh đã hiện xong (dùng cho test tự động)
    preloadNeighbors();
    prefetchHeavy();
  } catch (err) {
    if (my !== token || String(err?.message).includes('CANCELLED')) return;
    hideProg(); leave3D();
    el = null; dec = null; iw = ih = 0; wrap.replaceChildren(); wrap.hidden = true;
    const m = String(err && err.message || err);
    if (m.includes('NO_COMPOSITE')) showMsg('File này không lưu ảnh gộp', 'Trong Photoshop bật "Maximize PSD and PSB File Compatibility" rồi lưu lại file.');
    else if (m.includes('ENOENT')) showMsg('Không tìm thấy file', 'File đã bị xoá hoặc đổi tên.');
    else showMsg(MODELS.includes(extOf(p)) ? 'Không mở được model này' : 'Không mở được ảnh này', baseName(p), m.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
    renderMeta();
  } finally {
    clearTimeout(ldT);
    if (my === token) { $('#loading').hidden = true; hideProg(); renderHeader(); }
  }
}

/* ---------- thanh tiến trình ---------- */
let progT = 0;
const mb = n => (n / 1048576).toFixed(n > 1048576 * 100 ? 0 : 1) + ' MB';
function showProg(title, frac = null, detail = '') {
  clearTimeout(progT); $('#loading').hidden = true;
  const p = $('#prog'); p.hidden = false;
  $('#progT').textContent = title; $('#progD').textContent = detail;
  const bar = $('#progBar'); bar.classList.toggle('ind', frac == null);
  if (frac != null) bar.style.setProperty('--p', Math.max(0, Math.min(1, frac)));
}
function hideProg() { clearTimeout(progT); $('#prog').hidden = true; }
function prog3d({ phase, frac, loaded, total }) {
  if (phase === 'read') showProg('Đang đọc file…', frac, total ? `${mb(loaded)} / ${mb(total)} · ${Math.round(frac * 100)}%` : mb(loaded));
  else if (phase === 'parse') showProg('Đang dựng model…', null, 'Model nặng có thể mất vài giây');
  else if (phase === 'tex') showProg('Đang tải texture…', frac, total ? `${loaded} / ${total}` : '');
}

/* ---------- 3D ---------- */
function getViewer() {
  v3Promise ||= import('./viewer3d.js').then(m => { v3 = m.createViewer($('#v3d'), mv); v3.onChange(renderAnim); return v3; });
  return v3Promise;
}
async function show3D(p, my) {
  if (!v3) showProg('Đang chuẩn bị trình xem 3D…');
  const v = await getViewer();
  if (my !== token) return;
  is3D = true; document.body.classList.add('is3d'); $('#v3d').hidden = false;
  el = null; dec = null; wrap.replaceChildren(); showMsg(null);
  v.setBg(S.bg); v.setWireStyle({ color: S.wireColor, width: S.wireWidth }); v.setModelColor(S.modelColor); v.setOverlay(S.overlay3d); v.setNoTex(S.noTex3d); v.setView(S.view3d); v.show();
  m3 = null; animKey = '';
  m3 = await v.load(p, { size: info?.size, onProgress: prog3d });
  hideProg();
  if (my !== token) return;
  markView(); $('#b3Grid').classList.toggle('on', v.grid);
  renderAnim(); renderMeta();
}
function leave3D() {
  if (!is3D) return;
  is3D = false; m3 = null; document.body.classList.remove('is3d');
  $('#v3d').hidden = true; $('#animbar').hidden = true; v3?.hide();
}
let animKey = '';
function renderAnim() {
  const bar = $('#animbar');
  if (!is3D || !v3 || !v3.clips.length) { bar.hidden = true; return; }
  const clips = v3.clips, key = file + clips.length;
  if (key !== animKey) { animKey = key; $('#s3Clip').innerHTML = clips.map((c, i) => `<option value="${i}">${esc(c.name)}</option>`).join(''); }
  bar.hidden = false;
  const c = clips[Math.max(0, v3.current)], r = $('#r3Time');
  $('#s3Clip').value = String(Math.max(0, v3.current));
  r.max = c.duration || 1; r.value = v3.time % (c.duration || 1);
  r.style.setProperty('--fill', (r.value / r.max * 100) + '%');
  $('#t3Time').textContent = (+r.value).toFixed(2) + 's';
  $('#b3Play').classList.toggle('playing', v3.playing);
}
$('#b3Play').onclick = () => v3?.togglePlay();
$('#s3Clip').onchange = e => v3?.play(+e.target.value);
$('#r3Time').oninput = e => { if (v3.playing) v3.togglePlay(); v3.seek(+e.target.value); };
function markView() {
  document.querySelectorAll('#seg3 button').forEach(b => b.classList.toggle('on', b.dataset.v === S.view3d));
  $('#b3Ov').classList.toggle('on', S.overlay3d); $('#b3Ov').disabled = S.view3d === 'wire';
  $('#b3Tex').classList.toggle('on', S.noTex3d); $('#b3Tex').disabled = S.view3d === 'wire';
}
function setOverlay3d(v) { S.overlay3d = v; mv.setSettings({ overlay3d: v }); v3?.setOverlay(v); markView(); }
$('#b3Ov').onclick = () => setOverlay3d(!S.overlay3d);
function setNoTex3d(v) { S.noTex3d = v; mv.setSettings({ noTex3d: v }); v3?.setNoTex(v); markView(); }
$('#b3Tex').onclick = () => setNoTex3d(!S.noTex3d);
function setModelColor(c) { S.modelColor = c; mv.setSettings({ modelColor: c }); v3?.setModelColor(c); }
function setView3d(mode) { S.view3d = mode; mv.setSettings({ view3d: mode }); v3?.setView(mode); markView(); }
function cycleView3d() { const k = Object.keys(VIEWS); setView3d(k[(k.indexOf(S.view3d) + 1) % k.length]); }
$('#seg3').onclick = e => { const b = e.target.closest('[data-v]'); if (b) setView3d(b.dataset.v); };
function setWireStyle(p) { Object.assign(S, p); mv.setSettings(p); v3?.setWireStyle({ color: S.wireColor, width: S.wireWidth }); }
$('#b3Grid').onclick = () => { v3.setGrid(!v3.grid); $('#b3Grid').classList.toggle('on', v3.grid); };
$('#b3Frame').onclick = () => v3.frame(true);

// ---- chuyển đổi định dạng 3D (module chỉ nạp khi dùng)
const CONV = { glb: 'Giữ xương + animation', fbx: 'Giữ mặt gốc, xương + animation', obj: 'Chỉ mesh + texture' };
const srcFmt = () => { const e = extOf(file); return e === 'gltf' ? 'glb' : e; };
function convTargets() { return Object.keys(CONV).filter(t => t !== srcFmt()); }
$('#b3Conv').onclick = e => {
  e.stopPropagation();
  const m = $('#convMenu');
  if (!m.hidden) { m.hidden = true; return; }
  m.innerHTML = convTargets().map(t => `<button data-t="${t}">Lưu sang <b>${t.toUpperCase()}</b><span class="hint">${CONV[t]}</span></button>`).join('');
  m.hidden = false;
};
$('#convMenu').onclick = e => { const b = e.target.closest('[data-t]'); if (b) { $('#convMenu').hidden = true; convert3d(b.dataset.t); } };
document.addEventListener('pointerdown', e => { if (!e.target.closest('.convwrap')) $('#convMenu').hidden = true; });
let converting = false;
async function convert3d(target) {
  if (!is3D || !m3 || converting) return;
  converting = true; $('.v3dtools').classList.add('busy');
  toast(`Đang lưu sang ${target.toUpperCase()}…`);
  const src = file, prep = v3.forExport();
  try {
    const { convert } = await import('./convert3d.js');
    const { dir, base } = await mv.convertBase(src, target);
    const files = await convert(prep, target, extOf(src), base);
    const out = await mv.writeFiles(dir, files);
    if (list.length) list = await mv.listDir(src), idx = list.findIndex(x => x.toLowerCase() === src.toLowerCase()), renderHeader();
    toast(`Đã lưu ${baseName(out)}${files.length > 1 ? ` (+${files.length - 1} file kèm)` : ''}`);
  } catch (err) {
    console.error(err);
    toast(`Không lưu được sang ${target.toUpperCase()}: ${String(err && err.message || err).slice(0, 120)}`);
  } finally {
    prep.restore(); converting = false; $('.v3dtools').classList.remove('busy');
  }
}

async function openFile(p) {
  const same = list.findIndex(x => x.toLowerCase() === p.toLowerCase());
  if (same < 0) {
    list = await mv.listDir(p);
    idx = list.findIndex(x => x.toLowerCase() === p.toLowerCase());
    if (idx < 0) { list = [p]; idx = 0; }
  } else idx = same;
  await load(list[idx]);
}
function nav(d) {
  if (list.length < 2) return;
  lastDir = d < 0 ? -1 : 1;
  const n = idx + d;
  if (loopLocked && (n < 0 || n >= list.length)) { // đã khoá vòng lặp: dừng ở ảnh đầu/cuối
    const now = performance.now(); if (now - endToastT > 900) { endToastT = now; toast(n < 0 ? 'Đây là ảnh đầu tiên' : 'Đã tới ảnh cuối cùng'); }
    return;
  }
  idx = (n + list.length) % list.length; load(list[idx]);
}
let endToastT = 0;
/* Khoá vòng lặp: lướt tới ảnh cuối sẽ dừng, không quay lại ảnh đầu.
   - Cài đặt (S.noLoop): trạng thái mặc định mỗi lần mở app, được lưu lại.
   - Nút trên header / phím L (loopLocked): khoá nhanh trong lần mở này, không đổi mặc định. */
let loopLocked = false;
function setNoLoop(on, quiet) { loopLocked = on; markLoop(); if (!quiet) toast(on ? 'Đã khoá: dừng ở ảnh cuối, không vòng lại ảnh đầu' : 'Đã mở khoá: lướt vòng lại ảnh đầu'); }
function markLoop() {
  const b = $('#bLoop'); b.classList.toggle('on', loopLocked);
  b.title = loopLocked ? 'Đang khoá: dừng ở ảnh cuối, không vòng lại (L)' : 'Lướt vòng lại ảnh đầu: BẬT, bấm để khoá (L)';
  stage.classList.toggle('at-first', loopLocked && idx === 0);
  stage.classList.toggle('at-last', loopLocked && idx === list.length - 1);
}
function navTo(i) { if (!list.length) return; idx = i; load(list[idx]); }

/* ---------- lệnh ---------- */
async function copyImage() {
  if (is3D) { await mv.copyImage(v3.snapshot()); toast('Đã sao chép hình model'); return; }
  if (!el) return;
  const c = document.createElement('canvas'); c.width = iw; c.height = ih;
  c.getContext('2d').drawImage(el, 0, 0);
  await mv.copyImage(c.toDataURL('image/png'));
  toast('Đã sao chép ảnh');
}
async function copyPath() { if (!file) return; await mv.copyText(file); toast('Đã sao chép đường dẫn'); }
async function trashCurrent() {
  if (!file) return;
  const name = baseName(file);
  try { await mv.trash(file); } catch { toast('Không xoá được file'); return; }
  list.splice(idx, 1);
  toast(`Đã chuyển "${name}" vào thùng rác`);
  if (!list.length) { file = null; el = null; info = null; dec = null; idx = -1; wrap.replaceChildren(); showMsg(null); renderHeader(); renderMeta(); return; }
  idx = Math.min(idx, list.length - 1); load(list[idx]);
}
async function openDialog() { const p = await mv.openDialog(); if (p) openFile(p); }
function setBg(c) { S.bg = c; v3?.setBg(c); stage.style.setProperty('--bg', c); $('#bgDot').style.background = c; mv.setSettings({ bg: c }); }
function setAlpha(v) { S.alpha = v; $('#bAlpha').classList.toggle('on', v); wrap.classList.toggle('checker', v); mv.setSettings({ alpha: v }); }
function cycleBg() { setBg(BGS[(BGS.indexOf(S.bg) + 1) % BGS.length]); }

/* ---------- chuột ---------- */
let wAcc = 0, wLast = 0, navLast = 0;
stage.addEventListener('wheel', e => {
  if (is3D) return; // xem 3D: lăn chuột để zoom view (do trình xem 3D xử lý)
  e.preventDefault();
  if (e.ctrlKey) { if (!el) return; const r = stage.getBoundingClientRect(); zoomAt(Math.pow(1.0018, -e.deltaY), e.clientX - r.left, e.clientY - r.top, true); return; }
  const now = performance.now();
  if (now - wLast > 250) wAcc = 0;
  wLast = now; wAcc += e.deltaY;
  if (Math.abs(wAcc) >= 50 && now - navLast >= 110) { nav(wAcc > 0 ? 1 : -1); wAcc = 0; navLast = now; }
}, { passive: false });

let drag = null;
stage.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); }); // tắt auto-scroll của chuột giữa
stage.addEventListener('pointerdown', e => {
  if (e.button === 1) { e.preventDefault(); mv.fullscreen(); return; }
  if (is3D) return;
  if (e.button !== 0 || e.target.closest('.nav,.updcard,.empty button')) return;
  closeCtx();
  if (!el) return;
  if (zRaf) { scale = ds; tx = dx; ty = dy; apply(false); } // đang zoom dở thì dừng tại chỗ để kéo
  drag = { x: e.clientX, y: e.clientY, tx, ty, moved: false };
  stage.setPointerCapture(e.pointerId); stage.classList.add('grabbing');
});
stage.addEventListener('pointermove', e => {
  if (!drag) return;
  if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 3) drag.moved = true;
  tx = drag.tx + e.clientX - drag.x; ty = drag.ty + e.clientY - drag.y; clampPan(); apply(false);
  if ((mode === 'fit' || mode === 'fill') && drag.moved) mode = 'free';
});
const endDrag = () => { drag = null; stage.classList.remove('grabbing'); };
stage.addEventListener('pointerup', endDrag); stage.addEventListener('pointercancel', endDrag);
stage.addEventListener('dblclick', e => { if (e.target.closest('.nav,.updcard,.empty,.v3dtools,.animbar')) return; if (is3D) { v3.frame(true); return; } const r = stage.getBoundingClientRect(); toggle11(e.clientX - r.left, e.clientY - r.top); });
stage.addEventListener('auxclick', e => e.preventDefault());
// Giữ chuột trái + bấm chuột phải: phóng ảnh vừa khung app
let skipCtx = false, rDown = null;
stage.addEventListener('mousedown', e => { if (e.button === 2) rDown = { x: e.clientX, y: e.clientY }; });
stage.addEventListener('mousedown', e => {
  if (e.button !== 2 || !(e.buttons & 1)) return;
  e.preventDefault(); skipCtx = true; endDrag(); closeCtx();
  if (is3D) v3.frame(true); else if (el) { setFit(true, true); flashZoom(); }
});
document.addEventListener('contextmenu', e => {
  e.preventDefault();
  if (e.target.closest('.top,.dlg')) return;
  if (skipCtx) { skipCtx = false; return; }
  // xem 3D: kéo chuột phải để dời view, thả ra không mở menu
  if (is3D && rDown && Math.hypot(e.clientX - rDown.x, e.clientY - rDown.y) > 4) { rDown = null; return; }
  rDown = null;
  openCtx(e.clientX, e.clientY);
});

$('#navL').onclick = () => nav(-1); $('#navR').onclick = () => nav(1);
$('#zIn').onclick = () => zoomAt(1.25, null, null, true);
$('#zOut').onclick = () => zoomAt(1 / 1.25, null, null, true);
$('#zVal').onclick = () => toggle11();
$('#bRotL').onclick = () => rotate(-90);
$('#bRotR').onclick = () => rotate(90);
$('#bAlpha').onclick = () => setAlpha(!S.alpha);
$('#bLoop').onclick = e => { e.currentTarget.blur(); setNoLoop(!loopLocked); };
$('#bBg').onclick = cycleBg;
$('#bSet').onclick = () => openSettings();
$('#bOpen').onclick = openDialog;

/* ---------- kéo thả ---------- */
let dragDepth = 0;
document.addEventListener('dragenter', e => { if (e.dataTransfer?.types?.includes('Files')) { dragDepth++; $('#drop').hidden = false; } });
document.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#drop').hidden = true; } });
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', e => {
  e.preventDefault(); dragDepth = 0; $('#drop').hidden = true;
  const f = e.dataTransfer.files[0]; if (!f) return;
  const p = mv.pathForFile(f); if (p) openFile(p);
});

/* ---------- toàn màn hình ---------- */
mv.onFullscreen(on => {
  document.body.classList.toggle('fs', on);
  stage.querySelector('.fshint')?.remove();
  if (on) { const h = document.createElement('div'); h.className = 'fshint'; h.textContent = 'Toàn màn hình · chuột giữa hoặc Esc để thoát'; stage.append(h); }
});
new ResizeObserver(() => { if (!el) return; if (mode === 'fit' || mode === 'fill') refit(false); else { clampPan(); apply(false); } }).observe(stage);

/* ---------- menu chuột phải ---------- */
const IC = {
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', one: '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M10 9l2-1v8"/>',
  fs: '<path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3"/>',
  rot: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/>', rotl: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/>',
  grid: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 12h16M12 4v16"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  link: '<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  win: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M12 13v4M10 15h4"/>',
  app: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M17.5 14v7M14 17.5h7"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>', open: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1M3 7v10a2 2 0 0 0 2 2h12l4-8H7l-4 8"/>',
  set: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>'
};
const ic = k => `<svg viewBox="0 0 24 24">${IC[k]}</svg>`;
let ctxEl = null;
function closeCtx() { ctxEl?.remove(); ctxEl = null; }
function openCtx(x, y) {
  closeCtx();
  if ($('.veil')) return;
  ctxEl = document.createElement('div'); ctxEl.className = 'ctx';
  const has = !!el || is3D, f = !!file;
  const it = (a, icon, label, key, on = true) => `<div class="it${on ? '' : ' dis'}" data-a="${a}">${ic(icon)}${label}${key ? `<span class="k">${key}</span>` : ''}</div>`;
  const view = is3D ? [
    it('fit', 'fit', 'Vừa khung', 'F', true),
    it('fs', 'fs', document.body.classList.contains('fs') ? 'Thoát toàn màn hình' : 'Toàn màn hình', 'Chuột giữa'),
    it('view', 'grid', `Chế độ xem: ${VIEWS[S.view3d]}`, 'W'),
    it('ov', 'grid', `${S.overlay3d ? 'Bỏ' : 'Phủ'} lưới lên model`, 'Q', S.view3d !== 'wire'),
    it('tex', 'grid', `${S.noTex3d ? 'Hiện' : 'Ẩn'} texture`, 'T', S.view3d !== 'wire'),
    it('grid3', 'grid', `${v3.grid ? 'Ẩn' : 'Hiện'} lưới sàn`, 'G'),
    ...(v3.clips.length ? [it('play', 'rot', v3.playing ? 'Dừng animation' : 'Phát animation', 'Space')] : []),
    '<hr>',
    ...convTargets().map(t => it('conv-' + t, 'copy', `Lưu sang ${t.toUpperCase()}`, '')),
    '<hr>'] : null;
  ctxEl.innerHTML = [
    it('open', 'open', 'Mở ảnh…', 'Ctrl+O'),
    '<hr>',
    ...(view || [
    mode === 'one' ? it('fit', 'fit', 'Vừa khung', 'Ctrl+0', has) : it('one', 'one', 'Kích thước thật 1:1', 'Ctrl+0', has),
    it('fill', 'fit', 'Phóng vừa khung app', 'Giữ trái + phải', has),
    it('fitwin', 'win', 'Khung app vừa ảnh', 'Ctrl+F', has && !document.body.classList.contains('fs')),
    it('fs', 'fs', document.body.classList.contains('fs') ? 'Thoát toàn màn hình' : 'Toàn màn hình', 'Chuột giữa'),
    it('rotr', 'rot', 'Xoay phải 90°', 'Ctrl+→', has),
    it('rotl', 'rotl', 'Xoay trái 90°', 'Ctrl+←', has),
    '<hr>',
    it('alpha', 'grid', `${S.alpha ? 'Tắt' : 'Bật'} nền caro (alpha)`, 'A')]),
    `<div class="sw">${BGS.map(c => `<i style="background:${c}" data-c="${c}" class="${c === S.bg ? 'on' : ''}" title="Màu nền ${c}"></i>`).join('')}</div>`,
    '<hr>',
    it('copy', 'copy', is3D ? 'Sao chép hình đang xem' : 'Sao chép ảnh', 'Ctrl+C', has),
    it('path', 'link', 'Sao chép đường dẫn', 'Ctrl+Shift+C', f),
    it('folder', 'folder', 'Mở thư mục chứa ảnh', 'Ctrl+E', f),
    it('newwin', 'win', 'Mở trong cửa sổ mới', 'Ctrl+N'),
    it('openwith', 'app', 'Mở bằng app khác…', '', f),
    '<hr>',
    it('trash', 'trash', 'Chuyển vào thùng rác', 'Del', f),
    it('settings', 'set', 'Cài đặt', '')
  ].join('');
  document.body.append(ctxEl);
  const m = ctxEl.getBoundingClientRect();
  ctxEl.style.left = Math.max(6, Math.min(x, innerWidth - m.width - 6)) + 'px';
  ctxEl.style.top = Math.max(6, Math.min(y, innerHeight - m.height - 6)) + 'px';
  ctxEl.onclick = e => {
    const c = e.target.closest('[data-c]');
    if (c) { setBg(c.dataset.c); ctxEl.querySelectorAll('.sw i').forEach(i => i.classList.toggle('on', i === c)); return; }
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    closeCtx(); run(a);
  };
}
function run(a) {
  switch (a) {
    case 'open': return openDialog();
    case 'fit': return setFit(true);
    case 'fill': return setFit(true, true);
    case 'fitwin': return fitWindow();
    case 'one': mode = 'free'; return toggle11();
    case 'fs': return mv.fullscreen();
    case 'rotr': return rotate(90);
    case 'rotl': return rotate(-90);
    case 'alpha': return setAlpha(!S.alpha);
    case 'view': return cycleView3d();
    case 'ov': return setOverlay3d(!S.overlay3d);
    case 'tex': return setNoTex3d(!S.noTex3d);
    case 'conv-glb': return convert3d('glb');
    case 'conv-fbx': return convert3d('fbx');
    case 'conv-obj': return convert3d('obj');
    case 'grid3': return $('#b3Grid').click();
    case 'play': return v3?.togglePlay();
    case 'copy': return copyImage();
    case 'path': return copyPath();
    case 'folder': return file && mv.showInFolder(file);
    case 'newwin': return mv.newWindow(file);
    case 'openwith': return file && mv.openWith(file);
    case 'trash': return trashCurrent();
    case 'settings': return openSettings();
  }
}
document.addEventListener('pointerdown', e => { if (ctxEl && !ctxEl.contains(e.target)) closeCtx(); }, true);
window.addEventListener('blur', closeCtx);

/* ---------- dialog ---------- */
function openDialogEl(html, onClick) {
  closeDialog(); closeCtx();
  const v = document.createElement('div'); v.className = 'veil';
  v.innerHTML = `<div class="dragstrip"></div><div class="dlg" role="dialog">${html}</div>`;
  document.body.append(v);
  v.addEventListener('click', e => { if (e.target === v || e.target.closest('[data-x]')) closeDialog(); else onClick?.(e, v); });
  return v;
}
function closeDialog() { document.querySelector('.veil')?.remove(); }
const closeBtn = '<button class="ibtn" data-x title="Đóng (Esc)" aria-label="Đóng"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>';
const ASSOC = [['png', 'PNG'], ['jpg', 'JPG'], ['jpeg', 'JPEG'], ['gif', 'GIF'], ['webp', 'WEBP'], ['ico', 'ICO'], ['bmp', 'BMP'], ['psd', 'PSD'], ['psb', 'PSB'], ['tga', 'TGA'], ['tif', 'TIF'], ['tiff', 'TIFF']];

function openSettings() {
  const v = openDialogEl(`
    <header>Cài đặt${closeBtn}</header>
    <section><h4>Ứng dụng mặc định</h4>
      <div class="fmts" id="fmts">${ASSOC.map(([e, n]) => `<button class="fmt" data-ext="${e}" title="Đặt Mon View làm app mặc định cho file .${e}"><b>${n}</b><span class="st">…</span></button>`).join('')}</div>
      <div class="row"><span class="grow note">Bấm vào một định dạng để đặt Mon View làm app mặc định, hoặc đặt cho tất cả cùng lúc.</span>
        <button class="btn2" id="sDefApps" title="Mở trang Default apps của Windows">Default apps</button>
        <button class="btn-main" id="sDefAll">Đặt mặc định tất cả</button></div>
    </section>
    <section><h4>Khung xem</h4>
      <div class="row"><span class="grow">Màu nền ngoài ảnh</span><div class="sw" id="sSw">${BGS.map(c => `<i style="background:${c}" class="${c === S.bg ? 'on' : ''}" data-c="${c}" title="${c}"></i>`).join('')}</div><input type="color" id="sPick" value="${S.bg}" title="Chọn màu khác"></div>
      <label class="row"><input type="checkbox" id="sAlpha" ${S.alpha ? 'checked' : ''}><span class="grow">Hiện nền caro cho ảnh có alpha</span><kbd>A</kbd></label>
      <label class="row"><input type="checkbox" id="sUp" ${S.upscale ? 'checked' : ''}><span class="grow">Tự phóng mọi ảnh vừa khung (cả ảnh nhỏ)</span><kbd>0</kbd></label>
      <label class="row"><input type="checkbox" id="sPix" ${S.pixel ? 'checked' : ''}><span class="grow">Hiện rõ từng pixel khi zoom từ 200%</span></label>
      <label class="row"><input type="checkbox" id="sLoop" ${S.noLoop ? 'checked' : ''}><span class="grow">Khoá vòng lặp khi mở app (dừng ở ảnh cuối, không quay lại ảnh đầu)<small class="hint">Nút ⇥ trên thanh trên cùng (phím L) chỉ khoá nhanh trong lần mở này</small></span></label>
    </section>
    <section><h4>Xem 3D</h4>
      <div class="row"><span class="grow">Chế độ xem mặc định</span><div class="seg" id="sView">${Object.entries(VIEWS).map(([k, n]) => `<button data-v="${k}" class="${k === S.view3d ? 'on' : ''}">${n}</button>`).join('')}</div></div>
      <label class="row"><input type="checkbox" id="sOv" ${S.overlay3d ? 'checked' : ''}><span class="grow">Phủ lưới lên model</span><kbd>Q</kbd></label>
      <div class="row"><span class="grow">Màu model <span class="note">(phần có texture luôn hiện màu texture)</span></span><div class="swo"><button class="chip3 ${S.modelColor === 'orig' ? 'on' : ''}" id="sMcOrig">Màu gốc</button><div class="sw" id="sMcSw">${MODEL_COLORS.map(c => `<i style="background:${c}" class="${c.toLowerCase() === String(S.modelColor).toLowerCase() ? 'on' : ''}" data-mc="${c}" title="${c}"></i>`).join('')}</div></div><input type="color" id="sMcPick" value="${S.modelColor === 'orig' ? '#A9AEB8' : S.modelColor}" title="Chọn màu khác"></div>
      <div class="row"><span class="grow">Màu lưới</span><div class="sw" id="sWireSw">${WIRE_COLORS.map(c => `<i style="background:${c}" class="${c.toLowerCase() === S.wireColor.toLowerCase() ? 'on' : ''}" data-wc="${c}" title="${c}"></i>`).join('')}</div><input type="color" id="sWirePick" value="${S.wireColor}" title="Chọn màu khác"></div>
      <div class="row"><span class="grow">Độ dày lưới</span><div class="wrow"><input type="range" id="sWireW" min="0.5" max="4" step="0.1" value="${S.wireWidth}"><span class="val" id="sWireWv">${(+S.wireWidth).toFixed(1)} px</span></div></div>
    </section>
    <section><h4>Phiên bản</h4>
      <div class="row"><span class="grow">Mon View v${esc(version)}</span>
        <button class="btn2" id="sNew"><svg viewBox="0 0 24 24"><path d="M12 3l1.8 4.6L18 9l-4.2 1.4L12 15l-1.8-4.6L6 9l4.2-1.4zM19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/></svg>What's new</button>
        <button class="btn2" id="sUpd"><svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 0 0-15-6.7L3 8M3 3v5h5M3 12a9 9 0 0 0 15 6.7l3-2.7M21 21v-5h-5"/></svg>Kiểm tra cập nhật</button></div>
    </section>`, (e, v) => {
    const c = e.target.closest('[data-c]');
    if (c) { setBg(c.dataset.c); v.querySelectorAll('#sSw i').forEach(i => i.classList.toggle('on', i === c)); v.querySelector('#sPick').value = c.dataset.c; return; }
    const mc = e.target.closest('[data-mc]');
    const markMc = on => { v.querySelectorAll('#sMcSw i').forEach(i => i.classList.toggle('on', i === on)); v.querySelector('#sMcOrig').classList.toggle('on', !on); };
    if (mc) { setModelColor(mc.dataset.mc); markMc(mc); v.querySelector('#sMcPick').value = mc.dataset.mc; return; }
    if (e.target.closest('#sMcOrig')) { setModelColor('orig'); markMc(null); return; }
    const wc = e.target.closest('[data-wc]');
    if (wc) { setWireStyle({ wireColor: wc.dataset.wc }); v.querySelectorAll('#sWireSw i').forEach(i => i.classList.toggle('on', i === wc)); v.querySelector('#sWirePick').value = wc.dataset.wc; return; }
    const vb = e.target.closest('#sView [data-v]');
    if (vb) { setView3d(vb.dataset.v); v.querySelectorAll('#sView button').forEach(b => b.classList.toggle('on', b === vb)); return; }
    const fmt = e.target.closest('.fmt'); if (fmt) { if (!fmt.classList.contains('ok')) setDefault([fmt.dataset.ext]); return; }
    if (e.target.closest('#sDefAll')) { setDefault(ASSOC.map(a => a[0])); return; }
    if (e.target.closest('#sDefApps')) mv.openDefaultApps();
    if (e.target.closest('#sNew')) openWhatsNew();
    if (e.target.closest('#sUpd')) mv.updateCheck();
  });
  v.querySelector('#sPick').oninput = e => { setBg(e.target.value); v.querySelectorAll('#sSw i').forEach(i => i.classList.remove('on')); };
  v.querySelector('#sAlpha').onchange = e => setAlpha(e.target.checked);
  v.querySelector('#sOv').onchange = e => setOverlay3d(e.target.checked);
  v.querySelector('#sMcPick').oninput = e => { setModelColor(e.target.value); v.querySelectorAll('#sMcSw i').forEach(i => i.classList.remove('on')); v.querySelector('#sMcOrig').classList.remove('on'); };
  v.querySelector('#sWirePick').oninput = e => { setWireStyle({ wireColor: e.target.value }); v.querySelectorAll('#sWireSw i').forEach(i => i.classList.remove('on')); };
  const ww = v.querySelector('#sWireW');
  const fillW = () => ww.style.setProperty('--fill', ((ww.value - ww.min) / (ww.max - ww.min) * 100) + '%');
  fillW();
  ww.oninput = () => { fillW(); v.querySelector('#sWireWv').textContent = (+ww.value).toFixed(1) + ' px'; setWireStyle({ wireWidth: +ww.value }); };
  v.querySelector('#sUp').onchange = e => setAutoFit(e.target.checked, true);
  v.querySelector('#sLoop').onchange = e => { S.noLoop = e.target.checked; mv.setSettings({ noLoop: S.noLoop }); setNoLoop(S.noLoop, true); };
  v.querySelector('#sPix').onchange = e => { S.pixel = e.target.checked; mv.setSettings({ pixel: S.pixel }); apply(false); };
  refreshAssoc();
}
let assocBusy = false;
async function setDefault(exts) {
  if (assocBusy) return;
  assocBusy = true;
  const box = $('#fmts'), all = $('#sDefAll');
  box?.querySelectorAll('.fmt').forEach(b => { if (exts.includes(b.dataset.ext)) { b.classList.add('busy'); b.querySelector('.st').textContent = 'Đang đặt…'; } });
  if (all) all.disabled = true;
  const r = await mv.assocSet(exts).catch(() => ({ ok: [], failed: exts }));
  assocBusy = false;
  if (all) all.disabled = false;
  box?.querySelectorAll('.fmt.busy').forEach(b => b.classList.remove('busy'));
  await refreshAssoc();
  if (!r.failed.length) toast(exts.length > 1 ? 'Đã đặt Mon View làm app mặc định cho mọi định dạng ảnh' : `Đã đặt Mon View mở file .${exts[0]}`);
  else if (exts.length === 1) { toast('Windows không cho đặt tự động, hãy chọn Mon View trong hộp thoại'); mv.assocPick(exts[0]); }
  else toast(`Chưa đặt được: ${r.failed.map(e => e.toUpperCase()).join(', ')}. Bấm vào từng định dạng để thử lại`);
}
async function refreshAssoc() {
  const box = $('#fmts'); if (!box) return;
  const st = await mv.assocStatus().catch(() => ({}));
  box.querySelectorAll('.fmt').forEach(b => {
    const ok = !!st[b.dataset.ext];
    b.classList.toggle('ok', ok);
    if (!b.classList.contains('busy')) b.querySelector('.st').textContent = ok ? '✓ Mon View' : 'Đặt';
  });
}
window.addEventListener('focus', refreshAssoc);
mv.onAssocRefresh(refreshAssoc);

async function openWhatsNew() {
  const w = await mv.whatsNew().catch(() => null); if (!w) return;
  const d = w.date ? w.date.split('-').reverse().join('/') : '';
  const grp = (t, a) => a && a.length ? `<h5>${t}</h5><ul>${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  const pend = upd.state === 'available' || upd.state === 'ready' ? `<div class="row"><span class="grow muted">Có bản mới v${esc(upd.version)}</span><button class="btn-main" id="wUpd">Cập nhật</button></div>` : '';
  openDialogEl(`<header>What's new <span class="sub">v${esc(w.version)}${d ? ' · ' + d : ''}</span>${closeBtn}</header>
    <section class="wn">${grp('Mới', w.new)}${grp('Cải thiện', w.improved)}${grp('Sửa lỗi', w.fixed)}${pend}</section>`,
  e => { if (e.target.closest('#wUpd')) { closeDialog(); upd.state === 'ready' ? mv.updateInstall() : startDownload(); } });
}

/* ---------- cập nhật ---------- */
let upd = { state: 'idle' };
const ub = $('#bUpd');
function renderUpd(s, fromEvent) {
  upd = s;
  ub.classList.remove('checking', 'latestok', 'avail');
  const card = $('#updcard');
  switch (s.state) {
    case 'checking': ub.classList.add('checking'); ub.title = 'Kiểm tra cập nhật · Đang kiểm tra…'; break;
    case 'latest':
      ub.classList.add('latestok'); ub.title = 'Kiểm tra cập nhật · Đã là bản mới nhất'; $('#latest').hidden = false;
      if (fromEvent && s.manual) toast('Bạn đang dùng bản mới nhất');
      card.hidden = true; break;
    case 'available':
      ub.classList.add('avail'); ub.title = `Có bản mới v${s.version} · bấm để cập nhật`; $('#latest').hidden = true;
      card.innerHTML = `<b>Có bản mới v${esc(s.version)}</b><span class="muted">Tải về và cài đặt chỉ mất một lát.</span><div class="row"><button class="btn2" data-u="later">Để sau</button><button class="btn-main" data-u="dl">Cập nhật</button></div>`;
      card.hidden = false; break;
    case 'downloading':
      ub.classList.add('avail'); ub.title = `Đang tải v${s.version}… ${s.percent || 0}%`;
      card.innerHTML = `<b>Đang tải v${esc(s.version || '')}</b><div class="bar"><i style="width:${s.percent || 0}%"></i></div><span class="muted">${s.percent || 0}%</span>`;
      card.hidden = false; break;
    case 'ready':
      ub.classList.add('avail'); ub.title = `Đã tải xong v${s.version} · bấm để cài`;
      card.innerHTML = `<b>Đã tải xong v${esc(s.version)}</b><span class="muted">Mon View sẽ đóng lại, cài bản mới rồi tự mở lại.</span><div class="row"><button class="btn2" data-u="later">Để sau</button><button class="btn-main" data-u="install">Cài ngay</button></div>`;
      card.hidden = false; break;
    case 'error':
      ub.title = 'Kiểm tra cập nhật · Không kết nối được';
      if (fromEvent && s.manual) toast('Không kiểm tra được cập nhật. Kiểm tra lại kết nối mạng.');
      break;
    default: ub.title = 'Kiểm tra cập nhật';
  }
}
function startDownload() { renderUpd({ state: 'downloading', version: upd.version, percent: 0 }); mv.updateDownload(); }
$('#updcard').addEventListener('click', e => {
  const a = e.target.closest('[data-u]')?.dataset.u;
  if (a === 'later') $('#updcard').hidden = true;
  if (a === 'dl') startDownload();
  if (a === 'install') mv.updateInstall();
});
ub.onclick = () => {
  if (upd.state === 'available') { $('#updcard').hidden = false; return; }
  if (upd.state === 'ready') { mv.updateInstall(); return; }
  if (upd.state === 'downloading') { $('#updcard').hidden = false; return; }
  mv.updateCheck();
};
mv.onUpdateState(s => renderUpd(s, true));

/* ---------- phím ---------- */
document.addEventListener('keydown', e => {
  const k = e.key, ctrl = e.ctrlKey || e.metaKey;
  if (k === 'Escape') {
    // Esc: đóng hộp thoại/menu, thoát toàn màn hình, nếu không còn gì thì tắt cửa sổ
    if ($('.veil')) closeDialog(); else if (ctxEl) closeCtx(); else if (document.body.classList.contains('fs')) mv.fullscreen(false);
    else mv.closeWindow();
    return;
  }
  if ($('.veil')) return;
  if (ctrl && (e.code === 'Digit0' || e.code === 'Numpad0')) { e.preventDefault(); toggle11(); return; }
  if (!ctrl && !e.altKey && (e.code === 'Digit0' || e.code === 'Numpad0')) { e.preventDefault(); if (is3D) v3.frame(true); else setAutoFit(!S.upscale); return; }
  if (ctrl && k.toLowerCase() === 'o') { e.preventDefault(); openDialog(); return; }
  if (ctrl && k.toLowerCase() === 'n') { e.preventDefault(); mv.newWindow(file); return; }
  if (ctrl && k.toLowerCase() === 'w') { e.preventDefault(); window.close(); return; }
  if (ctrl && e.shiftKey && k.toLowerCase() === 'c') { e.preventDefault(); copyPath(); return; }
  if (ctrl && k.toLowerCase() === 'c') { e.preventDefault(); copyImage(); return; }
  if (ctrl && !e.shiftKey && k.toLowerCase() === 'f') { e.preventDefault(); fitWindow(); return; }
  if (ctrl && k.toLowerCase() === 'e') { e.preventDefault(); if (file) mv.showInFolder(file); return; }
  if (k === 'F11') { e.preventDefault(); mv.fullscreen(); return; }
  if (k === '+' || k === '=' || e.code === 'NumpadAdd') { e.preventDefault(); zoomAt(1.25, null, null, true); return; }
  if (k === '-' || k === '_' || e.code === 'NumpadSubtract') { e.preventDefault(); zoomAt(1 / 1.25, null, null, true); return; }
  if (is3D && !ctrl) { // phím riêng khi xem 3D
    if (k === 'w' || k === 'W') { cycleView3d(); return; }
    if (k === 'q' || k === 'Q') { setOverlay3d(!S.overlay3d); return; }
    if (k === 't' || k === 'T') { setNoTex3d(!S.noTex3d); return; }
    if (k === 'g' || k === 'G') { $('#b3Grid').click(); return; }
    if (k === ' ') { e.preventDefault(); v3.togglePlay(); return; }
    if (k === 'f' || k === 'F') { v3.frame(true); return; }
  }
  if (ctrl && k === 'ArrowRight') { e.preventDefault(); rotate(90); return; }
  if (ctrl && k === 'ArrowLeft') { e.preventDefault(); rotate(-90); return; }
  if (ctrl) return;
  if (k === 'ArrowRight' || k === 'PageDown') { e.preventDefault(); nav(1); }
  else if (k === 'ArrowLeft' || k === 'PageUp') { e.preventDefault(); nav(-1); }
  else if (k === 'Home') navTo(0);
  else if (k === 'End') navTo(list.length - 1);
  else if (k === 'Delete') trashCurrent();
  else if (k === 'r' || k === 'R') rotate(e.shiftKey ? -90 : 90);
  else if (k === 'a' || k === 'A') setAlpha(!S.alpha);
  else if ((k === 'l' || k === 'L') && !ctrl) setNoLoop(!loopLocked);
  else if (k === 'b' || k === 'B') cycleBg();
  else if (k === 'f' || k === 'F') { if (el) setFit(true); }
});

/* ---------- khởi động ---------- */
mv.onOpenFile(p => openFile(p));
(async () => {
  const d = await mv.init();
  version = d.version;
  Object.assign(S, d.settings);
  markAutoFit(); setNoLoop(!!S.noLoop, true);
  if (S.view3d === 'litwire') { S.view3d = 'lit'; S.overlay3d = true; } // chế độ cũ (bản 1.1.x)
  if (!S.matcapIntro) { if (S.view3d === 'lit') S.view3d = 'matcap'; S.matcapIntro = true; mv.setSettings({ view3d: S.view3d, matcapIntro: true }); } // bản 1.2.3: Matcap thành mặc định
  stage.style.setProperty('--bg', S.bg); $('#bgDot').style.background = S.bg;
  $('#bAlpha').classList.toggle('on', S.alpha);
  document.body.classList.toggle('fs', d.fullscreen);
  renderUpd(await mv.updateState(), false);
  if (d.file) await openFile(d.file); else renderHeader();
})();
