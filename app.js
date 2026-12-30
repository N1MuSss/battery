// Сайт целиком: связь с батареей, запись истории, сигнал на 20%, вкладки.
import { Battery } from "./bms.js";
import { Recorder, currentRun, days, fromCsv, toCsv, usual } from "./history.js";
import { memoryStore, openStore, settings } from "./store.js";
import { LOW, S, cellsReport, facts, notes, take } from "./state.js";
import { LIVE, drawDay, drawLens, drawLive, drawPack, drawScene, followFinger, pushTrace, swell, ui } from "./draw.js";
import { $, $$, MIN, calm, clamp, dayMonth, hm, odometer, put, ru, startOfDay } from "./util.js";

const TABS = ["now", "data", "cells", "log"];
const demo = location.hash === "#demo";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const timeout = (promise, ms, text) => Promise.race([promise, sleep(ms).then(() => Promise.reject(new Error(text)))]);

let store;
let log = []; // записи за последний месяц, старые первыми
let tab = "now";
let F = facts();
let about = {}; // модель и прошивка
document.body.dataset.demo = demo ? "yes" : "no";

/* ---------- Связь ---------- */
let battery = null;
let recorder = new Recorder();
let wake = () => {}; // прерывает ожидание между попытками
let met = false; // была ли связь с этой батареей с тех пор, как открыли сайт

/** Название браузера на Android, если это не Chrome: в других связь с батареей не проверена. */
const stranger = (() => {
  const ua = navigator.userAgent;
  if (!/Android/.test(ua)) return "";
  const known = [["Opera", /OPR\/|Opera/], ["Samsung Internet", /SamsungBrowser/], ["Edge", /EdgA/], ["Яндекс Браузер", /YaBrowser/], ["Firefox", /Firefox/]].find(([, sign]) => sign.test(ua));
  const brands = navigator.userAgentData?.brands;
  return known?.[0] ?? (navigator.brave || (brands && !brands.some((b) => /Chrome/.test(b.brand))) ? "другой браузер" : "");
})();
$("#chrome").href = `intent://${location.host}${location.pathname}#Intent;scheme=https;package=com.android.chrome;end`;

const agoText = (t) => (startOfDay(t) === startOfDay(Date.now()) ? `сегодня в ${hm(t)}` : startOfDay(t) === startOfDay(Date.now(), -1) ? `вчера в ${hm(t)}` : `${dayMonth(t)} в ${hm(t)}`);

function setLink(state, problem = "") {
  ui.link = state;
  document.body.dataset.link = state;
  const known = S.soc !== null;
  document.body.dataset.known = known ? "yes" : "no";
  put("#link", { none: "Не подключено", connecting: "Подключаюсь", on: "На связи", lost: "Нет связи" }[state]);
  const can = demo || Battery.supported();
  const [title, text] = stranger && state === "none"
    ? ["Открой в Chrome", `Сейчас это ${stranger}. Связь с батареей рассчитана на Chrome: нажми кнопку, и сайт откроется в нём.`]
    : !can
    ? ["Здесь нет Bluetooth", "Этот браузер не умеет подключаться к батарее. Открой сайт в Chrome на телефоне с Android."]
    : state === "connecting"
      ? ["Подключаюсь", "Обычно хватает нескольких секунд."]
      : state === "lost"
        ? [met ? "Связь пропала" : "Ищу батарею", `${known ? `Было ${S.soc}% ${agoText(S.at)}. ` : ""}Подключусь сам, как только батарея окажется рядом.`]
        : known
          ? [`Было ${S.soc}%`, `Последний раз батарея отвечала ${agoText(S.at)}.`]
          : ["Подключи батарею", "Включи Bluetooth и отключи батарею в родном приложении: крестик рядом со словом Linked. Она держит связь только с одним. Потом выбери в списке имя на HS."];
  put("#joinTitle", title);
  put("#joinText", text);
  oops(problem);
  $("#all").hidden = true;
  $("#chrome").hidden = !stranger || state !== "none";
  $("#connect").className = $("#chrome").hidden ? "btn" : "btn text";
  $("#connect").hidden = !can || state === "connecting";
  put("#connect", state === "lost" ? "Выбрать заново" : $("#chrome").hidden ? "Подключить" : "Попробовать здесь");
  $("#demo").hidden = demo || state !== "none" || (can && known);
  $$(".stale").forEach((e) => put(e, `Сейчас связи нет, это цифры от ${hm(S.at || Date.now())}.`));
  keepAwake();
}

/** raw: дословный ответ браузера, чтобы по снимку экрана было видно причину. */
function oops(text, raw = "") {
  put("#oops", text);
  put("#raw", raw);
}

/** quick: отказ пришёл мгновенно, значит, окно со списком человек не видел. */
function explain(error, quick = false) {
  if (error.name === "NotFoundError") {
    if (/adapter|low energy/i.test(error.message)) return "Bluetooth выключен. Включи его и попробуй ещё раз.";
    if (/disabled/i.test(error.message)) return "В этом браузере Bluetooth для сайтов отключён. Открой сайт в Chrome.";
    if (/permission/i.test(error.message)) return "Браузеру не разрешён Bluetooth. Разреши ему «Устройства поблизости» в настройках телефона.";
    if (quick) return "Браузер не показал список устройств. Разреши ему «Устройства поблизости» в настройках телефона или открой сайт в Chrome.";
    return "Батарея не выбрана. Если список был пустой, её держит родное приложение: нажми в нём крестик рядом со словом Linked, закрой его и попробуй снова.";
  }
  if (/service/i.test(error.message)) return "Это устройство не похоже на батарею HumsiENK. Выбери имя на HS.";
  if (error.name === "SecurityError" || error.name === "NotAllowedError") return "Браузеру не разрешён Bluetooth. Разреши «Устройства поблизости» для Chrome в настройках телефона.";
  if (error.name === "NetworkError" || /не ответила|не отвечает|Долго/.test(error.message)) return "Батарея не отвечает. Подойди ближе и закрой родное приложение HumsiENK.";
  return error.message;
}

/** auto: батарею нашёл браузер, а не человек, поэтому ищем её молча и не сдаёмся.
 * Держит связь с одной батареей, пока её не сменят: читает раз в секунду, при обрыве подключается снова. */
async function live(b, auto = false) {
  battery = b;
  wake();
  let seen = false;
  met = false;
  let pause = 2e3;
  while (battery === b) {
    let problem = null;
    try {
      if (!seen && ui.link !== "lost") setLink("connecting");
      about = await timeout(b.connect(), 25e3, "Долго нет ответа");
      const gone = new Promise((r) => b.addEventListener("disconnect", r, { once: true }));
      let bad = 0;
      while (battery === b && b.connected && bad < 3) {
        const started = performance.now();
        try {
          const sample = await b.read();
          if (battery !== b) break;
          bad = 0;
          onSample(sample, ui.link !== "on");
          seen = met = true;
          pause = 2e3;
        } catch (error) {
          bad++;
          problem = error;
        }
        await Promise.race([sleep(Math.max(120, 1e3 - (performance.now() - started))), gone]);
      }
    } catch (error) {
      problem = error;
    }
    b.disconnect();
    if (battery !== b) return;
    if (!seen && !auto) {
      battery = null;
      setLink("none");
      if (problem) oops(explain(problem), problem.message);
      return;
    }
    if (ui.link !== "lost") rest();
    await Promise.race([sleep(pause), new Promise((r) => (wake = r))]);
    pause = Math.min(30e3, pause * 1.7);
  }
}

/** Связи нет: сохранить недописанное и не показывать старый ток как нынешний. */
function rest() {
  save(recorder.flush());
  Object.assign(S, { mode: "idle", w: 0, a: 0 });
  setLink("lost");
  paint();
}

function onSample(sample, first) {
  if (first) Object.assign(S, { at: 0, mode: "idle", since: sample.at, about: false, wh: 0 });
  const changed = take(sample);
  save(recorder.push({ at: S.at, w: S.w, mode: S.mode, soc: S.soc, fine: S.fine, ah: S.ah }));
  if (first) {
    const run = currentRun(log); // режим мог начаться, пока сайт был закрыт
    if (run?.m === S.mode) Object.assign(S, { since: run.since, about: run.guess, wh: run.wh });
    settings.set("name", battery?.name);
    setLink("on");
    if (tab === "now") showToday();
    navigator.storage?.persist?.();
  } else if (changed) onMode();
  paint();
}

function onMode() {
  swell(S.mode === "charge" ? 2.6 : -2.2);
  const pill = $(".pill");
  pill.classList.remove("pop");
  pill.getBoundingClientRect();
  pill.classList.add("pop");
}

function save(records) {
  if (!records.length) return;
  log.push(...records);
  store.add(records).catch(() => put("#keepText", "История не записывается: браузер не даёт места. Освободи память телефона."));
  if (!demo) settings.set("last", S);
  if (tab === "log" && !touching) showLog(false);
  if (tab === "now") showToday();
}

async function choose(all) {
  if (demo) return live((await import("./demo.js")).demoBattery());
  oops("");
  const asked = performance.now();
  try {
    live(await Battery.choose({ all }));
  } catch (error) {
    const quick = performance.now() - asked < 600;
    if (ui.link !== "on") oops(explain(error, quick), error.message);
    $("#all").hidden = quick || ui.link === "on" || !/NotFound/.test(error.name);
  }
}
$("#connect").onclick = () => choose(false);
$("#all").onclick = () => choose(true);
$("#demo").onclick = () => {
  location.hash = "demo";
  location.reload();
};

/* ---------- Сигнал ---------- */
let hush = false;
let rangAt = 0;
let wasCharging = false;
let sound = null;

function beep(notes) {
  try {
    sound ??= new AudioContext();
    sound.resume();
    notes.forEach(([at, hz]) => {
      const tone = sound.createOscillator(), gain = sound.createGain(), t = sound.currentTime + at;
      tone.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.2, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
      tone.connect(gain).connect(sound.destination);
      tone.start(t);
      tone.stop(t + 0.26);
    });
  } catch {
    /* звука нет: остаются экран и вибрация */
  }
}
function signal(title, text, urgent) {
  if (navigator.userActivation?.hasBeenActive) {
    navigator.vibrate?.(urgent ? [220, 120, 220, 120, 420] : [160]);
    beep(urgent ? [[0, 880], [0.28, 880], [0.56, 660]] : [[0, 660], [0.2, 990]]);
  }
  if (document.hidden && globalThis.Notification?.permission === "granted")
    navigator.serviceWorker?.ready.then((r) => r.showNotification(title, { body: text, icon: "icon-192.png", badge: "icon-192.png", tag: "battery", renotify: true, vibrate: [220, 120, 220, 120, 420] })).catch(() => {});
}
/** На 20% зовёт раз в 15 секунд, пока не нажмут «Понял», не отключат компьютер или не включат сеть. */
function watch() {
  const on = ui.link === "on";
  if (S.mode === "charge" || (S.soc ?? 0) > LOW + 1) hush = false;
  const alarm = on && F.low && !hush;
  document.body.classList.toggle("alarm", alarm);
  if (!alarm) rangAt = 0;
  else if (Date.now() - rangAt > 15e3) {
    rangAt = Date.now();
    signal("Пора отключать", `Заряд дошёл до ${S.soc}%. Отключи компьютер или включи сеть.`, true);
  }
  if (!on) return;
  if (F.full && wasCharging) signal("Батарея полная", "Сеть можно отключать.", false);
  wasCharging = S.mode === "charge" && !F.full;
}
$("#got").onclick = () => {
  hush = true;
  paint();
};

let lock = null;
async function keepAwake() {
  const need = settings.get("awake", true) && ui.link === "on" && !document.hidden;
  if (!need) return void lock?.release();
  if (lock || !navigator.wakeLock) return;
  try {
    lock = await navigator.wakeLock.request("screen");
    lock.addEventListener("release", () => (lock = null));
  } catch {
    lock = null; // телефон сам решил беречь заряд
  }
}

/* ---------- Данные ---------- */
const CHEVRON = '<svg class="ch" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const kv = (name, key) => `<div class="kv"><span>${name}</span><b data-k="${key}"></b></div>`;
const chart = (key) => `<canvas class="live" data-live="${key}" aria-hidden="true"></canvas><p data-k="${key}"></p>`;
const flip = (id, title, text) => `<button class="set" role="switch" id="${id}"><span>${title}<small>${text}</small></span><i></i></button>`;
const ROWS = [
  ["w", "Мощность", chart("w")],
  ["a", "Ток", chart("a")],
  ["v", "Напряжение", chart("v")],
  ["t", "Температура", chart("t")],
  ["ok", "Защита", `${kv("Заряд", "chargeOn")}${kv("Разряд", "dischargeOn")}${kv("Подравнивание банок", "balancing")}<ul class="warn" id="alerts"></ul><p>Сайт только читает: выключить батарею отсюда нельзя, чтобы случайно не обесточить компьютер.</p>`],
  ["bell", "Сигнал на 20%", `${flip("awake", "Не гасить экран", "Пока сайт открыт и батарея на связи.")}${flip("push", "Уведомление", "Если открыто другое приложение.")}<p style="padding-bottom:0">Сигнал сработает, только пока сайт открыт: когда телефон заблокирован, браузер теряет связь с батареей.</p><div class="pair"><button class="btn quiet" id="test">Проверить сигнал</button></div>`],
  ["about", "О батарее", `${kv("Ёмкость", "full")}${kv("Здоровье", "health")}${kv("Циклов заряда", "cycles")}${kv("Плата защиты", "limit")}${kv("Прошивка", "firmware")}${kv("Имя", "name")}<div class="pair"><button class="btn quiet" id="install" hidden>Установить на телефон</button><button class="btn quiet" id="other">Другая батарея</button></div>`],
];
$("#rows").innerHTML = ROWS.map(([k, name, body]) => `<div class="r" data-r="${k}"><button aria-expanded="false"><span>${name}</span><span class="v${LIVE[k] ? "" : " t"}"><span></span><small></small></span>${CHEVRON}</button><div class="fold"><div>${body}</div></div></div>`).join("");
let openRow = "w";
function fold() {
  for (const r of $$("#rows .r")) {
    const open = r.dataset.r === openRow;
    r.classList.toggle("open", open);
    $("button", r).setAttribute("aria-expanded", open);
  }
}
$("#rows").addEventListener("click", (e) => {
  const head = e.target.closest(".r>button");
  if (!head) return;
  const k = head.parentNode.dataset.r;
  openRow = openRow === k ? "" : k;
  fold();
});
fold();

function showData() {
  const text = notes(), value = { w: S.w, a: S.a, v: S.v, t: S.tCell };
  const row = (k, v, unit = "") => {
    const e = $(`[data-r=${k}] .v`);
    put(e.firstChild, v);
    put(e.lastChild, unit);
  };
  for (const k in LIVE) {
    row(k, ru(value[k], LIVE[k][1]), LIVE[k][0]);
    put(`#rows [data-k=${k}]`, text[k]);
  }
  const stop = S.alerts.some((a) => a.level === "stop"), warn = S.alerts.some((a) => a.level === "warn");
  row("ok", stop ? "есть ошибка" : warn ? "есть замечание" : "всё в порядке");
  row("bell", settings.get("awake", true) ? "экран не гаснет" : "экран гаснет");
  row("about", `${ru(S.full)} А·ч`);
  const say = {
    chargeOn: S.chargeOn ? "разрешён" : "запрещён", dischargeOn: S.dischargeOn ? "разрешён" : "запрещён",
    balancing: S.balancing.length ? `сейчас ${S.balancing.map((n) => `№ ${n}`).join(", ")}` : "сейчас не идёт",
    full: `${ru(S.full)} А·ч, ${ru((S.full * 12.8) / 1e3, 2)} кВт·ч`, health: S.health === null ? "" : `${S.health}%`, cycles: S.cycles === null ? "" : ru(S.cycles),
    limit: "до 200 А", firmware: about.firmware || settings.get("firmware", ""), name: battery?.name || settings.get("name", ""),
  };
  for (const k in say) put(`#rows [data-k=${k}]`, say[k]);
  listAlerts("#alerts", S.alerts);
}
function listAlerts(where, alerts) {
  const html = alerts.map((a) => `<li class="${a.level}">${a.text}</li>`).join("");
  const e = $(where);
  if (e.dataset.html !== html) e.innerHTML = e.dataset.html = html;
}

const sets = () => {
  $("#awake").setAttribute("aria-checked", settings.get("awake", true));
  $("#push").setAttribute("aria-checked", settings.get("push", true) && globalThis.Notification?.permission === "granted");
};
$("#awake").onclick = () => {
  settings.set("awake", !settings.get("awake", true));
  sets();
  keepAwake();
  paint();
};
$("#push").onclick = async () => {
  if (!globalThis.Notification) return put("#push small", "Этот браузер не умеет уведомления.");
  const answer = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  if (answer === "granted") put("#push small", "Разрешено. Отключить можно в настройках сайта в браузере.");
  else put("#push small", "Запрещено. Разрешить можно в настройках сайта в браузере.");
  sets();
};
$("#test").onclick = () => {
  document.body.classList.add("alarm");
  signal("Проверка", "Так будет выглядеть сигнал на 20%.", true);
  setTimeout(watch, 2500);
};
$("#other").onclick = () => $("#connect").click();

let installer = null;
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installer = e;
  $("#install").hidden = false;
});
$("#install").onclick = async () => {
  await installer?.prompt();
  $("#install").hidden = true;
};

/* ---------- Банки ---------- */
$("#hit").innerHTML = [0, 1, 2, 3].map((i) => `<button data-c="${i}" aria-label="Банка ${i + 1}"></button>`).join("");
$("#hit").onclick = (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  ui.cell = ui.cell === +b.dataset.c ? -1 : +b.dataset.c;
  paint();
};
function showCells() {
  const r = cellsReport(), i = ui.cell;
  put("#cellsTitle", i < 0 ? r.title : `Банка № ${i + 1}: ${ru(S.cells[i], 3)} В`);
  put("#cellsText", i < 0 ? `${r.text} Нажми на банку, чтобы рассмотреть.` : r.one(i));
}

/* ---------- История ---------- */
const WEEK = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const WEEKDAY = ["Воскресенье", "Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота"];
const ICON = {
  charge: '<path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4"/>',
  use: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  idle: '<path d="M8 5v14M16 5v14"/>',
};
const DID = { use: "Компьютер работал", charge: "Заряжалась от сети", idle: "Отдыхала" };
const kwh = (x) => `${ru(x, 1)}\u00a0кВт·ч`;
const dayTitle = (d) => (d.i === 0 ? "Сегодня" : d.i === 1 ? "Вчера" : `${WEEKDAY[new Date(d.t0).getDay()]}, ${dayMonth(d.t0)}`);
const HINT = "Веди пальцем по графику, покажу время и заряд.";
let list = [];
let pick = 0;
let touching = false;

function showLog(fresh = true) {
  list = days(log);
  const some = list.length > 0;
  $("#logFull").hidden = !some;
  $("#logEmpty").hidden = some;
  if (!some) return;
  pick = Math.min(pick, list.length - 1);
  const top = Math.max(0.1, ...list.map((d) => d.used)), cols = $("#cols"), at = cols.scrollLeft;
  $("#logFull").classList.toggle("still", !fresh);
  cols.innerHTML = [...list].reverse().map((d) => `<button data-i="${d.i}" aria-pressed="${d.i === pick}" aria-label="${dayTitle(d)}: ${kwh(d.used)}"><span class="cv">${ru(d.used, 1)}</span><span class="cb"><i style="height:${Math.max(4, (d.used / top) * 100)}%;--i:${Math.min(8, d.i)}"></i></span><span class="cd">${d.i ? WEEK[new Date(d.t0).getDay()] : "сегодня"}</span><span class="ce">${d.i ? new Date(d.t0).getDate() : ""}</span></button>`).join("");
  cols.scrollLeft = fresh ? cols.scrollWidth : at;
  showDay();
}

/** Сегодняшний день на главном экране. */
function showToday() {
  const from = log.findLastIndex((r) => r.t < startOfDay(Date.now()));
  const d = days(log.slice(Math.max(0, from)), Date.now(), 1)[0];
  const some = Boolean(d?.segs.length);
  $("#today").hidden = !some;
  if (!some) return;
  const used = `Компьютер взял <b>${kwh(d.used)}</b>`, got = `еть дала <b>${kwh(d.got)}</b>`;
  $("#todayText").innerHTML = d.got < 0.05 ? `${used}.` : d.used < 0.05 ? `С${got}.` : `${used}, с${got}.`;
  drawDay($("#mini"), d, F.hours);
}

function compare(d) {
  const norm = usual(list);
  if (d.i === 0) return `День ещё идёт.${norm === null ? "" : ` Обычно за сутки уходит около\u00a0${kwh(norm)}.`}`;
  if (norm === null || !d.whole) return "";
  const more = d.used - norm;
  return Math.abs(more) < 0.25 ? "Столько же, сколько обычно." : `На ${kwh(Math.abs(more))} ${more > 0 ? "больше" : "меньше"} обычного.`;
}

function showDay() {
  const d = list[pick];
  put("#dayName", dayTitle(d));
  $("#dayText").innerHTML = `Компьютер взял <b>${kwh(d.used)}</b>. ${compare(d)}`;
  const idleHint = d.guessed > 10 * MIN ? `${HINT} Точками отмечено время, когда сайт был закрыт: там расход посчитан по разнице заряда.` : HINT;
  const say = (text) => put("#dayHint", text || (d.segs.length ? idleHint : "Записей пока мало, загляни через пару минут."));
  say("");
  drawDay($("#day"), d, F.hours, say);
  $("#story").innerHTML = story(d);
}

function story(d) {
  const long = d.segs.filter((s) => s.live || s.t1 - s.t0 > (s.m === "idle" ? 40 : 20) * MIN);
  const rows = (long.length ? long : d.segs).map((s) => {
    const fromNight = s.t0 <= d.t0 + MIN, toNight = s.t1 >= d.t1 - MIN;
    const when = s.live && ui.link === "on" ? (fromNight ? "с ночи, идёт сейчас" : `с ${hm(s.t0)}, идёт сейчас`)
      : fromNight && toNight ? "весь день" : fromNight ? `до ${hm(s.t1)}` : toNight ? `с ${hm(s.t0)} до полуночи` : `с ${hm(s.t0)} до ${hm(s.t1)}`;
    const verb = s.guessed > (s.t1 - s.t0) / 2 ? "около" : s.m === "use" ? "взял" : "взяла";
    const energy = s.m === "idle" ? "" : `${verb} ${kwh(Math.abs(s.wh) / 1e3)}`;
    return `<li class="${s.m}"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICON[s.m]}</svg><b>${DID[s.m]}</b><span class="lv">${s.m === "idle" ? s.a : `${s.a} → ${s.b}`}%</span><span class="s dim">${when}</span><span class="s dim r">${energy}</span></li>`;
  });
  return `<ol class="story">${rows.join("")}</ol>`;
}
$("#cols").onclick = (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  pick = +b.dataset.i;
  $$("#cols button").forEach((q) => q.setAttribute("aria-pressed", q === b));
  $("#logFull").classList.remove("still");
  showDay();
};
$("#day").addEventListener("pointerdown", () => (touching = true));
for (const name of ["pointerup", "pointercancel"]) addEventListener(name, () => (touching = false));

$("#save").onclick = async () => {
  const all = await store.since(0);
  if (!all.length) return put("#keepText", "Пока нечего сохранять.");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([toCsv(all)], { type: "text/csv" }));
  link.download = `батарея ${new Date().toLocaleDateString("ru-RU")}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10e3);
  put("#keepText", "Файл сохранён в загрузки. Его можно открыть и в Excel.");
};
$("#load").onclick = () => $("#file").click();
$("#file").onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    const records = fromCsv(await file.text());
    await store.add(records);
    await readLog();
    showLog();
    put("#keepText", `Загружено записей: ${ru(records.length)}.`);
  } catch (error) {
    put("#keepText", `Не получилось: ${error.message}.`);
  }
};
const readLog = async () => (log = await store.since(startOfDay(Date.now(), -32)));

/* ---------- Экран ---------- */
function paint() {
  F = facts();
  document.body.dataset.mode = S.mode;
  watch();
  if (tab === "now") {
    $$("#now [data-b]").forEach((e) => put(e, F[e.dataset.b]));
    if (ui.link === "on") $$("#now [data-odo]").forEach((e) => odometer(e, F[e.dataset.odo]));
    $("#arrow").setAttribute("d", F.arrow);
    listAlerts("#warn", S.alerts.filter((a) => a.level === "stop"));
  } else if (S.soc !== null) ({ data: showData, cells: showCells })[tab]?.();
}

function show(next) {
  const back = TABS.indexOf(next) < TABS.indexOf(tab);
  tab = next;
  ui.cell = -1;
  document.body.dataset.tab = tab;
  for (const p of $$(".pane")) {
    p.style.setProperty("--dir", back ? -1 : 1);
    p.classList.toggle("on", p.id === tab);
  }
  $$("nav [data-t]").forEach((b) => b.setAttribute("aria-selected", b.dataset.t === tab));
  $("#ind").style.transform = `translateX(${TABS.indexOf(tab) * 100}%)`;
  scrollTo(0, 0);
  if (tab === "log") showLog();
  paint();
  if (tab === "now") showToday();
}
for (const b of $$("[data-go]")) {
  $(".ph", b)?.insertAdjacentHTML("beforeend", CHEVRON);
  b.onclick = () => {
    if (b.dataset.row) {
      openRow = b.dataset.row;
      fold();
    }
    show(b.dataset.go);
  };
}
$("nav").onclick = (e) => {
  const b = e.target.closest("[data-t]");
  if (b) show(b.dataset.t);
};
$$("canvas[data-live]").forEach(followFinger);

let ticked = Date.now();
setInterval(() => {
  // Пока вкладка спала, секунды пропадали: на линии там честная дырка
  const missed = clamp(Math.round((Date.now() - ticked) / 1e3) - 1, 0, 130);
  for (let i = 0; i < missed; i++) pushTrace(null);
  ticked = Date.now();
  const fresh = ui.link === "on" && Date.now() - S.at < 5e3;
  pushTrace(fresh ? { w: S.w, v: S.v, a: S.a, t: S.tCell, m: S.mode } : null);
  paint();
}, 1e3);

let before = 0;
function frame(now) {
  const gap = Math.max(0, (now - before) / 1e3), dt = Math.min(0.05, gap || 0.016);
  before = now;
  ui.clock += dt;
  const goal = S.soc ?? 0;
  ui.shown += (goal - ui.shown) * (calm || gap > 0.4 ? 1 : 1 - 0.004 ** gap);
  if (Math.abs(goal - ui.shown) < 0.3) ui.shown = goal;
  for (const m in ui.fade) ui.fade[m] += ((S.mode === m ? 1 : 0) - ui.fade[m]) * (calm ? 1 : Math.min(1, dt * 6));
  if (tab === "now") {
    drawScene($("#scene"), dt);
    if (ui.link === "on") drawLive($("#now [data-live]"), "w");
  } else if (tab === "data" && LIVE[openRow]) drawLive($(`#rows [data-live=${openRow}]`), openRow);
  else if (tab === "cells") {
    drawPack($("#pack"), dt);
    drawLens($("#lens"), dt);
  }
  requestAnimationFrame(frame);
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) save(recorder.flush());
  else {
    wake();
    keepAwake();
    if (tab === "log") showLog(false);
    if (tab === "now") showToday();
  }
});
addEventListener("pagehide", () => save(recorder.flush()));
let width = innerWidth;
addEventListener("resize", () => {
  if (innerWidth === width) return;
  width = innerWidth;
  if (tab === "log") showLog(false);
  if (tab === "now") showToday();
});

async function start() {
  if (demo) {
    const { demoBattery, demoLog, sim } = await import("./demo.js");
    globalThis.sim = sim;
    store = memoryStore(demoLog());
    await readLog();
    show("now");
    requestAnimationFrame(frame);
    return live(demoBattery());
  }
  try {
    store = await openStore();
    store.prune().catch(() => {});
  } catch {
    store = memoryStore();
    put("#keepText", "Браузер не даёт хранить данные: история пропадёт, когда закроешь сайт.");
  }
  await readLog();
  const last = settings.get("last");
  if (last) Object.assign(S, last, { mode: "idle", w: 0, a: 0 });
  sets();
  setLink("none");
  show("now");
  requestAnimationFrame(frame);
  if (!Battery.supported()) return;
  const known = await Battery.known().catch(() => null);
  if (known && !battery) live(known, true);
}
navigator.serviceWorker?.register("sw.js").catch(() => {});
sets();
start();
