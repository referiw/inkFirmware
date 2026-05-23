# InkStock — 墨水屏股票看板

ESP32-C3 + 4.2寸三色墨水屏（黑/白/红）的股票行情显示设备。

- 远程渲染架构：设备只负责 HTTP 拉取位图 → 显示 → 深睡，所有 UI 在服务端生成
- 支持多股票列表视图和单股票 K 线图（5分钟/15分钟等）
- 电池供电，2000mAh 续航约 40 天（5分钟刷新间隔）

## 快速开始

### 1. 启动渲染服务

```bash
cd render-server
npm install
node server.js
# 运行在 http://localhost:3000
```

### 2. 编译烧录固件

```bash
pio run -e epd_42_c3 -t upload --upload-port COMx
```

### 3. 配网

设备首次上电自动进入配网模式。手机连接 `InkStock-xxxxx` WiFi，浏览器打开 `192.168.4.1`，配置：
- WiFi SSID / 密码
- 渲染服务地址（如 `http://192.168.1.100:3000`）
- 股票代码（逗号分隔，如 `sh000001,sh600519`）
- 刷新间隔

### 4. 使用

| 操作 | 效果 |
|------|------|
| 按1下 BOOT | 循环切换：列表 → 股票1 K线 → 股票2 K线 → … → 列表 |
| 连按2下 BOOT | 直接回到股票列表 |
| 长按 BOOT 2秒 | 进入配网模式 |

## 项目结构

```
src/                  # ESP32 固件 (Arduino/PlatformIO)
render-server/        # Node.js 渲染服务
data/                 # 配网页面
HARDWARE_REFERENCE.md # 硬件引脚参考
PROJECT.md            # 详细设计文档
```

## 详细文档

见 [PROJECT.md](PROJECT.md)
