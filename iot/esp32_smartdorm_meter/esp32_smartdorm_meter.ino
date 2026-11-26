/*
 * ============================================================================
 * KESORN 2 SMART DORM - ESP32 + PZEM-004T v3.0 FIRMWARE
 * Module 4: Hybrid IoT Smart Meter & One-Click Auto Billing Pipeline
 * ============================================================================
 * 
 * การต่อสายวงจร (Hardware Wiring - สำคัญมาก):
 *   1. PZEM-004T ฝั่งไฟต่ำ (Low-Voltage Side ต่อกับ ESP32):
 *      - PZEM 5V (VCC) ---> ESP32 5V (VIN)
 *      - PZEM GND      ---> ESP32 GND
 *      - PZEM TX       ---> ESP32 GPIO 16 (RX2)  *** ห้ามต่อเข้าขา TX0/TX หลัก ***
 *      - PZEM RX       ---> ESP32 GPIO 17 (TX2)  *** ห้ามต่อเข้าขา RX0/RX หลัก ***
 * 
 *   2. PZEM-004T ฝั่งไฟสูง (High-Voltage 220V AC Side):
 *      - ขั้วสกรู L (Line) และ N (Neutral) ต้องต่อเข้ากับไฟบ้าน 220V AC 
 *        (เพราะวงจรออปโต้และชิปวัดไฟใน PZEM ต้องใช้ไฟจาก 220V เลี้ยงชิป จึงจะอ่านค่าแรงดันได้)
 *      - คล้องหม้อแปลง CT เข้ากับสายไฟ L (Line) 1 เส้นที่ต้องการวัดกระแส
 * 
 *   3. อุปกรณ์เสริม:
 *      - Built-in LED    ---> ESP32 GPIO 2
 * ============================================================================
 */

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <PZEM004Tv30.h>
#include <ArduinoJson.h>

// รองรับทั้ง ESP32 Arduino Core v2.x (esp_wpa2.h) และ v3.x (esp_eap_client.h)
#if __has_include("esp_eap_client.h")
  #include "esp_eap_client.h"
  #define WPA2_SET_IDENTITY(id, len)   esp_eap_client_set_identity((uint8_t *)(id), (len))
  #define WPA2_SET_USERNAME(user, len) esp_eap_client_set_username((uint8_t *)(user), (len))
  #define WPA2_SET_PASSWORD(pass, len) esp_eap_client_set_password((uint8_t *)(pass), (len))
  #define WPA2_ENABLE()                esp_wifi_sta_enterprise_enable()
  #define WPA2_DISABLE()               esp_wifi_sta_enterprise_disable()
#else
  #include "esp_wpa2.h"
  #define WPA2_SET_IDENTITY(id, len)   esp_wifi_sta_wpa2_ent_set_identity((uint8_t *)(id), (len))
  #define WPA2_SET_USERNAME(user, len) esp_wifi_sta_wpa2_ent_set_username((uint8_t *)(user), (len))
  #define WPA2_SET_PASSWORD(pass, len) esp_wifi_sta_wpa2_ent_set_password((uint8_t *)(pass), (len))
  #define WPA2_ENABLE()                esp_wifi_sta_wpa2_ent_enable()
  #define WPA2_DISABLE()               esp_wifi_sta_wpa2_ent_disable()
#endif

// ---------------- 1. ตั้งค่าการเชื่อมต่อ Wi-Fi และ Server ----------------
enum WifiType {
  WIFI_TYPE_PSK,
  WIFI_TYPE_ENTERPRISE,
  WIFI_TYPE_OPEN
};

struct WifiConfig {
  const char* ssid;
  const char* password;
  WifiType type;
  const char* username;  // สำหรับ Enterprise
  const char* identity;  // สำหรับ Enterprise
};

// รายการ Wi-Fi ที่รองรับ เรียงตามลำดับความสำคัญ (ตรวจสอบและเชื่อมต่ออันที่เจอสัญญาณก่อน)
const WifiConfig knownNetworks[] = {
  { "2k4pache",    "0636040550",   WIFI_TYPE_PSK,        nullptr,    nullptr },     // เครือข่ายหลักใหม่
  { "famui wifi",  "Zn@27124700",  WIFI_TYPE_ENTERPRISE, "66020228", "66020228" }, // WPA2-Enterprise มหาวิทยาลัย
  { "Buain_2.4G",  "2535372188",   WIFI_TYPE_PSK,        nullptr,    nullptr },     // เครือข่ายสำรอง 1
  { "Kesorn_Wifi", "",             WIFI_TYPE_OPEN,       nullptr,    nullptr }      // เครือข่ายสำรอง 2
};

const int TOTAL_NETWORKS = sizeof(knownNetworks) / sizeof(knownNetworks[0]);

const char* SERVER_URL    = "https://dev-kesorn.phannext.com/api/features/iot-meter";
const char* ROOM_NUMBER   = "101";
const char* DEVICE_ID     = "ESP32-PZEM-101";
const char* IOT_API_KEY   = "KESORN2-ESP32-SMARTMETER-2026";

// ---------------- 2. ตั้งค่าขาพิน GPIO บนบอร์ด ESP32 ---------------------
#define PZEM_RX_PIN   16  // GPIO 16 (RX2) ต่อเข้า TX ของ PZEM
#define PZEM_TX_PIN   17  // GPIO 17 (TX2) ต่อเข้า RX ของ PZEM
#define STATUS_LED    2

PZEM004Tv30 pzem(Serial2, PZEM_RX_PIN, PZEM_TX_PIN);

// ---------------- 3. ตัวแปรสถานะการทำงาน ---------------------------------
unsigned long telemetryIntervalMs = 3000;
unsigned long lastTelemetrySent = 0;

bool attemptConnect(const WifiConfig& net) {
  Serial.printf("\n[WiFi] 🔄 Attempting connection to '%s' (%s)...\n", 
                net.ssid, 
                net.type == WIFI_TYPE_ENTERPRISE ? "Enterprise 802.1X" : "WPA/WPA2-PSK");

  WiFi.disconnect(true);
  delay(100);
  WiFi.mode(WIFI_STA);

  if (net.type == WIFI_TYPE_ENTERPRISE) {
    WPA2_SET_IDENTITY(net.identity, strlen(net.identity));
    WPA2_SET_USERNAME(net.username, strlen(net.username));
    WPA2_SET_PASSWORD(net.password, strlen(net.password));
    WPA2_ENABLE();
    WiFi.begin(net.ssid);
  } else {
    WPA2_DISABLE();
    if (net.type == WIFI_TYPE_OPEN || strlen(net.password) == 0) {
      WiFi.begin(net.ssid);
    } else {
      WiFi.begin(net.ssid, net.password);
    }
  }

  int attempts = 0;
  while (WiFi.status() != WL_CONNECTED && attempts < 15) {
    delay(400);
    Serial.print(".");
    attempts++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("\n[WiFi] ✅ Connected successfully to: %s\n", WiFi.SSID().c_str());
    Serial.printf("[WiFi] IP: %s | RSSI: %d dBm | MAC: %s\n",
                  WiFi.localIP().toString().c_str(), WiFi.RSSI(), WiFi.macAddress().c_str());
    return true;
  }

  Serial.printf("\n[WiFi] ❌ Could not connect to '%s'\n", net.ssid);
  return false;
}

void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);

  // 1. ตรวจสอบการ Reconnect ด่วนก่อน
  if (WiFi.SSID().length() > 0) {
    Serial.printf("\n[WiFi] Reconnecting to last AP '%s'...", WiFi.SSID().c_str());
    WiFi.reconnect();
    int wait = 0;
    while (WiFi.status() != WL_CONNECTED && wait < 10) {
      delay(300);
      Serial.print(".");
      wait++;
    }
    if (WiFi.status() == WL_CONNECTED) {
      Serial.printf("\n[WiFi] ✅ Reconnected: %s (%s)\n", WiFi.SSID().c_str(), WiFi.localIP().toString().c_str());
      return;
    }
  }

  Serial.println("\n📡 [WiFi Multi] Scanning nearby networks to find available match...");
  int numFound = WiFi.scanNetworks();
  Serial.printf("📡 [WiFi Multi] Scan finished. Found %d APs in range.\n", numFound);

  // 2. ตรวจสอบ AP ที่สแกนเจอตามลำดับความสำคัญใน knownNetworks
  for (int i = 0; i < TOTAL_NETWORKS; i++) {
    for (int s = 0; s < numFound; s++) {
      if (WiFi.SSID(s) == knownNetworks[i].ssid) {
        Serial.printf("🔍 [WiFi Multi] Found target '%s' in air (RSSI: %d dBm). Connecting...\n", 
                      knownNetworks[i].ssid, WiFi.RSSI(s));
        if (attemptConnect(knownNetworks[i])) {
          WiFi.scanDelete();
          return;
        }
      }
    }
  }
  WiFi.scanDelete();

  // 3. Fallback: ทดลองเชื่อมต่อตาม priority
  Serial.println("⚠️ [WiFi Multi] No active match from scan. Trying direct fallback attempts...");
  for (int i = 0; i < TOTAL_NETWORKS; i++) {
    if (attemptConnect(knownNetworks[i])) {
      return;
    }
  }

  Serial.println("❌ [WiFi Multi] Failed to connect to any configured Wi-Fi network.");
}

void handleServerCommand(const String& cmd) {
  if (cmd.length() == 0 || cmd == "null") return;
  Serial.printf("⚡ [DOWNLINK COMMAND] Received from Kesorn Server: %s\n", cmd.c_str());

  if (cmd == "RESET_KWH_COUNTER") {
    pzem.resetEnergy();
    Serial.println("🔄 [PZEM] Energy counter reset executed!");
  } else if (cmd == "SET_INTERVAL_2S") {
    telemetryIntervalMs = 2000;
    Serial.println("⏱️ [CONFIG] Telemetry interval set to 2,000 ms");
  } else if (cmd == "SET_INTERVAL_5S") {
    telemetryIntervalMs = 5000;
    Serial.println("⏱️ [CONFIG] Telemetry interval set to 5,000 ms");
  } else if (cmd == "FORCE_READ_NOW") {
    lastTelemetrySent = 0;
  } else if (cmd == "REBOOT_ESP32") {
    Serial.println("♻️ [SYSTEM] Rebooting ESP32 now...");
    delay(500);
    ESP.restart();
  }
}

float lastKnownEnergyKwh = 0.0;

void sendTelemetryToServer() {
  if (WiFi.status() != WL_CONNECTED) {
    connectWiFi();
    if (WiFi.status() != WL_CONNECTED) return;
  }

  // 1. อ่านค่าจากโมดูล PZEM-004T v3.0 อย่างรวดเร็ว (ถ้าอ่านไม่ทันหรือไม่มีไฟ AC ให้ส่ง 0 ทันที)
  float voltage   = 0.0;
  float current   = 0.0;
  float power     = 0.0;
  float energy    = lastKnownEnergyKwh;
  float frequency = 0.0;
  float pf        = 0.0;
  bool isPzemConnected = false;

  float v = pzem.voltage();
  if (!isnan(v) && v > 40.0) {
    // เซนเซอร์พร้อมและมีไฟ AC เลี้ยง -> อ่านค่าจริง
    voltage = v;
    float c = pzem.current();
    float p = pzem.power();
    float e = pzem.energy();
    float f = pzem.frequency();
    float pfact = pzem.pf();

    current   = isnan(c) ? 0.0 : c;
    power     = isnan(p) ? 0.0 : p;
    frequency = isnan(f) ? 50.0 : f;
    pf        = isnan(pfact) ? 1.0 : pfact;
    
    if (!isnan(e) && e >= 0.0) {
      lastKnownEnergyKwh = e;
      energy = e;
    }
    isPzemConnected = true;
    Serial.printf("⚡ [PZEM] V: %.1f V | I: %.2f A | P: %.1f W | E: %.2f kWh\n",
                  voltage, current, power, energy);
  } else {
    // อ่านไม่ทัน / เซนเซอร์ไม่ตอบสนอง / ไม่มีไฟ AC -> ส่ง 0 ทั้งหมดทันที ไม่บล็อกลูป
    voltage   = 0.0;
    current   = 0.0;
    power     = 0.0;
    frequency = 0.0;
    pf        = 0.0;
    energy    = lastKnownEnergyKwh;
    isPzemConnected = false;
    Serial.println("⏱️ [PZEM] Read timeout/No AC -> Sending 0 to keep connection ONLINE.");
  }

  // 2. สร้าง JSON Payload ส่งไปยัง Next.js API (/api/features/iot-meter)
  StaticJsonDocument<512> doc;
  doc["action"]       = "esp32_telemetry";
  doc["apiKey"]       = IOT_API_KEY;
  doc["roomNumber"]   = ROOM_NUMBER;
  doc["deviceId"]     = DEVICE_ID;
  doc["voltage"]      = serialized(String(voltage, 1));
  doc["current"]      = serialized(String(current, 2));
  doc["power"]        = serialized(String(power, 0));
  doc["energyKwh"]    = serialized(String(energy, 2));
  doc["pf"]           = serialized(String(pf, 2));
  doc["frequency"]    = serialized(String(frequency, 1));
  doc["relayState"]   = relayStateOn ? "ON" : "OFF";
  doc["rssi"]         = WiFi.RSSI();
  doc["ip"]           = WiFi.localIP().toString();
  doc["mac"]          = WiFi.macAddress();
  doc["espStatus"]    = "ONLINE";
  doc["sensorStatus"] = isPzemConnected ? "PZEM_HARDWARE" : "WAITING_AC";
  doc["pzemStatus"]   = isPzemConnected ? "CONNECTED" : "WAITING_AC";

  String requestBody;
  serializeJson(doc, requestBody);

  WiFiClientSecure client;
  client.setInsecure(); // ข้ามการตรวจ SSL เพื่อความรวดเร็วและรองรับทุก Domain
  HTTPClient http;
  http.begin(client, SERVER_URL);
  http.setTimeout(2500); // ตั้ง Timeout สั้น 2.5 วินาที เพื่อให้ส่งข้อมูลต่อเนื่องไม่ค้าง
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-iot-api-key", IOT_API_KEY);

  int httpCode = http.POST(requestBody);
  if (httpCode > 0) {
    String response = http.getString();
    Serial.printf("[HTTP %d] Telemetry sent! (Room %s: ONLINE | PZEM: %s)\n",
                  httpCode, ROOM_NUMBER, isPzemConnected ? "CONNECTED" : "ZERO_FALLBACK");

    // ตรวจสอบคำสั่ง Downlink จากเซิร์ฟเวอร์
    StaticJsonDocument<512> resDoc;
    DeserializationError err = deserializeJson(resDoc, response);
    if (!err && resDoc.containsKey("command") && !resDoc["command"].isNull()) {
      String cmd = resDoc["command"].as<String>();
      handleServerCommand(cmd);
    }
  } else {
    Serial.printf("[HTTP ERROR] Failed to POST: %s (code %d)\n",
                  http.errorToString(httpCode).c_str(), httpCode);
  }
  http.end();
}

void setup() {
  Serial.begin(115200);
  pinMode(STATUS_LED, OUTPUT);
  digitalWrite(STATUS_LED, HIGH);

  Serial.println("\n====================================================");
  Serial.println("  KESORN 2 SMART DORM - ESP32 SMART METER NODE INIT ");
  Serial.println("  Room: 101 | PZEM Pins: RX=16, TX=17 ");
  Serial.println("  Feature: Multi-WiFi Scanner & Auto-Failover Enabled ");
  Serial.println("====================================================");

  connectWiFi();
}

void loop() {
  unsigned long now = millis();
  if (lastTelemetrySent == 0 || (now - lastTelemetrySent >= telemetryIntervalMs)) {
    lastTelemetrySent = now;
    sendTelemetryToServer();
  }
  delay(10);
}
