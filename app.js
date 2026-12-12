import { PRESETS, createVHS } from './vhs.js';

const $ = (s) => document.querySelector(s);
const cv = $('#cv'), cam = $('#cam'), vf = $('#vf'), msg = $('#msg');
const NAMES = ['true vhs', 'contrast', '1998', 'lo-fi', 'damaged', 'muted', 'rgb', 'aged', 'glitchy'];
const ASPECTS = { '4:3': 4 / 3, '1:1': 1, '16:9': 16 / 9 };

/* ---------- settings ---------- */
const DEF = { aspect: '4:3', timer: 0, playSP: false, demo: false, cinematic: false, dateStyle: 'Alternative', showDate: true,
  showTime: true, useCustom: false, customDate: new Date().toISOString().slice(0, 10), right: false,
  portrait: true, shakeNoise: true };
const S = { ...DEF, ...JSON.parse(localStorage.getItem('truevhs.settings') || '{}') };
const save = () => localStorage.setItem('truevhs.settings', JSON.stringify(S));

/* ---------- state ---------- */
const st = { mode: 'video', zoom: 1, facing: 'environment', preset: localStorage.getItem('truevhs.preset') || 'true vhs',
  rot: 0, shake: 0, frame: 0, rec: null, countEnd: 0, stream: null, audio: [], live: false };
if (!PRESETS[st.preset] && st.preset !== 'true vhs') st.preset = 'true vhs';

const vhs = createVHS(cv);
console.assert(JSON.stringify(vhs.size(4 / 3, 'true vhs')) === '{"N":640,"L":240}', 'tape size 4:3');
console.assert(vhs.size(3 / 4, 'true vhs').L === 320, 'tape size portrait');

/* ---------- geometry ---------- */
const landscapeScreen = () => innerWidth > innerHeight;
function worldAspect() {
  if (landscapeScreen()) return Math.min(2.2, Math.max(4 / 3, innerWidth / innerHeight));
  const base = ASPECTS[S.aspect];
  const upright = st.rot % 2 === 0 && !landscapeScreen();
  return S.portrait && upright ? 1 / base : base;
}
function layout() {
  const land = landscapeScreen();
  if (land) st.rot = 0; // browser already rotated the page
  document.documentElement.classList.toggle('land', land);
  const A = worldAspect();
  const W = A >= 1 ? Math.round(720 * A) : 720, H = A >= 1 ? 720 : Math.round(720 / A);
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; osd.width = W; osd.height = H; osdKey = ''; }
  const disp = st.rot % 2 ? 1 / A : A;
  const app = $('#app');
  const availW = app.clientWidth;
  const availH = innerHeight - $('#top').offsetHeight - $('#presets').offsetHeight - $('#bottom').offsetHeight - 10;
  let w = availW, h = w / disp;
  if (land) { w = innerWidth; h = w / disp; if (h < innerHeight) { h = innerHeight; w = h * disp; } } // cover
  else if (h > availH) { h = availH; w = h * disp; }
  vf.style.height = land ? '' : h + 'px';
  const [cw, ch] = st.rot % 2 ? [h, w] : [w, h];
  cv.style.width = cw + 'px'; cv.style.height = ch + 'px';
  document.documentElement.style.setProperty('--rot', ['0deg', '90deg', '180deg', '-90deg'][st.rot]);
  return A;
}

/* ---------- camera ---------- */
const test = new URLSearchParams(location.search).get('test');
async function openCamera() {
  if (test) {
    Object.assign(cam, { src: test, loop: true, muted: true, crossOrigin: 'anonymous' });
    await cam.play().catch(() => {});
    return;
  }
  st.stream?.getTracks().forEach((t) => t.stop());
  const v = { facingMode: { ideal: st.facing }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30, max: 30 } };
  let s;
  try { s = await navigator.mediaDevices.getUserMedia({ video: v, audio: true }); }
  catch {
    try { s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: st.facing } }); }
    catch (e) { msg.hidden = false; msg.textContent = 'CAMERA UNAVAILABLE\n' + (e.name || e); return; }
  }
  msg.hidden = true;
  st.stream = s;
  st.audio = s.getAudioTracks();
  cam.srcObject = s;
  await cam.play().catch(() => {});
}

/* ---------- motion: world orientation + shake ---------- */
let motionAsked = false;
function askMotion() {
  if (motionAsked) return; motionAsked = true;
  const D = window.DeviceMotionEvent;
  if (D?.requestPermission) D.requestPermission().catch(() => {});
}
addEventListener('pointerdown', askMotion, { once: true });
addEventListener('devicemotion', (e) => {
  const g = e.accelerationIncludingGravity;
  if (g && g.x != null && !st.rec && !landscapeScreen()) {
    const ax = Math.abs(g.x), ay = Math.abs(g.y);
    // shortcut: gravity sign guessed for iOS (x<0 = top of phone to the left); verify on device
    if (ax > ay + 2.5) st.rot = g.x < 0 ? 1 : 3;
    else if (ay > ax + 2.5) st.rot = 0;
  }
  const a = e.acceleration;
  const m = a && a.x != null ? Math.hypot(a.x, a.y, a.z) : 0;
  const t = S.shakeNoise ? Math.min(1, m / 6) : 0;
  st.shake += (t - st.shake) * (t > st.shake ? 0.25 : 0.04);
});

/* ---------- OSD (world space, composited before the tape pass) ---------- */
const osd = document.createElement('canvas');
const oc = osd.getContext('2d');
let osdKey = '';
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
function osdLines(now) {
  let d = new Date(now);
  if (S.useCustom && S.customDate) {
    const [y, mo, da] = S.customDate.split('-').map(Number);
    d = new Date(y, mo - 1, da, d.getHours(), d.getMinutes());
  }
  const h = d.getHours();
  const time = `${h < 12 ? 'AM' : 'PM'} ${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`;
  const date = `${MON[d.getMonth()]}.${d.getDate()} ${d.getFullYear()}`;
  return [S.showTime && time, S.showDate && date].filter(Boolean);
}
function drawOSD(now) {
  const lines = osdLines(now);
  const count = st.countEnd > now ? ((st.countEnd - now) / 1000).toFixed(1) : '';
  const key = [osd.width, osd.height, lines, count, S.demo, S.playSP, S.dateStyle, S.right].join('|');
  if (key === osdKey) return;
  osdKey = key;
  const W = osd.width, H = osd.height, u = Math.min(W, H);
  const fs = Math.round(u * 0.08), m = u * 0.07;
  oc.clearRect(0, 0, W, H);
  oc.font = `bold ${fs}px ${getComputedStyle(document.body).fontFamily}`;
  oc.lineJoin = 'miter'; oc.lineWidth = fs * 0.11; oc.strokeStyle = '#000'; oc.fillStyle = '#fff';
  oc.textBaseline = 'top';
  const text = (s, x, y, align, sy = 1) => {
    oc.save(); oc.textAlign = align; oc.translate(x, y); oc.scale(0.78, sy); // condensed like a camcorder OSD font
    oc.strokeText(s, 0, 0); oc.fillText(s, 0, 0); oc.restore();
  };
  if (S.demo) text('DEMO VER.', W - m, m, 'right');
  if (count) text(count, W - m, m + (S.demo ? fs * 1.3 : 0), 'right');
  if (S.playSP) { text('PLAY ▶', m, m, 'left'); text('SP', m, m + fs * 1.3, 'left'); }
  const sy = S.dateStyle === 'Tall' ? 1.6 : 1, lh = fs * 1.25 * sy;
  lines.forEach((s, i) => text(s, S.right ? W - m : m, H - m - lh * (lines.length - i), S.right ? 'right' : 'left', sy));
  vhs.uploadOSD(osd);
}

/* ---------- cinematic subject finder (ported from film-archive: edges x centre bias + skin tone) ---------- */
const sc = document.createElement('canvas'); sc.width = 96; sc.height = 54;
const sx = sc.getContext('2d', { willReadFrequently: true });
const foc = { x: 0.5, y: 0.5, r: 0.2, tx: 0.5, ty: 0.5, tr: 0.2 };
function findSubject(A) {
  const vw = cam.videoWidth, vh = cam.videoHeight;
  if (!vw || cam.readyState < 2) return;
  const ch = Math.max(8, Math.round(96 * vh / vw)); sc.height = ch;
  sx.drawImage(cam, 0, 0, 96, ch);
  const px = sx.getImageData(0, 0, 96, ch).data;
  const disp = st.rot % 2 ? 1 / A : A, ac = vw / vh;
  const crop = ac > disp ? [disp / ac, 1] : [1, ac / disp];
  const GW = 48, GH = Math.max(8, Math.round(GW / A)), lum = new Float32Array(GW * GH), skin = new Float32Array(GW * GH);
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) { // world cell -> camera pixel, same maths as the shader
    const cx = (i + 0.5) / GW - 0.5, cy = 0.5 - (j + 0.5) / GH; // world, y up
    const [u, v] = [[cx, cy], [cy, -cx], [-cx, -cy], [-cy, cx]][st.rot];
    let qx = 0.5 + u * crop[0] / st.zoom, qy = 0.5 + v * crop[1] / st.zoom;
    if (st.facing === 'user' && !test) qx = 1 - qx;
    const p = (Math.min(ch - 1, Math.max(0, Math.floor((1 - qy) * ch))) * 96 + Math.min(95, Math.max(0, Math.floor(qx * 96)))) * 4;
    const r = px[p], g = px[p + 1], b = px[p + 2], k = j * GW + i;
    const Y = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    lum[k] = Y;
    const cb = 128 - 0.1687 * r - 0.3313 * g + 0.5 * b, cr = 128 + 0.5 * r - 0.4187 * g - 0.0813 * b;
    skin[k] = Y > 0.15 && cb > 77 && cb < 127 && cr > 133 && cr < 173 ? 1 : 0;
  }
  const sco = new Float32Array(GW * GH);
  for (let j = 1; j < GH - 1; j++) for (let i = 1; i < GW - 1; i++) {
    const k = j * GW + i, nx = (i + 0.5) / GW - 0.5, ny = (j + 0.5) / GH - 0.5;
    const centre = 1 - Math.min(1, Math.hypot(nx, ny * 0.8) * 1.6);
    sco[k] = (Math.abs(lum[k + 1] - lum[k - 1]) + Math.abs(lum[k + GW] - lum[k - GW])) * (0.25 + centre * centre)
      + skin[k] * 0.35 * (0.3 + centre);
  }
  const sorted = [...sco].sort((a, b) => b - a), cut = sorted[Math.floor(sorted.length * 0.03)];
  let sw = 0, mx = 0, my = 0;
  for (let k = 0; k < sco.length; k++) if (sco[k] >= cut && sco[k] > 0) { sw += sco[k]; mx += sco[k] * ((k % GW) + 0.5); my += sco[k] * (Math.floor(k / GW) + 0.5); }
  if (!sw) return;
  mx /= sw; my /= sw;
  let vx = 0, vy = 0;
  for (let k = 0; k < sco.length; k++) if (sco[k] >= cut && sco[k] > 0) { vx += sco[k] * (((k % GW) + 0.5) - mx) ** 2; vy += sco[k] * (Math.floor(k / GW) + 0.5 - my) ** 2; }
  foc.tx = mx / GW; foc.ty = 1 - my / GH;
  foc.tr = Math.min(0.4, Math.max(0.14, Math.sqrt((vx + vy) / sw) * 1.6 / GH));
}
function subject(A) {
  if (st.frame % 6 === 0) findSubject(A);
  const e = 0.08; // ease, so the focus glides instead of hopping
  foc.x += (foc.tx - foc.x) * e; foc.y += (foc.ty - foc.y) * e; foc.r += (foc.tr - foc.r) * e;
  return [foc.x, foc.y, foc.r];
}

/* ---------- render loop, 30 fps ---------- */
let last = 0;
function loop(now) {
  requestAnimationFrame(loop);
  if (now - last < 1000 / 30 - 3) return;
  last = now;
  const A = layout();
  drawOSD(Date.now());
  st.frame++;
  vhs.render({ video: cam, live: cam.readyState >= 2, aspect: A, rot: st.rot, mirror: st.facing === 'user' && !test,
    zoom: st.zoom, preset: st.preset, frame: st.frame, shake: st.shake, cine: S.cinematic, focus: S.cinematic ? subject(A) : null });
}

/* ---------- capture ---------- */
const MIMES = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
function startRec() {
  const vs = cv.captureStream(30);
  const stream = new MediaStream([...vs.getVideoTracks(), ...st.audio.filter((t) => t.readyState === 'live')]);
  const mimeType = MIMES.find((m) => MediaRecorder.isTypeSupported(m)) || '';
  const bps = Math.min(160e6, Math.max(20e6, cv.width * cv.height * 30 * 0.32));
  const r = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: bps });
  const chunks = [], t0 = Date.now();
  r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  r.onstop = async () => {
    vs.getTracks().forEach((t) => t.stop());
    const blob = new Blob(chunks, { type: r.mimeType || mimeType || 'video/webm' });
    await addClip('video', blob, (Date.now() - t0) / 1000);
  };
  r.start(1000);
  st.rec = r;
  $('#shutter').classList.add('rec');
}
function stopRec() {
  st.rec?.stop(); st.rec = null;
  $('#shutter').classList.remove('rec');
}
function snap() { cv.toBlob((b) => b && addClip('photo', b, 0), 'image/jpeg', 0.92); }

let countTimer = 0;
$('#shutter').onclick = () => {
  if (st.rec) return stopRec();
  if (countTimer) { clearTimeout(countTimer); countTimer = 0; st.countEnd = 0; return; } // tap again cancels
  const go = () => { countTimer = 0; st.countEnd = 0; st.mode === 'video' ? startRec() : snap(); };
  if (!S.timer) return go();
  st.countEnd = Date.now() + S.timer * 1000;
  countTimer = setTimeout(go, S.timer * 1000);
};

/* ---------- gallery (IndexedDB) ---------- */
const dbp = new Promise((res, rej) => {
  const q = indexedDB.open('truevhs', 1);
  q.onupgradeneeded = () => q.result.createObjectStore('clips', { keyPath: 'id' });
  q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
});
const tx = async (mode, fn) => {
  const db = await dbp;
  return new Promise((res, rej) => {
    const t = db.transaction('clips', mode); const r = fn(t.objectStore('clips'));
    t.oncomplete = () => res(r?.result); t.onerror = () => rej(t.error);
  });
};
async function addClip(type, blob, dur) {
  const c = document.createElement('canvas'), k = 240 / Math.max(cv.width, cv.height);
  c.width = cv.width * k; c.height = cv.height * k;
  c.getContext('2d').drawImage(cv, 0, 0, c.width, c.height);
  try { await tx('readwrite', (s) => s.put({ id: Date.now(), type, blob, thumb: c.toDataURL('image/jpeg', 0.7), dur, ts: Date.now() })); }
  catch (e) { alert('Could not save: ' + e.message); }
}
const fmt = (d) => `${Math.floor(d / 60)}:${String(Math.round(d % 60)).padStart(2, '0')}`;
async function openGallery(tab = 'v') {
  $('#sheet').hidden = false;
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
  const grid = $('#grid');
  grid.textContent = '';
  const clips = tab === 'v' ? ((await tx('readonly', (s) => s.getAll())) || []).reverse() : [];
  if (!clips.length) { grid.innerHTML = `<div class="empty">${tab === 'v' ? 'NO RECORDINGS YET' : 'NO COLLECTIONS'}</div>`; return; }
  for (const c of clips) {
    const b = document.createElement('button');
    b.className = 'cell'; b.style.backgroundImage = `url(${c.thumb})`;
    b.setAttribute('aria-label', c.type === 'video' ? 'Video ' + fmt(c.dur) : 'Photo');
    if (c.type === 'video') b.innerHTML = `<span>${fmt(c.dur)}</span>`;
    b.onclick = () => openViewer(c);
    grid.append(b);
  }
}
let vUrl = '';
function openViewer(c) {
  vUrl = URL.createObjectURL(c.blob);
  const el = document.createElement(c.type === 'video' ? 'video' : 'img');
  el.src = vUrl;
  if (c.type === 'video') Object.assign(el, { controls: true, playsInline: true, autoplay: true, loop: true });
  $('#vMedia').replaceChildren(el);
  $('#viewer').hidden = false;
  const mime = c.blob.type.split(';')[0] || (c.type === 'video' ? 'video/mp4' : 'image/jpeg'); // codecs suffix makes canShare() say no
  const ext = mime.includes('mp4') ? 'mp4' : mime.includes('webm') ? 'webm' : 'jpg';
  const name = `VHS_${new Date(c.ts).toISOString().replace(/[:.]/g, '-').slice(0, 19)}.${ext}`;
  const file = new File([c.blob], name, { type: mime });
  // iOS has no direct camera-roll API for web apps: the share sheet's "Save Video / Save Image" is the way, so open it at once.
  $('#vShare').onclick = async () => {
    try {
      if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file] });
    } catch (e) { if (e.name === 'AbortError') return; }
    Object.assign(document.createElement('a'), { href: vUrl, download: name }).click();
  };
  const del = $('#vDel'); let armed = 0;
  del.textContent = 'delete';
  del.onclick = async () => {
    if (!armed) { armed = 1; del.textContent = 'tap again to delete'; setTimeout(() => { armed = 0; del.textContent = 'delete'; }, 3000); return; }
    await tx('readwrite', (s) => s.delete(c.id));
    closeViewer(); openGallery();
  };
}
function closeViewer() { $('#viewer').hidden = true; $('#vMedia').textContent = ''; URL.revokeObjectURL(vUrl); }
$('#vBack').onclick = closeViewer;
$('#bGal').onclick = $('#bMenu').onclick = () => openGallery();
$('#gClose').onclick = () => ($('#sheet').hidden = true);
document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => openGallery(b.dataset.t)));

/* ---------- settings panel ---------- */
const TABS = {
  MAIN: { acc: '#9b6bff', rows: [
    ['aspect', 'ASPECT RATIO', 'step', Object.keys(ASPECTS)], ['timer', 'TIMER', 'step', [0, 3, 5, 10]],
    ['playSP', 'PLAY SP', 'check'], ['demo', 'SHOW DEMO TAG', 'check'], ['cinematic', 'CINEMATIC', 'check']] },
  DATE: { acc: '#2ec4b6', rows: [
    ['dateStyle', 'STYLE', 'select', ['Alternative', 'Tall']], ['showDate', 'SHOW: DATE', 'check'],
    ['showTime', 'SHOW: TIME', 'check'], ['useCustom', 'USE CUSTOM DATE', 'check'],
    ['customDate', 'CHOOSE DATE', 'date'], ['right', 'RIGHT-SIDED', 'check']] },
  OTHER: { acc: '#ff8a3d', rows: [
    ['portrait', 'ENABLE PORTRAIT RECORDING', 'check'], ['shakeNoise', 'INCREASE NOISE WHILE SHAKING', 'check']] },
};
function renderSettings(tab = 'MAIN') {
  const box = $('#settings');
  box.style.setProperty('--acc', TABS[tab].acc);
  box.innerHTML = `<div class="stabs">${Object.keys(TABS).map((t) =>
    `<button data-t="${t}" class="${t === tab ? 'on' : ''}">${t}</button>`).join('')}</div>`;
  box.querySelectorAll('.stabs button').forEach((b) => (b.onclick = () => renderSettings(b.dataset.t)));
  for (const [k, label, type, opts] of TABS[tab].rows) {
    const row = document.createElement('div'), id = 'set-' + k;
    row.className = 'row';
    row.innerHTML = `<label>${label}</label>`;
    const set = (v) => { S[k] = v; save(); osdKey = ''; };
    if (type === 'check') {
      const i = document.createElement('span'); i.className = 'box'; i.id = id;
      i.setAttribute('role', 'checkbox'); i.setAttribute('aria-checked', !!S[k]);
      row.onclick = () => { const v = !S[k]; i.setAttribute('aria-checked', v); set(v);
        if (k === 'useCustom') box.querySelector('#set-customDate').disabled = !v; };
      row.append(i);
    } else if (type === 'step') {
      const w = document.createElement('div'); w.className = 'step';
      const out = document.createElement('output'); out.id = id;
      const show = () => (out.textContent = k === 'timer' ? (S[k] ? S[k] + 's' : 'OFF') : S[k]);
      const mv = (d) => { const i = opts.indexOf(S[k]); set(opts[(i + d + opts.length) % opts.length]); show(); };
      const btn = (t, d) => Object.assign(document.createElement('button'), { textContent: t, onclick: () => mv(d), ariaLabel: (d < 0 ? 'Previous ' : 'Next ') + label });
      w.append(btn('◀', -1), out, btn('▶', 1)); show();
      row.append(w);
    } else if (type === 'select') {
      const s = document.createElement('select'); s.id = id;
      s.innerHTML = opts.map((o) => `<option${o === S[k] ? ' selected' : ''}>${o}</option>`).join('');
      s.onchange = () => set(s.value);
      row.append(s);
    } else {
      const i = Object.assign(document.createElement('input'), { type: 'date', id, value: S[k], disabled: !S.useCustom });
      i.onchange = () => set(i.value);
      row.append(i);
    }
    box.append(row);
  }
}
$('#bSet').onclick = () => { renderSettings(); $('#setWrap').hidden = false; };
$('#setWrap').onclick = (e) => e.target.id === 'setWrap' && ($('#setWrap').hidden = true);

/* ---------- top bar ---------- */
const INFO = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.1"/></svg>';
const ZOUT = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8 12h8"/></svg>';
function setMode(m) {
  st.mode = m;
  $('#bMode').textContent = m === 'video' ? '[VIDEO]' : '[PHOTO]';
  $('#bInfo').innerHTML = m === 'video' ? ZOUT : INFO;
  $('#bInfo').setAttribute('aria-label', m === 'video' ? 'Zoom out' : 'Info');
}
$('#bMode').onclick = () => !st.rec && setMode(st.mode === 'video' ? 'photo' : 'video');
$('#bZoom').onclick = () => (st.zoom = Math.min(4, st.zoom + 0.5));
$('#bInfo').onclick = () => st.mode === 'video'
  ? (st.zoom = Math.max(1, st.zoom - 0.5))
  : alert('True VHS — pick a look below, tap the shutter to capture. Settings live behind the gear.');
$('#bFlash').onclick = async () => {
  const b = $('#bFlash'), on = b.getAttribute('aria-pressed') !== 'true';
  b.setAttribute('aria-pressed', on);
  const t = st.stream?.getVideoTracks()[0];
  try { await t?.applyConstraints({ advanced: [{ torch: on }] }); } catch { /* no torch on this device */ }
};
$('#bFlip').onclick = () => { if (st.rec) return; st.facing = st.facing === 'user' ? 'environment' : 'user'; openCamera(); };

/* ---------- presets carousel ---------- */
const bar = $('#presets');
for (const n of NAMES) {
  const b = Object.assign(document.createElement('button'), { textContent: n, role: 'option' });
  b.onclick = () => b.scrollIntoView({ inline: 'center', behavior: 'smooth', block: 'nearest' });
  bar.append(b);
}
function pick(n) {
  st.preset = n; localStorage.setItem('truevhs.preset', n);
  for (const b of bar.children) b.setAttribute('aria-selected', b.textContent === n);
}
let snapT = 0;
bar.addEventListener('scroll', () => {
  clearTimeout(snapT);
  snapT = setTimeout(() => {
    const mid = bar.getBoundingClientRect().left + bar.clientWidth / 2;
    let best = null, bd = 1e9;
    for (const b of bar.children) {
      const r = b.getBoundingClientRect(), d = Math.abs(r.left + r.width / 2 - mid);
      if (d < bd) { bd = d; best = b; }
    }
    if (best) pick(best.textContent);
  }, 90);
});

/* ---------- boot ---------- */
setMode('video');
pick(st.preset);
requestAnimationFrame(() => [...bar.children].find((b) => b.textContent === st.preset)?.scrollIntoView({ inline: 'center', block: 'nearest' }));
openCamera();
requestAnimationFrame(loop);
