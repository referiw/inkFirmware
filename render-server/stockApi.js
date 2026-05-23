// 腾讯财经股票数据获取
// API 免费, 无需 key, 单次请求最多 ~50 只股票

const API_URL = 'https://qt.gtimg.cn/q=';

/**
 * 获取股票实时行情
 * @param {string[]} codes - 股票代码数组, 如 ['sh000001', 'sz399001', 'sh600519']
 * @returns {Promise<Array<{code, name, price, changePercent, updateTime}>>}
 */
async function fetchStocks(codes) {
  if (!codes || codes.length === 0) return [];

  const url = API_URL + codes.join(',');
  console.log(`[stockApi] GET ${url}`);

  const resp = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(8000),
  });

  // 腾讯文本API返回GBK编码, 不用 .text()
  const buf = Buffer.from(await resp.arrayBuffer());
  const text = new TextDecoder('gbk').decode(buf);
  return parseResponse(text);
}

/**
 * 解析腾讯财经返回的文本格式
 * 字段索引 (以 ~ 分隔):
 *   1=名称, 3=最新价, 4=昨收, 5=今开, 31=涨跌额, 32=涨跌幅(%), 33=最高, 34=最低
 */
function parseResponse(text) {
  const results = [];
  const regex = /v_(\w+)="([^"]*)"/g;
  let match;

  while ((match = regex.exec(text)) !== null) {
    const code = match[1];
    const fields = match[2].split('~');

    const name = fields[1] || code;
    const price = parseFloat(fields[3]) || 0;
    const prevClose = parseFloat(fields[4]) || 0;
    const changePercent = parseFloat(fields[32]) || 0;
    const updateTime = fields[30] || '';

    results.push({
      code,
      name,
      price,
      changePercent,
      prevClose,
      updateTime,
      isTrading: price > 0,
    });
  }

  console.log(`[stockApi] Parsed ${results.length} stocks`);
  return results;
}

// ── K 线数据获取 ─────────────────────────────────────
// 腾讯 K 线 API: m1/m5/m15/m30/m60

const KLINE_URL = 'https://ifzq.gtimg.cn/appstock/app/kline/mkline';

/**
 * 获取日内 K 线数据
 * @param {string} code - 股票代码, 如 'sh600519'
 * @param {string} period - K线周期: 'm1','m5','m15','m30','m60'
 * @param {number} count - 获取条数, 默认 120
 * @returns {Promise<{code, name, price, changePercent, bars: Array}>}
 */
async function fetchKline(code, period = 'm5', count = 120) {
  const url = `${KLINE_URL}?param=${code},${period},,${count}`;
  console.log(`[kline] GET ${url}`);

  const resp = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(8000),
  });
  const json = await resp.json();

  if (json.code !== 0 || !json.data || !json.data[code]) {
    console.log(`[kline] API error: code=${json.code}`);
    return null;
  }

  const stockData = json.data[code];
  const qt = stockData.qt?.[code];
  const rawBars = stockData[period];

  if (!rawBars || rawBars.length === 0) {
    console.log(`[kline] No ${period} data`);
    return null;
  }

  // 解析实时报价 (qt 字段与文本API一致: 1=名,3=价,32=涨跌幅)
  const name = qt ? qt[1] : code;
  const price = qt ? parseFloat(qt[3]) : 0;
  const changePercent = qt ? parseFloat(qt[32]) : 0;

  // 解析 K 线: [time, open, close, high, low, volume, {}, amount]
  const bars = rawBars.map(row => ({
    time: row[0],
    open: parseFloat(row[1]),
    close: parseFloat(row[2]),
    high: parseFloat(row[3]),
    low: parseFloat(row[4]),
    volume: parseFloat(row[5]),
  }));

  console.log(`[kline] ${name} ${period}: ${bars.length} bars, price=${price}`);

  return { code, name, price, changePercent, bars };
}

module.exports = { fetchStocks, fetchKline };
