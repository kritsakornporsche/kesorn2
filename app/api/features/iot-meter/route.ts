import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/authz';
import {
  createInitialSmartMeterFleet,
  computeInstantElectricalMetrics,
  executeAutoBillingCalculation,
  IOT_DEFAULT_API_KEY,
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
let room101HardwareBaseKwh = 367.50;
let room101LatestRawPzemKwh = 168.58;

function buildFleetSummary(rooms: SmartMeterRoomNode[]) {
  const totalLoadWatt = rooms.reduce((sum, r) => sum + r.activePowerWatt, 0);
  const totalMonthlyKwh = Number(
    rooms.reduce((sum, r) => sum + Math.max(0, r.currentMeterKwh - r.previousMonthKwh), 0).toFixed(2)
  );
  const estimatedElectricRevenue = Number((totalMonthlyKwh * ELECTRIC_RATE_THB).toFixed(2));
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

  // Lightweight polling endpoint if an ESP32 polls via HTTP GET
  if (pollDeviceId || pollRoom) {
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

  const authRes = await requireRole(['researcher', 'owner', 'manager', 'admin', 'platform_admin']);
  if ('response' in authRes) return authRes.response;

  await syncDbRoomsToFleet(smartMeterFleet);
  smartMeterFleet = evaluateFleetLiveness(smartMeterFleet);
  iotState.fleet = smartMeterFleet;
  if (telemetryLogs.length > 600) {
    telemetryLogs = telemetryLogs.slice(0, 600);
    iotState.telemetryLogs = telemetryLogs;
  }

  const logsRoom = searchParams.get('logsRoom');
  const returnedLogs = logsRoom
    ? telemetryLogs
        .filter((l) => String(l.roomNumber).toUpperCase() === logsRoom.trim().toUpperCase())
        .slice(0, 40)
    : telemetryLogs.slice(0, 60);

  return NextResponse.json({
    success: true,
    summary: buildFleetSummary(smartMeterFleet),
    rooms: smartMeterFleet,
    commandQueue: commandQueue.slice(0, 20),
    telemetryLogs: returnedLogs,
    latestPipelineResult,
    iotApiKey: IOT_DEFAULT_API_KEY,
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action } = body;

    if (action !== 'esp32_telemetry') {
      const authRes = await requireRole(['researcher', 'owner', 'manager', 'admin', 'platform_admin']);
      if ('response' in authRes) return authRes.response;
    }

    // -------------------------------------------------------------------------
    // 1. REAL ESP32 HARDWARE TELEMETRY INGESTION (OR SIMULATED ESP32 PACKET)
    // -------------------------------------------------------------------------
    if (action === 'esp32_telemetry') {
      const headerKey = req.headers.get('x-iot-api-key');
      const providedKey = headerKey || body.apiKey;

      if (providedKey !== IOT_DEFAULT_API_KEY) {
        const authRes = await requireRole(['researcher', 'owner', 'manager', 'admin', 'platform_admin']);
        if ('response' in authRes) {
          return NextResponse.json(
            { success: false, message: 'Invalid IoT API Key (x-iot-api-key ไม่ถูกต้อง)' },
            { status: 401 }
          );
        }
      }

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
      const rawPzemKwh =
        body.energyKwh !== undefined && !isNaN(Number(body.energyKwh))
          ? Number(body.energyKwh)
          : 0;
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

      const logItem: Esp32TelemetryLog = {
        id: `TEL-${Date.now()}-${Math.floor(Math.random() * 900 + 100)}`,
        timestamp: nowIso,
        roomNumber,
        deviceId: body.deviceId || room.deviceId,
        source: 'ESP32_HARDWARE',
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
      await syncDbRoomsToFleet(smartMeterFleet);
      const billingCycle = String(body.billingCycle || new Date().toISOString().slice(0, 7));
      const syncToDb = Boolean(body.syncToDb);
      const triggerPush = body.triggerPush !== false;

      const pipelineResult = executeAutoBillingCalculation(smartMeterFleet, billingCycle);
      let syncedCount = 0;

      if (syncToDb) {
        try {
          const sql = getDb();
          for (const bill of pipelineResult.bills) {
            const rawRoom = bill.roomNumber;
            const simpleNum = String(parseInt(rawRoom, 10));
            const moduloNum = String(parseInt(rawRoom, 10) % 100);

            const roomRows = await sql`
              SELECT id, dorm_id FROM rooms 
              WHERE room_number = ${rawRoom} 
                 OR room_number = ${simpleNum} 
                 OR room_number = ${moduloNum}
              ORDER BY (room_number = ${rawRoom}) DESC
              LIMIT 1
            `;
            if (roomRows.length > 0) {
              const roomId = roomRows[0].id;
              const dormId = roomRows[0].dorm_id || 1;

              // 1. Upsert Electricity Meter Snapshot into meter_readings table
              const existingReading = await sql`
                SELECT id FROM meter_readings 
                WHERE room_id = ${roomId} AND type = 'Electricity' AND billing_cycle = ${billingCycle} AND kind = 'cycle'
                LIMIT 1
              `;

              if (existingReading.length > 0) {
                await sql`
                  UPDATE meter_readings
                  SET previous_reading = ${bill.previousKwh},
                      current_reading = ${bill.currentKwh},
                      units_used = ${bill.electricUnits},
                      recorded_at = NOW(),
                      confirmed_at = NOW()
                  WHERE id = ${existingReading[0].id}
                `;
              } else {
                await sql`
                  INSERT INTO meter_readings (
                    dorm_id, room_id, type, billing_cycle, kind,
                    previous_reading, current_reading, units_used,
                    event, large_confirmed, recorded_by, recorded_at, confirmed_by, confirmed_at
                  ) VALUES (
                    ${dormId}, ${roomId}, 'Electricity', ${billingCycle}, 'cycle',
                    ${bill.previousKwh}, ${bill.currentKwh}, ${bill.electricUnits},
                    'normal', 1, 1, NOW(), 1, NOW()
                  )
                `;
              }
              syncedCount++;

              // 2. Check if active tenant exists for this room and upsert bill
              const tenantRows = await sql`
                SELECT id FROM tenants
                WHERE room_id = ${roomId} AND status IN ('Active', 'active')
                LIMIT 1
              `;
              if (tenantRows.length > 0) {
                const tenantId = tenantRows[0].id;
                const existingBill = await sql`
                  SELECT id FROM bills
                  WHERE tenant_id = ${tenantId} AND billing_cycle = ${billingCycle}
                  LIMIT 1
                `;
                if (existingBill.length === 0) {
                  await sql`
                    INSERT INTO bills (
                      tenant_id, title, amount, billing_cycle, due_date, status,
                      dorm_id, room_number, room_amount, water_units, electric_units,
                      water_amount, electric_amount
                    ) VALUES (
                      ${tenantId},
                      ${'ค่าเช่าและค่าไฟ IoT อัตโนมัติ รอบบิล ' + billingCycle},
                      ${bill.totalAmount},
                      ${billingCycle},
                      ${bill.dueDate},
                      'Unpaid',
                      ${dormId},
                      ${bill.roomNumber},
                      ${bill.roomRent},
                      ${bill.waterUnits},
                      ${bill.electricUnits},
                      ${bill.waterAmount},
                      ${bill.electricAmount}
                    )
                  `;
                }
              }
            }
          }
        } catch (dbErr) {
          console.warn('[IoT Auto Billing DB Sync Warning]:', dbErr);
        }
      }

      pipelineResult.syncedToDbCount = syncedCount;
      latestPipelineResult = pipelineResult;

      let pushResult = null;
      if (triggerPush) {
        try {
          const webPush = await import('@/lib/features/web-push-server').catch(() => null);
          if (webPush && (webPush as any).sendWebPushToAllSubscriptions) {
            pushResult = await (webPush as any).sendWebPushToAllSubscriptions({
              senderLabel: 'Researcher IoT Auto-Billing',
              title: `⚡ ออกบิลอัตโนมัติสำเร็จ ${pipelineResult.totalBillsGenerated} ห้อง (รอบ ${billingCycle})`,
              body: `รวมหน่วยไฟ ${pipelineResult.totalElectricUnitsKwh.toLocaleString()} kWh • ยอดรวมทั้งตึก ฿${pipelineResult.grandTotalRevenue.toLocaleString()}`,
              url: '/researcher/lab/iot-meter',
            });
          }
        } catch {
          // ignore push error
        }
      }

      return NextResponse.json({
        success: true,
        pipelineResult,
        pushResult,
        summary: buildFleetSummary(smartMeterFleet),
      });
    }

    // -------------------------------------------------------------------------
    // 6. RESET FLEET TO DEFAULT
    // -------------------------------------------------------------------------
    if (action === 'reset_fleet') {
      smartMeterFleet = createInitialSmartMeterFleet();
      latestPipelineResult = null;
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
