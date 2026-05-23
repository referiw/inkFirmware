#ifndef INKSIGHT_NETWORK_H
#define INKSIGHT_NETWORK_H

#include <Arduino.h>

extern bool g_userAborted;

// ── Time state ────────────────────────────────────────────
extern int curHour, curMin, curSec;

// ── WiFi ──────────────────────────────────────────────────
bool connectWiFi();

// ── HTTP ──────────────────────────────────────────────────
bool fetchBMP(bool nextMode = false, bool *isFallback = nullptr);
bool hasPendingRemoteAction(bool *shouldExitLive = nullptr);
bool postRuntimeMode(const char *mode);
void postConfigToBackend();
bool ensureDeviceToken();
bool postHeartbeat(bool force = false);

// ── Config flag helpers ───────────────────────────────────
bool fetchConfigFlags(bool *outFocusEnabled, bool *outAlwaysActive);
bool fetchFocusAlertBMP();

// ── Stock render ──────────────────────────────────────────

// Fetch 2bpp stock list bitmap from /render
bool fetchStockBitmap();

// Fetch candlestick chart from /chart for a specific code.
bool fetchChartBitmap(const String &code, const char *period = "m5");

// ── Battery ───────────────────────────────────────────────
float readBatteryVoltage();

// ── NTP time ──────────────────────────────────────────────
void syncNTP();
void tickTime();

#endif
