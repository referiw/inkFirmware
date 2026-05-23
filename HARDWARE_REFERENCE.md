# InkSight 硬件接口参考文档

> ESP32-C3 + 4.2寸墨水屏 + 锂电池 硬件平台完整参考

---

## 1. 硬件规格

| 组件 | 型号/规格 |
|------|-----------|
| MCU | ESP32-C3 (RISC-V 160MHz, 4MB Flash) |
| 屏幕 | 4.2寸 三色电子纸 (黑/白/红), 400×300 像素, SSD1683 控制器 |
| 电源 | 锂电池 3.7V-4.2V |
| 分压 | 10kΩ + 10kΩ 电阻分压 (检测比 2:1) |
| 按键 | 1个 (短按切换模式, 长按2秒进入配网) |
| LED | 1个状态指示灯 |

---

## 2. GPIO 引脚全映射

```
ESP32-C3
┌──────────────────────────────────┐
│                                  │
│  GPIO0  (ADC1_CH0)  → BAT_ADC   │  电池电压采样
│  GPIO1              → EPD_DC    │  屏幕 Data/Command
│  GPIO2              → EPD_RST   │  屏幕 Reset
│  GPIO3              → CFG_BTN   │  按键 (INPUT_PULLUP, LOW=按下)
│  GPIO4              → EPD_SCK   │  SPI 时钟
│  GPIO5              → LED       │  LED (OUTPUT, HIGH=亮)
│  GPIO6              → EPD_MOSI  │  SPI 数据
│  GPIO7              → EPD_CS    │  SPI 片选
│  GPIO10             → EPD_BUSY  │  屏幕忙信号 (INPUT)
│                                  │
│  其余GPIO未使用, 可自由分配       │
└──────────────────────────────────┘
```

### 引脚速查表

| GPIO | 方向 | 功能 | 复用建议 |
|------|------|------|----------|
| 0 | IN (ADC) | 电池电压 | 可继续用作 ADC, 或换其他 ADC1 通道 |
| 1 | OUT | EPD_DC | 可改, 在 `epd.h` 中重定义 `PIN_SPI_DC` |
| 2 | OUT | EPD_RST | 可改, 在 `epd.h` 中重定义 `PIN_SPI_RST` |
| 3 | IN (PU) | 按键 | 改为任意 GPIO, Deep Sleep 唤醒源需同步修改 |
| 4 | OUT | SPI CLK | 可改, 在 `epd.h` 中重定义 `PIN_SPI_SCK` |
| 5 | OUT | LED | 自由重新分配 |
| 6 | OUT | SPI MOSI | 可改, 在 `epd.h` 中重定义 `PIN_SPI_DIN` |
| 7 | OUT | SPI CS | 可改, 在 `epd.h` 中重定义 `PIN_SPI_CS` |
| 10 | IN | EPD_BUSY | 可改, 在 `epd.h` 中重定义 `PIN_SPI_BUSY` |

---

## 3. 墨水屏驱动接口

### 3.1 驱动文件

| 文件 | 内容 |
|------|------|
| `epd.h` | SPI bit-bang 基础函数, LUT 表, 命令发送, 显示结构体 |
| `epd4in2.h` | 4.2寸屏初始化序列, 黑白/红白 LUT 波形表 |
| `epd_driver.h` | 驱动封装层头文件 |
| `epd_driver.cpp` | 全刷/快刷/局刷/深睡/2bpp颜色 的具体实现 |

### 3.2 核心 API

```cpp
// 初始化
void gpioInit();           // 配置所有 GPIO, 初始化 SPI
void epdInit();            // 墨水屏上电初始化 (全刷模式)
void epdInitFast();        // 墨水屏初始化 (快刷模式)

// 显示
void epdDisplay(const uint8_t *image);        // 全屏全刷 (清除残影, 有闪烁)
void epdDisplayFast(const uint8_t *image);    // 全屏快刷 (减少闪烁)
void epdPartialDisplay(uint8_t *data,          // 局部刷新
    int xStart, int yStart, int xEnd, int yEnd);
void epdDisplay2bpp(const uint8_t *image2bpp);// 2bpp 多色显示

// 休眠
void epdSleep();           // 墨水屏进入深睡 (命令 0x10+0x01)
```

### 3.3 Framebuffer 格式

**单色模式 (BPP=1)**:
```cpp
// 400x300 单色, 每像素 1bit
uint8_t imgBuf[IMG_BUF_LEN];   // 15000 字节 = 400*300/8
// 0 = 黑, 1 = 白
```

**三色模式 (BPP=2, 你的硬件)**:
```cpp
// 每像素 2bit, 4 像素打包为 1 字节
uint8_t colorBuf[COLOR_BUF_LEN]; // 30000 字节 = 400*300/4
// 00 = 黑, 01 = 白, 10 = 红, 11 = 保留
// 打包顺序: [p0(7:6)][p1(5:4)][p2(3:2)][p3(1:0)]
// 驱动内部会分离为黑通道(0x10)和红通道(0x13)分别写入 SSD1683
```

### 3.4 SPI 通信 (软件模拟)

SPI 是纯 bit-bang 实现, 不依赖硬件 SPI 外设:

```cpp
// epd.h 中的核心传输函数
void EpdSpiTransferCallback(byte data) {
    digitalWrite(PIN_SPI_CS, LOW);       // 片选拉低
    for (int i = 0; i < 8; i++) {
        // 逐位输出 MSB first
        if (data & 0x80) digitalWrite(PIN_SPI_DIN, HIGH);
        else             digitalWrite(PIN_SPI_DIN, LOW);
        data <<= 1;
        digitalWrite(PIN_SPI_SCK, HIGH);  // 时钟上升沿
        digitalWrite(PIN_SPI_SCK, LOW);
    }
    digitalWrite(PIN_SPI_CS, HIGH);      // 片选拉高
}

// 发送命令 (DC=LOW)
void EPD_SendCommand(byte command) {
    digitalWrite(PIN_SPI_DC, LOW);
    EpdSpiTransferCallback(command);
}

// 发送数据 (DC=HIGH)
void EPD_SendData(byte data) {
    digitalWrite(PIN_SPI_DC, HIGH);
    EpdSpiTransferCallback(data);
}
```

### 3.5 4.2寸初始化序列 (关键步骤)

```cpp
// epd4in2.h - EPD_Init_4in2()
EPD_Reset();                                 // 硬件复位: RST H→L→H
EPD_Send_5(0x01, 0x03,0x00,0x2F,0x2F,0xFF); // 电源设置
EPD_Send_3(0x06, 0x17,0x17,0x17);            // 升压软启动
EPD_SendCommand(0x04);                       // 上电
EPD_WaitUntilIdle();                         // 等待 BUSY 释放 (LOW→HIGH)
EPD_Send_2(0x00, 0xBF, 0x0B);               // 面板设置
EPD_Send_1(0x30, 0x3C);                     // PLL 时钟 100Hz
EPD_Send_4(0x61, 1,144, 1,44);              // 分辨率: 400×300
EPD_Send_1(0x82, 0x12);                     // VCOM 设置
EPD_Send_1(0x50, 0x97);                     // VCOM 数据间隔
// 加载 LUT 波形表 (5组, 总长度 ~212 字节)
EPD_lut(0x20, 44, &lut_dc_4in2[0]);         // VCOM LUT
EPD_lut(0x21, 42, &lut_ww_4in2[0]);         // 白→白 LUT
EPD_lut(0x22, 42, &lut_bw_4in2[0]);         // 黑→白 LUT
EPD_lut(0x23, 42, &lut_wb_4in2[0]);         // 白→黑 LUT
EPD_lut(0x24, 42, &lut_bb_4in2[0]);         // 黑→黑 LUT
// 预填旧数据 (全白 0xFF)
EPD_SendCommand(0x10); // 旧数据寄存器
for(int i=0; i<400*300; i++) EPD_SendData(0xFF);
EPD_SendCommand(0x13); // 新数据寄存器 → 等待用户数据
```

### 3.6 显示触发

```cpp
// epd.h - EPD_showB()
EPD_SendCommand(0x12);  // DISPLAY_REFRESH
delay(100);
EPD_WaitUntilIdle();
// 刷新完成后自动关闭电源和深睡
EPD_Send_1(0x50, 0x17);
EPD_Send_1(0x82, 0x00);
EPD_Send_4(0x01, 0x02,0x00,0x00,0x00);
EPD_WaitUntilIdle();
EPD_SendCommand(0x02);  // POWER_OFF
```

---

## 4. 电源管理接口

### 4.1 电池电压读取

```cpp
// 文件: network.cpp
float readBatteryVoltage() {
    // 12位 ADC, 衰减 11dB (约 0-3.9V 量程)
    // 16次采样, 去掉最高/最低各2个, 取中位数平均
    // 使用 esp_adc_cal 进行 ADC 校准
    // 分压比补偿: 实际电压 = 采样电压 × 2
    
    analogReadResolution(12);         // 12位精度 (0-4095)
    analogSetAttenuation(ADC_11db);  // 11dB 衰减
    
    int readings[16];
    for (int i = 0; i < 16; i++) {
        readings[i] = analogRead(PIN_BAT_ADC); // GPIO0
        delayMicroseconds(100);
    }
    // 排序后取中段平均
    // esp_adc_cal_raw_to_voltage() 转换为毫伏
    // ×2 补偿分压比 → 真实电池电压(V)
}
```

### 4.2 深睡管理

```cpp
// 文件: main.cpp
static void enterDeepSleep(int minutes) {
    epdSleep();  // 先让墨水屏休眠

    // 定时器唤醒
    esp_sleep_enable_timer_wakeup(
        (uint64_t)minutes * 60ULL * 1000000ULL);  // 微秒

    // GPIO 唤醒 (按键, GPIO3, 低电平)
    // ESP32-C3 使用新 API
    esp_deep_sleep_enable_gpio_wakeup(
        1ULL << PIN_CFG_BTN,          // GPIO3
        ESP_GPIO_WAKEUP_GPIO_LOW);

    esp_deep_sleep_start();  // 进入深睡
}

// 唤醒原因检测
esp_sleep_wakeup_cause_t cause = esp_sleep_get_wakeup_cause();
// ESP_SLEEP_WAKEUP_TIMER  → 定时器唤醒
// ESP_SLEEP_WAKEUP_EXT1   → 按键唤醒
// ESP_SLEEP_WAKEUP_UNDEFINED → 上电冷启动
```

### 4.3 功耗参考

| 状态 | 功耗 |
|------|------|
| Deep Sleep | ~5µA |
| WiFi 连接 | ~80mA |
| 屏幕刷新 | ~40mA (持续 ~3秒) |
| 屏幕待机 | ~1µA |

---

## 5. 存储接口 (NVS)

```
// 文件: storage.cpp, 使用 Preferences 库
// 命名空间: "inksight"
//
// NVS Key               类型      说明
// ─────────────────────  ────────  ──────────────────────────
// ssid                   String    WiFi SSID (max 32)
// pass                   String    WiFi 密码 (max 64)
// server                 String    后端 URL (max 200)
// sleep_min              Int       刷新间隔分钟数 (10-1440)
// config_json            String    用户配置 JSON (max 2048)
// device_token           String    后端认证 token
// pair_code              String    配对码 (6位)
// retry_count            Int       失败重试计数 (0-5)
// cfg_version            Int       配置版本号 (当前=1)
```

---

## 6. LittleFS 文件系统

```cpp
// 文件: offline_cache.cpp
// 挂载: LittleFS.begin(true)  // true = 自动格式化
// 缓存文件: /cache.bmp
// 大小: IMG_BUF_LEN (15000 字节)

bool cacheInit();       // 初始化 LittleFS
bool cacheSave(buf,len);// 写入缓存
bool cacheLoad(buf,len);// 读取缓存
bool cacheExists();     // 检查缓存是否存在
```

---

## 7. 独立复用指南

### 7.1 最小化墨水屏项目 (无 WiFi)

只需要复制以下文件到新 PlatformIO 项目:

```
src/
├── config.h       ← 修改引脚定义, 删除网络相关
├── epd.h          ← 不变
├── epd4in2.h      ← 不变
├── epd_driver.h   ← 不变
├── epd_driver.cpp ← 不变
├── display.h      ← 可选 (文字渲染)
├── display.cpp    ← 可选
└── main.cpp       ← 重写
```

最小 `main.cpp` 示例:

```cpp
#include <Arduino.h>
#include "config.h"
#include "epd_driver.h"

uint8_t imgBuf[IMG_BUF_LEN];

void setup() {
    Serial.begin(115200);
    analogReadResolution(12);
    analogSetAttenuation(ADC_11db);
    gpioInit();
    epdInit();

    // 画个测试图案
    memset(imgBuf, 0xFF, IMG_BUF_LEN);  // 全白
    // ... 在 imgBuf 上绘图 ...
    epdDisplay(imgBuf);                  // 显示
    epdSleep();                          // 墨水屏休眠
}

void loop() { delay(60000); }
```

### 7.2 修改引脚

编辑 `config.h` 中的对应 define:

```cpp
#define PIN_EPD_MOSI   6    // 改为你的 GPIO
#define PIN_EPD_SCK    4
#define PIN_EPD_CS     7
#define PIN_EPD_DC     1
#define PIN_EPD_RST    2
#define PIN_EPD_BUSY   10
#define PIN_BAT_ADC    0
#define PIN_CFG_BTN    3
#define PIN_LED        5
```

### 7.3 切到硬件 SPI (更快)

如果要用硬件 SPI (ESP32-C3 的 SPI2), 需修改 `epd.h` 中的 `EpdSpiTransferCallback`:

```cpp
// 替换软件 bit-bang 为:
#include <SPI.h>
SPIClass epdSPI(FSPI);  // ESP32-C3 的 FSPI

void EpdSpiTransferCallback(byte data) {
    digitalWrite(PIN_SPI_CS, LOW);
    epdSPI.transfer(data);
    digitalWrite(PIN_SPI_CS, HIGH);
}
```

---

## 8. 固件版本与屏幕模式

| 编译宏 | BPP | 屏幕模式 | 说明 |
|--------|-----|----------|------|
| `EPD_BPP=1` | 1 | 黑白单色 | `epdDisplay()` 单通道刷新 |
| `EPD_BPP=2` | 2 | 三色(黑/白/红) | `epdDisplay2bpp()` 双通道刷新 |

在 `platformio.ini` 中切换 `-DEPD_BPP=1` / `-DEPD_BPP=2` 即可。

`bin/双色/` 和 `bin/三色/` 目录分别对应两种模式已编译的固件。

---

## 9. 注意事项

1. **屏幕排线脆弱** — 插拔时务必断电, FPC 连接器易损
2. **深睡前必须 `epdSleep()`** — 否则墨水屏持续耗电
3. **刷新间隔 ≥ 2分钟** — 过频全刷会损伤屏幕 (局刷无限制)
4. **SPI 是 3.3V** — 不要接 5V 电平
5. **ADC 量程 0-3.9V** — 电池经 2:1 分压后接入, 4.2V→2.1V 安全
6. **LUT 波形是屏幕匹配的** — 除非换屏幕型号, 不要修改
