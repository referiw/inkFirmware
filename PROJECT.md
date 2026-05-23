# InkStock — 墨水屏股票看板

> ESP32-C3 + 4.2寸三色墨水屏 (黑/白/红) + Node.js 渲染服务

---

## 架构

```
┌──────────────┐   POST /render 或 /chart   ┌─────────────────┐
│  ESP32-C3    │ ──────────────────────────→ │  Node.js 渲染服务 │
│  (固件)      │ ←──── 30000字节 2bpp ───── │  (PC/NAS)        │
│              │                             │                  │
│  墨水屏驱动   │                             │  Zpix TTF 字体   │
│  WiFi + HTTP │                             │  opentype.js     │
│  深度睡眠     │                             │  sharp           │
│  配网页面     │                             │  腾讯股票 API     │
└──────────────┘                             └─────────────────┘
```

**设计思路**: 设备不做任何 UI 渲染，只负责 HTTP 拉取位图 → 显示 → 深睡。所有界面渲染在服务端完成，前端开发者用熟悉的 Web 技术控制显示效果。

---

## API

### 渲染服务 (Node.js, 默认端口 3000)

#### `POST /render` — 股票列表

```json
// 请求
{
  "stocks": ["sh000001", "sz399001", "sh600519"],
  "battery_v": 4.12
}

// 响应
200  → 30000 字节 2bpp 位图 (Content-Type: application/octet-stream)
204  → 内容无变化，设备跳过刷新
304  → ETag 匹配，使用缓存
400  → 参数错误
502  → 股票 API 获取失败
```

#### `POST /chart` — K线图

```json
// 请求
{
  "code": "sh600519",
  "period": "m5",
  "count": 80
}

// period: m1/m5/m15/m30/m60
// count: 20-200, 默认 80
// 响应格式同上
```

#### `GET /health` — 健康检查

```json
{"status": "ok", "uptime": 1234.5}
```

### ESP32 配网 API (配网模式下，IP 192.168.4.1:80)

| 端点 | 方法 | 说明 |
|------|------|------|
| `/` | GET | 配网页面 HTML |
| `/api/status` | GET | 当前配置 (WiFi/股票/间隔) |
| `/scan` | GET | WiFi 扫描结果 JSON |
| `/save` | POST | 保存全部配置 |
| `/restart` | POST | 重启设备 |

---

## 2bpp 位图格式

每像素 2 位，4 像素打包 1 字节：

```
byte: [p0(7:6)] [p1(5:4)] [p2(3:2)] [p3(1:0)]

颜色编码（注意：不同面板批次可能不同，以下为本设备实测）:
  00 = 黑   01 = 白   11 = 红   10 = 未使用
```

总字节数 = `400 × 300 / 4 = 30000`

SSD1683 驱动内部有黑白双通道 (0x10 黑色通道 + 0x13 红色通道)，固件 `epdDisplay2bpp()` 自动完成分离。

**颜色调试图鉴**：该面板的 PSR 寄存器配置为 `0x0F`（原厂固件），实际通道映射与代码注释不一致。经过四轮实测确定编码：00→黑、01→白、11→红。若更换面板需重新标定。

---

## 技术细节

### 字体渲染

- 使用 **Zpix (最像素)** 12px 点阵字体
- **opentype.js** 从 TTF 提取精确 SVG 路径，每个坐标落在整数像素上
- `shape-rendering="crispEdges"` 禁用抗锯齿
- **NaN 修复**: `getPath()` 浮点累积误差产生 NaN → `Math.round(x*100)/100` 四舍五入 + `.replace(/NaN/g, '0')` 兜底
- `kernel: 'nearest'` 确保缩放不引入新像素

### K线图修复

**空心蜡烛**: SVG 同一 `<path>` 元素内多个子路径重叠时，librsvg 的 `fill-rule` 把重叠区域挖空。解决方案：影线、红实体、黑实体分成四个独立 `<path>` 元素（黑影线、红影线、黑实体、红实体）。

**红色影线**: 涨的红柱影线也着红色，和实体颜色一致。

### 颜色量化

```
阈值分类:
  r<128 && g<128 && b<128 → 黑
  r>160 && g<120 && b<120 → 红
  其他                     → 白
```

颜色量化在渲染完成后对 RGBA buffer 逐像素执行，不依赖 sharp 的色彩管理。

### ESP32 固件

- **框架**: Arduino on ESP32-C3, PlatformIO
- **刷新策略**: 每 N 分钟 Timer 唤醒 → WiFi → HTTP → 显示 → 10s 空闲 → 深睡
- **按键 (BOOT)**:
  - 单按：循环切换视图 (股票列表 → 第1只K线 → 第2只K线 → ... → 股票列表)
  - 双按 (0.6s内连按两次)：直接回到股票列表
  - 长按 ≥2s：进入配网模式
  - 深睡中按一下唤醒并自动切到下一视图
- **多击检测**: 600ms 窗口内计数，窗口结束后执行对应动作
- **缓存**: LittleFS 分离存储列表和图表缓存 (`/list_cache.bin`, `/chart_cache.bin`)
- **NVS 存储**: WiFi 凭据、渲染服务地址、股票代码、刷新间隔、当前视图模式

### 功耗

| 阶段 | 电流 | 时长/周期 |
|------|------|-----------|
| WiFi 连接 | 80mA | ~3s |
| HTTP 请求 | 80mA | ~2s |
| 屏幕刷新 | 40mA | ~3s |
| 深度睡眠 | 5µA | ~292s |
| **平均** | **~2.1mA** | 5分钟间隔 |

2000mAh 电池理论续航约 40 天。

---

## 股票代码格式

- 上海: `sh` + 6位数字 (如 `sh000001` 上证指数, `sh600519` 贵州茅台)
- 深圳: `sz` + 6位数字 (如 `sz399001` 深证成指, `sz000858` 五粮液)

数据源: 腾讯财经 API (免费, 无需 Key)

---

## 项目结构

```
inkfirmware/
├── src/                    # ESP32 固件
│   ├── main.cpp            # 主状态机
│   ├── config.h            # 引脚定义
│   ├── epd.h/epd4in2.h     # Waveshare 墨水屏驱动
│   ├── epd_driver.cpp      # 驱动封装 (全刷/局刷/深睡)
│   ├── display.cpp         # 点阵字体渲染
│   ├── network.cpp         # WiFi + HTTP 请求
│   ├── storage.cpp         # NVS 配置存储
│   ├── portal.cpp          # 配网 Web 服务器
│   └── offline_cache.cpp   # LittleFS 缓存
├── render-server/          # Node.js 渲染服务
│   ├── server.js           # Express 服务器
│   ├── renderer.js         # SVG 生成 + 2bpp 转换
│   ├── stockApi.js         # 腾讯股票 API (GBK 解码)
│   ├── zpix.ttf            # Zpix 像素字体
│   └── package.json
├── data/
│   ├── portal_stock.html   # 配网页源码
│   └── portal_html.h       # 编译后的配网页 (C header)
├── platformio.ini
└── HARDWARE_REFERENCE.md   # 硬件接口参考
```

## 部署

**开发机**:
```bash
cd render-server && npm install && node server.js
```

**NAS (Linux)**:
```bash
# 安装中文字体
apt install fonts-noto-cjk
# 复制 render-server 目录，运行
node server.js
```

**ESP32 烧录**:
```bash
pio run -e epd_42_c3 -t upload --upload-port COMx
```

---

## 许可证

固件基于 [InkSight](https://github.com/datascale-ai/inksight) (MIT) 修改。
Zpix 字体: [SolidZORO/zpix-pixel-font](https://github.com/SolidZORO/zpix-pixel-font)
