/**
 * Capability profile seeds.
 * IMPORTANT: these contain model *hints* only (labels, expected bands, notes).
 * Actual writable parameters always come from discovery on the live device tree.
 */
export interface SeedProfile {
  key: string;
  label: string;
  vendor: string | null;
  product_class: string | null;
  tr_root: string;
  slot_hints: Array<{ slot: number; label?: string; band?: string | null }>;
  feature_hints: Record<string, unknown>;
  notes: string;
}

export const PROFILES: SeedProfile[] = [
  {
    key: "tr098.zte.gm630",
    label: "ZTE GM630 (TR-098)",
    vendor: "ZTE",
    product_class: "GM630",
    tr_root: "InternetGatewayDevice",
    slot_hints: [
      { slot: 1, label: "SSID 1 (2.4 GHz)", band: "2.4GHz" },
      { slot: 5, label: "SSID 5 (5 GHz)", band: "5GHz" },
    ],
    feature_hints: { rssi: false, clientHostnames: true },
    notes:
      "Lapangan: hanya slot 1 dan 5 yang diekspos (indeks non-kontinu). Password tidak dilaporkan pada inform. Client table tersedia lewat AssociatedDevice dan Hosts.",
  },
  {
    key: "tr098.zte.gm220s",
    label: "ZTE GM220-S (TR-098)",
    vendor: "ZTE",
    product_class: "GM220-S",
    tr_root: "InternetGatewayDevice",
    slot_hints: [
      { slot: 1, label: "SSID 1", band: null },
      { slot: 2, label: "SSID 2", band: null },
      { slot: 3, label: "SSID 3", band: null },
      { slot: 4, label: "SSID 4", band: null },
    ],
    feature_hints: { rssi: false, clientHostnames: true },
    notes:
      "Jumlah slot bergantung firmware/board: V9.0.10 dengan HW V1.0 hanya mengekspos slot 1, firmware TM-V2.0.6/V8.0.6 mengekspos 1-4. Slot aktual selalu dideteksi per perangkat.",
  },
  {
    key: "tr098.nokia.f477v2",
    label: "Nokia F477V2 EPON (TR-098)",
    vendor: "Nokia",
    product_class: "F477V2",
    tr_root: "InternetGatewayDevice",
    slot_hints: [
      { slot: 1, label: "SSID 1", band: null },
      { slot: 2, label: "SSID 2", band: null },
      { slot: 3, label: "SSID 3", band: null },
      { slot: 4, label: "SSID 4", band: null },
    ],
    feature_hints: { rssi: false, clientHostnames: true },
    notes: "Empat slot SSID; serial pada DeviceInfo kosong sehingga diambil dari X_CU_SerialNumber/MAC.",
  },
  {
    key: "tr098.huawei.hg8245h5",
    label: "Huawei HG8245H5 (TR-098)",
    vendor: "Huawei",
    product_class: "HG8245H5",
    tr_root: "InternetGatewayDevice",
    slot_hints: [
      { slot: 1, label: "SSID 1", band: null },
      { slot: 2, label: "SSID 2", band: null },
      { slot: 3, label: "SSID 3", band: null },
    ],
    feature_hints: { rssi: true, clientHostnames: true },
    notes: "Satu-satunya model di jaringan ini yang melaporkan RSSI klien (X_HW_RSSI, X_HW_SingalQuality).",
  },
  {
    key: "tr098.zte.f460",
    label: "ZTE F460 (TR-098)",
    vendor: "ZTE",
    product_class: "F460",
    tr_root: "InternetGatewayDevice",
    slot_hints: [{ slot: 1, label: "SSID 1", band: null }],
    feature_hints: { rssi: false },
    notes: "Satu slot SSID pada firmware V6.0.3P1T1.",
  },
  {
    key: "tr098.zte.zxf609",
    label: "ZTE ZX-F609V9 (TR-098)",
    vendor: "ZTE",
    product_class: "ZX-F609V9",
    tr_root: "InternetGatewayDevice",
    slot_hints: [{ slot: 1, label: "SSID 1", band: null }],
    feature_hints: { rssi: false },
    notes:
      "Varian SIGMA (OUI 28C01B) tidak mengekspos LANDevice sama sekali sehingga WiFi tidak dapat dikelola dari ACS.",
  },
  {
    key: "tr098.rucks.zf7372",
    label: "Ruckus ZoneFlex ZF7372 (TR-098 AP)",
    vendor: "Ruckus Wireless",
    product_class: "ZoneFlex",
    tr_root: "InternetGatewayDevice",
    slot_hints: Array.from({ length: 8 }, (_, i) => ({ slot: i + 1, label: `SSID ${i + 1}`, band: null })),
    feature_hints: { rssi: true, clientHostnames: false },
    notes:
      "Perangkat AP (bukan ONT) dengan 8 SSID per LANDevice dan RSSI per station. Jangan diasumsikan setara ONT.",
  },
  {
    key: "tr098.generic",
    label: "Generik TR-098 (deteksi penuh dari perangkat)",
    vendor: null,
    product_class: null,
    tr_root: "InternetGatewayDevice",
    slot_hints: [],
    feature_hints: {},
    notes:
      "Fallback: slot, path, dan hak tulis sepenuhnya dideteksi dari pohon parameter perangkat saat refresh. Tanpa hint model.",
  },
];
