import { PRESETS, createVHS } from './vhs.js';

const $ = (s) => document.querySelector(s);
const cv = $('#cv'), cam = $('#cam'), vf = $('#vf'), msg = $('#msg');
const NAMES = ['true vhs', 'contrast', '1998', 'lo-fi', 'damaged', 'muted', 'rgb', 'aged', 'glitchy'];
const ASPECTS = { '4:3': 4 / 3, '1:1': 1, '16:9': 16 / 9 };

/* ---------- settings ---------- */
const DEF = { aspect: '4:3', timer: 0, playSP: false, demo: false, cinematic: false, dateStyle: 'Alternative', showDate: false,
  showTime: false, cineAmt: 0.85, audioFx: false, cutout: false, v: 2, useCustom: false, customDate: new Date().toISOString().slice(0, 10), right: false,
  portrait: true, shakeNoise: true };
const S = { ...DEF, ...JSON.parse(localStorage.getItem('truevhs.settings') || '{}') };
if (S.v !== 2) { S.v = 2; S.showDate = false; S.showTime = false; } // one-time: dates off by default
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
  const ev = (x) => Math.round(x / 2) * 2; // even sizes for H.264
  const W = A >= 1 ? ev(720 * A) : 720, H = A >= 1 ? 720 : ev(720 / A);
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
  st.file = false; cam.onended = null; cam.loop = false; cam.volume = 1;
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
  vhs.render({ video: cam, live: cam.readyState >= 2, aspect: A, rot: st.rot, mirror: st.facing === 'user' && !test && !st.file,
    zoom: st.zoom, preset: st.preset, frame: st.frame, shake: st.shake, cine: S.cinematic, dof: S.cineAmt, cut: cutReady(), focus: S.cinematic ? subject(A) : null });
  st.rec?.frame?.();
  if (S.cutout) segment();
}

/* ---------- cutout: person segmentation -> mask texture (white background in the shader) ---------- */
let seg = null, segState = 0, segN = 0, haveMask = false; // segState: 0 idle, 1 loading, 2 ready, -1 failed
const cutReady = () => S.cutout && haveMask;
async function loadSeg() {
  segState = 1;
  try {
    const { ImageSegmenter, FilesetResolver } = await import('./lib/vision_bundle.mjs');
    const fs = await FilesetResolver.forVisionTasks('./lib/wasm');
    seg = await ImageSegmenter.createFromOptions(fs, {
      baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite', delegate: 'GPU' },
      runningMode: 'VIDEO', outputCategoryMask: true, outputConfidenceMasks: false });
    segState = 2;
  } catch (e) { console.warn('cutout unavailable', e); segState = -1; msg.hidden = false; msg.textContent = 'CUTOUT UNAVAILABLE\n' + (e.message || e); setTimeout(() => (msg.hidden = true), 3000); }
}
function segment() {
  if (segState === 0) loadSeg();
  if (segState !== 2 || cam.readyState < 2 || ++segN % 2) return; // every other frame (~15 Hz)
  seg.segmentForVideo(cam, performance.now(), (r) => {
    const m = r.categoryMask; if (!m) return;
    const a = m.getAsUint8Array(), u = new Uint8Array(a.length);
    for (let i = 0; i < a.length; i++) u[i] = a[i] ? 0 : 255; // this model's category 0 is the person, so invert: 255 = keep
    vhs.uploadMask(u, m.width, m.height); haveMask = true; m.close();
  });
}

/* ---------- capture ---------- */
/* Real MP4: WebCodecs H.264 + AAC muxed into one plain (non-fragmented) file at steady 30 fps.
   Falls back to MediaRecorder only if the browser lacks WebCodecs/AAC. */
const MIMES = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
const FRAME_US = 1e6 / 30;
async function makeMp4Rec() {
  if (!window.VideoEncoder) return null;
  const W = cv.width, H = cv.height;
  const live = st.audio.filter((t) => t.readyState === 'live');
  const actx = live.length && window.AudioEncoder ? new AudioContext() : null; // created first so it stays inside the tap gesture
  const vcfg = (codec) => ({ codec, width: W, height: H, bitrate: Math.min(40e6, Math.max(12e6, W * H * 30 * 0.2)), framerate: 30 });
  let vc = null;
  for (const c of ['avc1.640034', 'avc1.64002A', 'avc1.4d002a', 'avc1.42002a'])
    if ((await VideoEncoder.isConfigSupported(vcfg(c)).catch(() => ({}))).supported) { vc = vcfg(c); break; }
  const sr = actx?.sampleRate || 48000;
  const acfg = { codec: 'mp4a.40.2', sampleRate: sr, numberOfChannels: 1, bitrate: 128000 };
  if (!vc) { actx?.close(); return null; }
  const useAudio = actx && (await AudioEncoder.isConfigSupported(acfg).catch(() => ({}))).supported;
  if (actx && !useAudio) actx.close();
  const { Muxer, ArrayBufferTarget } = await import('./lib/mp4-muxer.mjs');
  const target = new ArrayBufferTarget();
  const mux = new Muxer({ target, fastStart: 'in-memory', firstTimestampBehavior: 'offset',
    video: { codec: 'avc', width: W, height: H, frameRate: 30 }, ...(useAudio ? { audio: { codec: 'aac', numberOfChannels: 1, sampleRate: sr } } : {}) });
  let err = null, aerr = null;
  const ve = new VideoEncoder({ output: (c, m) => { chunks++; mux.addVideoChunk(c, m); }, error: (e) => (err = e) });
  ve.configure(vc);
  let ae = null, node = null;
  if (useAudio) {
    ae = new AudioEncoder({ output: (c, m) => mux.addAudioChunk(c, m), error: (e) => (aerr = e) });
    ae.configure(acfg);
    await actx.resume();
    node = buildAudioChain(actx, live);
  }
  const t0 = performance.now(); let n = 0, lastTs = -1, samples = 0, chunks = 0;
  if (node) node.onaudioprocess = (e) => {
    const d = new Float32Array(e.inputBuffer.getChannelData(0)); // copy: the buffer is reused
    ae.encode(new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: d.length, numberOfChannels: 1,
      timestamp: Math.round(samples / sr * 1e6), data: d }));
    samples += d.length;
  };
  return {
    ok: () => !err && chunks > 0, failed: () => !!err,
    frame() { // called once per rendered frame
      const ts = Math.round((performance.now() - t0) / (FRAME_US / 1000)) * FRAME_US; // snap to the 30 fps grid
      if (ts <= lastTs || ve.encodeQueueSize > 6) return; // drop duplicates / back-pressure
      lastTs = ts;
      try { const f = new VideoFrame(cv, { timestamp: Math.round(ts) }); ve.encode(f, { keyFrame: n++ % 60 === 0 }); f.close(); }
      catch (e) { err = err || e; } // never let a bad frame break the render loop
    },
    async stop() {
      if (node) { node.disconnect(); node.onaudioprocess = null; }
      const tmo = (p) => Promise.race([p.catch((e) => console.warn(e)), new Promise((r) => setTimeout(r, 5000))]); // never hang the save
      await tmo(ve.flush()); if (ae) await tmo(ae.flush());
      if (err) throw err; // video failed: nothing usable
      mux.finalize(); if (useAudio) actx.close();
      return new Blob([target.buffer], { type: 'video/mp4' });
    },
  };
}
/* Mic -> (optional VHS "telephone" EQ + grit + hiss) -> ScriptProcessor that hands PCM to the encoder. */
function buildAudioChain(actx, tracks) {
  const src = actx.createMediaStreamSource(new MediaStream(tracks));
  const proc = actx.createScriptProcessor(4096, 1, 1);
  if (S.audioFx) {
    const hp = new BiquadFilterNode(actx, { type: 'highpass', frequency: 220, Q: 0.7 });
    const lp = new BiquadFilterNode(actx, { type: 'lowpass', frequency: 4200, Q: 0.9 });
    const mid = new BiquadFilterNode(actx, { type: 'peaking', frequency: 1800, gain: 4, Q: 0.8 });
    const ws = new WaveShaperNode(actx, { oversample: '2x', curve: Float32Array.from({ length: 1024 }, (_, i) => Math.tanh((i / 511.5 - 1) * 2.2) / Math.tanh(2.2)) });
    const hiss = actx.createBufferSource(); // quiet filtered noise
    hiss.buffer = actx.createBuffer(1, actx.sampleRate * 2, actx.sampleRate);
    hiss.buffer.getChannelData(0).forEach((_, i, a) => (a[i] = Math.random() * 2 - 1));
    hiss.loop = true; hiss.start();
    const hg = new GainNode(actx, { gain: 0.012 }), hf = new BiquadFilterNode(actx, { type: 'highpass', frequency: 1500 });
    src.connect(hp).connect(mid).connect(ws).connect(lp).connect(proc);
    hiss.connect(hf).connect(hg).connect(proc);
  } else src.connect(proc);
  const mute = new GainNode(actx, { gain: 0 }); // processor only runs when connected; keep it silent
  proc.connect(mute).connect(actx.destination);
  return proc;
}
const fail = (e) => { msg.hidden = false; msg.textContent = 'SAVE FAILED\n' + (e?.message || e); setTimeout(() => (msg.hidden = true), 15000); };
function startFallback(t0) { // MediaRecorder: the path that worked before the MP4 rewrite
  const vs = cv.captureStream(30);
  const stream = new MediaStream([...vs.getVideoTracks(), ...st.audio.filter((t) => t.readyState === 'live')]);
  const mimeType = MIMES.find((x) => MediaRecorder.isTypeSupported(x)) || '';
  const r = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: Math.min(40e6, Math.max(12e6, cv.width * cv.height * 30 * 0.2)) });
  const chunks = [];
  r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((res) => (r.onstop = res));
  r.start(1000);
  return { discard: () => { try { r.ondataavailable = null; r.stop(); vs.getTracks().forEach((t) => t.stop()); } catch {} },
    stop: async () => { try { r.stop(); await done; vs.getTracks().forEach((t) => t.stop());
    await addClip('video', new Blob(chunks, { type: r.mimeType || mimeType || 'video/webm' }), (Date.now() - t0) / 1000); } catch (e) { fail(e); } } };
}
async function startRec() {
  $('#shutter').classList.add('rec');
  const t0 = Date.now();
  let cancelled = false;
  st.rec = { stop: () => (cancelled = true) }; // placeholder so a tap during async setup stops instead of double-starting
  let m = null;
  try { m = await makeMp4Rec(); } catch (e) { console.warn('mp4 path failed', e); }
  let rec;
  if (m) {
    const backup = startFallback(t0); // safety net: if the MP4 encoder fails on this phone, the clip is still saved
    rec = { frame: () => m.frame(), stop: async () => {
      let blob = null, why = '';
      try { blob = await m.stop(); if (blob.size < 20000) { why = 'tiny file ' + blob.size; blob = null; } } catch (e) { why = e?.message || String(e); }
      if (blob) { backup.discard(); try { await addClip('video', blob, (Date.now() - t0) / 1000); } catch (e) { fail(e); } }
      else { console.warn('mp4 failed:', why); await backup.stop(); }
    } };
  } else rec = startFallback(t0);
  if (cancelled) { $('#shutter').classList.remove('rec'); st.rec = null; setTimeout(() => rec.stop(), 300); return; }
  st.rec = rec;
}
function stopRec() {
  const r = st.rec; st.rec = null;
  $('#shutter').classList.remove('rec');
  Promise.resolve(r?.stop()).catch(fail);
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
$('#bGal').onclick = () => openGallery();
$('#gClose').onclick = () => ($('#sheet').hidden = true);
document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => openGallery(b.dataset.t)));

/* ---------- settings panel ---------- */
const TABS = {
  MAIN: { acc: '#9b6bff', rows: [
    ['aspect', 'ASPECT RATIO', 'step', Object.keys(ASPECTS)], ['timer', 'TIMER', 'step', [0, 3, 5, 10]],
    ['playSP', 'PLAY SP', 'check'], ['demo', 'SHOW DEMO TAG', 'check'], ['cinematic', 'CINEMATIC', 'check'], ['cineAmt', 'BLUR AMOUNT', 'range'],
    ['audioFx', 'VHS AUDIO', 'check'], ['cutout', 'CUTOUT (WHITE BG)', 'check']] },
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
    } else if (type === 'range') {
      const i = Object.assign(document.createElement('input'), { type: 'range', id, min: 0.2, max: 1.5, step: 0.05, value: S[k] });
      i.oninput = () => set(+i.value);
      row.append(i);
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

/* ---------- import: pick a photo/video and it is processed whole, then saved to the gallery ---------- */
async function loadSource(f) {
  if (!f || st.rec) return;
  st.stream?.getTracks().forEach((t) => t.stop()); st.stream = null; st.audio = []; st.file = true;
  msg.hidden = true; cam.srcObject = null; cam.onended = null;
  const u = URL.createObjectURL(f);
  if (f.type.startsWith('video')) {
    Object.assign(cam, { src: u, loop: false, muted: false, volume: 0 }); // volume 0: silent speaker, audio still captured
    try { await cam.play(); } catch {}
    try { st.audio = cam.captureStream().getAudioTracks(); } catch {}
    cam.currentTime = 0;
    await startRec();
    cam.onended = () => { cam.onended = null; stopRec(); cam.loop = true; cam.play().catch(() => {}); };
  } else {
    const img = new Image(); img.src = u;
    try { await img.decode(); } catch { return fail('Could not read that file'); }
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d'), s = c.captureStream(30);
    cam.src = ''; cam.removeAttribute('src'); cam.srcObject = s; cam.loop = true; await cam.play().catch(() => {});
    const t = setInterval(() => g.drawImage(img, 0, 0), 33); // keep the stream producing frames
    setTimeout(() => { snap(); setTimeout(() => clearInterval(t), 500); }, 900);
  }
}
$('#bMenu').onclick = () => $('#file').click();
$('#file').onchange = (e) => { loadSource(e.target.files[0]); e.target.value = ''; };
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); loadSource(e.dataTransfer.files[0]); });

// volume keys = shutter (shortcut: iPhone Safari never delivers physical volume buttons; only keyboards/remotes that send them)
addEventListener('keydown', (e) => {
  if (e.repeat || !/^(AudioVolume(Up|Down)|VolumeUp|VolumeDown)$/.test(e.key)) return;
  e.preventDefault(); $('#shutter').click();
});
