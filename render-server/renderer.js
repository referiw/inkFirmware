// 墨水屏渲染器 — Zpix TTF via opentype.js SVG paths
const opentype = require('opentype.js');
const sharp = require('sharp');
const fs = require('fs');

const W = 400, H = 300;
const B = '#111', WHT = '#FFF', R = '#D00';

// Load Zpix
const ttfBuf = fs.readFileSync(__dirname + '/zpix.ttf');
const font = opentype.parse(ttfBuf.buffer.slice(ttfBuf.byteOffset, ttfBuf.byteOffset + ttfBuf.byteLength));

// ── Text → SVG path ─────────────────────────────────────

function textToPath(str, size) {
  const scale = size / font.unitsPerEm;
  let x = 0, d = '';
  for (const ch of str) {
    const glyph = font.charToGlyph(ch);
    if (glyph && glyph.unicode !== undefined) {
      const p = glyph.getPath(Math.round(x * 100) / 100, 0, size).toPathData(2);
      if (p && p !== 'M0 0') d += p.replace(/NaN/g, '0');
      x += glyph.advanceWidth * scale;
    } else {
      x += size * 0.5;
    }
  }
  return { d, w: x, h: size };
}

// ── SVG builder ─────────────────────────────────────────

function makeSVG(elems) {
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" shape-rendering="crispEdges">\n<rect width="${W}" height="${H}" fill="${WHT}"/>\n`;
  for (const el of elems) {
    const fill = el.fill ? ` fill="${el.fill}"` : '';
    s += `<path d="${el.d}"${fill} transform="translate(${el.x||0},${el.y||0})"/>\n`;
  }
  s += '</svg>';
  return s;
}

// ── 2bpp pack ───────────────────────────────────────────

function pack2bpp(rgba) {
  const buf = Buffer.alloc(W * H / 4);
  for (let i = 0; i < W * H; i++) {
    const r = rgba[i*4], g = rgba[i*4+1], b = rgba[i*4+2];
    let c = 1; // 01 — panel shows as WHITE
    if (r < 128 && g < 128 && b < 128) c = 0;     // 00 — panel shows as BLACK
    else if (r > 160 && g < 120 && b < 120) c = 3; // 11 — panel shows as RED
    buf[i>>2] |= (c & 3) << (6 - (i&3)*2);
  }
  return buf;
}

async function render(elems) {
  const svg = makeSVG(elems);
  const { data } = await sharp(Buffer.from(svg), { density: 72 })
    .resize(W, H, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return pack2bpp(data);
}

// ── 股票列表 ───────────────────────────────────────────

function stockList(stocks, batteryV) {
  const E = []; // elements
  const N = Math.min(stocks.length, 8);

  // Black header bar + title
  E.push({ d: `M0 0h${W}v26H0z`, fill: B });
  E.push({ ...textToPath('股票看板', 14), fill: WHT, x: 8, y: 17 });

  const now = new Date();
  const ts = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
  const batt = batteryV ? batteryV.toFixed(1)+'V ' : '';
  const hi = textToPath(batt + ts, 12);
  E.push({ ...hi, fill: WHT, x: W - hi.w - 8, y: 17 });

  // Table header + separator
  const h1 = textToPath('名称', 12), h2 = textToPath('最新价', 12), h3 = textToPath('涨跌幅', 12);
  E.push({ ...h1, fill: B, x: 8, y: 42 });
  E.push({ ...h2, fill: B, x: 220, y: 42 });
  E.push({ ...h3, fill: B, x: 320, y: 42 });
  E.push({ d: `M0 46h${W}v1H0z`, fill: '#CCC' });

  // Stock rows
  for (let i = 0; i < N; i++) {
    const s = stocks[i];
    const y = 48 + i * 30;

    const nm = textToPath(s.name, 12);
    E.push({ ...nm, fill: B, x: 8, y: y + 14 });

    const price = s.price > 0 ? s.price.toFixed(2) : '----';
    const pt = textToPath(price, 12);
    E.push({ ...pt, fill: B, x: 244 - pt.w, y: y + 14 });

    const sign = s.changePercent >= 0 ? '+' : '';
    const chg = sign + s.changePercent.toFixed(2) + '%';
    const ct = textToPath(chg, 12);
    E.push({ ...ct, fill: s.changePercent >= 0 ? R : B, x: W - ct.w - 8, y: y + 14 });

    if (i < N - 1) E.push({ d: `M0 ${y+29}h${W}v1H0z`, fill: '#CCC' });
  }
  return E;
}

// ── K线图 ──────────────────────────────────────────────

function chart(data, period) {
  const E = [];
  const { name, price, changePercent, bars } = data;
  const perLabel = { m1:'1分', m5:'5分', m15:'15分', m30:'30分', m60:'60分' }[period] || period;

  const display = bars.slice(-80);
  const N = display.length;

  let hi = -Infinity, lo = Infinity;
  for (const b of display) { if (b.high > hi) hi = b.high; if (b.low < lo) lo = b.low; }
  const rng = hi - lo || 1;
  const pad = rng * 0.06;
  const yMax = hi + pad, yMin = lo - pad, yRng = yMax - yMin;

  // Layout — pushed 10px down
  const HDR = 26, GAP = 12, OH_H = 22, TM_H = 18;
  const LM = 44, RM = 8;
  const PX = LM, PY = HDR + GAP; // 38
  const PW = W - LM - RM, PH = H - HDR - GAP - TM_H - OH_H; // 300-26-12-18-22=222

  const toX = (i) => PX + (i + 0.5) * PW / N;
  const toY = (v) => PY + PH * (1 - (v - yMin) / yRng);

  // Header
  E.push({ d: `M0 0h${W}v${HDR}H0z`, fill: B });
  const nm = textToPath(name, 14);
  E.push({ ...nm, fill: WHT, x: 8, y: 18 });
  const sign = changePercent >= 0 ? '+' : '';
  const hiText = textToPath(price.toFixed(2)+' '+sign+changePercent.toFixed(2)+'% '+perLabel, 12);
  E.push({ ...hiText, fill: WHT, x: W - hiText.w - 8, y: 18 });

  // Chart border (4 lines)
  E.push({ d: `M${PX} ${PY}h${PW}v1h${-PW}z`, fill: B });
  E.push({ d: `M${PX} ${PY+PH-1}h${PW}v1h${-PW}z`, fill: B });
  E.push({ d: `M${PX} ${PY}v${PH}h1v${-PH}z`, fill: B });
  E.push({ d: `M${PX+PW-1} ${PY}v${PH}h1v${-PH}z`, fill: B });

  // Price labels
  const dec = price >= 100 ? 1 : 2;
  for (let i = 0; i <= 3; i++) {
    const p = yMin + yRng * i / 3;
    const y = Math.round(toY(p));
    if (y > PY + PH - 8) continue; // only skip bottom overflow
    const t = textToPath(p.toFixed(dec), 12);
    E.push({ ...t, fill: B, x: LM - t.w - 4, y: y + 4 });
  }

  // Candles — wicks and bodies in SEPARATE path elements so overlaps don't become holes
  const barW = Math.max(1, Math.round(PW / N * 0.7) | 1);
  const halfW = Math.floor(barW / 2);
  let blackWicks = '', redWicks = '', blackBodies = '', redBodies = '';
  for (let i = 0; i < N; i++) {
    const b = display[i];
    const cx = Math.round(toX(i));
    const isUp = b.close >= b.open;
    const yOpen = Math.round(toY(b.open));
    const yClose = Math.round(toY(b.close));
    const bodyTop = Math.min(yOpen, yClose);
    const bodyBot = Math.max(yOpen, yClose);
    const bodyH = Math.max(1, bodyBot - bodyTop);
    const wTop = Math.round(toY(b.high));
    const wBot = Math.round(toY(b.low));
    const bx = cx - halfW;

    // Wick — color matches candle direction
    if (wBot >= PY && wTop <= PY + PH) {
      const wick = `M${cx} ${wTop}v${wBot-wTop}h1v${-(wBot-wTop)}z`;
      if (isUp) redWicks += wick;
      else blackWicks += wick;
    }
    // Body — separate by color
    if (bodyH > 0 && bodyTop >= PY && bodyBot <= PY + PH) {
      const candle = `M${bx} ${bodyTop}h${barW}v${bodyH}h${-barW}z`;
      if (isUp) redBodies += candle;
      else blackBodies += candle;
    }
  }
  if (blackWicks) E.push({ d: blackWicks, fill: B, x: 0, y: 0 });
  if (blackBodies) E.push({ d: blackBodies, fill: B, x: 0, y: 0 });
  if (redWicks) E.push({ d: redWicks, fill: R, x: 0, y: 0 });
  if (redBodies) E.push({ d: redBodies, fill: R, x: 0, y: 0 });

  // Current price dashed line
  const pY = Math.round(toY(price));
  if (pY > PY && pY < PY + PH) {
    let dash = '';
    for (let x = PX; x < W - RM; x += 5) dash += `M${x} ${pY}h2`;
    E.push({ d: dash, fill: B, x: 0, y: 0 });
  }

  // X-axis tick marks for session boundaries
  // Draw short ticks below chart at morning open (9:30), lunch start (11:30), afternoon open (13:00)
  const tickPoints = [];
  for (let i = 0; i < N; i++) {
    const t = display[i].time.slice(8,12);
    if (t === '0930' || t === '1130' || t === '1300') {
      const exists = tickPoints.find(p => p.label === t);
      if (!exists) tickPoints.push({ label: t, idx: i });
    }
  }
  // Also add first and last bar ticks
  if (!tickPoints.find(p => p.idx === 0)) tickPoints.unshift({ label: '', idx: 0 });
  tickPoints.push({ label: '', idx: N - 1 });

  // Draw ticks as short vertical lines below chart
  let ticksD = '';
  for (const tp of tickPoints) {
    const tx = Math.round(toX(tp.idx));
    if (tx >= PX && tx <= W - RM) {
      ticksD += `M${tx} ${PY+PH}v5h1v-5z`;
    }
  }
  if (ticksD) E.push({ d: ticksD, fill: B, x: 0, y: 0 });

  // Bottom OHLC
  const OY = H - OH_H;
  E.push({ d: `M0 ${OY}h${W}v1H0z`, fill: B });
  const last = display[N-1];
  const lh = last.time.slice(8,10)+':'+last.time.slice(10,12);
  const items = ['开'+last.open.toFixed(dec), '高'+last.high.toFixed(dec), '低'+last.low.toFixed(dec), '收'+last.close.toFixed(dec), lh];
  const colW = PW / 5;
  for (let i = 0; i < 5; i++) {
    const t = textToPath(items[i], 12);
    E.push({ ...t, fill: B, x: PX + colW*(i+0.5) - t.w/2, y: OY + 16 });
  }

  return E;
}

// ── Entry ───────────────────────────────────────────────

async function renderTo2bpp(stocks, batteryV) { return render(stockList(stocks, batteryV)); }
async function renderChartTo2bpp(data, period) { return render(chart(data, period)); }

module.exports = { renderTo2bpp, renderChartTo2bpp };
