// История: что записывать и как из записей получить дни. Здесь только расчёты, без страницы и базы.
//
// Запись раз в минуту: { t, soc, fine, ah, w, wh, m }
//   soc   процент, как его показывает батарея (целый)
//   fine  тот же процент, но точный, по ампер-часам: для ровной линии на графике
//   w     средняя мощность, минус это расход;  wh  энергия с прошлой записи, минус это расход
//   m     режим: use (отдаёт), charge (заряжается), idle (отдыхает)
import { HOUR, MIN, startOfDay } from "./util.js";

export const GAP = 5 * MIN; // записей не было дольше: сайт был закрыт
const SHORT = 10 * MIN; // короче этого режим на графике не показываем, это мелькание
const NOMINAL_V = 12.8;
const FLOOR = 20; // ниже этого хозяин батарею не сажает
const SAME = 0.5; // изменение заряда меньше полпроцента считаем покоем

/** Копит чтения батареи и отдаёт записи, которые пора сохранить. */
export class Recorder {
  #prev = null;
  #cur = null;

  push(s) {
    const out = [];
    const minute = Math.floor(s.at / MIN);
    const first = !this.#prev || s.at - this.#prev.at > GAP;
    if (first) out.push(...this.flush(), record(s, 0, s.w));
    else {
      if (this.#cur && (this.#cur.minute !== minute || this.#cur.last.mode !== s.mode)) out.push(...this.flush());
      const wh = (((this.#prev.w + s.w) / 2) * (s.at - this.#prev.at)) / HOUR;
      this.#cur ??= { minute, wh: 0, sum: 0, n: 0 };
      this.#cur.wh += wh;
      this.#cur.sum += s.w;
      this.#cur.n++;
      this.#cur.last = s;
    }
    this.#prev = s;
    return out;
  }

  /** Незаконченная минута: сохранить её перед закрытием страницы. */
  flush() {
    const c = this.#cur;
    this.#cur = null;
    return c ? [record(c.last, c.wh, c.sum / c.n)] : [];
  }
}

const record = (s, wh, w) => ({
  t: s.at,
  soc: s.soc,
  fine: round(s.fine, 2),
  ah: round(s.ah, 2),
  w: round(w, 0),
  wh: round(wh, 3),
  m: s.mode,
});
const round = (x, d) => Number(x.toFixed(d));

/**
 * Пока сайт был закрыт, режим сменился. Когда именно, видно по энергии: сначала шла прежняя мощность,
 * потом нынешняя, а вместе они дают разницу заряда. Если так не выходит, значит, сначала батарея отдыхала.
 */
function turn(p, q, wh) {
  const T = (q.t - p.t) / HOUR;
  const perAh = (p.fine + q.fine) / (p.ah + q.ah);
  for (const [m, w] of [[p.m, p.w], ["idle", 0]]) {
    if (m === q.m) continue;
    const x = (q.w * T - wh) / (q.w - w);
    const ah = p.ah + (w * x) / NOMINAL_V;
    const fine = ah * perAh;
    if (x > 0 && x < T && fine <= 100.5 && fine >= Math.min(FLOOR, p.fine, q.fine) - 0.5) return { t: Math.round(p.t + x * HOUR), m, w, wh: w * x, ah, fine, soc: Math.round(fine) };
  }
  return null;
}

/** Промежутки между соседними записями. Где сайт был закрыт, режим угадываем по изменению заряда. */
export function intervals(log) {
  const out = [];
  for (let i = 1; i < log.length; i++) {
    const p = log[i - 1];
    const q = log[i];
    const time = q.t - p.t;
    if (time <= 0) continue;
    const guess = time > GAP;
    const moved = q.fine - p.fine;
    const m = !guess ? q.m : moved < -SAME ? "use" : moved > SAME ? "charge" : "idle";
    // Минутная запись знает свою энергию точно. В длинном промежутке считаем по ампер-часам.
    const wh = time > 1.5 * MIN ? (q.ah - p.ah) * NOMINAL_V : q.wh;
    const k = guess && p.m !== q.m ? turn(p, q, wh) : null;
    if (k) {
      out.push({ t0: p.t, t1: k.t, m: k.m, guess, wh: k.wh, w: k.w, f0: p.fine, f1: k.fine, s0: p.soc, s1: k.soc });
      out.push({ t0: k.t, t1: q.t, m: q.m, guess, wh: wh - k.wh, w: q.w, f0: k.fine, f1: q.fine, s0: k.soc, s1: q.soc });
      continue;
    }
    out.push({ t0: p.t, t1: q.t, m, guess, wh, w: guess ? (wh / time) * HOUR : q.w, f0: p.fine, f1: q.fine, s0: p.soc, s1: q.soc });
  }
  return out;
}

const segment = (v) => ({
  m: v.m, t0: v.t0, t1: v.t1, wh: v.wh, a: v.s0, b: v.s1, guessed: v.guess ? v.t1 - v.t0 : 0,
  pts: [{ t: v.t0, y: v.f0, w: v.w }, { t: v.t1, y: v.f1, w: v.w, guess: v.guess }],
});

function join(a, b) {
  a.t1 = b.t1;
  a.b = b.b;
  a.wh += b.wh;
  a.guessed += b.guessed;
  a.pts.push(...b.pts.slice(1));
}

/** Склеивает промежутки в участки одного режима, короткое мелькание растворяет в соседях. */
export function segments(list) {
  const raw = [];
  for (const v of list) {
    const p = raw.at(-1);
    if (p && p.m === v.m) join(p, segment(v));
    else raw.push(segment(v));
  }
  const out = [];
  raw.forEach((s, i) => {
    const p = out.at(-1);
    const live = i === raw.length - 1;
    if (p && (p.m === s.m || (s.t1 - s.t0 < SHORT && !live))) join(p, s);
    else if (p && out.length === 1 && p.t1 - p.t0 < SHORT) {
      join(p, s);
      p.m = s.m;
    } else out.push(s);
  });
  return out;
}

/** С какого времени идёт нынешний режим и сколько энергии прошло. guess: начало посчитано, а не увидено. */
export function currentRun(log) {
  const s = segments(intervals(log)).at(-1);
  return s ? { m: s.m, since: s.t0, wh: Math.abs(s.wh), guess: Boolean(s.pts[1].guess) } : null;
}

function clip(v, t0, t1) {
  const a = Math.max(v.t0, t0);
  const b = Math.min(v.t1, t1);
  if (a === v.t0 && b === v.t1) return v;
  const at = (t, x, y) => x + ((y - x) * (t - v.t0)) / (v.t1 - v.t0);
  return {
    ...v, t0: a, t1: b, wh: (v.wh * (b - a)) / (v.t1 - v.t0),
    f0: at(a, v.f0, v.f1), f1: at(b, v.f0, v.f1),
    s0: Math.round(at(a, v.s0, v.s1)), s1: Math.round(at(b, v.s0, v.s1)),
  };
}

/** Дни от сегодняшнего назад до первой записи, но не больше count. */
export function days(log, now = Date.now(), count = 31) {
  if (!log.length) return [];
  const list = intervals(log);
  const out = [];
  let j = list.length - 1;
  for (let i = 0; i < count; i++) {
    const t0 = startOfDay(now, -i);
    const t1 = startOfDay(now, 1 - i);
    if (i && log[0].t >= t1) break;
    while (j >= 0 && list[j].t0 >= t1) j--;
    const parts = [];
    for (let k = j; k >= 0 && list[k].t1 > t0; k--) if (list[k].t0 < t1) parts.unshift(clip(list[k], t0, t1));
    const segs = segments(parts);
    if (!i && segs.length && now - segs.at(-1).t1 < GAP) segs.at(-1).live = true;
    out.push({
      i, t0, t1, segs,
      pts: segs.flatMap((s) => s.pts.map((p) => ({ ...p, m: s.m }))),
      used: sum(parts, (v) => Math.max(0, -v.wh)) / 1e3,
      got: sum(parts, (v) => Math.max(0, v.wh)) / 1e3,
      guessed: sum(parts, (v) => (v.guess ? v.t1 - v.t0 : 0)),
      whole: i > 0 && log[0].t <= t0,
    });
  }
  return out;
}
const sum = (list, f) => list.reduce((s, x) => s + f(x), 0);

/** Обычный расход за сутки: среднее по полным дням. Пока их меньше двух, сравнивать не с чем. */
export function usual(list) {
  const full = list.filter((d) => d.whole).slice(0, 14);
  return full.length < 2 ? null : sum(full, (d) => d.used) / full.length;
}

/** Копия истории: таблица, которую открывает и Excel, и сам сайт. */
const COLS = ["t", "soc", "fine", "ah", "w", "wh", "m"];
const TITLE = "время;дата;заряд %;точный %;ампер-часы;ватты;ватт-часы;режим";

export function toCsv(log) {
  const rows = log.map((r) => [r.t, new Date(r.t).toLocaleString("ru-RU").replace(",", ""), ...COLS.slice(1).map((c) => String(r[c]).replace(".", ","))].join(";"));
  return "\ufeff" + [TITLE, ...rows].join("\r\n") + "\r\n";
}

export function fromCsv(text) {
  const lines = text.replace(/^\ufeff/, "").split(/\r?\n/).filter(Boolean);
  if (lines.shift() !== TITLE) throw new Error("Это не копия истории с этого сайта");
  return lines.map((line, i) => {
    const [t, , ...rest] = line.split(";");
    const n = rest.slice(0, 5).map((x) => Number(x.replace(",", ".")));
    const r = { t: Number(t), soc: n[0], fine: n[1], ah: n[2], w: n[3], wh: n[4], m: rest[5] };
    if (![r.t, ...n].every(Number.isFinite) || !["use", "charge", "idle"].includes(r.m)) throw new Error(`Строка ${i + 2} испорчена`);
    return r;
  });
}
