// Чтение аккумулятора HumsiENK по Bluetooth. Только чтение: команды управления сюда не добавлены.
// Протокол: https://github.com/patman15/aiobmsble/blob/main/docs/humsienk_bms.md (Apache-2.0)
// Кадр: [0xAA, команда, длина, данные..., сумма_мл, сумма_ст], сумма считается от команды до конца данных.

const HEAD = 0xaa;
const OVERHEAD = 5;

export const UUID = { service: 0x0001, write: 0x0002, notify: 0x0003 };

export const CMD = Object.freeze({
  init: 0x00,
  model: 0x11,
  status: 0x20,
  info: 0x21,
  cells: 0x22,
  firmware: 0xf5,
});

const READ_COMMANDS = new Set(Object.values(CMD));

const checksum = (bytes) => bytes.reduce((sum, b) => (sum + b) & 0xffff, 0);

export function buildCommand(cmd) {
  if (!READ_COMMANDS.has(cmd)) throw new Error(`Команда 0x${cmd.toString(16)} не разрешена`);
  const sum = checksum([cmd, 0]);
  return Uint8Array.of(HEAD, cmd, 0, sum & 0xff, sum >> 8);
}

/** Собирает кадры из уведомлений: кадр может прийти кусками, а между кадрами может попасть мусор. */
export class FrameReader {
  #buf = [];

  push(chunk) {
    this.#buf.push(...chunk);
    const frames = [];
    while (this.#buf.length) {
      const start = this.#buf.indexOf(HEAD);
      if (start < 0) {
        this.#buf = [];
        break;
      }
      this.#buf.splice(0, start);
      if (this.#buf.length < 3) break;
      const size = this.#buf[2] + OVERHEAD;
      if (this.#buf.length < size) break;
      const frame = this.#buf.slice(0, size);
      const expected = frame[size - 2] | (frame[size - 1] << 8);
      if (checksum(frame.slice(1, -2)) === expected) {
        frames.push({ cmd: frame[1], data: Uint8Array.from(frame.slice(3, -2)) });
        this.#buf.splice(0, size);
      } else {
        this.#buf.shift();
      }
    }
    return frames;
  }

  reset() {
    this.#buf = [];
  }
}

const view = (data) => new DataView(data.buffer, data.byteOffset, data.byteLength);
const u24 = (d, at) => d[at] | (d[at + 1] << 8) | (d[at + 2] << 16);

function need(data, size, what) {
  if (data.length < size) throw new Error(`${what}: пришло ${data.length} байт вместо ${size}`);
}

export function parseInfo(data) {
  need(data, 26, "Основные данные");
  const v = view(data);
  return {
    voltage: v.getUint32(0, true) / 1000,
    current: v.getInt32(4, true) / 1000, // плюс: заряд, минус: расход
    soc: data[8],
    health: data[9],
    remainingAh: v.getUint32(10, true) / 1000,
    fullAh: v.getUint32(14, true) / 1000,
    cycles: v.getUint16(18, true),
    // В записанных кадрах датчики T2-T4 и «среда» всегда отдают 26, родное приложение
    // показывает только T1 и MOS. Поэтому остальные не берём.
    cellTemp: v.getInt8(20),
    mosTemp: v.getInt8(24),
  };
}

export function parseCells(data) {
  const v = view(data);
  const cells = [];
  for (let at = 0; at + 1 < data.length; at += 2) {
    const mv = v.getUint16(at, true);
    if (mv) cells.push(mv / 1000);
  }
  return cells;
}

// [бит, уровень, текст]. Биты 7, 15, 23 это состояние ключей, а не ошибки.
const FLAGS = [
  [0, "stop", "Слишком большой ток заряда"],
  [1, "stop", "Перегрев при заряде"],
  [2, "stop", "Слишком холодно для заряда"],
  [3, "stop", "Банка перезаряжена"],
  [4, "stop", "Батарея перезаряжена"],
  [5, "stop", "Сбой измерительной части платы"],
  [6, "info", "Заряд остановлен"],
  [8, "warn", "Ток заряда близок к пределу"],
  [9, "warn", "Батарея греется при заряде"],
  [10, "warn", "Батарея остывает, заряд может отключиться"],
  [11, "warn", "Напряжение банки близко к верхнему пределу"],
  [12, "warn", "Напряжение батареи близко к верхнему пределу"],
  [13, "warn", "Банки начали расходиться по напряжению"],
  [14, "stop", "Банки сильно разошлись по напряжению"],
  [16, "stop", "Слишком большой ток нагрузки"],
  [17, "stop", "Перегрев при разряде"],
  [18, "stop", "Слишком холодно для разряда"],
  [19, "stop", "Банка разряжена до предела"],
  [20, "stop", "Короткое замыкание"],
  [21, "stop", "Батарея разряжена до предела"],
  [22, "info", "Разряд остановлен"],
  [24, "warn", "Ток нагрузки близок к пределу"],
  [25, "warn", "Батарея греется при разряде"],
  [26, "warn", "Батарея остывает, разряд может отключиться"],
  [27, "warn", "Напряжение банки близко к нижнему пределу"],
  [28, "warn", "Батарея почти разряжена"],
  [29, "warn", "Силовые ключи греются"],
  [30, "stop", "Перегрев силовых ключей"],
];

const bit = (value, n) => ((value >>> n) & 1) === 1;
const cellsFromMask = (mask) => Array.from({ length: 24 }, (_, i) => i + 1).filter((n) => bit(mask, n - 1));

export function parseStatus(data) {
  need(data, 14, "Состояние");
  const flags = view(data).getUint32(4, true);
  const alerts = FLAGS.filter(([n]) => bit(flags, n)).map(([, level, text]) => ({ level, text }));
  for (const n of cellsFromMask(u24(data, 11))) alerts.push({ level: "stop", text: `Нет контакта с банкой ${n}` });
  return {
    chargeOn: bit(flags, 7),
    dischargeOn: bit(flags, 23),
    heaterOn: bit(flags, 15),
    balancing: cellsFromMask(u24(data, 8)),
    alerts,
  };
}

export const parseText = (data) => new TextDecoder().decode(data).replace(/\0+$/, "").trim();

const IDLE_AMPS = 0.2; // ток меньше этого считаем покоем: прогноз по нему бессмысленный

/** Мощность, прогноз времени и разброс банок. */
export function summarize(info, cells) {
  const mode = info.current > IDLE_AMPS ? "charge" : info.current < -IDLE_AMPS ? "discharge" : "idle";
  const amps = Math.abs(info.current);
  const ah = mode === "charge" ? Math.max(0, info.fullAh - info.remainingAh) : info.remainingAh;
  return {
    mode,
    power: info.voltage * info.current,
    hoursLeft: mode === "idle" ? null : ah / amps,
    cellSpread: cells.length ? Math.max(...cells) - Math.min(...cells) : null,
  };
}

export class Battery extends EventTarget {
  #device;
  #tx;
  #rx;
  #reader = new FrameReader();
  #waiting = null;

  static supported() {
    return typeof navigator !== "undefined" && "bluetooth" in navigator;
  }

  /** Окно выбора. По службе находится и батарея, которую переименовали. all: показать всё, что рядом. */
  static async choose({ all = false, bluetooth = navigator.bluetooth } = {}) {
    const device = await bluetooth.requestDevice({
      ...(all ? { acceptAllDevices: true } : { filters: [{ namePrefix: "HS" }, { services: [UUID.service] }] }),
      optionalServices: [UUID.service],
    });
    return new Battery(device);
  }

  /** Батарея, которую браузер уже запомнил: тогда окно выбора не нужно. Умеют не все браузеры. */
  static async known(bluetooth = navigator.bluetooth) {
    const devices = (await bluetooth.getDevices?.()) ?? [];
    const device = devices.find((d) => d.name?.startsWith("HS"));
    return device ? new Battery(device) : null;
  }

  constructor(device) {
    super();
    this.#device = device;
    device.addEventListener("gattserverdisconnected", () => {
      this.#waiting?.reject(new Error("Связь с батареей прервалась"));
      this.dispatchEvent(new Event("disconnect"));
    });
  }

  get name() {
    return this.#device.name;
  }

  get connected() {
    return this.#device.gatt.connected;
  }

  /** После перезагрузки страницы Chrome не подключает, пока сам не услышит батарею рядом. */
  async #hear() {
    const stop = new AbortController();
    const { signal } = stop;
    try {
      await new Promise((ok, no) => {
        const late = setTimeout(() => no(new Error("Батарея не отвечает")), 15e3);
        signal.addEventListener("abort", () => clearTimeout(late));
        this.#device.addEventListener("advertisementreceived", ok, { signal });
        this.#device.watchAdvertisements({ signal }).catch(no);
      });
    } finally {
      stop.abort();
    }
  }

  async connect() {
    this.#reader.reset();
    const server = await this.#device.gatt.connect().catch(async (error) => {
      if (!this.#device.watchAdvertisements || !/range/i.test(error.message)) throw error;
      await this.#hear();
      return this.#device.gatt.connect();
    });
    const service = await server.getPrimaryService(UUID.service);
    this.#tx = await service.getCharacteristic(UUID.write);
    this.#rx = await service.getCharacteristic(UUID.notify);
    this.#rx.addEventListener("characteristicvaluechanged", this.#onNotify);
    await this.#rx.startNotifications();
    await this.#ask(CMD.init);
    return {
      model: parseText(await this.#ask(CMD.model)),
      firmware: parseText(await this.#ask(CMD.firmware)),
    };
  }

  disconnect() {
    this.#device.gatt.disconnect();
  }

  async read() {
    const info = parseInfo(await this.#ask(CMD.info));
    const cells = parseCells(await this.#ask(CMD.cells));
    const status = parseStatus(await this.#ask(CMD.status));
    return { at: Date.now(), ...info, cells, ...status, ...summarize(info, cells) };
  }

  #onNotify = (event) => {
    const { buffer, byteOffset, byteLength } = event.target.value;
    for (const frame of this.#reader.push(new Uint8Array(buffer, byteOffset, byteLength))) {
      this.dispatchEvent(new CustomEvent("frame", { detail: frame }));
      if (this.#waiting?.cmd === frame.cmd) this.#waiting.resolve(frame.data);
    }
  };

  async #ask(cmd, timeoutMs = 3000) {
    if (this.#waiting) throw new Error("Предыдущий запрос ещё не закончен");
    let timer;
    const reply = new Promise((resolve, reject) => {
      this.#waiting = { cmd, resolve, reject };
      timer = setTimeout(() => reject(new Error(`Батарея не ответила на запрос 0x${cmd.toString(16)}`)), timeoutMs);
    });
    reply.catch(() => {}); // ошибку записи ниже увидит вызывающий, а не «необработанный промис»
    try {
      const packet = buildCommand(cmd);
      if (this.#tx.properties.write) await this.#tx.writeValueWithResponse(packet);
      else await this.#tx.writeValueWithoutResponse(packet);
      return await reply;
    } finally {
      clearTimeout(timer);
      this.#waiting = null;
    }
  }
}
