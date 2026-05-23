// 墨水屏股票看板 — 渲染服务
// 启动: npm start
// 默认端口: 3000, 可通过 PORT 环境变量修改

const express = require('express');
const crypto = require('crypto');
const { fetchStocks, fetchKline } = require('./stockApi');
const { renderTo2bpp, renderChartTo2bpp } = require('./renderer');

const PORT = process.env.PORT || 3000;
const app = express();

// 请求体 JSON 解析 (最大 4KB)
app.use(express.json({ limit: '4kb' }));

// ── 简易内容缓存 ──────────────────────────────────────
const cache = new Map(); // key → { hash, data, time }
const CACHE_MAX = 50;
const CACHE_TTL = 30 * 1000; // 30 秒内存缓存 (股票数据可能变化)

function cacheGet(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.time > CACHE_TTL) {
    cache.delete(key);
    return null;
  }
  return entry;
}

function cacheSet(key, hash, data) {
  if (cache.size >= CACHE_MAX) {
    // 淘汰最旧项
    const first = cache.keys().next().value;
    cache.delete(first);
  }
  cache.set(key, { hash, data, time: Date.now() });
}

// ── 健康检查 ──────────────────────────────────────────

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', uptime: process.uptime() });
});

// ── 主渲染端点 ────────────────────────────────────────

app.post('/render', async (req, res) => {
  const t0 = Date.now();

  // 1. 参数校验
  const { stocks } = req.body;
  if (!Array.isArray(stocks) || stocks.length === 0) {
    return res.status(400).json({ error: 'stocks array required' });
  }

  const codes = stocks.filter(
    (c) => typeof c === 'string' && /^[a-z]{2}\d{6}$/.test(c)
  );
  if (codes.length === 0) {
    return res.status(400).json({ error: 'no valid stock codes (e.g. sh000001)' });
  }

  let batteryV = parseFloat(req.body.battery_v) || null;
  console.log(`\n[server] POST /render stocks=${codes.join(',')} batt=${batteryV}V`);

  // 2. 获取股票数据
  let stockData;
  try {
    stockData = await fetchStocks(codes);
  } catch (err) {
    console.error('[server] stock fetch error:', err.message);
    return res.status(502).json({ error: 'stock API failed', detail: err.message });
  }

  if (stockData.length === 0) {
    return res.status(502).json({ error: 'no stock data returned' });
  }

  // 3. 内容哈希 (判断是否需要刷新)
  const contentStr = JSON.stringify(stockData) + (batteryV || '');
  const contentHash = crypto.createHash('md5').update(contentStr).digest('hex');

  // 检查客户端缓存
  const clientETag = req.headers['if-none-match'];
  if (clientETag === `"${contentHash}"`) {
    console.log(`[server] 304 Not Modified (${Date.now() - t0}ms)`);
    return res.status(304).end();
  }

  // 检查服务端缓存
  const cacheKey = codes.sort().join(',');
  const cached = cacheGet(cacheKey);
  if (cached && cached.hash === contentHash) {
    console.log(`[server] 204 No Content (cache hit, ${Date.now() - t0}ms)`);
    res.set('ETag', `"${contentHash}"`);
    return res.status(204).end();
  }

  // 4. 渲染 2bpp 位图
  let bitmap;
  try {
    bitmap = await renderTo2bpp(stockData, batteryV);
  } catch (err) {
    console.error('[server] render error:', err.message);
    return res.status(500).json({ error: 'render failed', detail: err.message });
  }

  // 5. 更新缓存
  cacheSet(cacheKey, contentHash, bitmap);

  // 6. 返回 2bpp 位图
  res.set({
    'Content-Type': 'application/octet-stream',
    'Content-Length': bitmap.length,
    'ETag': `"${contentHash}"`,
    'Cache-Control': 'no-cache',
    'X-Render-Time-Ms': Date.now() - t0,
    'X-Content-Hash': contentHash,
  });

  res.send(bitmap);
  console.log(`[server] 200 OK ${bitmap.length} bytes (${Date.now() - t0}ms)`);
});

// ── K 线图端点 ────────────────────────────────────────

app.post('/chart', async (req, res) => {
  const t0 = Date.now();

  const code = (req.body.code || '').toLowerCase();
  if (!/^[a-z]{2}\d{6}$/.test(code)) {
    return res.status(400).json({ error: 'invalid stock code, e.g. sh600519' });
  }

  const period = ['m1','m5','m15','m30','m60'].includes(req.body.period)
    ? req.body.period : 'm5';
  const count = Math.min(Math.max(parseInt(req.body.count) || 80, 20), 200);

  console.log(`\n[chart] POST code=${code} period=${period} count=${count}`);

  // Fetch K-line data
  let data;
  try {
    data = await fetchKline(code, period, count);
  } catch (err) {
    console.error('[chart] fetch error:', err.message);
    return res.status(502).json({ error: 'kline API failed' });
  }

  if (!data || !data.bars || data.bars.length === 0) {
    return res.status(502).json({ error: 'no kline data' });
  }

  // Cache check
  const contentStr = JSON.stringify(data.bars.slice(-5)) + data.price + period;
  const contentHash = crypto.createHash('md5').update(contentStr).digest('hex');

  const clientETag = req.headers['if-none-match'];
  if (clientETag === `"${contentHash}"`) {
    console.log(`[chart] 304 (${Date.now() - t0}ms)`);
    return res.status(304).end();
  }

  // Render
  let bitmap;
  try {
    bitmap = await renderChartTo2bpp(data, period);
  } catch (err) {
    console.error('[chart] render error:', err.message);
    return res.status(500).json({ error: 'render failed' });
  }

  res.set({
    'Content-Type': 'application/octet-stream',
    'Content-Length': bitmap.length,
    'ETag': `"${contentHash}"`,
    'X-Render-Time-Ms': Date.now() - t0,
  });
  res.send(bitmap);
  console.log(`[chart] 200 OK ${bitmap.length} bytes (${Date.now() - t0}ms)`);
});

// ── 启动 ──────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`\n  📈 InkStock 渲染服务已启动`);
  console.log(`  ─────────────────────────────`);
  console.log(`  地址:  http://localhost:${PORT}`);
  console.log(`  股票:  POST http://localhost:${PORT}/render`);
  console.log(`  K线:   POST http://localhost:${PORT}/chart`);
  console.log(`  健康:  GET  http://localhost:${PORT}/health`);
  console.log(`  屏幕:  400×300 三色 (黑/白/红) 2bpp`);
  console.log();
});
