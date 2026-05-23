// InkStock — ESP32-C3 三色墨水屏股票看板
// BOOT短按: 切换列表/图表 | BOOT长按: 配网模式

#include <Arduino.h>
#include <WiFi.h>

#include "config.h"
#include "epd_driver.h"
#include "display.h"
#include "network.h"
#include "storage.h"
#include "offline_cache.h"
#include "portal.h"
#include <WebServer.h>

// ── Shared framebuffers ────────────────────────────────────
uint8_t imgBuf[IMG_BUF_LEN];
uint8_t colorBuf[COLOR_BUF_LEN];
bool useColorBuf = false;

// ── View mode ──────────────────────────────────────────────
// -1 = stock list, 0..N-1 = chart for stock[N]
static int viewMode = -1;
static int stockCount = 0;           // number of configured stocks

// ── Multi-press detection ──────────────────────────────────
static int      pressCount = 0;
static unsigned long lastPressTime = 0;
static const unsigned long MULTI_PRESS_WINDOW = 600; // ms

// ── Wakeup reason ──────────────────────────────────────────

enum class WakeupReason { POWER_ON, TIMER, BUTTON, UNKNOWN };

static WakeupReason detectWakeupReason() {
    esp_sleep_wakeup_cause_t cause = esp_sleep_get_wakeup_cause();
    switch (cause) {
        case ESP_SLEEP_WAKEUP_TIMER:  return WakeupReason::TIMER;
        case ESP_SLEEP_WAKEUP_EXT1:   return WakeupReason::BUTTON;
        default:                       return WakeupReason::POWER_ON;
    }
}

// ── State ──────────────────────────────────────────────────

enum class DeviceState : uint8_t { BOOT, PORTAL, DISPLAYING };

struct DeviceContext {
    DeviceState state = DeviceState::BOOT;
    WakeupReason wakeReason = WakeupReason::POWER_ON;
    unsigned long btnPressStart = 0;
    unsigned long displayedAt = 0;
    int  pendingAction = 0; // 0=none, 1=single, 2=double, 3=triple
};

static DeviceContext ctx;

// ── LED ────────────────────────────────────────────────────

static void ledInit() {
    pinMode(PIN_LED, OUTPUT);
    digitalWrite(PIN_LED, LOW);
}
static void ledBlink(int n, int ms) {
    for (int i = 0; i < n; i++) {
        digitalWrite(PIN_LED, HIGH); delay(ms);
        digitalWrite(PIN_LED, LOW);  delay(ms);
    }
}

// ── Banner (fallback display) ──────────────────────────────

static void showBanner(const char *l1, const char *l2) {
    memset(imgBuf, 0xFF, IMG_BUF_LEN);
    int s = 2;
    if (l1) { int x = (W - (int)strlen(l1) * (5*s+s) + s) / 2; if (x < 4) x = 4; drawText(l1, x, H*20/100, s); }
    if (l2) { int x = (W - (int)strlen(l2) * (5*s+s) + s) / 2; if (x < 4) x = 4; drawText(l2, x, H*50/100, s); }
    epdDisplay(imgBuf);
}

// ── Content fetch + display helpers ────────────────────────

#include <LittleFS.h>

static bool saveToFile(const char *path, const uint8_t *buf, int len) {
    File f = LittleFS.open(path, "w");
    if (!f) return false;
    f.write(buf, len);
    f.close();
    return true;
}

static bool loadFromFile(const char *path, uint8_t *buf, int len) {
    File f = LittleFS.open(path, "r");
    if (!f) return false;
    size_t n = f.readBytes((char *)buf, len);
    f.close();
    return (int)n == len;
}

// Get stock code at index from cfgStocks
static String getStockCode(int idx) {
    String stocks = cfgStocks;
    stocks.trim();
    int s = 0, cnt = 0;
    while (s < stocks.length() && cnt < idx) {
        if (stocks.indexOf(',', s) < 0) break;
        s = stocks.indexOf(',', s) + 1;
        cnt++;
    }
    int e = stocks.indexOf(',', s);
    if (e < 0) e = stocks.length();
    String code = stocks.substring(s, e);
    code.trim();
    return code;
}

static int countStocks() {
    String s = cfgStocks; s.trim();
    if (s.length() == 0) return 0;
    int n = 1;
    for (int i = 0; i < s.length(); i++) if (s[i] == ',') n++;
    return n;
}

static bool doStockList() {
    Serial.println("[FETCH] Stock list...");
    if (fetchStockBitmap()) {
        smartDisplay(imgBuf);
        saveToFile("/list_cache.bin", colorBuf, COLOR_BUF_LEN);
        ledBlink(1, 500);
        return true;
    }
    return false;
}

static bool doChart(int stockIdx) {
    String code = getStockCode(stockIdx);
    Serial.printf("[FETCH] Chart #%d: %s\n", stockIdx, code.c_str());
    if (code.length() > 0 && fetchChartBitmap(code, "m5")) {
        smartDisplay(imgBuf);
        saveToFile("/chart_cache.bin", colorBuf, COLOR_BUF_LEN);
        ledBlink(1, 500);
        return true;
    }
    return false;
}

static bool fetchAndDisplay() {
    bool ok;
    if (viewMode >= 0) {
        ok = doChart(viewMode);
        if (!ok) {
            if (loadFromFile("/chart_cache.bin", colorBuf, COLOR_BUF_LEN)) {
                useColorBuf = true;
                smartDisplay(imgBuf);
            } else {
                showBanner("NO CHART DATA", "Check render server");
            }
        }
    } else {
        ok = doStockList();
        if (!ok) {
            if (loadFromFile("/list_cache.bin", colorBuf, COLOR_BUF_LEN)) {
                useColorBuf = true;
                smartDisplay(imgBuf);
            } else {
                showBanner("NO DATA", "Check render server");
            }
        }
    }
    return ok;
}

// ── Button handler (multi-press) ───────────────────────────

static void checkButton() {
    bool pressed = (digitalRead(PIN_CFG_BTN) == LOW);

    if (pressed) {
        if (ctx.btnPressStart == 0) {
            ctx.btnPressStart = millis();
        } else {
            unsigned long hold = millis() - ctx.btnPressStart;
            if (hold >= 2000) {
                // Long hold → portal immediately
                Serial.println("[BTN] Long press → portal");
                setForcePortalFlag();
                ctx.btnPressStart = 0;
                pressCount = 0;
                delay(200);
                ESP.restart();
            }
        }
    } else {
        if (ctx.btnPressStart != 0) {
            unsigned long dur = millis() - ctx.btnPressStart;
            ctx.btnPressStart = 0;
            if (dur >= 50 && dur < 2000) {
                pressCount++;
                lastPressTime = millis();
                Serial.printf("[BTN] Press #%d\n", pressCount);
                ledBlink(1, 80);
            }
        }
        // Check if multi-press window expired
        if (pressCount > 0 && millis() - lastPressTime >= MULTI_PRESS_WINDOW) {
            ctx.pendingAction = pressCount;
            pressCount = 0;
        }
    }
}

// ── Deep sleep ─────────────────────────────────────────────

static void enterDeepSleep(int minutes) {
    epdSleep();
    Serial.printf("[SLEEP] %d min\n", minutes);
    Serial.flush();
    esp_sleep_enable_timer_wakeup((uint64_t)minutes * 60ULL * 1000000ULL);
    const uint64_t mask = 1ULL << PIN_CFG_BTN;
    #if CONFIG_IDF_TARGET_ESP32C3 || CONFIG_IDF_TARGET_ESP32S3
        esp_deep_sleep_enable_gpio_wakeup(mask, ESP_GPIO_WAKEUP_GPIO_LOW);
    #else
        esp_sleep_enable_ext1_wakeup(mask, ESP_EXT1_WAKEUP_ANY_LOW);
    #endif
    esp_deep_sleep_start();
}

// ── Portal check ───────────────────────────────────────────

static bool enterPortalIfNeeded() {
    bool forcePortal = getForcePortalFlag();
    if (digitalRead(PIN_CFG_BTN) == LOW) {
        delay(400);
        if (digitalRead(PIN_CFG_BTN) == LOW) forcePortal = true;
    }
    if (forcePortal || cfgSSID.length() == 0) {
        clearForcePortalFlag();
        Serial.println(forcePortal ? "[PORTAL] Button held" : "[PORTAL] No WiFi config");
        String mac = WiFi.macAddress();
        String ap = "InkStock-" + mac.substring(mac.length() - 5);
        ap.replace(":", "");
        showSetupScreen(ap.c_str());
        startCaptivePortal();
        ctx.state = DeviceState::PORTAL;
        return true;
    }
    return false;
}

// ═══════════════════════════════════════════════════════════
// setup()
// ═══════════════════════════════════════════════════════════

static const unsigned long IDLE_TIMEOUT_MS = 10000; // 10s idle before sleep

void setup() {
    Serial.begin(115200);
    delay(500);
    Serial.println("\n=== InkStock ===");

    analogReadResolution(12);
    analogSetAttenuation(ADC_11db);
    gpioInit();
    ledInit();
    epdInit();
    cacheInit();

    loadConfig();
    stockCount = countStocks();
    viewMode = cfgViewMode;  // restore last view
    if (viewMode >= stockCount) viewMode = -1; // clamp
    ctx.wakeReason = detectWakeupReason();

    Serial.printf("[BOOT] Wake=%d view=%d stocks=%d\n",
                  (int)ctx.wakeReason, viewMode, stockCount);

    // Portal?
    if (enterPortalIfNeeded()) return;

    // Button wake → advance to next view
    if (ctx.wakeReason == WakeupReason::BUTTON) {
        if (stockCount > 0) {
            viewMode++;
            if (viewMode >= stockCount) viewMode = -1; // wrap to list
        }
        saveViewMode(viewMode);
        Serial.printf("[BOOT] Button wake → view %d\n", viewMode);
    }

    // Connect WiFi
    Serial.println("[BOOT] WiFi...");
    ledBlink(2, 200);
    if (!connectWiFi()) {
        Serial.println("[BOOT] WiFi failed — long press BOOT to reconfigure");
        // Try load appropriate cache
        const char *cachePath = (viewMode == 1) ? "/chart_cache.bin" : "/list_cache.bin";
        if (loadFromFile(cachePath, colorBuf, COLOR_BUF_LEN)) {
            useColorBuf = true;
            smartDisplay(imgBuf);
        } else {
            showBanner("WiFi FAILED", "Hold BOOT 2s -> config");
        }
        ctx.state = DeviceState::DISPLAYING;
        ctx.displayedAt = millis();
        return;
    }

    // Fetch + display
    ledBlink(3, 150);
    fetchAndDisplay();

    WiFi.disconnect(true);
    WiFi.mode(WIFI_OFF);

    ctx.state = DeviceState::DISPLAYING;
    ctx.displayedAt = millis();
    Serial.printf("[BOOT] Displayed view %d, waiting %ds...\n",
                  viewMode, (int)(IDLE_TIMEOUT_MS / 1000));
}

// ═══════════════════════════════════════════════════════════
// loop()
// ═══════════════════════════════════════════════════════════

void loop() {
    // Portal
    if (ctx.state == DeviceState::PORTAL) {
        handlePortalClients();
        checkButton();
        if (ctx.pendingAction >= 3) {
            ctx.pendingAction = 0;
            setForcePortalFlag();
            ESP.restart();
        }
        delay(5);
        return;
    }

    checkButton();

    // Multi-press actions
    if (ctx.pendingAction > 0) {
        int action = ctx.pendingAction;
        ctx.pendingAction = 0;

        if (action == 1) {
            // Single press → next view
            if (stockCount > 0) {
                viewMode++;
                if (viewMode >= stockCount) viewMode = -1;
            }
            saveViewMode(viewMode);
            Serial.printf("[BTN] Single → view %d\n", viewMode);
        } else if (action == 2) {
            // Double press → back to stock list
            viewMode = -1;
            saveViewMode(viewMode);
            Serial.println("[BTN] Double → stock list");
        } else {
            // Triple press → portal
            Serial.println("[BTN] Triple → portal");
            setForcePortalFlag();
            delay(200);
            ESP.restart();
        }

        // Reconnect and fetch new view
        if (connectWiFi()) {
            ledBlink(2, 150);
            fetchAndDisplay();
            WiFi.disconnect(true);
            WiFi.mode(WIFI_OFF);
            ctx.displayedAt = millis();
        } else {
            ledBlink(5, 60);
        }
    }

    // Idle timeout → sleep
    if (ctx.state == DeviceState::DISPLAYING) {
        if (millis() - ctx.displayedAt >= IDLE_TIMEOUT_MS) {
            Serial.println("[IDLE] Timeout, sleeping...");
            enterDeepSleep(cfgSleepMin);
        }
    }

    delay(50);
}
