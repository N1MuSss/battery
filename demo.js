// Показ без батареи. Поддельное устройство отвечает такими же пакетами, как настоящее,
// поэтому весь путь от Bluetooth до экрана работает по-честному.
import { Battery, CMD } from "./bms.js";
import { HOUR, MIN, clamp } from "./util.js";

const FULL = 300;

function frame(cmd, data) {
  const body = [cmd, data.length, ...data];
  const sum = body.reduce((s, b) => (s + b) & 0xffff, 0);
  return Uint8Array.of(0xaa, ...body, sum & 0xff, sum >> 8);
}
const ascii = (s) => [...s].map((c) => c.charCodeAt(0));

/** Состояние поддельной батареи. auto: сеть сама включается и отключается. */
export const sim = { ah: 195, w: -227, plug: false, auto: true, mute: false, flags: 0x00800080, tick: 0 };

function step() {
  sim.tick++;
  if (sim.auto && sim.tick % 32 === 16) sim.plug = true;
  if (sim.auto && sim.tick % 32 === 30) sim.plug = false;
  const loads = [236, 312, 228, 205, 390, 240, 232, 227];
  const goal = sim.plug ? (sim.ah >= FULL ? 0 : 546) : sim.off ? 0 : -loads[Math.floor(sim.tick / 7) % loads.length];
  sim.w += (goal - sim.w) * 0.9;
  if (Math.abs(sim.w) < 2) sim.w = 0;
}

function reply(cmd) {
  const v = sim.w > 5 ? 13.65 : sim.w < -5 ? 13.07 : 13.3;
  if (cmd === CMD.init) return [];
  if (cmd === CMD.model) return ascii("BMC-04S001");
  if (cmd === CMD.firmware) return ascii("BMC4S-DEMO");
  if (cmd === CMD.info) {
    step();
    const amps = sim.w / v;
    sim.ah = clamp(sim.ah + amps / 3600, 0, FULL);
    const d = new DataView(new ArrayBuffer(26));
    d.setUint32(0, Math.round(v * 1e3), true);
    d.setInt32(4, Math.round(amps * 1e3), true);
    d.setUint8(8, Math.floor((sim.ah / FULL) * 100 + 1e-6));
    d.setUint8(9, 100);
    d.setUint32(10, Math.round(sim.ah * 1e3), true);
    d.setUint32(14, FULL * 1e3, true);
    d.setUint16(18, 3, true);
    [sim.plug ? 21 : 19, 26, 26, 26, sim.plug ? 25 : 21, 26].forEach((t, i) => d.setInt8(20 + i, t));
    return [...new Uint8Array(d.buffer)];
  }
  if (cmd === CMD.cells) {
    const d = new DataView(new ArrayBuffer(48));
    [1, 0, 1, -2].forEach((o, i) => d.setUint16(i * 2, Math.round((v / 4) * 1e3) + o, true));
    return [...new Uint8Array(d.buffer)];
  }
  if (cmd === CMD.status) {
    const d = new DataView(new ArrayBuffer(15));
    d.setUint32(4, sim.flags, true);
    return [...new Uint8Array(d.buffer)];
  }
}

export function demoDevice() {
  const device = new EventTarget();
  const rx = new EventTarget();
  rx.startNotifications = async () => rx;
  const tx = {
    properties: { write: true },
    async writeValueWithResponse(packet) {
      if (!device.gatt.connected) throw new Error("Связи нет");
      if (sim.mute) return;
      const bytes = frame(packet[1], reply(packet[1]));
      for (let i = 0; i < bytes.length; i += 20) {
        await new Promise((r) => setTimeout(r, 8));
        rx.value = new DataView(bytes.slice(i, i + 20).buffer);
        rx.dispatchEvent(new Event("characteristicvaluechanged"));
      }
    },
  };
  device.name = "HS0000DEMO";
  device.gatt = {
    connected: false,
    async connect() {
      await new Promise((r) => setTimeout(r, 400));
      if (sim.away) throw new Error("Батарея не отвечает");
      this.connected = true;
      return { getPrimaryService: async () => ({ getCharacteristic: async (id) => (id === 2 ? tx : rx) }) };
    },
    disconnect() {
      if (!this.connected) return;
      this.connected = false;
      device.dispatchEvent(new Event("gattserverdisconnected"));
    },
  };
  sim.drop = () => device.gatt.disconnect();
  return device;
}

export const demoBattery = () => new Battery(demoDevice());

/** Придуманная история за месяц: круги 100 → 20 → 100, временами сайт закрыт. */
export function demoLog(now = Date.now(), ah = sim.ah) {
  const rnd = ((s) => () => (s = (s * 16807) % 2147483647) / 2147483647)(20261230);
  const step = 2 * MIN;
  const log = [];
  let fine = (ah / FULL) * 100, m = "use", rest = 0, low = 23;
  for (let t = now - 5e3; t > now - 32 * 24 * HOUR; t -= step) {
    const d = new Date(t), hour = d.getHours() + d.getMinutes() / 60, day = d.getDate();
    const z = (i) => { const x = Math.sin(day * 7.13 * i + i) * 4375.5; return x - Math.floor(x); };
    const load = 118 + 30 * z(1) + (30 + 150 * z(2)) * Math.exp(-(((hour - 10 - 3 * z(3)) / 2.6) ** 2)) + (70 + 230 * z(4)) * Math.exp(-(((hour - 18.5 - 3 * z(5)) / (1.6 + 1.4 * z(6))) ** 2));
    const w = m === "use" ? -Math.round(load * (0.93 + rnd() * 0.14)) : m === "charge" ? Math.round(546 * (fine > 94 ? 1 - (fine - 94) * 0.11 : 1)) : 0;
    const closed = day % 3 === 0 && hour > 1 && hour < 6.5; // ночью сайт был закрыт
    if (!closed) log.push({ t, soc: Math.floor(fine + 1e-6), fine: Number(fine.toFixed(2)), ah: Number((fine * 3).toFixed(2)), w, wh: Number((w / 30).toFixed(3)), m });
    fine = clamp(fine - ((w / 30) * (w > 0 ? 0.95 : 1) * 100) / (FULL * 12.8), 0, 100);
    if (m === "use" && fine >= 99.95) { m = rnd() < 0.5 ? "idle" : "charge"; rest = t - (0.5 + rnd() * 1.5) * HOUR; low = 21 + rnd() * 3; }
    else if (m === "idle" && t < rest) m = "charge";
    else if (m === "charge" && fine <= low) m = "use";
  }
  return log.reverse();
}
