// Что сейчас с батареей и какими словами об этом сказать.
import { HOUR, clamp, dayMonth, duration, hm, ru, startOfDay } from "./util.js";

export const LOW = 20; // ниже этого хозяин батарею не сажает
const IDLE_AMPS = 0.2;
const AVERAGE_MS = 60e3; // за сколько прогноз привыкает к новой нагрузке

export const freshState = () => ({
  mode: "idle", soc: null, fine: 0, ah: 0, full: 300, v: 0, a: 0, w: 0,
  cells: [0, 0, 0, 0], tCell: 0, tMos: 0, health: null, cycles: null,
  chargeOn: true, dischargeOn: true, heaterOn: false, balancing: [], alerts: [],
  avgA: 0, since: 0, about: false, wh: 0, at: 0,
  step: 0.5, // насколько точный процент бывает выше показанного: батарея может отбрасывать дробь
});
export const S = freshState();

export const senseMode = (amps) => (amps > IDLE_AMPS ? "charge" : amps < -IDLE_AMPS ? "use" : "idle");

let seen = "idle";
let twice = 0;

/** Кладёт свежее чтение в состояние. Возвращает true, если режим сменился. */
export function take(sample, s = S) {
  const dt = s.at ? sample.at - s.at : 0;
  const before = s.w;
  const byAh = sample.fullAh > 0 ? (sample.remainingAh / sample.fullAh) * 100 : sample.soc;
  const over = byAh - sample.soc;
  if (over > s.step && over <= 1) s.step = over;
  Object.assign(s, {
    at: sample.at, soc: sample.soc, fine: Math.abs(over) <= 1.5 ? clamp(byAh, 0, 100) : sample.soc,
    ah: sample.remainingAh, full: sample.fullAh || s.full, v: sample.voltage, a: sample.current, w: sample.power,
    tCell: sample.cellTemp, tMos: sample.mosTemp, health: sample.health, cycles: sample.cycles,
    chargeOn: sample.chargeOn, dischargeOn: sample.dischargeOn, heaterOn: sample.heaterOn,
    balancing: sample.balancing, alerts: sample.alerts,
  });
  if (sample.cells.length === 4) s.cells = sample.cells;

  // Режим меняем, когда ток дважды подряд говорит одно и то же или он большой: так экран не мигает.
  const m = senseMode(s.a);
  let changed = false;
  if (m === s.mode) twice = 0;
  else {
    twice = m === seen ? twice + 1 : 1;
    seen = m;
    if (twice >= 2 || Math.abs(s.a) > 8 || !dt) {
      twice = 0;
      changed = true;
      Object.assign(s, { mode: m, since: s.at, about: false, wh: 0, avgA: Math.abs(s.a) });
    }
  }
  if (!changed && dt > 0 && dt < 10e3) {
    s.wh += (Math.abs((before + s.w) / 2) * dt) / HOUR;
    s.avgA += (Math.abs(s.a) - s.avgA) * (1 - Math.exp(-dt / AVERAGE_MS));
  } else if (!changed) s.avgA = Math.abs(s.a);
  return changed;
}

/** Часы до 20% при расходе или до 100% при заряде. */
export function forecast(s = S) {
  const amps = Math.max(0.01, s.avgA);
  const spare = Math.max(0, s.ah - (s.full * (LOW + s.step)) / 100); // ампер-часы, пока на экране не станет 20%
  return { spare, hours: s.mode === "charge" ? Math.max(0, s.full - s.ah) / amps : spare / amps };
}

const WORD = { use: "Отдаёт в компьютер", charge: "Заряжается от сети", idle: "Отдыхает" };
const ARROW = { use: "M6 18 18 6M9 6h9v9", charge: "M12 4v15M5 13l7 7 7-7", idle: "M9 5v14M15 5v14", stop: "M12 5v9M12 18.500v.5" };
let held = { hours: 0, m: "", end: 0 };

function when(t, now) {
  const days = Math.round((startOfDay(t) - startOfDay(now)) / (24 * HOUR));
  if (days <= 0 || (days === 1 && t - now < 12 * HOUR)) return hm(t);
  return days === 1 ? `${hm(t)} завтра` : `${hm(t)}, ${dayMonth(t)}`;
}

/** Готовые слова для экрана «Сейчас». */
export function facts(s = S, now = Date.now()) {
  const m = s.mode;
  const { spare, hours } = forecast(s);
  // Время на экране держим, пока прогноз не уйдёт заметно: иначе минуты прыгали бы каждую секунду.
  if (held.m !== m || Math.abs(hours - (held.end - now) / HOUR) * 60 > (hours > 3 ? 6 : hours > 1 ? 2 : 0.6)) held = { hours, m, end: now + hours * HOUR };
  const left = Math.max(0, (held.end - now) / HOUR);
  const w = Math.abs(s.w);
  const kwh = `${ru((spare * 12.8) / 1e3, 2)}\u00a0кВт·ч`;
  const low = m === "use" && s.soc <= LOW;
  const full = m !== "use" && s.soc >= 100;
  const empty = m === "idle" && s.soc <= LOW;
  const until = when(held.end, now);
  const from = `${s.about ? "примерно " : ""}с ${hm(s.since)}`;
  const pick = (a, b, c, d) => (low ? a : full ? b : empty ? c : d);
  return {
    low, full, hours: left,
    arrow: low ? ARROW.stop : ARROW[m],
    word: pick("Пора отключать", "Полная", WORD.idle, m === "use" && s.soc <= LOW + 5 ? "Скоро отключать" : WORD[m]),
    tl: pick("Дошла до своей границы", "Заряд дошёл до конца", "Заряд на границе", { use: "До 20% осталось", charge: "До 100% осталось", idle: "Запас до 20%" }[m]),
    tv: pick(`${s.soc}%`, "100%", `${s.soc}%`, m === "idle" ? `${ru((spare * 12.8) / 1e3, 2)} кВт·ч` : duration(left)),
    ts: pick("Отключи компьютер или включи сеть", "Сеть можно отключать", "Самое время зарядить", {
      use: `Хватит до ${until} при такой нагрузке`,
      charge: `Полная примерно в ${until}`,
      idle: "Ток не идёт, заряд сохраняется",
    }[m]),
    lt: { use: "Компьютер берёт", charge: "Сеть даёт", idle: "Мощность" }[m],
    lw: ru(w),
    v: ru(s.v, 2), a: ru(s.a, 1), t: ru(s.tCell),
    cells: cellsReport(s).short,
    inW: m === "charge" ? `+${ru(w)} Вт` : "",
    outW: m === "use" ? `−${ru(w)} Вт` : "",
    say: `${m === "idle" ? `Отдыхает ${from}.` : s.wh < 10 ? `Переключилась ${s.about ? "примерно " : ""}в ${hm(s.since)}.` : `${m === "charge" ? "Взяла" : "Отдала"} ${ru(s.wh / 1e3, 2)}\u00a0кВт·ч ${from}.`} До 20% есть ещё ${kwh}.`,
  };
}

/** Пояснения к цифрам на странице «Данные». */
export const notes = (s = S) => ({
  w: s.mode === "charge" ? "Столько сейчас даёт зарядка." : s.mode === "use" ? "Столько берёт компьютер вместе с инвертором." : "Ток сейчас не идёт.",
  a: `Плата держит до 200 А, сейчас занято ${ru(Math.abs(s.a) / 2)}%.`,
  v: s.mode === "charge" ? "При заряде поднимается до 14,6 В, потом зарядка сама остановится." : "Под нагрузкой чуть проседает, это норма.",
  t: `Батарея ${ru(s.tCell)} °C, плата защиты ${ru(s.tMos)} °C. Заряжать можно от 0 до 45 °C.`,
});

/** Насколько дружно идут банки. */
export function cellsReport(s = S) {
  const c = s.cells;
  const avg = c.reduce((a, b) => a + b) / c.length;
  const off = c.map((x) => (x - avg) * 1e3);
  const top = Math.max(...c);
  const bottom = Math.min(...c);
  const spread = Math.round((top - bottom) * 1e3);
  return {
    avg, off, spread,
    title: spread < 20 ? "Все четыре идут вровень" : spread < 100 ? "Банки немного разошлись" : "Банки сильно разошлись",
    short: `${spread < 20 ? "вровень" : spread < 100 ? "немного разошлись" : "сильно разошлись"}, ${ru(spread)} мВ`,
    text: `Разница ${ru(spread)} мВ. До 20 отлично, от 100 уже тревожно.`,
    one(i) {
      const place = !spread ? "" : c[i] === top ? "Одна из самых полных. " : c[i] === bottom ? "Самая слабая. " : "";
      const gap = Math.abs(off[i]) < 0.5 ? "Ровно посередине." : `${off[i] > 0 ? "Выше" : "Ниже"} среднего на ${ru(Math.abs(off[i]))} мВ.`;
      return place + gap;
    },
  };
}
