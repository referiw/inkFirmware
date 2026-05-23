#include "epd_driver.h"
#include "config.h"

#include "epd.h"

// ── GPIO initialization ─────────────────────────────────────

void gpioInit() {
  pinMode(PIN_CFG_BTN, INPUT_PULLUP);
  EPD_initSPI();
}

// ── EPD full init (standard mode) ──

void epdInit() {
#if EPD_BPP >= 2
  EPD_dispIndex = 1; // 多色模式
#else
  EPD_dispIndex = 0; // 黑白模式
#endif
  EPD_dispInit();
}

// ── EPD fast init ──

void epdInitFast() { epdInit(); }

// ── 黑白全刷 ───

void epdDisplay(const uint8_t *image) {

  int w = W / 8;
  epdInit();

  EPD_Reset();
  delay(100);
  EPD_dispInit();
  delay(100);

  EPD_SendCommand(0x10);
  delay(2);
  for (int i = 0; i < w * H; i++) {
    EPD_SendData(0xFF);
  }

  EPD_SendCommand(0x13);
  delay(2);
  for (int i = 0; i < w * H; i++) {
    EPD_SendData(image[i]);
  }

  EPD_dispMass[EPD_dispIndex].show();
}

// ── 黑白快刷 ────────────

void epdDisplayFast(const uint8_t *image) {
  int w = W / 8;
  epdInit();

  EPD_Reset();
  delay(100);
  EPD_dispInit();
  delay(100);

  EPD_SendCommand(0x10);
  delay(2);
  for (int i = 0; i < w * H; i++) {
    EPD_SendData(0xFF);
  }

  EPD_SendCommand(0x13);
  delay(2);
  for (int i = 0; i < w * H; i++) {
    EPD_SendData(image[i]);
  }

  EPD_dispMass[EPD_dispIndex].show();
}

// ── 黑白局刷 ─────────────────────────────────────

void epdPartialDisplay(uint8_t *data, int xStart, int yStart, int xEnd,
                       int yEnd) {
  int xS = xStart / 8;
  int xE = (xEnd - 1) / 8;
  int width = xE - xS + 1;
  int count = width * (yEnd - yStart);

  EPD_Send_1(0x3C, 0x80); // Border Waveform Control

  EPD_Send_2(0x21, 0x00, 0x00); // Display Update Control 1

  EPD_Send_1(0x3C, 0x80); // Border Waveform Control

  EPD_Send_2(0x44, xS & 0xFF, xE & 0xFF); // Set RAM X address range

  EPD_Send_4(0x45, yStart & 0xFF, (yStart >> 8) & 0xFF, (yEnd - 1) & 0xFF,
             ((yEnd - 1) >> 8) & 0xFF); // Set RAM Y address range

  EPD_Send_1(0x4E, xS & 0xFF); // Set RAM X address counter

  EPD_Send_2(0x4F, yStart & 0xFF,
             (yStart >> 8) & 0xFF); // Set RAM Y address counter

  EPD_SendCommand(0x24); // Write Black/White RAM
  for (int i = 0; i < count; i++) {
    EPD_SendData(data[i]);
  }

  EPD_Send_1(0x22, 0xFF); // Display Update Control 2 (partial)
  EPD_SendCommand(0x20);  // Activate Display Update Sequence
  EPD_WaitUntilIdle();
}

// ── EPD sleep ───────────────────────────────────────────────

void epdSleep() {
  EPD_SendCommand(0x10); // 深睡眠模式
  EPD_SendData(0x01);    // 进入深睡眠模式
  delay(200);
}

// ── 多色全刷 ───────────────────────────────────────

void epdDisplay2bpp(const uint8_t *image2bpp) {
  Serial.println("epdDisplay2bpp: starting");
  int w = W / 8;

  epdInit();

  static uint8_t blackBuf[W * H / 8]; // W×H 像素，每 8 个像素 1 字节
  static uint8_t redBuf[W * H / 8];

  // 将缓冲区初始化为白色（0xFF）
  memset(blackBuf, 0xFF, sizeof(blackBuf));
  memset(redBuf, 0x00, sizeof(redBuf));

  // 对 2bpp 数据中的每个像素进行处理
  for (int y = 0; y < H; y++) {
    for (int x = 0; x < W; x++) {
      // 计算 2bpp 数据中的索引值
      int index = (y * W + x) / 4;
      int bitOffset = ((y * W + x) % 4) * 2;

      // 从 2 位像素数据中提取颜色信息
      uint8_t color = (image2bpp[index] >> (6 - bitOffset)) & 0x03;
      // 将黄色（0b10）映射为红色（0b01）
      if (color == 0x02) {
        color = 0x01;
      }

      // 计算 2bpp 数据中的像素位置
      int bufIndex = y * w + (x / 8);
      int bitPos = x % 8;

      // 仅黑色像素为黑色，其他像素为白色
      if (color == 0x00) {
        // 设置黑色像素（在 EPD 中，0 表示黑色）
        blackBuf[bufIndex] &= ~(0x80 >> bitPos);
        // 确保对于黑色像素，红色通道不显示红色
        redBuf[bufIndex] |= (0x80 >> bitPos);
      } else if (color == 0x01) {
        // 设置红色像素（1 表示在电子纸设备中为红色）
        redBuf[bufIndex] |= (0x80 >> bitPos);
        // 确保对于红色像素，黑色通道显示为白色
        blackBuf[bufIndex] |= (0x80 >> bitPos);
      } else {
        // 对于白色（0x03）或其他颜色，确保两个通道均为白色
        blackBuf[bufIndex] |= (0x80 >> bitPos);
        redBuf[bufIndex] &= ~(0x80 >> bitPos);
      }
    }
  }

  // 写入黑色内存（0x10 用于黑色通道）
  EPD_SendCommand(0x10); // 数据开始传输（黑色通道）
  for (int i = 0; i < w * H; i++) {
    EPD_SendData(blackBuf[i]);
  }

  // 写入红色内存（红色通道使用 0x13）
  EPD_SendCommand(0x13); // 数据开始传输（红色通道）
  for (int i = 0; i < w * H; i++) {
    EPD_SendData(redBuf[i]);
  }
  // 显示更新
  EPD_dispMass[EPD_dispIndex].show();
  Serial.println("epdDisplay2bpp: done");
}
