/* 證件浮水印：所有處理都在瀏覽器內完成，照片不會離開這台裝置 */
'use strict';

const DEFAULT_TEMPLATE = '僅供 {公司} 薪資轉帳使用，他用無效';
const DEFAULT_STYLE = { color: '#4a4a4a', size: 6, opacity: 40, density: 4 };
const WORK_MAX = 3200;   // 校正時使用的原圖最長邊（避免手機記憶體不夠）
const OUT_MAX = 1600;    // 輸出照片最長邊
const STORE_KEY = 'idwm-settings-v1';

const $ = id => document.getElementById(id);
const el = {
  company: $('company'), template: $('template'), dateOn: $('dateOn'), date: $('date'),
  size: $('size'), opacity: $('opacity'), density: $('density'), owner: $('owner'),
  files: $('files'), cards: $('cards'), actions: $('actions'), textPreview: $('textPreview'),
  exportBtn: $('export'), shareAgain: $('shareAgain'), download: $('download'),
  clearAll: $('clearAll'), status: $('status'),
};

/* ---------- 設定（只記住文字樣板、公司、樣式、日期開關；照片和姓名不記） ---------- */
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function loadSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch (_) {}
  el.company.value = s.company || '';
  el.template.value = s.template || DEFAULT_TEMPLATE;
  el.dateOn.checked = s.dateOn !== false;
  el.date.value = todayISO();
  applyStyle({ ...DEFAULT_STYLE, ...s.style });
}
function applyStyle(st) {
  el.size.value = st.size; el.opacity.value = st.opacity; el.density.value = st.density;
  const r = document.querySelector(`input[name=color][value="${st.color}"]`) ||
            document.querySelector(`input[name=color][value="${DEFAULT_STYLE.color}"]`);
  r.checked = true;
}
function currentStyle() {
  return {
    color: document.querySelector('input[name=color]:checked').value,
    size: +el.size.value, opacity: +el.opacity.value, density: +el.density.value,
  };
}
function saveSettings() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({
      company: el.company.value, template: el.template.value,
      dateOn: el.dateOn.checked, style: currentStyle(),
    }));
  } catch (_) {}
}
function watermarkLines() {
  const company = el.company.value.trim();
  let line1 = (el.template.value || DEFAULT_TEMPLATE).replace(/\{公司\}/g, company || '○○○');
  line1 = line1.replace(/\s+/g, ' ').trim();
  const lines = [line1];
  if (el.dateOn.checked && el.date.value) lines.push(el.date.value.replace(/-/g, '/'));
  return lines;
}

/* ---------- 照片卡片 ---------- */
const cards = [];

async function addFiles(fileList) {
  for (const f of fileList) {
    if (!f.type.startsWith('image/')) continue;
    try {
      const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' });
      const k = Math.min(1, WORK_MAX / Math.max(bmp.width, bmp.height));
      const src = document.createElement('canvas');
      src.width = Math.round(bmp.width * k); src.height = Math.round(bmp.height * k);
      src.getContext('2d').drawImage(bmp, 0, 0, src.width, src.height);
      bmp.close && bmp.close();
      cards.push(makeCard(src));
    } catch (err) {
      alert(`無法讀取「${f.name}」，請改用 JPG 或 PNG 照片。`);
    }
  }
  renumber();
}

const FULL = () => [[0, 0], [1, 0], [1, 1], [0, 1]];

function makeCard(src) {
  const node = document.getElementById('cardTpl').content.firstElementChild.cloneNode(true);
  const card = {
    node, src, corners: FULL(), mode: 'edit', warped: null,
    canvas: node.querySelector('canvas'), typeSel: node.querySelector('.type'),
  };
  el.cards.appendChild(node);
  node.querySelector('.remove').onclick = () => removeCard(card);
  node.querySelector('.toggle').onclick = () => setMode(card, card.mode === 'edit' ? 'preview' : 'edit');
  node.querySelector('.rotate').onclick = () => rotateCard(card);
  node.querySelector('.reset').onclick = () => { card.corners = FULL(); card.warped = null; card.zoom = 1; card.ox = 0; card.oy = 0; drawEditor(card); };
  card.typeSel.onchange = () => card.typeSel.classList.toggle('unset', !card.typeSel.value);
  card.typeSel.classList.add('unset');
  setupDrag(card);
  setMode(card, 'preview');
  return card;
}

function removeCard(card) {
  const i = cards.indexOf(card);
  if (i >= 0) cards.splice(i, 1);
  card.node.remove();
  renumber();
}
function renumber() {
  cards.forEach((c, i) => { c.node.querySelector('.num').textContent = `#${i + 1}`; });
  el.actions.hidden = cards.length === 0;
  el.shareAgain.hidden = true;
  el.status.textContent = '';
}

function setMode(card, mode) {
  card.mode = mode;
  card.node.classList.toggle('preview', mode === 'preview');
  card.node.querySelector('.toggle').textContent = mode === 'edit' ? '✓ 完成，看預覽' : '✂ 裁邊／拉正';
  card.node.querySelector('.mode-hint').textContent = mode === 'edit'
    ? '拖曳四個藍色圓點對準證件的四個角，歪的、斜拍的都會被拉正。'
      + (isPhone ? '兩指可以放大縮小，放大後單指拖曳空白處可移動畫面。' : '滑鼠滾輪可以放大縮小，放大後拖曳空白處可移動畫面。')
    : '這是輸出後的樣子。照片歪了或背景太多，再按「裁邊／拉正」。';
  if (mode === 'edit') { card.zoom = 1; card.ox = 0; card.oy = 0; drawEditor(card); }
  else drawPreview(card);
}

function rotateCard(card) {
  const s = card.src, r = document.createElement('canvas');
  r.width = s.height; r.height = s.width;
  const ctx = r.getContext('2d');
  ctx.translate(r.width, 0); ctx.rotate(Math.PI / 2); ctx.drawImage(s, 0, 0);
  card.src = r;
  const rot = ([x, y]) => [1 - y, x];       // 順時針轉 90° 後的座標
  const c = card.corners;
  card.corners = [rot(c[3]), rot(c[0]), rot(c[1]), rot(c[2])];
  card.warped = null;
  card.zoom = 1; card.ox = 0; card.oy = 0;
  drawEditor(card);
}

/* ---------- 角落校正畫面（可縮放、平移） ---------- */
function stageWidth(card) {
  return Math.max(200, card.node.querySelector('.stage').clientWidth || 600);
}
// 把縮放和平移限制在照片範圍內
function clampView(card) {
  const { w, h } = card.view, z = card.zoom = Math.min(8, Math.max(1, card.zoom || 1));
  card.ox = Math.min(0, Math.max(w - w * z, card.ox || 0));
  card.oy = Math.min(0, Math.max(h - h * z, card.oy || 0));
}
// 角落（0~1）↔ 畫面座標
function toScreen(card, [x, y]) {
  const { w, h } = card.view;
  return [x * w * card.zoom + card.ox, y * h * card.zoom + card.oy];
}
function toNorm(card, px, py) {
  const { w, h } = card.view;
  return [Math.min(1, Math.max(0, (px - card.ox) / (w * card.zoom))),
          Math.min(1, Math.max(0, (py - card.oy) / (h * card.zoom)))];
}

function drawEditor(card, loupe) {
  const { src, canvas } = card;
  const dpr = window.devicePixelRatio || 1;
  const maxW = stageWidth(card), maxH = Math.max(260, window.innerHeight * 0.6);
  const k = Math.min(maxW / src.width, maxH / src.height);
  const w = Math.round(src.width * k), h = Math.round(src.height * k);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  }
  card.view = { w, h };
  clampView(card);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(src, card.ox, card.oy, w * card.zoom, h * card.zoom);
  const pts = card.corners.map(c => toScreen(card, c));
  // 框外變暗
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,.45)';
  ctx.beginPath(); ctx.rect(0, 0, w, h);
  ctx.moveTo(...pts[0]); pts.slice(1).forEach(p => ctx.lineTo(...p)); ctx.closePath();
  ctx.fill('evenodd');
  ctx.restore();
  ctx.strokeStyle = '#3fa9ff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(...pts[0]); pts.slice(1).forEach(p => ctx.lineTo(...p)); ctx.closePath(); ctx.stroke();
  pts.forEach((p, i) => {
    ctx.beginPath(); ctx.arc(p[0], p[1], 13, 0, Math.PI * 2);
    ctx.fillStyle = card.dragIdx === i ? 'rgba(63,169,255,.9)' : 'rgba(63,169,255,.55)';
    ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
  });
  if (card.zoom > 1.01) {
    ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(6, h - 30, 74, 24);
    ctx.fillStyle = '#fff'; ctx.font = '14px system-ui'; ctx.textBaseline = 'middle';
    ctx.fillText(`放大 ${card.zoom.toFixed(1)}×`, 12, h - 18);
  }
  // 放大鏡：拖曳時手指會擋住角落，所以放大顯示
  if (loupe) {
    const [px] = pts[loupe.idx];
    const R = 55, Z = 3 * card.zoom;
    const lx = px < w / 2 ? w - R - 8 : R + 8, ly = R + 8;
    const [cx, cy] = card.corners[loupe.idx];
    const sx = cx * src.width, sy = cy * src.height, sr = R / (k * Z);
    ctx.save();
    ctx.beginPath(); ctx.arc(lx, ly, R, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = '#000'; ctx.fillRect(lx - R, ly - R, R * 2, R * 2);
    ctx.drawImage(src, sx - sr, sy - sr, sr * 2, sr * 2, lx - R, ly - R, R * 2, R * 2);
    ctx.strokeStyle = '#ff3b30'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(lx - 12, ly); ctx.lineTo(lx + 12, ly); ctx.moveTo(lx, ly - 12); ctx.lineTo(lx, ly + 12); ctx.stroke();
    ctx.restore();
    ctx.beginPath(); ctx.arc(lx, ly, R, 0, Math.PI * 2); ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.stroke();
  }
}

// 以畫面上 (px,py) 為中心縮放
function zoomAt(card, px, py, factor) {
  const old = card.zoom, nz = Math.min(8, Math.max(1, old * factor));
  card.ox = px - (px - card.ox) * nz / old;
  card.oy = py - (py - card.oy) * nz / old;
  card.zoom = nz;
}

function setupDrag(card) {
  const cv = card.canvas;
  const ptrs = new Map();       // 目前按在畫面上的手指
  let pan = null, pinch = null;
  const pos = e => {
    const r = cv.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const pinchInfo = () => {
    const [a, b] = [...ptrs.values()];
    return { d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
  };

  cv.addEventListener('pointerdown', e => {
    if (card.mode !== 'edit') return;
    try { cv.setPointerCapture(e.pointerId); } catch (_) {}
    ptrs.set(e.pointerId, pos(e));
    e.preventDefault();
    if (ptrs.size === 2) {            // 第二根手指：改成兩指縮放
      card.dragIdx = null; pan = null;
      pinch = pinchInfo();
      drawEditor(card);
      return;
    }
    if (ptrs.size > 2) return;
    const [x, y] = pos(e);
    let best = -1, bd = 40;
    card.corners.forEach((c, i) => {
      const [sx, sy] = toScreen(card, c);
      const d = Math.hypot(sx - x, sy - y);
      if (d < bd) { bd = d; best = i; }
    });
    if (best >= 0) { card.dragIdx = best; drawEditor(card, { idx: best }); }
    else if (card.zoom > 1) pan = { x, y, ox: card.ox, oy: card.oy };
  });

  cv.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, pos(e));
    if (pinch && ptrs.size >= 2) {
      const now = pinchInfo();
      zoomAt(card, now.m[0], now.m[1], now.d / pinch.d);
      card.ox += now.m[0] - pinch.m[0]; card.oy += now.m[1] - pinch.m[1];
      pinch = now;
      drawEditor(card);
      return;
    }
    const [x, y] = pos(e);
    if (card.dragIdx != null) {
      card.corners[card.dragIdx] = toNorm(card, x, y);
      card.warped = null;
      drawEditor(card, { idx: card.dragIdx });
    } else if (pan) {
      card.ox = pan.ox + x - pan.x; card.oy = pan.oy + y - pan.y;
      drawEditor(card);
    }
  });

  const end = e => {
    ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch = null;
    if (ptrs.size === 0) { pan = null; card.dragIdx = null; }
    if (card.mode === 'edit') drawEditor(card);
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);

  // 電腦：滑鼠滾輪縮放
  cv.addEventListener('wheel', e => {
    if (card.mode !== 'edit') return;
    e.preventDefault();
    const [x, y] = pos(e);
    zoomAt(card, x, y, e.deltaY < 0 ? 1.2 : 1 / 1.2);
    drawEditor(card);
  }, { passive: false });
}

/* ---------- 拉正（透視校正） ---------- */
// 單位正方形 → 四邊形 的投影轉換（Heckbert）
function squareToQuad(p) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = p;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  let g = 0, h = 0;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
    const den = dx1 * dy2 - dx2 * dy1;
    g = (dx3 * dy2 - dx2 * dy3) / den;
    h = (dx1 * dy3 - dx3 * dy1) / den;
  }
  return {
    a: x1 - x0 + g * x1, b: x3 - x0 + h * x3, c: x0,
    d: y1 - y0 + g * y1, e: y3 - y0 + h * y3, f: y0, g, h,
  };
}

function warp(card) {
  if (card.warped) return card.warped;
  const src = card.src, SW = src.width, SH = src.height;
  const P = card.corners.map(([x, y]) => [x * SW, y * SH]);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let W = (dist(P[0], P[1]) + dist(P[3], P[2])) / 2;
  let H = (dist(P[0], P[3]) + dist(P[1], P[2])) / 2;
  const k = Math.min(1, OUT_MAX / Math.max(W, H));
  W = Math.max(1, Math.round(W * k)); H = Math.max(1, Math.round(H * k));

  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const isFull = card.corners.every((c, i) => c[0] === FULL()[i][0] && c[1] === FULL()[i][1]);
  if (isFull) {                       // 沒調整角落：直接縮小即可
    out.getContext('2d').drawImage(src, 0, 0, W, H);
    return (card.warped = out);
  }
  const sData = src.getContext('2d').getImageData(0, 0, SW, SH).data;
  const oImg = out.getContext('2d').createImageData(W, H), o = oImg.data;
  const m = squareToQuad(P);
  for (let y = 0; y < H; y++) {
    const t = (y + 0.5) / H;
    for (let x = 0; x < W; x++) {
      const s = (x + 0.5) / W;
      const z = m.g * s + m.h * t + 1;
      let sx = (m.a * s + m.b * t + m.c) / z - 0.5;
      let sy = (m.d * s + m.e * t + m.f) / z - 0.5;
      if (sx < 0) sx = 0; else if (sx > SW - 1) sx = SW - 1;
      if (sy < 0) sy = 0; else if (sy > SH - 1) sy = SH - 1;
      const ix = sx | 0, iy = sy | 0, fx = sx - ix, fy = sy - iy;
      const ix1 = ix < SW - 1 ? ix + 1 : ix, iy1 = iy < SH - 1 ? iy + 1 : iy;
      const i00 = (iy * SW + ix) * 4, i10 = (iy * SW + ix1) * 4;
      const i01 = (iy1 * SW + ix) * 4, i11 = (iy1 * SW + ix1) * 4;
      const oi = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) {
        const top = sData[i00 + c] + (sData[i10 + c] - sData[i00 + c]) * fx;
        const bot = sData[i01 + c] + (sData[i11 + c] - sData[i01 + c]) * fx;
        o[oi + c] = top + (bot - top) * fy;
      }
      o[oi + 3] = 255;
    }
  }
  out.getContext('2d').putImageData(oImg, 0, 0);
  return (card.warped = out);
}

/* ---------- 浮水印 ---------- */
function renderFinal(card) {
  const base = warp(card);
  const W = base.width, H = base.height;
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  ctx.drawImage(base, 0, 0);
  drawWatermark(ctx, W, H);
  return out;
}

// 在畫布上鋪滿浮水印（照片輸出和樣式預覽共用）
function drawWatermark(ctx, W, H) {
  const st = currentStyle(), lines = watermarkLines();
  const fs = Math.max(10, Math.min(W, H) * st.size / 100);
  ctx.font = `700 ${fs}px system-ui, "Noto Sans TC", "Microsoft JhengHei", sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const lineH = fs * 1.3;
  const blockW = Math.max(...lines.map(l => ctx.measureText(l).width));
  const blockH = lineH * lines.length;
  const gap = fs * (6 - st.density * 0.45);            // 疏密：1 最疏、10 最密
  const stepX = blockW + gap, stepY = blockH + gap * 1.2;
  const diag = Math.hypot(W, H);

  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-30 * Math.PI / 180);
  ctx.globalAlpha = st.opacity / 100;
  ctx.fillStyle = st.color;
  let row = 0;
  for (let y = -diag; y <= diag; y += stepY, row++) {
    const off = (row % 2) * stepX / 2;
    for (let x = -diag - off; x <= diag; x += stepX) {
      lines.forEach((l, i) => {
        const ly = y + (i - (lines.length - 1) / 2) * lineH;
        ctx.fillText(l, x, ly);
      });
    }
  }
  ctx.restore();
}

// 樣式預覽：用示意卡片（不是真實證件）即時顯示浮水印效果
function drawSample() {
  const cv = document.getElementById('sample');
  const W = 856, H = 540;               // 身分證比例 85.6 × 54 mm
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#eef1ee'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#c9d3cc';
  ctx.fillRect(50, 120, 190, 240);                       // 大頭照位置
  [[290, 140, 420], [290, 200, 340], [290, 260, 380], [290, 320, 260], [50, 430, 560]]
    .forEach(([x, y, w]) => ctx.fillRect(x, y, w, 26));  // 假資料線
  ctx.fillStyle = '#9aa69e'; ctx.font = '700 34px system-ui, sans-serif';
  ctx.fillText('示意卡片', 50, 80);
  drawWatermark(ctx, W, H);
}

function drawPreview(card) {
  const out = renderFinal(card);
  const maxW = stageWidth(card);
  const k = Math.min(1, maxW / out.width);
  card.canvas.width = out.width; card.canvas.height = out.height;
  card.canvas.style.width = Math.round(out.width * k) + 'px';
  card.canvas.style.height = Math.round(out.height * k) + 'px';
  card.canvas.getContext('2d').drawImage(out, 0, 0);
}

let refreshTimer;
function refreshAll() {
  el.textPreview.textContent = '浮水印文字：\n' + watermarkLines().join('\n');
  el.date.disabled = !el.dateOn.checked;
  saveSettings();
  drawSample();
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => cards.forEach(c => c.mode === 'preview' && drawPreview(c)), 120);
}

/* ---------- 輸出 ---------- */
function stamp() {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}
function safeName(s) { return s.replace(/[\\/:*?"<>|\s]+/g, '').slice(0, 30); }

async function buildFiles() {
  const owner = safeName(el.owner.value.trim());
  const when = stamp(), used = new Set(), files = [];
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    const parts = [];
    if (owner) parts.push(owner);
    parts.push(c.typeSel.value || String(i + 1));
    parts.push('浮水印', when);
    let base = parts.join('_'), name = base + '.jpg', n = 2;
    while (used.has(name)) name = `${base}_${n++}.jpg`;
    used.add(name);
    // canvas 重新編碼輸出，原照片的拍攝資訊（GPS 等）不會被帶出去
    const blob = await new Promise(r => renderFinal(c).toBlob(r, 'image/jpeg', 0.9));
    files.push(new File([blob], name, { type: 'image/jpeg' }));
  }
  return files;
}

function downloadFiles(files) {
  files.forEach((f, i) => setTimeout(() => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f); a.download = f.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }, i * 400));
}

const isPhone = matchMedia('(pointer: coarse)').matches;
let pendingFiles = null;

function finished(files, how) {
  el.status.textContent = `已${how} ${files.length} 張：\n` + files.map(f => f.name).join('、');
  el.owner.value = '';      // 姓名不保留，避免幫下一個人處理時用錯
}

async function shareFiles(files) {
  try {
    await navigator.share({ files, title: '證件（已加浮水印）' });
    el.shareAgain.hidden = true;
    finished(files, '分享');
  } catch (err) {
    if (err.name === 'AbortError') { el.status.textContent = '已取消分享。'; return; }
    // 產生照片花太久，瀏覽器不讓直接分享，請使用者再按一次
    pendingFiles = files;
    el.shareAgain.hidden = false;
    el.status.textContent = '照片已準備好，請按「點這裡分享」。';
  }
}

async function doExport(forceDownload) {
  if (!cards.length) return;
  if (!el.company.value.trim() && !confirm('還沒填公司名稱，浮水印會顯示「○○○」。仍要輸出嗎？')) return;
  el.exportBtn.disabled = true;
  el.status.textContent = '處理中…';
  try {
    const files = await buildFiles();
    const canShare = !forceDownload && isPhone && navigator.canShare && navigator.canShare({ files });
    if (canShare) await shareFiles(files);
    else { downloadFiles(files); finished(files, '下載'); }
  } catch (err) {
    el.status.textContent = '輸出失敗：' + err.message;
  } finally {
    el.exportBtn.disabled = false;
  }
}

/* ---------- 綁定事件 ---------- */
loadSettings();
[el.company, el.template, el.date].forEach(i => i.addEventListener('input', refreshAll));
[el.dateOn, el.size, el.opacity, el.density].forEach(i => i.addEventListener('input', refreshAll));
document.querySelectorAll('input[name=color]').forEach(r => r.addEventListener('change', refreshAll));
$('clearCompany').onclick = () => { el.company.value = ''; refreshAll(); el.company.focus(); };
$('resetTemplate').onclick = () => { el.template.value = DEFAULT_TEMPLATE; refreshAll(); };
$('resetStyle').onclick = () => { applyStyle(DEFAULT_STYLE); refreshAll(); };
el.files.addEventListener('change', async () => { await addFiles(el.files.files); el.files.value = ''; });
el.exportBtn.onclick = () => doExport(false);
el.download.onclick = () => doExport(true);
el.shareAgain.onclick = () => pendingFiles && shareFiles(pendingFiles);
el.clearAll.onclick = () => {
  if (!confirm('確定要清除所有照片和姓名嗎？（公司名稱會保留）')) return;
  cards.splice(0).forEach(c => c.node.remove());
  el.owner.value = '';
  renumber();
};
let lastW = innerWidth;
addEventListener('resize', () => {
  if (Math.abs(innerWidth - lastW) < 40) return;
  lastW = innerWidth;
  cards.forEach(c => c.mode === 'edit' ? drawEditor(c) : drawPreview(c));
});
refreshAll();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
