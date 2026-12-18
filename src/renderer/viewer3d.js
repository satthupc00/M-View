// Mon View - trình xem model 3D (FBX, OBJ, GLB, GLTF).
// Module này chỉ được nạp khi mở file 3D đầu tiên, nên không làm chậm việc xem ảnh.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { TGALoader } from 'three/addons/loaders/TGALoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { quadFlags } from './topology.js';

export function createViewer(container, mv) {
  const canvas = document.createElement('canvas');
  canvas.className = 'v3d';
  container.append(canvas);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.6;
  const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
  scene.add(camera);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3d44, 1.4));
  const key = new THREE.DirectionalLight(0xffffff, 1.8);
  key.position.set(0.6, 1, 0.8); camera.add(key); // đèn đi theo góc nhìn

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = 0.12;
  controls.screenSpacePanning = true;
  controls.zoomToCursor = true;
  // trái: xoay · phải: kéo ngang · chuột giữa để app dùng cho toàn màn hình
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: null, RIGHT: THREE.MOUSE.PAN };

  let grid = null, root = null, mixer = null, actions = [], cur = -1, playing = false;
  let viewMode = 'matcap', overlay = false, noTex = false, modelColor = '#A9AEB8', loadGen = 0, showGrid = true, dirty = true, raf = 0, active = false, tween = null;
  let tPrev = performance.now();
  const delta = () => { const n = performance.now(), d = (n - tPrev) / 1000; tPrev = n; return Math.min(d, 0.1); };
  let lastEmit = 0;
  const listeners = new Set();
  const emit = () => listeners.forEach(f => f());
  controls.addEventListener('change', () => { dirty = true; });

  // --- tìm texture: model hay lưu đường dẫn máy khác, nên thử tên file ở cạnh model và các thư mục texture quen thuộc
  let baseDir = '';
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(url => {
    if (/^(data|blob|mview):/i.test(url)) return url;
    let raw = url; try { raw = decodeURI(url); } catch {}
    raw = raw.replace(/^file:\/\/\/?/i, '');
    const name = raw.split(/[\\/]/).pop();
    const abs = /^([a-z]:[\\/]|\\\\|\/)/i.test(raw);
    const cands = [abs ? raw : mv.join(baseDir, raw), mv.join(baseDir, name), mv.join(baseDir, 'textures', name), mv.join(baseDir, 'Textures', name),
      mv.join(baseDir, 'texture', name), mv.join(baseDir, 'tex', name), mv.join(baseDir, '..', 'textures', name), mv.join(baseDir, '..', 'Textures', name)];
    const hit = cands.find(p => mv.exists(p));
    return mv.fileUrl(hit || cands[1]);
  });
  manager.addHandler(/\.tga$/i, new TGALoader(manager));

  const draco = new DRACOLoader(); // trình quản lý riêng: file giải nén nằm trong app, không đi qua bộ tìm texture
  draco.setDecoderPath(new URL('./vendor/three/examples/jsm/libs/draco/gltf/', location.href).href);

  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); dirty = true;
  }
  new ResizeObserver(resize).observe(container);

  function loop() {
    raf = requestAnimationFrame(loop);
    const dt = delta();
    if (tween) {
      const t = Math.min(1, (performance.now() - tween.t0) / tween.dur), e = 1 - Math.pow(1 - t, 3);
      camera.position.lerpVectors(tween.p0, tween.p1, e); controls.target.lerpVectors(tween.c0, tween.c1, e);
      if (t >= 1) tween = null;
      dirty = true;
    }
    if (controls.update()) dirty = true;
    if (mixer && playing) { mixer.update(dt); dirty = true; const now = performance.now(); if (now - lastEmit > 100) { lastEmit = now; emit(); } }
    if (dirty) { renderer.render(scene, camera); dirty = false; }
  }

  function disposeModel() {
    if (!root) return;
    scene.remove(root);
    overlays.forEach(ov => ov.geometry.dispose()); overlays.clear();
    dispMats.forEach(e => { for (const k in e) e[k].dispose(); }); dispMats.clear();
    root.traverse(o => {
      if (o.userData.isWire) return;
      o.geometry?.dispose();
      for (const m of [].concat(o.userData.orig || o.material || [])) { for (const k in m) if (m[k]?.isTexture) m[k].dispose(); m.dispose(); }
    });
    root = null; mixer = null; actions = []; cur = -1; playing = false;
  }

  function bounds() {
    const box = new THREE.Box3().setFromObject(root);
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
    return box;
  }

  function frame(anim = true) {
    if (!root) return;
    const box = bounds(), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
    const r = Math.max(size.length() / 2, 1e-3);
    const fov = THREE.MathUtils.degToRad(camera.fov), fit = Math.min(fov, 2 * Math.atan(Math.tan(fov / 2) * camera.aspect));
    const dist = r / Math.sin(fit / 2) * 1.05;
    const dir = camera.position.clone().sub(controls.target).normalize();
    if (!isFinite(dir.x) || dir.lengthSq() < 0.5) dir.set(0.55, 0.35, 1).normalize();
    camera.near = dist / 200; camera.far = dist * 200; camera.updateProjectionMatrix();
    controls.maxDistance = dist * 50; controls.minDistance = dist / 500;
    const p1 = c.clone().add(dir.multiplyScalar(dist));
    if (anim) tween = { t0: performance.now(), dur: 320, p0: camera.position.clone(), p1, c0: controls.target.clone(), c1: c };
    else { camera.position.copy(p1); controls.target.copy(c); }
    dirty = true;
  }

  function setGridFor(box) {
    if (grid) { scene.remove(grid); grid.geometry.dispose(); grid.material.dispose(); }
    const size = box.getSize(new THREE.Vector3());
    const span = Math.pow(10, Math.ceil(Math.log10(Math.max(size.x, size.z, 1e-3) * 1.5)));
    grid = new THREE.GridHelper(span * 2, 20, 0x5a5f69, 0x3a3d44);
    grid.position.set(box.getCenter(new THREE.Vector3()).x, box.min.y, box.getCenter(new THREE.Vector3()).z);
    grid.visible = showGrid;
    scene.add(grid);
  }

  const nextPaint = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  // onProgress({ phase: 'read'|'parse'|'tex', frac, loaded, total })
  async function load(path, { size = 0, onProgress } = {}) {
    const gen = ++loadGen;
    const P = (phase, frac = null, extra = {}) => { if (gen === loadGen) onProgress?.({ phase, frac, ...extra }); };
    const alive = () => { if (gen !== loadGen) throw new Error('CANCELLED'); };
    disposeModel();
    baseDir = mv.dirOf(path);
    const ext = path.split('.').pop().toLowerCase();
    // 1. đọc file theo từng phần để báo % đã tải
    const res = await fetch(mv.fileUrl(path));
    if (!res.ok) throw new Error('ENOENT');
    const total = size || +res.headers.get('content-length') || 0;
    const reader = res.body.getReader(), parts = []; let got = 0;
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      parts.push(value); got += value.length; P('read', total ? got / total : null, { loaded: got, total });
      alive();
    }
    const buf = new Uint8Array(got); { let o = 0; for (const c of parts) { buf.set(c, o); o += c.length; } }
    parts.length = 0;
    // 2. phân tích model (chặn luồng vẽ một lúc: vẽ thanh tiến trình trước)
    let texWait = null, texTotal = 0;
    manager.onStart = () => { texWait ||= new Promise(r => { manager.onLoad = r; }); };
    manager.onProgress = (_u, loaded, tot) => { texTotal = tot; P('tex', tot ? loaded / tot : null, { loaded, total: tot }); };
    P('parse'); await nextPaint(); alive();
    let obj, clips = [];
    if (ext === 'fbx') {
      obj = new FBXLoader(manager).parse(buf.buffer, '');
      clips = obj.animations || [];
    } else if (ext === 'obj') {
      const text = new TextDecoder().decode(buf);
      const loader = new OBJLoader(manager);
      const lib = (text.match(/^mtllib\s+(.+)$/m) || [])[1]?.trim();
      const mtlPath = [lib && mv.join(baseDir, lib), path.replace(/\.obj$/i, '.mtl')].find(p => p && mv.exists(p));
      if (mtlPath) {
        const mats = new MTLLoader(manager).parse(mv.readText(mtlPath), '');
        mats.preload(); loader.setMaterials(mats);
      }
      obj = loader.parse(text);
    } else {
      const loader = new GLTFLoader(manager).setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
      const data = ext === 'glb' ? buf.buffer : new TextDecoder().decode(buf);
      const gltf = await new Promise((ok, fail) => loader.parse(data, '', ok, fail));
      obj = gltf.scene; clips = gltf.animations || [];
    }
    // 3. chờ texture (tối đa 30 giây)
    if (texWait) { P('tex', 0, { loaded: 0, total: texTotal }); await Promise.race([texWait, new Promise(r => setTimeout(r, 30000))]); }
    manager.onStart = manager.onProgress = manager.onLoad = undefined;
    if (gen !== loadGen) { obj.traverse(o => { o.geometry?.dispose(); [].concat(o.material || []).forEach(m => m.dispose()); }); throw new Error('CANCELLED'); }
    root = obj;
    scene.add(root);
    root.traverse(o => { if (o.isMesh) o.frustumCulled = false; });
    applyView();
    if (clips.length) {
      mixer = new THREE.AnimationMixer(root);
      actions = clips.map(c => mixer.clipAction(c));
      play(0);
    }
    const box = bounds();
    setGridFor(box);
    frame(false);
    dirty = true; emit();
    return stats(clips);
  }

  function stats(clips) {
    let tris = 0, verts = 0, meshes = 0, bones = 0;
    root.traverse(o => {
      if (o.isBone) bones++;
      if (!o.isMesh || !o.geometry || o.userData.isWire) return;
      meshes++;
      const g = o.geometry, pos = g.attributes.position;
      verts += pos ? pos.count : 0;
      tris += g.index ? g.index.count / 3 : (pos ? pos.count / 3 : 0);
    });
    return { tris: Math.round(tris), verts, meshes, bones, clips: (clips || []).length };
  }

  // ---- Chế độ xem: 'lit' | 'litwire' | 'wire'
  // Lưới vẽ bằng shader (toạ độ barycentric) để chỉnh được độ dày và chạy theo skinning/morph,
  // vì wireframe gốc của WebGL luôn chỉ dày 1px.
  const wireUni = { uColor: { value: new THREE.Color('#000000') }, uWidth: { value: 1 } };
  const wireMat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  wireMat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, wireUni);
    sh.vertexShader = 'attribute vec3 bary;\nvarying vec3 vBary;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvBary = bary;');
    sh.fragmentShader = 'varying vec3 vBary;\nuniform vec3 uColor;\nuniform float uWidth;\n' + sh.fragmentShader.replace('#include <dithering_fragment>',
      `#include <dithering_fragment>
      vec3 fw = fwidth(vBary);
      vec3 e3 = smoothstep(fw * (uWidth - 0.5), fw * (uWidth + 0.5), vBary);
      float edge = 1.0 - min(min(e3.x, e3.y), e3.z);
      if (edge < 0.02) discard;
      gl_FragColor = vec4(uColor, edge);`);
  };
  const overlays = new Map(); // mesh -> lớp lưới
  // Cờ cạnh gốc cho mỗi tam giác (bit0 = v0-v1, bit1 = v1-v2, bit2 = v2-v0; 1 = cạnh thật của mặt gốc).
  // FBX/OBJ: loader đã ghi lại từ mặt tứ giác/đa giác gốc. GLB/GLTF chỉ lưu tam giác: ghép lại thành tứ giác
  // giống "Tris to Quads" (cặp tam giác gần phẳng, dùng chung cạnh dài nhất của cả hai).
  function baryGeometry(g) {
    const tri = (g.index ? g.index.count : g.attributes.position.count) / 3 | 0;
    let flags = g.userData.edgeFlags;
    if (!flags || flags.length !== tri) flags = quadFlags(g);
    const ng = g.index ? g.toNonIndexed() : g.clone();
    const n = ng.attributes.position.count, b = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const t = i / 3 | 0, k = i % 3, f = flags[t];
      b[i * 3 + k] = 1;
      // ẩn cạnh = giữ thành phần đối diện luôn bằng 1 trên cả tam giác
      if (!(f & 2)) b[i * 3] = 1;      // cạnh v1-v2, đối diện v0
      if (!(f & 4)) b[i * 3 + 1] = 1;  // cạnh v2-v0, đối diện v1
      if (!(f & 1)) b[i * 3 + 2] = 1;  // cạnh v0-v1, đối diện v2
    }
    ng.setAttribute('bary', new THREE.BufferAttribute(b, 3));
    return ng;
  }
  function overlayFor(mesh) {
    let ov = overlays.get(mesh);
    if (ov) return ov;
    const g = baryGeometry(mesh.geometry);
    if (mesh.isSkinnedMesh) { ov = new THREE.SkinnedMesh(g, wireMat); ov.bindMode = mesh.bindMode; ov.bind(mesh.skeleton, mesh.bindMatrix); }
    else ov = new THREE.Mesh(g, wireMat);
    if (mesh.morphTargetInfluences) { ov.morphTargetInfluences = mesh.morphTargetInfluences; ov.morphTargetDictionary = mesh.morphTargetDictionary; }
    ov.frustumCulled = false; ov.renderOrder = 1; ov.userData.isWire = true;
    mesh.add(ov); overlays.set(mesh, ov);
    return ov;
  }
  // Vật liệu hiển thị: bản sao của vật liệu gốc (Lit) hoặc MeshBasicMaterial (Unlit).
  // Có texture: chỉ hiện màu texture. Không texture: màu model chọn trong Cài đặt (hoặc màu gốc).
  const dispMats = new Map(); // vật liệu gốc -> { lit, unlit }
  const WHITE = new THREE.Color(1, 1, 1);
  function tint(d) {
    const src = d.userData.src;
    if (d.map) d.color?.copy(WHITE);
    else if (modelColor === 'orig') d.color?.copy(src.color || WHITE);
    else if (d.isMeshMatcapMaterial && modelColor.toUpperCase() === '#A9AEB8') d.color?.set('#F0F0F0'); // màu mặc định: matcap đất sét sáng như Meshy
    else d.color?.set(modelColor);
  }
  // Ảnh matcap đất sét (kiểu ZBrush / Meshy): vẽ một lần lúc chạy, không cần file ngoài.
  // Đèn chính chếch trên-trái-trước, mép tối dần để nổi chi tiết điêu khắc.
  let matcapTex = null;
  function clayMatcap() {
    if (matcapTex) return matcapTex;
    const N = 256, c = document.createElement('canvas'); c.width = c.height = N;
    const g = c.getContext('2d'), img = g.createImageData(N, N);
    const L = new THREE.Vector3(-0.35, 0.55, 0.76).normalize(), H = L.clone().add(new THREE.Vector3(0, 0, 1)).normalize();
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const nx = (x + 0.5) / N * 2 - 1, ny = 1 - (y + 0.5) / N * 2, r2 = nx * nx + ny * ny;
      const nz = Math.sqrt(Math.max(0, 1 - Math.min(r2, 1)));
      const dif = Math.max(0, nx * L.x + ny * L.y + nz * L.z);
      const spec = Math.pow(Math.max(0, nx * H.x + ny * H.y + nz * H.z), 28) * 0.18;
      const rim = Math.pow(nz, 0.55);                  // mép tối
      const fill = 0.12 * Math.max(0, -ny * 0.5 + 0.5); // ánh hắt nhẹ từ dưới
      const v = Math.min(1, (0.16 + 0.84 * dif) * (0.35 + 0.65 * rim) + fill * rim + spec);
      const k = (y * N + x) * 4, b = Math.round(255 * Math.pow(v, 0.9));
      img.data[k] = b; img.data[k + 1] = b; img.data[k + 2] = b; img.data[k + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    matcapTex = new THREE.CanvasTexture(c); matcapTex.colorSpace = THREE.SRGBColorSpace;
    return matcapTex;
  }
  function display(m, kind) {
    let e = dispMats.get(m); if (!e) { e = {}; dispMats.set(m, e); }
    if (!e[kind]) {
      const hideTex = kind.endsWith('-nt'); // chế độ "− Texture": bỏ texture màu, giữ normal map
      const base = kind.replace('-nt', '');
      const common = { map: hideTex ? null : m.map || null, alphaMap: m.alphaMap || null, vertexColors: m.vertexColors, transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest, side: m.side };
      const d = base === 'lit' ? m.clone()
        : base === 'matcap' ? new THREE.MeshMatcapMaterial({ ...common, matcap: clayMatcap(), normalMap: m.normalMap || null, normalScale: m.normalScale?.clone() })
        : new THREE.MeshBasicMaterial(common);
      if (hideTex && base === 'lit') { d.map = null; d.emissiveMap = null; }
      d.userData.src = m; tint(d); e[kind] = d;
    }
    return e[kind];
  }
  function applyView() {
    if (!root) return;
    const meshes = [];
    root.traverse(o => { if (o.isMesh && !o.userData.isWire && !o.isInstancedMesh) meshes.push(o); });
    const kind = (viewMode === 'unlit' ? 'unlit' : viewMode === 'matcap' ? 'matcap' : 'lit') + (noTex ? '-nt' : ''), showWire = viewMode === 'wire' || overlay;
    for (const m of meshes) {
      if (!m.userData.orig) m.userData.orig = m.material;
      const src = m.userData.orig;
      m.material = Array.isArray(src) ? src.map(x => display(x, kind)) : display(src, kind);
      if (showWire) overlayFor(m).visible = true; else if (overlays.has(m)) overlays.get(m).visible = false;
      // chỉ lưới: ẩn bề mặt nhưng vẫn giữ lớp lưới con
      for (const mat of [].concat(m.material)) {
        mat.colorWrite = viewMode !== 'wire'; mat.depthWrite = viewMode !== 'wire';
        mat.polygonOffset = showWire; mat.polygonOffsetFactor = 1; mat.polygonOffsetUnits = 1; mat.needsUpdate = true;
      }
    }
    dirty = true;
  }
  function setView(mode) { viewMode = mode; applyView(); }
  function setOverlay(v) { overlay = v; applyView(); }
  function setNoTex(v) { noTex = v; applyView(); }
  function setModelColor(c) { modelColor = c; dispMats.forEach(e => { for (const k in e) tint(e[k]); }); dirty = true; }
  function setWireStyle({ color, width }) {
    if (color) wireUni.uColor.value.set(color);
    if (width) wireUni.uWidth.value = width * renderer.getPixelRatio() * 0.5; // mỗi cạnh do 2 tam giác chia đôi bề dày
    dirty = true;
  }
  function setGrid(v) { showGrid = v; if (grid) grid.visible = v; dirty = true; }
  function setBg(c) { scene.background = new THREE.Color(c); dirty = true; }

  function play(i) {
    if (!actions.length) return;
    if (cur >= 0 && actions[cur]) actions[cur].stop();
    cur = i; actions[cur].reset().play(); playing = true; delta(); emit();
  }
  function togglePlay() { if (!actions.length) return; playing = !playing; delta(); emit(); }
  function seek(t) { if (!mixer || cur < 0) return; mixer.setTime(t); dirty = true; emit(); }

  function zoom(f) {
    const off = camera.position.clone().sub(controls.target).divideScalar(f);
    tween = { t0: performance.now(), dur: 220, p0: camera.position.clone(), p1: controls.target.clone().add(off), c0: controls.target.clone(), c1: controls.target.clone() };
  }

  // Chuẩn bị xuất file: dừng animation (về tư thế gốc), ẩn lớp lưới, trả lại vật liệu bình thường
  function forExport() {
    const wasPlaying = playing, at = cur;
    playing = false; mixer?.stopAllAction();
    const vis = []; overlays.forEach(ov => { vis.push([ov, ov.visible]); ov.visible = false; });
    root.traverse(o => { if (o.isMesh && !o.userData.isWire && o.userData.orig) o.material = o.userData.orig; });
    root.updateMatrixWorld(true);
    return {
      root, clips: actions.map(a => a.getClip()),
      restore() {
        vis.forEach(([o, v]) => { o.visible = v; });
        applyView();
        if (actions.length) { play(at < 0 ? 0 : at); playing = wasPlaying; }
        dirty = true; emit();
      }
    };
  }

  function snapshot() { renderer.render(scene, camera); return canvas.toDataURL('image/png'); }

  return {
    load, frame, zoom, forExport, setView, setOverlay, setNoTex, setModelColor, setWireStyle, setGrid, setBg, play, togglePlay, seek, snapshot,
    get view() { return viewMode; }, get overlay() { return overlay; }, get grid() { return showGrid; },
    get clips() { return actions.map(a => ({ name: a.getClip().name || 'Animation', duration: a.getClip().duration })); },
    get current() { return cur; }, get playing() { return playing; },
    get time() { return cur >= 0 ? actions[cur].time : 0; },
    onChange: f => listeners.add(f),
    show() { canvas.hidden = false; active = true; resize(); if (!raf) { delta(); loop(); } },
    stop() { cancelAnimationFrame(raf); raf = 0; },
    hide() { loadGen++; canvas.hidden = true; active = false; cancelAnimationFrame(raf); raf = 0; disposeModel(); },
    get active() { return active; }
  };
}
