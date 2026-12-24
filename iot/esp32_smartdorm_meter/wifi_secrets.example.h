// Wi-Fi ของ ESP32 (เรียงตามลำดับความสำคัญ: เชื่อมต่ออันที่เจอสัญญาณก่อน)
// { ssid, password, type, username (Enterprise), identity (Enterprise) }
// คัดลอกไฟล์นี้เป็น wifi_secrets.h (ไฟล์นั้นไม่ถูก commit) แล้วแก้ค่าเป็นของจริง
const WifiConfig knownNetworks[] = {
  { "YOUR_WIFI_SSID",  "YOUR_WIFI_PASSWORD", WIFI_TYPE_PSK,        nullptr,         nullptr },          // เครือข่ายหลัก
  { "ENTERPRISE_SSID", "YOUR_PASSWORD",      WIFI_TYPE_ENTERPRISE, "YOUR_USERNAME", "YOUR_IDENTITY" },  // WPA2-Enterprise
  { "OPEN_SSID",       "",                   WIFI_TYPE_OPEN,       nullptr,         nullptr }           // เครือข่ายเปิด
};
