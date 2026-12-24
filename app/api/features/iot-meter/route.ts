import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/authz';
import { bangkokDate, getPaymentInfo, getRates } from '@/lib/billing';
import { cycleFor, issueMonthlyBill, maxAllowedCycle, recordReading } from '@/lib/meters';
import {
  createInitialSmartMeterFleet,
  computeInstantElectricalMetrics,
  executeAutoBillingCalculation,
  ELECTRIC_RATE_THB,
  type SmartMeterRoomNode,
  type Esp32CommandItem,
  type Esp32CommandType,
  type Esp32TelemetryLog,
  type AutoBillingPipelineResult,
} from '@/lib/features/iot-smart-meter';

// Persistent global state across HMR reloads for continuous simulated IoT fleet
interface IotGlobalState {
  fleet: SmartMeterRoomNode[];
  commandQueue: Esp32CommandItem[];
  telemetryLogs: Esp32TelemetryLog[];
  lastSimTickAt: number;
  dbSyncedAt: number;
  simTimer?: ReturnType<typeof setInterval>;
}

const g = globalThis as unknown as { __smartdomIotState?: IotGlobalState };

if (!g.__smartdomIotState) {
  g.__smartdomIotState = {
    fleet: createInitialSmartMeterFleet(),
    commandQueue: [
      {
        id: 'CMD-INIT-101',
        roomNumber: '101',
        deviceId: 'ESP32-PZEM-101',
        command: 'FORCE_READ_NOW',
        status: 'EXECUTED',
        createdAt: new Date(Date.now() - 180000).toISOString(),
        deliveredAt: new Date(Date.now() - 177000).toISOString(),
        note: 'ซิงก์ค่าเริ่มต้นจากโหนด ESP32 ห้อง 101 สำเร็จ',
      },
    ],
    telemetryLogs: [
      {
        id: 'TEL-SEED-101',
        timestamp: new Date(Date.now() - 15000).toISOString(),
        roomNumber: '101',
        deviceId: 'ESP32-PZEM-101',
        source: 'ESP32_HARDWARE',
        voltage: 228.6,
        current: 6.32,
        powerWatt: 1380,
        energyKwh: 1568.9,
        powerFactor: 0.95,
        frequencyHz: 50.0,
        relayState: 'ON',
        wifiRssi: -54,
        ipAddress: '192.168.1.101',
      },
    ],
    lastSimTickAt: 0,
    dbSyncedAt: 0,
  };
}

const iotState = g.__smartdomIotState;
let smartMeterFleet: SmartMeterRoomNode[] = iotState.fleet;
let commandQueue: Esp32CommandItem[] = iotState.commandQueue;
let telemetryLogs: Esp32TelemetryLog[] = iotState.telemetryLogs;

let latestPipelineResult: AutoBillingPipelineResult | null = null;

// ── commit 29 security ──────────────────────────────────────────────────────────────────────────────────────────────
// - an ESP32 sends with the key in env IOT_DEVICE_KEY (header x-iot-api-key); no key in the code, never sent back
// - relay commands, setting a meter number and auto billing: owner / manager only; the lab view: + researcher
// - a bill is made only from a reading an ESP32 really sent this cycle (rates from the settings table, a Draft bill
//   through lib/meters like the meter page) — never from simulated numbers
/** Last energy reading each room's ESP32 really sent (authenticated device packets only) */
const realEnergyByRoom = new Map<string, { kwh: number; at: string }>();

function deviceKeyProblem(req: NextRequest, body?: any): NextResponse | null {
  const expected = process.env.IOT_DEVICE_KEY || '';
  if (!expected) {
    return NextResponse.json({ success: false, message: 'ยังไม่ได้ตั้งค่า IOT_DEVICE_KEY บนเซิร์ฟเวอร์' }, { status: 503 });
  }
  const given = String(req.headers.get('x-iot-api-key') || body?.apiKey || '');
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ success: false, message: 'Invalid IoT API Key (x-iot-api-key ไม่ถูกต้อง)' }, { status: 401 });
  }
  return null;
}

const STAFF_ONLY = ['owner', 'manager'] as const;
const LAB_VIEW = ['owner', 'manager', 'researcher'] as const;

/**
 * ESP32 room → room number in the system, from IOT_DEVICE_ROOMS (31 b1), e.g. "101:T01" or "101:T01,102:5".
 * A device room not listed here is never billed.
 */
function deviceRoomMap(): Map<string, string> {
  const map = new Map<string, string>();
  for (const pair of String(process.env.IOT_DEVICE_ROOMS || '').split(',')) {
    const [device, room] = pair.split(':').map((x) => x.trim());
    if (device && room) map.set(device, room);
  }
  return map;
}
const STAFF_ACTIONS = new Set(['esp32_command', 'set_meter_reading', 'run_auto_billing_pipeline', 'execute_auto_billing']);
let room101HardwareBaseKwh = 367.50;
let room101LatestRawPzemKwh = 168.58;

function buildFleetSummary(rooms: SmartMeterRoomNode[], electricRate: number = ELECTRIC_RATE_THB) {
  const totalLoadWatt = rooms.reduce((sum, r) => sum + r.activePowerWatt, 0);
  const totalMonthlyKwh = Number(
    rooms.reduce((sum, r) => sum + Math.max(0, r.currentMeterKwh - r.previousMonthKwh), 0).toFixed(2)
  );
  const estimatedElectricRevenue = Number((totalMonthlyKwh * electricRate).toFixed(2));
  const hardwareConnectedCount = rooms.filter((r) => r.esp32Meta.isHardwareConnected).length;
  const activeRelaysCount = rooms.filter((r) => r.relayState === 'ON').length;
  const highLoadRooms = rooms.filter(
    (r) => r.activePowerWatt >= 3500 || r.monthlyUnitsKwh >= 250
  ).map((r) => r.roomNumber);

  return {
    totalRooms: rooms.length,
    occupiedRoomsCount: rooms.filter((r) => r.occupancyStatus === 'OCCUPIED').length,
    totalLoadWatt,
    totalLoadKw: Number((totalLoadWatt / 1000).toFixed(2)),
    totalMonthlyKwh,
    estimatedElectricRevenue,
    hardwareConnectedCount,
    activeRelaysCount,
    highLoadRooms,
  };
}

function evaluateFleetLiveness(rooms: SmartMeterRoomNode[], forceTick = false): SmartMeterRoomNode[] {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const shouldTick = forceTick || now - iotState.lastSimTickAt >= 2500;
  if (shouldTick) iotState.lastSimTickAt = now;

  return rooms.map((r, idx) => {
    const isOn = r.relayState !== 'OFF';
    const isOccupied = r.occupancyStatus === 'OCCUPIED';

    // Gentle realistic live simulation for every room
    const baseWatt = !isOn ? 0 : isOccupied ? Math.max(180, r.activePowerWatt || 350 + (idx % 5) * 180) : 6;
    const jitter = shouldTick && isOn ? Math.round((Math.random() - 0.48) * (isOccupied ? 45 : 4)) : 0;
    const nextWatt = Math.max(0, baseWatt + jitter);
    const nextVoltage = isOn ? Number((227 + (Math.random() - 0.5) * 3).toFixed(1)) : 0;
    const nextPf = isOn && nextWatt > 0 ? Number((0.92 + Math.random() * 0.06).toFixed(2)) : 0;
    const nextCurrent = isOn && nextVoltage > 0 ? Number((nextWatt / (nextVoltage * (nextPf || 0.95))).toFixed(2)) : 0;
    const deltaKwh = shouldTick && isOn && nextWatt > 0 ? Number(((nextWatt / 1000) * (3 / 3600) * 12).toFixed(3)) : 0;
    const nextKwh = Number((r.currentMeterKwh + deltaKwh).toFixed(2));
    const nextMonthly = Math.max(0, Number((nextKwh - r.previousMonthKwh).toFixed(2)));

    if (shouldTick) {
      telemetryLogs.unshift({
        id: `SIM-${r.roomNumber}-${now}-${idx}`,
        timestamp: nowIso,
        roomNumber: r.roomNumber,
        deviceId: r.deviceId || `ESP32-SIM-${r.roomNumber}`,
        source: 'SIMULATOR_ENGINE',
        voltage: nextVoltage,
        current: nextCurrent,
        powerWatt: nextWatt,
        energyKwh: nextKwh,
        powerFactor: nextPf,
        frequencyHz: 50.0,
        relayState: r.relayState,
        wifiRssi: -48 - (idx % 18),
        ipAddress: r.esp32Meta.ipAddress || `192.168.1.${100 + idx}`,
      });
    }

    return {
      ...r,
      voltage: nextVoltage,
      current: nextCurrent,
      activePowerWatt: nextWatt,
      powerFactor: nextPf,
      currentMeterKwh: nextKwh,
      monthlyUnitsKwh: nextMonthly,
      esp32Meta: {
        ...r.esp32Meta,
        isHardwareConnected: true,
        espStatus: 'ONLINE' as const,
        pzemStatus: 'CONNECTED' as const,
        lastHardwarePacketAt: nowIso,
        lastUpdatedAt: nowIso,
      },
    };
  });
}

function tickSimulation() {
  smartMeterFleet = evaluateFleetLiveness(smartMeterFleet, true);
  iotState.fleet = smartMeterFleet;
  if (telemetryLogs.length > 600) {
    telemetryLogs = telemetryLogs.slice(0, 600);
    iotState.telemetryLogs = telemetryLogs;
  }
}

if (!iotState.simTimer) {
  // Seed an initial continuous tick immediately and keep running every 3s
  tickSimulation();
  iotState.simTimer = setInterval(tickSimulation, 3000);
}

async function syncDbRoomsToFleet(fleet: SmartMeterRoomNode[]) {
  const now = Date.now();
  if (now - iotState.dbSyncedAt < 30000) return;
  iotState.dbSyncedAt = now;

  try {
    const sql = getDb();
    const dbRooms = await sql`
      SELECT r.id, r.room_number, r.floor, r.price, r.status, r.room_type,
             c.start_meter_reading, t.name AS tenant_name,
             (SELECT m.current_reading FROM meter_readings m
              WHERE m.room_id = r.id AND m.type IN ('Electricity', 'Electric', 'electric') AND m.current_reading IS NOT NULL
              ORDER BY m.id DESC LIMIT 1) AS latest_db_kwh
      FROM rooms r
      LEFT JOIN contracts c ON c.id = (
        SELECT c2.id FROM contracts c2
        WHERE c2.room_id = r.id AND c2.status IN ('Active', 'MoveOutPending')
        ORDER BY c2.id DESC LIMIT 1
      )
      LEFT JOIN tenants t ON t.id = c.tenant_id
    `;

    for (const dbr of dbRooms) {
      const roomNum = String(dbr.room_number).trim();
      const st = String(dbr.status || '').toLowerCase();
      const occ: SmartMeterRoomNode['occupancyStatus'] =
        st === 'occupied' || st === 'booked' ? 'OCCUPIED' : st === 'maintenance' ? 'MAINTENANCE' : 'AVAILABLE';
      const dbBaseKwh =
        dbr.latest_db_kwh !== null && dbr.latest_db_kwh !== undefined
          ? Number(dbr.latest_db_kwh)
          : dbr.start_meter_reading !== null && dbr.start_meter_reading !== undefined
          ? Number(dbr.start_meter_reading)
          : null;

      const existing = fleet.find((r) => String(r.roomNumber).trim().toLowerCase() === roomNum.toLowerCase());
      if (existing) {
        existing.occupancyStatus = occ;
        existing.tenantName = dbr.tenant_name ? String(dbr.tenant_name) : existing.tenantName;
        existing.rentPrice = Number(dbr.price) || existing.rentPrice;
        existing.nodeMode = 'SMART_SIMULATOR';
        if (dbBaseKwh !== null && (existing.currentMeterKwh <= dbBaseKwh || existing.currentMeterKwh > dbBaseKwh + 185)) {
          const simUnits = occ === 'OCCUPIED' ? 38 + (Number(dbr.id || 1) % 6) * 12 : 1.5;
          existing.previousMonthKwh = Number(dbBaseKwh.toFixed(2));
          existing.currentMeterKwh = Number((dbBaseKwh + simUnits).toFixed(2));
          existing.monthlyUnitsKwh = Number(simUnits.toFixed(2));
        }
      } else {
        const idx = fleet.length;
        const initWatt = occ === 'OCCUPIED' ? 320 + (idx % 5) * 160 : 6;
        const simUnits = occ === 'OCCUPIED' ? 38 + (idx % 6) * 12 : 1.5;
        const prevKwh = dbBaseKwh !== null ? Number(dbBaseKwh.toFixed(2)) : Number((1000 + idx * 45).toFixed(2));
        const initKwh = Number((prevKwh + simUnits).toFixed(2));
        fleet.push({
          roomNumber: roomNum,
          floor: (Number(dbr.floor) || 1) as 1 | 2,
          roomType: String(dbr.room_type || '').toLowerCase().includes('fan') ? 'ห้องพัดลม' : 'ห้องแอร์',
          occupancyStatus: occ,
          tenantName: dbr.tenant_name ? String(dbr.tenant_name) : null,
          rentPrice: Number(dbr.price) || 3000,
          nodeMode: 'SMART_SIMULATOR',
          deviceId: `ESP32-SIM-${roomNum}`,
          loadProfile: occ === 'OCCUPIED' ? 'STANDARD' : 'VACANT',
          voltage: 228.2,
          current: Number((initWatt / (228.2 * 0.95)).toFixed(2)),
          activePowerWatt: initWatt,
          powerFactor: 0.95,
          frequencyHz: 50.0,
          previousMonthKwh: prevKwh,
          currentMeterKwh: initKwh,
          monthlyUnitsKwh: Number((initKwh - prevKwh).toFixed(2)),
          waterPreviousM3: 10,
          waterCurrentM3: 12,
          waterUnitsUsed: 2,
          relayState: 'ON',
          appliances: { acOn: occ === 'OCCUPIED', waterHeaterOn: false, pcLoadOn: false, faultOverload: false },
          esp32Meta: {
            macAddress: `24:6F:28:AA:00:${String(idx + 10).padStart(2, '0')}`,
            ipAddress: `192.168.1.${100 + (idx % 120)}`,
            wifiRssi: -52 - (idx % 12),
            firmwareVersion: 'v2.7.0-SIM',
            samplingIntervalMs: 3000,
            isHardwareConnected: true,
            lastHardwarePacketAt: new Date().toISOString(),
            lastUpdatedAt: new Date().toISOString(),
            pendingCommand: null,
            espStatus: 'ONLINE',
            pzemStatus: 'CONNECTED',
          },
        });
      }
    }
  } catch (dbe) {
    console.warn('Sync DB rooms to IoT fleet warn:', dbe);
  }
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const pollDeviceId = searchParams.get('deviceId');
  const pollRoom = searchParams.get('roomNumber');

  // Lightweight polling endpoint if an ESP32 polls via HTTP GET (device key required)
  if (pollDeviceId || pollRoom) {
    const bad = deviceKeyProblem(req);
    if (bad) return bad;
    const queued = commandQueue.find(
      (c) =>
        c.status === 'QUEUED' &&
        (c.deviceId === pollDeviceId || c.roomNumber === pollRoom)
    );
    if (queued) {
      queued.status = 'EXECUTED';
      queued.deliveredAt = new Date().toISOString();
    }
    return NextResponse.json({
      success: true,
      command: queued ? queued.command : null,
      commandId: queued ? queued.id : null,
      serverTime: new Date().toISOString(),
    });
  }

  const guard = await requireRole([...LAB_VIEW]);
  if ('response' in guard) return guard.response;

  await syncDbRoomsToFleet(smartMeterFleet);
  smartMeterFleet = evaluateFleetLiveness(smartMeterFleet);
  iotState.fleet = smartMeterFleet;
  if (telemetryLogs.length > 600) {
    telemetryLogs = telemetryLogs.slice(0, 600);
    iotState.telemetryLogs = telemetryLogs;
  }
  const rates = await getRates(getDb());

  const logsRoom = searchParams.get('logsRoom');
  const returnedLogs = logsRoom
    ? telemetryLogs
        .filter((l) => String(l.roomNumber).toUpperCase() === logsRoom.trim().toUpperCase())
        .slice(0, 40)
    : telemetryLogs.slice(0, 60);

  return NextResponse.json({
    success: true,
    summary: buildFleetSummary(smartMeterFleet, rates.electricityPerUnit),
    rooms: smartMeterFleet,
    commandQueue: commandQueue.slice(0, 20),
    telemetryLogs: returnedLogs,
    latestPipelineResult,
    iotKeyConfigured: Boolean(process.env.IOT_DEVICE_KEY),
    realReadings: Object.fromEntries(realEnergyByRoom),
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action } = body;

    let fromDevice = false;
    if (action === 'esp32_telemetry') {
      const bad = deviceKeyProblem(req, body);
      if (bad) return bad;
      fromDevice = true;
    } else if (action === 'simulate_esp32_packet') {
      // The lab's "simulate an ESP32 packet" button: signed-in lab users, not on production, never a real reading
      if (process.env.NODE_ENV === 'production') {
        return NextResponse.json({ success: false, message: 'ปิดการจำลองแพ็กเก็ต ESP32 บนเซิร์ฟเวอร์จริง' }, { status: 403 });
      }
      const g = await requireRole([...LAB_VIEW]);
      if ('response' in g) return g.response;
    } else {
      const g = await requireRole(STAFF_ACTIONS.has(action) ? [...STAFF_ONLY] : [...LAB_VIEW]);
      if ('response' in g) return g.response;
    }

    // -------------------------------------------------------------------------
    // 1. REAL ESP32 HARDWARE TELEMETRY INGESTION (OR SIMULATED ESP32 PACKET)
    // -------------------------------------------------------------------------
    if (action === 'esp32_telemetry' || action === 'simulate_esp32_packet') {

      const roomNumber = String(body.roomNumber || '101');
      const targetIdx = smartMeterFleet.findIndex((r) => r.roomNumber === roomNumber);
      if (targetIdx === -1) {
        return NextResponse.json(
          { success: false, message: `ไม่พบห้องหมายเลข ${roomNumber} ในระบบ` },
          { status: 404 }
        );
      }

      const room = smartMeterFleet[targetIdx];
      const nowIso = new Date().toISOString();

      const voltage =
        body.voltage !== undefined && !isNaN(Number(body.voltage))
          ? Number(body.voltage)
          : room.voltage;
      const current =
        body.current !== undefined && !isNaN(Number(body.current))
          ? Number(body.current)
          : 0;
      const powerWatt =
        body.power !== undefined && !isNaN(Number(body.power))
          ? Math.round(Number(body.power))
          : Math.round(voltage * current * 0.95);
      // Real Hardware PEA Meter Calibration (5(15)A Meter No. 5900359398)
      const hasEnergy = body.energyKwh !== undefined && body.energyKwh !== null && body.energyKwh !== '' && Number.isFinite(Number(body.energyKwh));
      const rawPzemKwh = hasEnergy ? Number(body.energyKwh) : 0;
      if (roomNumber === '101') {
        room101LatestRawPzemKwh = rawPzemKwh;
      }
      const energyKwh =
        roomNumber === '101'
          ? Number((room101HardwareBaseKwh + rawPzemKwh).toFixed(2))
          : Number(
              (body.energyKwh !== undefined ? Number(body.energyKwh) : room.currentMeterKwh + 0.02).toFixed(2)
            );
      const pf = Number(body.pf ?? body.powerFactor ?? 0.95);
      const frequencyHz = Number(body.frequency ?? 50.0);
      const relayState = body.relayState === 'OFF' ? 'OFF' : 'ON';
      const rssi = Number(body.rssi ?? -50);
      const ip = String(body.ip || room.esp32Meta.ipAddress || '192.168.1.101');
      const mac = String(body.mac || room.esp32Meta.macAddress);

      // Check if there is a pending command in the queue for this ESP32
      let deliveredCmd: Esp32CommandType | null = null;
      const pendingCmdItem = commandQueue.find(
        (c) =>
          c.status === 'QUEUED' &&
          (c.roomNumber === roomNumber || c.deviceId === (body.deviceId || room.deviceId))
      );

      if (pendingCmdItem) {
        pendingCmdItem.status = 'EXECUTED';
        pendingCmdItem.deliveredAt = nowIso;
        deliveredCmd = pendingCmdItem.command;
      }

      const effectiveRelay =
        deliveredCmd === 'RELAY_OFF'
          ? 'OFF'
          : deliveredCmd === 'RELAY_ON'
          ? 'ON'
          : relayState;

      const sensorStatusRaw = String(body.sensorStatus || body.pzemStatus || '');
      const isPzemHardwareOk =
        sensorStatusRaw === 'PZEM_HARDWARE' ||
        sensorStatusRaw === 'CONNECTED' ||
        (voltage > 40.0 && sensorStatusRaw !== 'WAITING_AC');
      const pzemStatusVal: 'CONNECTED' | 'WAITING_AC' = isPzemHardwareOk ? 'CONNECTED' : 'WAITING_AC';

      const prevKwh =
        roomNumber === '101' && (room.previousMonthKwh > 1000 || room.previousMonthKwh < 100)
          ? room101HardwareBaseKwh
          : room.previousMonthKwh;
      const currentKwhVal =
        deliveredCmd === 'RESET_KWH_COUNTER' ? prevKwh : energyKwh;
      const monthlyUnitsVal =
        deliveredCmd === 'RESET_KWH_COUNTER'
          ? 0
          : Math.max(0, Number((currentKwhVal - prevKwh).toFixed(2)));

      const updatedRoom: SmartMeterRoomNode = {
        ...room,
        nodeMode: 'REAL_IOT_HYBRID',
        voltage,
        current: effectiveRelay === 'OFF' ? 0 : current,
        activePowerWatt: effectiveRelay === 'OFF' ? 0 : powerWatt,
        powerFactor: pf,
        frequencyHz,
        previousMonthKwh: prevKwh,
        currentMeterKwh: currentKwhVal,
        monthlyUnitsKwh: monthlyUnitsVal,
        relayState: effectiveRelay,
        esp32Meta: {
          ...room.esp32Meta,
          ipAddress: ip,
          macAddress: mac,
          wifiRssi: rssi,
          isHardwareConnected: true,
          espStatus: 'ONLINE',
          pzemStatus: pzemStatusVal,
          rawSensorStatus: sensorStatusRaw,
          lastHardwarePacketAt: nowIso,
          lastUpdatedAt: nowIso,
          pendingCommand: null,
        },
      };

      smartMeterFleet[targetIdx] = updatedRoom;
      // Only a packet from an authenticated ESP32 with an energy value counts as a real reading (billing uses it)
      if (fromDevice && hasEnergy) realEnergyByRoom.set(roomNumber, { kwh: currentKwhVal, at: nowIso });

      const logItem: Esp32TelemetryLog = {
        id: `TEL-${Date.now()}-${Math.floor(Math.random() * 900 + 100)}`,
        timestamp: nowIso,
        roomNumber,
        deviceId: body.deviceId || room.deviceId,
        source: fromDevice ? 'ESP32_HARDWARE' : 'SIMULATOR_ENGINE',
        voltage: updatedRoom.voltage,
        current: updatedRoom.current,
        powerWatt: updatedRoom.activePowerWatt,
        energyKwh: updatedRoom.currentMeterKwh,
        powerFactor: updatedRoom.powerFactor,
        frequencyHz: updatedRoom.frequencyHz,
        relayState: updatedRoom.relayState,
        wifiRssi: rssi,
        ipAddress: ip,
      };
      telemetryLogs.unshift(logItem);
      if (telemetryLogs.length > 40) telemetryLogs = telemetryLogs.slice(0, 40);

      // Return compact response for ESP32 ArduinoJson parser + full state for Web UI
      return NextResponse.json({
        success: true,
        command: deliveredCmd,
        roomNumber,
        relayState: updatedRoom.relayState,
        currentMeterKwh: updatedRoom.currentMeterKwh,
        monthlyUnitsKwh: updatedRoom.monthlyUnitsKwh,
        room: updatedRoom,
        summary: buildFleetSummary(smartMeterFleet),
        telemetryLogs: telemetryLogs.slice(0, 25),
        commandQueue: commandQueue.slice(0, 20),
      });
    }

    // -------------------------------------------------------------------------
    // 2. QUEUE COMMAND FOR ESP32 (RELAY ON/OFF, FORCE READ, RESET KWH, INTERVAL)
    // -------------------------------------------------------------------------
    if (action === 'esp32_command') {
      const roomNumber = String(body.roomNumber || '101');
      const command = body.command as Esp32CommandType;
      const idx = smartMeterFleet.findIndex((r) => r.roomNumber === roomNumber);

      if (idx === -1) {
        return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
      }

      const room = smartMeterFleet[idx];
      const nowIso = new Date().toISOString();

      const commandNotes: Record<Esp32CommandType, string> = {
        RELAY_ON: `สั่งเปิดเบรกเกอร์จ่ายกระแสไฟ (GPIO Relay HIGH) ห้อง ${roomNumber}`,
        RELAY_OFF: `สั่งตัดกระแสไฟระยะไกล (GPIO Relay LOW) ห้อง ${roomNumber}`,
        FORCE_READ_NOW: `สั่งบอร์ด ESP32 อ่านค่า PZEM-004T และส่งกลับทันที`,
        RESET_KWH_COUNTER: `สั่งรีเซ็ตหน่วยสะสมต้นงวด (pzem.resetEnergy) ห้อง ${roomNumber}`,
        SET_INTERVAL_2S: `ปรับความถี่การส่งข้อมูลของ ESP32 เป็นทุกๆ 2 วินาที`,
        SET_INTERVAL_5S: `ปรับความถี่การส่งข้อมูลของ ESP32 เป็นทุกๆ 5 วินาที`,
        REBOOT_ESP32: `สั่งรีบูตไมโครคอนโทรลเลอร์ ESP32 (ESP.restart) ห้อง ${roomNumber}`,
      };

      const cmdItem: Esp32CommandItem = {
        id: `CMD-${Date.now()}`,
        roomNumber,
        deviceId: room.deviceId,
        command,
        status: room.esp32Meta.isHardwareConnected ? 'QUEUED' : 'EXECUTED',
        createdAt: nowIso,
        deliveredAt: room.esp32Meta.isHardwareConnected ? undefined : nowIso,
        note: commandNotes[command] || `คำสั่ง ${command}`,
      };
      commandQueue.unshift(cmdItem);

      // Immediately reflect command on the room state for responsive simulation
      let nextRelay = room.relayState;
      let nextCurrentKwh = room.currentMeterKwh;
      let nextInterval = room.esp32Meta.samplingIntervalMs;

      if (command === 'RELAY_ON') nextRelay = 'ON';
      if (command === 'RELAY_OFF') nextRelay = 'OFF';
      if (command === 'RESET_KWH_COUNTER') nextCurrentKwh = room.previousMonthKwh;
      if (command === 'SET_INTERVAL_2S') nextInterval = 2000;
      if (command === 'SET_INTERVAL_5S') nextInterval = 5000;

      const elec = computeInstantElectricalMetrics(nextRelay, room.appliances, room.loadProfile);

      smartMeterFleet[idx] = {
        ...room,
        relayState: nextRelay,
        voltage: elec.voltage,
        current: elec.current,
        activePowerWatt: elec.activePowerWatt,
        powerFactor: elec.powerFactor,
        frequencyHz: elec.frequencyHz,
        currentMeterKwh: nextCurrentKwh,
        monthlyUnitsKwh: Math.max(0, Number((nextCurrentKwh - room.previousMonthKwh).toFixed(2))),
        esp32Meta: {
          ...room.esp32Meta,
          samplingIntervalMs: nextInterval,
          lastUpdatedAt: nowIso,
          pendingCommand: room.esp32Meta.isHardwareConnected ? command : null,
        },
      };

      smartMeterFleet = evaluateFleetLiveness(smartMeterFleet);

      return NextResponse.json({
        success: true,
        commandItem: cmdItem,
        room: smartMeterFleet[idx],
        rooms: smartMeterFleet,
        summary: buildFleetSummary(smartMeterFleet),
        commandQueue: commandQueue.slice(0, 20),
      });
    }

    // -------------------------------------------------------------------------
    // 3. TOGGLE APPLIANCE LOADS OR EDIT ROOM METER IN SIMULATOR
    // -------------------------------------------------------------------------
    if (action === 'toggle_room_load') {
      const roomNumber = String(body.roomNumber || '101');
      if (roomNumber === '101' && body.appliances) {
        return NextResponse.json(
          { success: false, message: 'ห้อง 101 เป็นโหนดฮาร์ดแวร์จริง ไม่อนุญาตให้ใช้ตัวควบคุมจำลองโหลด' },
          { status: 400 }
        );
      }
      const idx = smartMeterFleet.findIndex((r) => r.roomNumber === roomNumber);
      if (idx === -1) {
        return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
      }

      const room = smartMeterFleet[idx];
      const nextAppliances = {
        ...room.appliances,
        ...(body.appliances || {}),
      };
      const nextRelay = body.relayState ? body.relayState : room.relayState;
      const nextNodeMode = body.nodeMode ? body.nodeMode : room.nodeMode;

      const elec = computeInstantElectricalMetrics(nextRelay, nextAppliances, room.loadProfile);
      const customUsedKwh =
        body.addKwh !== undefined
          ? Number((room.currentMeterKwh + Number(body.addKwh)).toFixed(2))
          : room.currentMeterKwh;

      smartMeterFleet[idx] = {
        ...room,
        nodeMode: nextNodeMode,
        relayState: nextRelay,
        appliances: nextAppliances,
        voltage: elec.voltage,
        current: elec.current,
        activePowerWatt: elec.activePowerWatt,
        powerFactor: elec.powerFactor,
        frequencyHz: elec.frequencyHz,
        currentMeterKwh: customUsedKwh,
        monthlyUnitsKwh: Math.max(0, Number((customUsedKwh - room.previousMonthKwh).toFixed(2))),
        esp32Meta: {
          ...room.esp32Meta,
          lastUpdatedAt: new Date().toISOString(),
        },
      };

      smartMeterFleet = evaluateFleetLiveness(smartMeterFleet);

      return NextResponse.json({
        success: true,
        room: smartMeterFleet[idx],
        rooms: smartMeterFleet,
        summary: buildFleetSummary(smartMeterFleet),
      });
    }

    // -------------------------------------------------------------------------
    // 3.5 SET / CALIBRATE ROOM METER READING (RESEARCHER EXPERIMENTATION)
    // -------------------------------------------------------------------------
    if (action === 'set_meter_reading') {
      const roomNumber = String(body.roomNumber || '101');
      const idx = smartMeterFleet.findIndex((r) => r.roomNumber === roomNumber);
      if (idx === -1) {
        return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
      }

      const room = smartMeterFleet[idx];
      const newCurrentKwh =
        body.currentMeterKwh !== undefined && !isNaN(Number(body.currentMeterKwh))
          ? Number(Number(body.currentMeterKwh).toFixed(2))
          : room.currentMeterKwh;

      const newPrevKwh =
        body.previousMonthKwh !== undefined && !isNaN(Number(body.previousMonthKwh))
          ? Number(Number(body.previousMonthKwh).toFixed(2))
          : room.previousMonthKwh;

      const newWaterCurrent =
        body.waterCurrentM3 !== undefined && !isNaN(Number(body.waterCurrentM3))
          ? Math.max(0, Number(body.waterCurrentM3))
          : room.waterCurrentM3;

      const newWaterPrev =
        body.waterPreviousM3 !== undefined && !isNaN(Number(body.waterPreviousM3))
          ? Math.max(0, Number(body.waterPreviousM3))
          : room.waterPreviousM3;

      const newMonthlyUnitsKwh = Math.max(0, Number((newCurrentKwh - newPrevKwh).toFixed(2)));
      const newWaterUnits = Math.max(0, newWaterCurrent - newWaterPrev);

      // If calibrating Room 101 (real hardware node), synchronize the baseline offset
      if (roomNumber === '101') {
        room101HardwareBaseKwh = Number((newCurrentKwh - room101LatestRawPzemKwh).toFixed(2));
      }
      // a number typed here is not a reading from the ESP32: wait for the next device packet before billing
      realEnergyByRoom.delete(roomNumber);

      smartMeterFleet[idx] = {
        ...room,
        currentMeterKwh: newCurrentKwh,
        previousMonthKwh: newPrevKwh,
        monthlyUnitsKwh: newMonthlyUnitsKwh,
        waterCurrentM3: newWaterCurrent,
        waterPreviousM3: newWaterPrev,
        waterUnitsUsed: newWaterUnits,
        esp32Meta: {
          ...room.esp32Meta,
          lastUpdatedAt: new Date().toISOString(),
        },
      };

      smartMeterFleet = evaluateFleetLiveness(smartMeterFleet);

      return NextResponse.json({
        success: true,
        message: `ปรับค่ามิเตอร์ห้อง ${roomNumber} เป็น ${newCurrentKwh.toFixed(2)} kWh สำเร็จ`,
        room: smartMeterFleet[idx],
        rooms: smartMeterFleet,
        summary: buildFleetSummary(smartMeterFleet),
      });
    }

    // -------------------------------------------------------------------------
    // 4. SIMULATE LIVE TICK OR FAST-FORWARD TIME (1 DAY / 7 DAYS / 30 DAYS)
    // -------------------------------------------------------------------------
    if (action === 'simulate_tick') {
      const fastForwardHours = Number(body.fastForwardHours || 0);
      const nowIso = new Date().toISOString();

      smartMeterFleet = smartMeterFleet.map((room) => {
        // Room 101 / Real IoT Node is physical hardware: never overwrite with simulation
        if (room.roomNumber === '101' || room.nodeMode === 'REAL_IOT_HYBRID') {
          return room;
        }

        const elec = computeInstantElectricalMetrics(room.relayState, room.appliances, room.loadProfile);
        let deltaKwh = 0;
        let deltaWater = 0;

        if (room.relayState === 'ON') {
          if (fastForwardHours > 0) {
            // Realistic utilization factor (not running peak load 24h continuously)
            const dutyCycle =
              room.loadProfile === 'AC_HEAVY'
                ? 0.55
                : room.loadProfile === 'GAMER_PC'
                ? 0.45
                : room.loadProfile === 'STANDARD'
                ? 0.35
                : room.loadProfile === 'ECO_SAVER'
                ? 0.22
                : 0.05;
            deltaKwh = Number(((elec.activePowerWatt / 1000) * fastForwardHours * dutyCycle).toFixed(2));
            if (room.occupancyStatus === 'OCCUPIED' && fastForwardHours >= 24) {
              deltaWater = Math.max(1, Math.round((fastForwardHours / 24) * 0.25));
            }
          } else {
            // Live 3-second tick: increment meter slightly so user sees live counter rolling
            deltaKwh = Number(((elec.activePowerWatt / 1000) * 0.015).toFixed(2));
          }
        }

        const nextCurrentKwh = Number((room.currentMeterKwh + deltaKwh).toFixed(2));
        const nextWaterCurrent = room.waterCurrentM3 + deltaWater;

        return {
          ...room,
          voltage: elec.voltage,
          current: elec.current,
          activePowerWatt: elec.activePowerWatt,
          powerFactor: elec.powerFactor,
          frequencyHz: elec.frequencyHz,
          currentMeterKwh: nextCurrentKwh,
          monthlyUnitsKwh: Math.max(0, Number((nextCurrentKwh - room.previousMonthKwh).toFixed(2))),
          waterCurrentM3: nextWaterCurrent,
          waterUnitsUsed: nextWaterCurrent - room.waterPreviousM3,
          esp32Meta: {
            ...room.esp32Meta,
            lastUpdatedAt: nowIso,
          },
        };
      });

      smartMeterFleet = evaluateFleetLiveness(smartMeterFleet);

      return NextResponse.json({
        success: true,
        rooms: smartMeterFleet,
        summary: buildFleetSummary(smartMeterFleet),
      });
    }

    // -------------------------------------------------------------------------
    // 5. ONE-CLICK AUTO BILLING PIPELINE (20 ROOMS -> METERS -> BILLS + PUSH)
    // -------------------------------------------------------------------------
    if (action === 'run_auto_billing_pipeline' || action === 'execute_auto_billing') {
      const g = await requireRole([...STAFF_ONLY]);
      if ('response' in g) return g.response;
      const actor = { id: g.user.id, role: g.user.role };
      const now = new Date();
      // 31 f4: the cycle the owner picked on the meter / billing page, else the current cycle in Thai time (cycleFor)
      const pickedCycle = typeof body.billingCycle === 'string' ? body.billingCycle.trim() : '';
      if (pickedCycle && (!/^\d{4}-(0[1-9]|1[0-2])$/.test(pickedCycle) || pickedCycle > maxAllowedCycle(now))) {
        return NextResponse.json({ success: false, message: `รอบบิลไม่ถูกต้อง (เลือกได้ถึงรอบ ${maxAllowedCycle(now)})` }, { status: 400 });
      }
      const billingCycle = pickedCycle || cycleFor(now);
      // A device reading counts for the cycle of its day, or as an early reading of its own calendar month
      const readingFits = (at: string) => cycleFor(new Date(at)) === billingCycle || bangkokDate(new Date(at)).slice(0, 7) === billingCycle;
      const syncToDb = Boolean(body.syncToDb);
      const triggerPush = body.triggerPush !== false;

      const sqlRates = getDb();
      const rates = await getRates(sqlRates);
      const pay = await getPaymentInfo(sqlRates);
      const pipelineResult = executeAutoBillingCalculation(smartMeterFleet, billingCycle, {
        electricityPerUnit: rates.electricityPerUnit,
        waterPerPerson: rates.waterPerPerson,
        commonFee: rates.commonFee,
        promptpayNumber: pay.promptpayNumber,
      });
      let syncedCount = 0;
      const dbSync: { issued: { roomNumber: string; billId: number; amount: number }[]; skipped: { roomNumber: string; reason: string }[] } = { issued: [], skipped: [] };

      if (syncToDb) {
        try {
          const sql = getDb();
          // every room the lab shows as occupied, and every room an ESP32 really reported
          const deviceRooms = deviceRoomMap();
          const roomsToBill = Array.from(new Set([...pipelineResult.bills.map((b) => b.roomNumber), ...realEnergyByRoom.keys()]));
          for (const rawRoom of roomsToBill) {
            const real = realEnergyByRoom.get(rawRoom);
            if (!real || !readingFits(real.at)) {
              dbSync.skipped.push({ roomNumber: rawRoom, reason: 'ไม่มีค่าจริงจาก ESP32 ในรอบนี้ — ไม่ออกบิล' });
              continue;
            }
            // 31 b1: the device's room is mapped to a room in the system only by IOT_DEVICE_ROOMS — no guessing
            // (parseInt / % 100 billed ESP32 "105" to room 5)
            const target = deviceRooms.get(rawRoom);
            if (!target) {
              dbSync.skipped.push({ roomNumber: rawRoom, reason: 'ไม่ได้จับคู่ห้องนี้ใน IOT_DEVICE_ROOMS — ไม่ออกบิล' });
              continue;
            }
            const roomRows = await sql`SELECT id FROM rooms WHERE room_number = ${target} LIMIT 1`;
            if (roomRows.length === 0) {
              dbSync.skipped.push({ roomNumber: rawRoom, reason: `ไม่พบห้อง ${target} ในระบบ` });
              continue;
            }
            const active = await sql`
              SELECT id FROM contracts WHERE room_id = ${roomRows[0].id} AND status IN ('Active', 'MoveOutPending') LIMIT 1
            `;
            if (active.length === 0) {
              dbSync.skipped.push({ roomNumber: rawRoom, reason: `ห้อง ${target} ไม่มีสัญญาที่มีผล — ไม่ออกบิล` });
              continue;
            }
            // 31 f4: a room already billed for this cycle is skipped with the reason (its reading is not touched)
            const billed = await sql`
              SELECT b.id, b.status FROM bills b JOIN contracts c ON c.tenant_id = b.tenant_id AND c.id = ${active[0].id}
              WHERE b.billing_cycle = ${billingCycle} AND COALESCE(b.bill_type, 'monthly') = 'monthly' AND COALESCE(b.is_first_bill, 0) = 0
                AND LOWER(b.status) NOT IN ('cancelled', 'canceled') LIMIT 1
            `;
            if (billed.length > 0) {
              dbSync.skipped.push({ roomNumber: rawRoom, reason: `ห้อง ${target} มีบิลรอบ ${billingCycle} แล้ว (บิล #${billed[0].id} ${billed[0].status}) — ข้าม` });
              continue;
            }
            {
              const roomId = Number(roomRows[0].id);
              // 1. The ESP32 reading as this cycle's meter reading (same checks as the meter page; over 200 units
              //    needs a person to confirm it on the meter page)
              const rec = await recordReading(roomId, { current: real.kwh, note: `ESP32 ${real.at}`, cycle: billingCycle }, actor, now);
              if (!rec.ok) {
                dbSync.skipped.push({ roomNumber: rawRoom, reason: rec.message });
                continue;
              }
              syncedCount++;
              // 2. A Draft monthly bill priced from the settings table (the owner checks and sends it)
              const roomNumber = String((await sql`SELECT room_number FROM rooms WHERE id = ${roomId} LIMIT 1`)[0]?.room_number || rawRoom);
              const issued = await issueMonthlyBill(roomNumber, billingCycle, actor, now, `ค่าเช่าและค่าไฟ (มิเตอร์ IoT) รอบบิล ${billingCycle}`);
              if (!issued.ok) dbSync.skipped.push({ roomNumber: rawRoom, reason: issued.message });
              else if (issued.issued) dbSync.issued.push({ roomNumber, billId: issued.billId as number, amount: issued.amount });
              else dbSync.skipped.push({ roomNumber: rawRoom, reason: issued.message });
            }
          }
        } catch (dbErr) {
          console.warn('[IoT Auto Billing DB Sync Warning]:', dbErr);
        }
      }

      pipelineResult.syncedToDbCount = syncedCount;
      latestPipelineResult = pipelineResult;

      let pushResult = null;
      if (triggerPush && dbSync.issued.length > 0) {
        try {
          // staff devices only: the bills are drafts until the owner sends them
          const webPush = await import('@/lib/features/web-push-server').catch(() => null);
          if (webPush && (webPush as any).sendWebPushToRole) {
            pushResult = await (webPush as any).sendWebPushToRole('owner', {
              senderLabel: 'Researcher IoT Auto-Billing',
              title: `⚡ บิลร่างจากมิเตอร์ IoT ${dbSync.issued.length} ห้อง (รอบ ${billingCycle})`,
              body: `ตรวจและส่งบิลได้ที่หน้าบิล • ข้าม ${dbSync.skipped.length} ห้อง (ไม่มีค่าจริงจาก ESP32 หรือมีบิลแล้ว)`,
              url: '/owner/billing',
            });
          }
        } catch {
          // ignore push error
        }
      }

      return NextResponse.json({
        success: true,
        pipelineResult,
        dbSync,
        message: syncToDb
          ? `ออกบิลร่าง ${dbSync.issued.length} ห้อง · ข้าม ${dbSync.skipped.length} ห้อง (รอบ ${billingCycle})`
          : 'คำนวณตัวอย่างบิลแล้ว (ยังไม่บันทึกลงระบบ)',
        pushResult,
        summary: buildFleetSummary(smartMeterFleet, rates.electricityPerUnit),
      });
    }

    // -------------------------------------------------------------------------
    // 6. RESET FLEET TO DEFAULT
    // -------------------------------------------------------------------------
    if (action === 'reset_fleet') {
      smartMeterFleet = createInitialSmartMeterFleet();
      latestPipelineResult = null;
      realEnergyByRoom.clear();
      return NextResponse.json({
        success: true,
        rooms: smartMeterFleet,
        summary: buildFleetSummary(smartMeterFleet),
      });
    }

    return NextResponse.json({ success: false, message: 'Unknown action' }, { status: 400 });
  } catch (err: any) {
    console.error('[API /api/features/iot-meter POST Error]:', err);
    return NextResponse.json(
      { success: false, message: err.message || 'Internal Server Error' },
      { status: 500 }
    );
  }
}
