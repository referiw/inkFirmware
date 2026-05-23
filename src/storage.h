#ifndef INKSIGHT_STORAGE_H
#define INKSIGHT_STORAGE_H

#include <Arduino.h>

// ── Runtime config variables (populated from NVS) ───────────
extern String cfgSSID;
extern String cfgPass;
extern String cfgServer;
extern int    cfgSleepMin;
extern String cfgConfigJson;
extern String cfgDeviceToken;
extern String cfgPendingPairCode;
extern String cfgStocks;
extern String cfgRenderHost;
extern int    cfgViewMode;    // 0=list, 1=chart

// ── NVS operations ──────────────────────────────────────────

// Load all config from NVS into runtime variables
void loadConfig();

// Save WiFi credentials to NVS
void saveWiFiConfig(const String &ssid, const String &pass);

// Save server URL to NVS
void saveServerUrl(const String &url);

// Save user config JSON to NVS (also extracts refreshInterval)
void saveUserConfig(const String &configJson);
void saveSleepMin(int minutes);
void saveStockConfig(const String &stocks, const String &host, int sleepMin);
void saveViewMode(int mode);

// Force portal on next boot (for long-press restart)
void setForcePortalFlag();
void clearForcePortalFlag();
bool getForcePortalFlag();

// Retry counter management
int  getRetryCount();
void setRetryCount(int count);
void resetRetryCount();

// One-time boot flag for first-install live mode
bool isFirstInstallLiveModePending();
void markFirstInstallLiveModeDone();

// Device token for backend auth
void saveDeviceToken(const String &token);
void clearDeviceToken();
void savePendingPairCode(const String &code);
void clearPendingPairCode();

#endif // INKSIGHT_STORAGE_H
