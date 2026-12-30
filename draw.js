// Рисование первой версии «Поток»: батарея с водой, провода, живая линия, банки, график дня.
import { LOW, S, cellsReport } from "./state.js";
import { $, HOUR, MIN, calm, clamp, hm, ru } from "./util.js";

const TAU = Math.PI * 2;
const FONT = 'Montserrat,"Segoe UI",sans-serif';
export const COLOR = { charge: "#05e6ba", use: "#ff8f66", idle: "#b9c8c5" };
const INK = "#ffffff";
const DIM = "#9fafac";
const CREST = "#d6fff6";
const SHINE = "#ffffff52";
const WATER = ["#0bf3d8", "#05e2b6", "#02bd92"];
const WATER_LOW = ["#ffb08f", "#ff8f66", "#e0603a"];
const DEEP = ["#04261f", "#2a0f05"];
const GLASS = [[0, "#13201d"], [1, "#0b1412"]];
const CABLE = ["#1b2725", "#0c1514"];

/** Общее для всех рисунков: часы анимации, плавный уровень, что выбрано пальцем. */
export const ui = { clock: 0, shown: 0, cell: -1, fade: { charge: 0, use: 0, idle: 1 }, link: "none" };

/* ---------- Кисти ---------- */
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, k) => {
  const p = rgb(a), q = rgb(b);
  return `rgb(${p.map((c, i) => Math.round(c + (q[i] - c) * k)).join()})`;
};
const lowness = () => clamp((LOW + 5 - ui.shown) / 5, 0, 1); // 0 обычная вода, 1 оранжевая на границе
const liquid = (low) => WATER.map((c, i) => [[0, 0.45, 1][i], mix(c, WATER_LOW[i], low)]);
const font = (px, weight = 700) => `${weight} ${px}px ${FONT}`;

const glows = {};
function glow(color) {
  if (glows[color]) return glows[color];
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, `${color}ff`);
  r.addColorStop(0.28, `${color}88`);
  r.addColorStop(1, `${color}00`);
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return (glows[color] = c);
}
function halo(g, color, x, y, r, alpha = 1, r2 = r) {
  g.globalAlpha = Math.max(0, alpha);
  g.drawImage(glow(color), x - r, y - r2, r * 2, r2 * 2);
  g.globalAlpha = 1;
}
function gradient(g, a, b, stops, sideways) {
  const f = sideways ? g.createLinearGradient(a, 0, b, 0) : g.createLinearGradient(0, a, 0, b);
  for (const [at, color] of stops) f.addColorStop(at, color);
  return f;
}
/** Подгоняет холст под экран и чистит его. Возвращает ширину, 0 если холст не виден. */
function fit(c, h) {
  const w = c.clientWidth;
  if (!w) return 0;
  const k = Math.min(2.5, devicePixelRatio || 1);
  const W = Math.round(w * k), H = Math.round(h * k);
  if (c.width !== W || c.height !== H) {
    c.width = W;
    c.height = H;
  }
  const g = c.getContext("2d");
  g.setTransform(k, 0, 0, k, 0, 0);
  g.clearRect(0, 0, w, h);
  return w;
}

/* ---------- Поверхность воды: настоящая волна, которую толкают капли и пузыри ---------- */
const surface = (() => {
  const N = 56, y = new Float32Array(N), v = new Float32Array(N);
  return {
    poke(k, force) {
      const i = Math.round(k * (N - 1));
      for (let d = -3; d <= 3; d++) if (v[i + d] !== undefined) v[i + d] += force * (1 - Math.abs(d) * 0.25);
    },
    swell(force) {
      for (let i = 0; i < N; i++) v[i] += Math.sin((i / N) * TAU) * force;
    },
    tick() {
      for (let i = 0; i < N; i++) {
        v[i] = (v[i] - y[i] * 0.012) * 0.982;
        y[i] += v[i];
      }
      for (let p = 0; p < 3; p++)
        for (let i = 0; i < N; i++) v[i] += ((y[i - 1] ?? y[i]) + (y[i + 1] ?? y[i]) - 2 * y[i]) * 0.09;
    },
    at(k) {
      const f = clamp(k, 0, 1) * (N - 1), i = Math.min(N - 2, f | 0);
      return y[i] + (y[i + 1] - y[i]) * (f - i);
    },
  };
})();
export const swell = (force) => surface.swell(force);

/* ---------- Провода ---------- */
function cable(d) {
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", d);
  const length = p.getTotalLength(), n = Math.ceil(length / 2);
  const points = Array.from({ length: n + 1 }, (_, i) => {
    const q = p.getPointAtLength((length * i) / n);
    return [q.x, q.y];
  });
  return { points, length, shape: new Path2D(d) };
}
const along = (c, s) => c.points[clamp(Math.round((s / c.length) * (c.points.length - 1)), 0, c.points.length - 1)];
const power = () => Math.min(1, Math.abs(S.w) / 900);

function drawCable(g, c, m) {
  const on = ui.fade[m];
  g.lineCap = g.lineJoin = "round";
  for (const [i, w] of [[0, 11], [1, 7]]) {
    g.lineWidth = w;
    g.strokeStyle = CABLE[i];
    g.stroke(c.shape);
  }
  if (on < 0.02) return;
  g.strokeStyle = COLOR[m];
  g.globalAlpha = on * 0.22;
  g.lineWidth = 15;
  g.stroke(c.shape);
  g.globalAlpha = on * 0.55;
  g.lineWidth = 4;
  g.stroke(c.shape);
  g.globalAlpha = on;
  g.lineWidth = 2.4;
  g.strokeStyle = "#fff";
  g.setLineDash([3, 19]);
  g.lineDashOffset = -ui.clock * (60 + power() * 90);
  g.stroke(c.shape);
  g.setLineDash([]);
  g.globalAlpha = 1;
}

let drops = [];
/** Капли света бегут по проводам: чем больше мощность, тем их больше и тем они быстрее. */
function drawDrops(g, input, output, dt, onEdge) {
  for (const [m, c] of [["charge", input], ["use", output]])
    if (ui.fade[m] > 0.3 && S.mode === m && !calm && Math.random() < dt * (2.4 + power() * 5)) {
      drops.push({ c, m, s: 0 });
      onEdge(m, false);
    }
  drops = drops.filter((d) => {
    d.s += dt * (150 + power() * 190);
    if (d.s > d.c.length) {
      onEdge(d.m, true);
      return false;
    }
    for (let i = 0; i < 9 && d.s >= i * 5; i++) {
      const [x, y] = along(d.c, d.s - i * 5);
      halo(g, COLOR[d.m], x, y, 11 - i, ui.fade[d.m] * (1 - i / 9) * 0.9);
    }
    const [x, y] = along(d.c, d.s);
    g.globalAlpha = ui.fade[d.m];
    g.fillStyle = "#fff";
    g.beginPath();
    g.arc(x, y, 3, 0, TAU);
    g.fill();
    g.globalAlpha = 1;
    return true;
  });
}

/* ---------- Кружки «Сеть» и «Компьютер» ---------- */
function drawNode(g, x, y, m) {
  const on = ui.fade[m], r = 32, share = Math.min(1, Math.abs(S.w) / 1000);
  if (on > 0.02) halo(g, COLOR[m], x, y, 66, on * (0.34 + 0.1 * Math.sin(ui.clock * 3)));
  g.fillStyle = gradient(g, y - r, y + r, [[0, "#1d2a27"], [1, "#2b3936"]]);
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fill();
  g.lineWidth = 3.5;
  g.strokeStyle = "#33423f";
  g.stroke();
  if (on > 0.02) {
    g.globalAlpha = on;
    g.strokeStyle = COLOR[m];
    g.beginPath();
    g.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + TAU * share);
    g.stroke();
    g.globalAlpha = 1;
  }
  g.save();
  g.translate(x, y);
  g.strokeStyle = on > 0.5 ? INK : "#8fa09c";
  g.lineWidth = 2.1;
  g.lineCap = g.lineJoin = "round";
  g.beginPath();
  if (m === "charge") {
    g.moveTo(-5, -15); g.lineTo(-5, -7);
    g.moveTo(5, -15); g.lineTo(5, -7);
    g.moveTo(-10, -7); g.lineTo(10, -7); g.lineTo(10, 0);
    g.arc(0, 0, 10, 0, Math.PI);
    g.lineTo(-10, -7);
    g.moveTo(0, 10); g.lineTo(0, 16);
    g.stroke();
  } else {
    g.roundRect(-15, -13, 30, 20, 3);
    g.moveTo(-6, 14); g.lineTo(6, 14);
    g.moveTo(0, 7); g.lineTo(0, 14);
    g.stroke();
    if (on > 0.05) {
      g.globalAlpha = on;
      g.fillStyle = COLOR.use;
      for (let i = 0; i < 5; i++) {
        const h = Math.min(14, 3 + (5 + 9 * share) * Math.abs(Math.sin(ui.clock * (2.1 + i * 0.53) + i * 1.7)));
        g.fillRect(-10 + i * 4.4, 4 - h, 2.6, h);
      }
    }
  }
  g.restore();
}

/* ---------- Батарея ---------- */
let bubbles = [];
function drawTank(g, { x, y, w, h, num }, dt) {
  const t = ui.clock, low = lowness(), known = S.soc !== null;
  const ix = x + 7, iy = y + 7, iw = w - 14, ih = h - 14, cx = x + w / 2;
  const level = iy + ih * (1 - ui.shown / 100);
  const back = (X) => level + Math.sin(X * 0.034 - t * 1.1 + 2) * 4.5 - 5;
  const top = (X) => level + surface.at((X - ix) / iw) + Math.sin(X * 0.041 + t * 1.7) * 3.2 + Math.sin(X * 0.075 - t * 1.2) * 1.6;
  const body = (f) => {
    g.beginPath();
    g.moveTo(ix, iy + ih);
    for (let X = ix; X <= ix + iw + 3; X += 3) g.lineTo(X, f(X));
    g.lineTo(ix + iw + 3, iy + ih);
    g.closePath();
  };

  g.fillStyle = gradient(g, y, y + h, GLASS);
  g.beginPath();
  g.roundRect(x, y, w, h, 34);
  g.fill();
  g.save();
  g.beginPath();
  g.roundRect(ix, iy, iw, ih, 28);
  g.clip();

  if (known) {
    g.fillStyle = mix("#0bbf9f", "#c9613f", low);
    g.globalAlpha = 0.55;
    body(back);
    g.fill();
    g.globalAlpha = 1;
    g.fillStyle = gradient(g, level, iy + ih, liquid(low));
    body(top);
    g.fill();

    g.save();
    body(top);
    g.clip();
    for (let i = 0; i < 4; i++)
      halo(g, "#ffffff", ix + iw * (0.5 + 0.42 * Math.sin(t * (0.31 + i * 0.07) + i * 2)), level + ih * (0.1 + i * 0.16) + 14 * Math.sin(t * 0.7 + i), 70 + i * 16, 0.2, 35 + i * 8);
    if (ui.fade.charge > 0.03)
      for (let i = 0; i < 3; i++) {
        const q = (t * 0.42 + i / 3) % 1;
        halo(g, "#ffffff", cx, iy + ih - (iy + ih - level) * q, iw * 0.6, ui.fade.charge * 0.22 * Math.sin(q * Math.PI), 26);
      }
    const rate = { charge: 0.34, use: 0.05, idle: 0.015 }[S.mode];
    if (!calm && Math.random() < rate && bubbles.length < 60)
      bubbles.push({ x: ix + 10 + Math.random() * (iw - 20), y: iy + ih + 4, r: 1.5 + Math.random() * 4, v: 34 + Math.random() * 56, p: Math.random() * 6 });
    bubbles = bubbles.filter((b) => {
      b.y -= b.v * dt;
      const X = b.x + Math.sin(t * 3 + b.p) * 3;
      if (b.y < top(X)) {
        surface.poke((X - ix) / iw, (-0.28 * b.r) / 4);
        return false;
      }
      g.fillStyle = "#fff";
      g.globalAlpha = 0.42;
      g.beginPath();
      g.arc(X, b.y, b.r, 0, TAU);
      g.fill();
      g.globalAlpha = 0.8;
      g.beginPath();
      g.arc(X - b.r * 0.3, b.y - b.r * 0.35, b.r * 0.28, 0, TAU);
      g.fill();
      return true;
    });
    g.restore();
    g.globalAlpha = 1;

    g.strokeStyle = CREST;
    g.lineWidth = 2.2;
    g.beginPath();
    for (let X = ix; X <= ix + iw + 3; X += 3) X === ix ? g.moveTo(X, top(X)) : g.lineTo(X, top(X));
    g.stroke();

    const edge = iy + ih * (1 - LOW / 100);
    g.strokeStyle = g.fillStyle = low > 0.5 ? INK : DEEP[0];
    g.globalAlpha = low > 0.5 ? 0.9 : 0.5;
    g.lineWidth = 1.6;
    g.setLineDash([5, 5]);
    g.beginPath();
    g.moveTo(ix, edge);
    g.lineTo(ix + iw - 42, edge);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = low > 0.5 ? 1 : 0.75;
    g.font = font(13);
    g.textAlign = "right";
    g.fillText(`${LOW}%`, ix + iw - 9, edge + 4.5);
    g.globalAlpha = 1;

    const n = String(Math.round(ui.shown)), base = iy + ih * 0.5 + num * 0.34;
    const number = (color) => {
      g.fillStyle = color;
      g.textAlign = "left";
      g.font = font(num);
      const a = g.measureText(n).width;
      g.font = font(num * 0.42);
      const X = cx - (a + g.measureText("%").width + 1) / 2;
      g.fillText("%", X + a + 1, base);
      g.font = font(num);
      g.fillText(n, X, base);
    };
    number(INK);
    g.save();
    body(top);
    g.clip();
    number(DEEP[low > 0.5 ? 1 : 0]);
    g.restore();
  } else {
    // Ещё не знаем заряд: вместо выдуманной воды знак Bluetooth
    const beat = ui.link === "connecting" ? 0.55 + 0.45 * Math.sin(t * 5) : 0.8;
    halo(g, COLOR.charge, cx, y + h / 2, 84, 0.22 * beat);
    g.strokeStyle = COLOR.charge;
    g.globalAlpha = 0.45 + 0.55 * beat;
    g.lineWidth = 5;
    g.lineCap = g.lineJoin = "round";
    g.beginPath();
    for (const [i, [X, Y]] of [[-16, -16], [16, 16], [0, 34], [0, -34], [16, -16], [-16, 16]].entries()) i ? g.lineTo(cx + X, y + h / 2 + Y) : g.moveTo(cx + X, y + h / 2 + Y);
    g.stroke();
    g.globalAlpha = 1;
  }
  g.fillStyle = gradient(g, ix, ix + iw, [[0, "#00000040"], [0.16, "#00000000"], [0.84, "#00000000"], [1, "#0000004d"]], true);
  g.fillRect(ix, iy, iw, ih);
  g.restore();

  g.strokeStyle = gradient(g, iy + 10, iy + ih * 0.7, [[0, SHINE], [1, "#ffffff00"]]);
  g.lineCap = "round";
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(ix + 10, iy + ih * 0.66);
  g.lineTo(ix + 10, iy + 26);
  g.quadraticCurveTo(ix + 10, iy + 10, ix + 27, iy + 10);
  g.stroke();

  g.strokeStyle = known ? mix("#2fe9c8", "#ff8f66", low) : "#3b544f";
  g.beginPath();
  g.roundRect(x, y, w, h, 34);
  g.globalAlpha = 0.16;
  g.lineWidth = 9;
  g.stroke();
  g.globalAlpha = 1;
  g.lineWidth = 2.6;
  g.stroke();
  if (!calm && known && ui.link === "on") {
    const round = 2 * (w + h) - 60, charge = S.mode === "charge";
    g.setLineDash([54, round / 2 - 54]);
    g.lineDashOffset = (charge ? -210 : 70) * t;
    g.lineWidth = 3.2;
    g.strokeStyle = "#eafffb";
    g.globalAlpha = S.mode === "idle" ? 0.35 : 0.95;
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
  }
  if (!calm) surface.tick();
}

/* ---------- Главный рисунок ---------- */
export const SCENE_H = 356;
let scene = null;
export function drawScene(canvas, dt) {
  const W = fit(canvas, SCENE_H);
  if (!W) return;
  if (scene?.W !== W) {
    const cx = W / 2, w = Math.min(190, W * 0.45), arm = w * 0.25, nx = 56, ny = 266;
    scene = {
      W, cx, w, x: cx - w / 2, y: 78, h: 244, nx, ny, left: cx - arm, right: cx + arm,
      input: cable(`M${nx} ${ny - 34}V66Q${nx} 30 ${nx + 36} 30H${cx - arm - 20}Q${cx - arm} 30 ${cx - arm} 50V66`),
      output: cable(`M${cx + arm} 66V50Q${cx + arm} 30 ${cx + arm + 20} 30H${W - nx - 36}Q${W - nx} 30 ${W - nx} 66V${ny - 34}`),
    };
    drops = [];
  }
  const g = canvas.getContext("2d"), t = ui.clock, low = S.soc === null ? 0 : lowness();
  const { cx, x, y, w, h } = scene, mid = y + h / 2, live = ui.link === "on" ? 1 : 0.35;
  g.lineWidth = 1;
  g.strokeStyle = COLOR.charge;
  for (let i = 0; i < 3; i++) {
    g.globalAlpha = (0.12 - i * 0.03) * live;
    g.beginPath();
    g.arc(cx, mid, 130 + i * 13, 0, TAU);
    g.stroke();
  }
  g.globalAlpha = 1;
  drawCable(g, scene.input, "charge");
  drawCable(g, scene.output, "use");
  halo(g, COLOR.charge, cx, mid, w * 0.92, (0.26 + 0.08 * Math.sin(t * 1.8)) * (1 - low) * live, 154);
  halo(g, COLOR.use, cx, mid, w * 0.92, (0.3 + 0.16 * Math.sin(t * 4)) * low * live, 154);
  for (const [X, m] of [[scene.left, "charge"], [scene.right, "use"]]) {
    g.fillStyle = gradient(g, X - 17, X + 17, [[0, "#46605a"], [0.35, "#a9c9c1"], [1, "#3a504b"]], true);
    g.beginPath();
    g.roundRect(X - 17, y - 14, 34, 18, [6, 6, 0, 0]);
    g.fill();
    if (ui.fade[m] > 0.02) halo(g, COLOR[m], X, y - 12, 34, ui.fade[m] * (0.6 + 0.3 * Math.sin(t * 6)));
  }
  drawTank(g, { x, y, w, h, num: w * 0.36 }, dt);
  drawNode(g, scene.nx, scene.ny, "charge");
  drawNode(g, W - scene.nx, scene.ny, "use");
  drawDrops(g, scene.input, scene.output, dt, (m, end) => {
    if (m === "charge" && end) surface.poke((scene.left - x) / w, 1.7);
    if (m === "use" && !end) surface.poke((scene.right - x) / w, -1.5);
  });
}

/* ---------- Живая линия за две минуты ---------- */
const SLOTS = 124;
const trace = Array(SLOTS).fill(null); // одна ячейка на секунду, null: связи не было
let beat = 0;
export const LIVE = { w: ["Вт", 0, 10], a: ["А", 1, 1], v: ["В", 2, 0.03], t: ["°C", 0, 1] };
let finger = null;

export function pushTrace(point) {
  trace.push(point);
  trace.shift();
  beat = performance.now();
}
export function followFinger(canvas) {
  canvas.onpointerdown = canvas.onpointermove = (e) => (finger = { canvas, x: e.clientX - canvas.getBoundingClientRect().left });
  canvas.onpointerleave = canvas.onpointerup = canvas.onpointercancel = () => (finger = null);
}

export function drawLive(c, key) {
  const h = 136, w = fit(c, h);
  if (!w) return;
  const g = c.getContext("2d"), n = SLOTS - 1, b = h - 22, flow = key === "w" || key === "a", [unit, digits, least] = LIVE[key];
  const v = trace.map((q) => (q ? (flow ? Math.abs(q[key]) : q[key]) : null)), known = v.filter((q) => q !== null);
  if (!known.length) return;

  // Пока записано меньше двух минут, растягиваем то, что есть, на всю ширину
  const since = clamp(n - v.findIndex((q) => q !== null), 10, n - 2);
  c.span = calm || !c.span ? since : c.span + (since - c.span) * 0.08;
  g.font = font(12, 500);
  g.fillStyle = DIM;
  g.textAlign = "left";
  g.fillText(since > n - 5 ? "2 минуты назад" : `${Math.round(c.span / 5) * 5} секунд назад`, 20, h - 4);
  g.textAlign = "right";
  g.fillText("сейчас", w - 20, h - 4);

  let lo = flow ? 0 : Math.min(...known), hi = Math.max(...known);
  const pad = Math.max((hi - lo) * 0.18, least);
  hi += pad;
  if (!flow) lo -= pad * 1.6;
  const range = (c.range ??= [lo, hi]); // пределы подтягиваются плавно, линия не прыгает
  range[0] += (lo - range[0]) * 0.1;
  range[1] = Math.max(range[1] + (hi - range[1]) * 0.1, Math.max(...known) + pad * 0.3);
  [lo, hi] = range;

  const k = calm ? 1 : Math.min(1, (performance.now() - beat) / 1e3), step = (w - 24) / c.span;
  const X = (i) => w - 24 - (n - 1 + k - i) * step, Y = (q) => b - ((q - lo) / (hi - lo)) * (b - 14), color = (m) => (flow ? COLOR[m] : COLOR.charge);
  g.lineJoin = "round";
  for (let i = 0; i < n; ) {
    if (v[i] === null || v[i + 1] === null || X(i + 1) < -step) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < n && v[j + 1] !== null && (!flow || trace[j + 1].m === trace[j].m)) j++;
    g.beginPath();
    g.moveTo(X(i), Y(v[i]));
    for (let q = i + 1; q <= j; q++) {
      const m = (X(q - 1) + X(q)) / 2;
      g.bezierCurveTo(m, Y(v[q - 1]), m, Y(v[q]), X(q), Y(v[q]));
    }
    const tint = color(trace[j].m);
    g.strokeStyle = tint;
    g.lineWidth = 2.4;
    g.stroke();
    g.lineTo(X(j), b);
    g.lineTo(X(i), b);
    g.fillStyle = gradient(g, 8, b, [[0, `${tint}70`], [1, `${tint}00`]]);
    g.fill();
    i = j;
  }
  g.clearRect(w - 23, 0, 23, b + 1);
  if (v[n] !== null) {
    const y = Y((v[n - 1] ?? v[n]) + (v[n] - (v[n - 1] ?? v[n])) * k), x = w - 24, q = (ui.clock % 1.4) / 1.4;
    g.fillStyle = color(trace[n].m);
    g.globalAlpha = (1 - q) * 0.5;
    g.beginPath();
    g.arc(x, y, 5 + q * 12, 0, TAU);
    g.fill();
    g.globalAlpha = 1;
    g.beginPath();
    g.arc(x, y, 5, 0, TAU);
    g.fill();
    g.fillStyle = "#fff";
    g.beginPath();
    g.arc(x, y, 2.2, 0, TAU);
    g.fill();
  }
  const i = finger?.canvas === c ? clamp(Math.round(n - 1 + k - (w - 24 - finger.x) / step), 1, n) : -1;
  if (i > 0 && v[i] !== null) {
    g.strokeStyle = g.fillStyle = INK;
    g.globalAlpha = 0.6;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(X(i), 22);
    g.lineTo(X(i), b);
    g.stroke();
    g.globalAlpha = 1;
    g.beginPath();
    g.arc(X(i), Y(v[i]), 4, 0, TAU);
    g.fill();
    g.font = font(14);
    g.textAlign = "center";
    g.fillText(`${ru(v[i], digits)} ${unit}`, clamp(X(i), 52, w - 52), 14);
  }
}

/* ---------- Банки ---------- */
const PACK_H = 330;
const rise = [0, 0, 0, 0], speed = [0, 0, 0, 0];
let plate = 0; // высота цифр внутри банок
export function drawPack(canvas, dt) {
  const w = fit(canvas, PACK_H);
  if (!w) return;
  const g = canvas.getContext("2d"), t = ui.clock, low = lowness(), known = S.soc !== null, picked = ui.cell;
  const dx = 15, dy = -13, gap = 15, mx = 26, cw = (w - mx * 2 - dx - gap * 3) / 4, ch = 178, y0 = 104, R = 11;
  const running = ui.link === "on" && S.mode !== "idle", dir = S.mode === "charge" ? -1 : 1;

  g.save();
  g.translate(w / 2 + 10, y0 + ch + 6);
  g.scale(1, 0.13);
  const shade = g.createRadialGradient(0, 0, 0, 0, 0, w * 0.52);
  shade.addColorStop(0, "#000000d0");
  shade.addColorStop(0.62, "#00000080");
  shade.addColorStop(1, "#00000000");
  g.fillStyle = shade;
  g.fillRect(-w, -w, w * 2, w * 2);
  g.restore();

  // Цифры не ставим на кромку воды: там их перечёркивает волна. Уводим под воду, у дна поднимаем над ней
  const brim = 7 + (ch - 14) * (1 - ui.shown / 100), usual = ch * 0.56;
  const place = brim < usual - 22 || brim > usual + 29 ? usual : brim < ch - 55 ? brim + 22 : brim - 29;
  plate = calm || !plate ? place : plate + (place - plate) * Math.min(1, dt * 6);

  const left = (i) => mx + i * (cw + gap);
  const pole = (i, right) => [left(i) + cw * (right ? 0.77 : 0.23) + dx / 2, y0 + dy / 2 - rise[i] - 9];
  for (let i = 0; i < 4; i++) {
    const goal = picked === i ? 20 : 0;
    if (calm) rise[i] = goal;
    else {
      speed[i] += ((goal - rise[i]) * 190 - speed[i] * 17) * dt;
      rise[i] += speed[i] * dt;
    }
    const x = left(i), y = y0 - rise[i], level = y + 7 + (ch - 14) * (1 - ui.shown / 100), dim = picked >= 0 && picked !== i ? 0.45 : 1;
    const wave = (X) => level + Math.sin(X * 0.085 + t * 1.8 + i * 1.7) * 2.2 + Math.sin(X * 0.05 - t * 1.1 + i) * 1.5;
    const side = (a, b) => {
      g.beginPath();
      g.moveTo(x + cw - 3, a);
      g.lineTo(x + cw + dx - 2, a + dy);
      g.lineTo(x + cw + dx - 2, b + dy);
      g.lineTo(x + cw - 3, b);
      g.closePath();
    };
    g.save();
    g.fillStyle = "#0d1715";
    side(y + 5, y + ch - 5);
    g.fill();
    if (known) {
      g.globalAlpha = dim;
      g.fillStyle = gradient(g, level, y + ch, [[0, mix("#07b897", "#c9663f", low)], [1, mix("#038868", "#93401f", low)]]);
      side(level, y + ch - 5);
      g.fill();
      g.globalAlpha = 1;
    }
    g.strokeStyle = "#3b544f";
    g.lineWidth = 1;
    side(y + 5, y + ch - 5);
    g.stroke();

    g.beginPath();
    g.roundRect(x, y, cw, ch, R);
    g.fillStyle = gradient(g, y, y + ch, GLASS);
    g.fill();
    g.save();
    g.beginPath();
    g.roundRect(x + 4, y + 4, cw - 8, ch - 8, R - 3);
    g.clip();
    if (known) {
      g.globalAlpha = dim;
      g.beginPath();
      g.moveTo(x, y + ch);
      for (let X = x; X <= x + cw + 2; X += 3) g.lineTo(X, wave(X));
      g.lineTo(x + cw + 2, y + ch);
      g.closePath();
      g.fillStyle = gradient(g, level, y + ch, liquid(low));
      g.fill();
      g.save();
      g.clip();
      for (let k = 0; k < 2; k++) halo(g, "#ffffff", x + cw * (0.5 + 0.4 * Math.sin(t * (0.4 + k * 0.1) + i + k * 2)), level + 34 + k * 50 + 8 * Math.sin(t + i), 44, 0.24 * dim, 22);
      const count = calm ? 0 : S.mode === "charge" ? 6 : 2;
      for (let k = 0; k < count; k++) {
        const q = (t * (0.24 + 0.05 * k) + k * 0.37 + i * 0.21) % 1;
        g.globalAlpha = 0.55 * dim * Math.sin(q * Math.PI);
        g.fillStyle = "#fff";
        g.beginPath();
        g.arc(x + 12 + ((k * 37 + i * 19) % Math.max(1, cw - 24)) + Math.sin(t * 3 + k) * 2, y + ch - (y + ch - level) * q, 1.4 + (k % 3), 0, TAU);
        g.fill();
      }
      g.restore();
      g.globalAlpha = dim;
      g.strokeStyle = CREST;
      g.lineWidth = 1.8;
      g.beginPath();
      for (let X = x; X <= x + cw + 2; X += 3) X === x ? g.moveTo(X, wave(X)) : g.lineTo(X, wave(X));
      g.stroke();
      g.globalAlpha = 1;
    }
    g.fillStyle = gradient(g, x, x + cw, [[0, "#ffffff1f"], [0.14, "#ffffff00"], [0.8, "#00000000"], [1, "#0000004d"]], true);
    g.fillRect(x, y, cw, ch);
    g.restore();

    g.lineWidth = 1.8;
    g.strokeStyle = picked === i ? INK : known ? mix("#2fe9c8", "#ff8f66", low) : "#3b544f";
    g.globalAlpha = picked === i ? 1 : 0.35 + 0.5 * dim;
    g.beginPath();
    g.roundRect(x, y, cw, ch, R);
    g.stroke();
    g.globalAlpha = 1;
    g.strokeStyle = gradient(g, y + 14, y + ch * 0.62, [[0, SHINE], [1, "#ffffff00"]]);
    g.lineWidth = 3;
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(x + 10, y + 16 + R * 0.3);
    g.lineTo(x + 10, y + ch * 0.6);
    g.stroke();
    g.beginPath();
    g.moveTo(x + 6, y + 1);
    g.lineTo(x + cw - 3, y + 1);
    g.lineTo(x + cw + dx - 2, y + dy);
    g.lineTo(x + dx + 7, y + dy);
    g.closePath();
    g.fillStyle = gradient(g, x, x + cw + dx, [[0, "#dfe9e6"], [0.45, "#aebfbb"], [1, "#778a85"]], true);
    g.fill();
    g.fillStyle = "#5d706b";
    g.beginPath();
    g.ellipse(x + cw * 0.5 + dx / 2, y + dy / 2, 7, 2.6, 0, 0, TAU);
    g.fill();

    const label = (color) => {
      g.fillStyle = color;
      g.textAlign = "center";
      if (known) {
        g.font = font(Math.min(18, cw * 0.235));
        g.fillText(ru(S.cells[i], 3), x + cw / 2, y + plate);
      }
      g.font = font(12, 600);
      g.fillText(`№ ${i + 1}`, x + cw / 2, y + plate + 19);
    };
    if (!known || (picked >= 0 && picked !== i)) {
      g.globalAlpha = 0.75;
      label(INK);
      g.globalAlpha = 1;
    } else
      for (const [edge, color] of [[y, INK], [y + ch, DEEP[low > 0.5 ? 1 : 0]]]) {
        g.save();
        g.beginPath();
        g.moveTo(x, edge);
        for (let X = x; X <= x + cw + 2; X += 3) g.lineTo(X, wave(X));
        g.lineTo(x + cw + 2, edge);
        g.clip();
        label(color);
        g.restore();
      }
    g.restore();
  }

  for (let i = 0; i < 8; i++) {
    const [X, Y] = pole(i >> 1, i & 1);
    g.fillStyle = "#00000055";
    g.beginPath();
    g.ellipse(X + 3, Y + 10, 9, 3.4, 0, 0, TAU);
    g.fill();
    g.fillStyle = gradient(g, X - 8, X + 8, [[0, "#8fa39e"], [0.35, "#f2fbf8"], [1, "#6b7f7a"]], true);
    g.beginPath();
    g.moveTo(X - 8, Y);
    g.lineTo(X - 8, Y + 9);
    g.ellipse(X, Y + 9, 8, 3.2, 0, Math.PI, 0, true);
    g.lineTo(X + 8, Y);
    g.closePath();
    g.fill();
  }
  const first = pole(0, 0), last = pole(3, 1);
  const links = [
    [[first[0] - 24, -6], [first[0] - 2, 34], first, true],
    ...[0, 1, 2].map((i) => {
      const a = pole(i, 1), b = pole(i + 1, 0);
      return [a, [(a[0] + b[0]) / 2, Math.min(a[1], b[1]) - 11], b, false];
    }),
    [last, [last[0] + 2, 34], [last[0] + 24, -6], true],
  ];
  links.forEach(([a, c, b, wire], i) => {
    g.beginPath();
    g.moveTo(...a);
    g.quadraticCurveTo(...c, ...b);
    g.lineCap = "round";
    g.lineWidth = wire ? 9 : 11;
    g.strokeStyle = CABLE[1];
    g.stroke();
    g.lineWidth = wire ? 6 : 8;
    g.strokeStyle = wire ? CABLE[0] : gradient(g, Math.min(a[1], b[1]) - 12, Math.max(a[1], b[1]) + 5, [[0, "#f4fbf9"], [0.5, "#b5c6c1"], [1, "#7d918c"]]);
    g.stroke();
    if (!running) return;
    g.globalAlpha = 0.5;
    g.lineWidth = 2.4;
    g.strokeStyle = COLOR[S.mode];
    g.stroke();
    g.globalAlpha = 1;
    const count = wire ? 2 : 1;
    for (let k = 0; k < count; k++) {
      let q = (t * (wire ? 0.9 : 1.5) * (calm ? 0 : 1) + k / count - dir * i * 0.2 + 9) % 1;
      if (dir < 0) q = 1 - q;
      const u = 1 - q, X = u * u * a[0] + 2 * u * q * c[0] + q * q * b[0], Y = u * u * a[1] + 2 * u * q * c[1] + q * q * b[1];
      halo(g, COLOR[S.mode], X, Y, 15);
      g.fillStyle = "#fff";
      g.beginPath();
      g.arc(X, Y, 2.8, 0, TAU);
      g.fill();
    }
  });
  g.save();
  g.globalCompositeOperation = "destination-out";
  g.fillStyle = gradient(g, 0, 46, [[0, "#000"], [1, "#00000000"]]);
  g.fillRect(0, 0, w, 46);
  g.restore();
  g.font = font(22);
  g.fillStyle = DIM;
  g.textAlign = "center";
  g.fillText("−", first[0] + 18, 56);
  g.fillText("+", last[0] - 18, 56);
}

/** Уровни под лупой: отличие каждой банки от среднего. */
const zoom = [0, 0, 0, 0];
export function drawLens(canvas, dt) {
  const h = 158, w = fit(canvas, h);
  if (!w || S.soc === null) return;
  const g = canvas.getContext("2d"), t = ui.clock, { avg, off } = cellsReport(), top = Math.max(2.5, ...off.map(Math.abs));
  const mid = 80, cw = (w - 52 - 15 - 45) / 4, X = (i) => 26 + i * (cw + 15) + cw / 2 + 7, tint = lowness() > 0.5 ? COLOR.use : COLOR.charge;
  for (let i = 0; i < 4; i++) zoom[i] += ((off[i] / top) * 34 - zoom[i]) * (calm ? 1 : Math.min(1, dt * 5));
  const level = (x) => {
    const k = clamp((x - X(0)) / (cw + 15), 0, 3), i = Math.min(2, Math.floor(k)), u = k - i, e = u * u * (3 - 2 * u);
    return mid - (zoom[i] + (zoom[i + 1] - zoom[i]) * e) + Math.sin(x * 0.045 + t * 1.6) * 1.3 + Math.sin(x * 0.021 - t * 0.9) * 0.9;
  };
  const line = () => {
    g.beginPath();
    for (let x = 0; x <= w + 3; x += 4) x ? g.lineTo(x, level(x)) : g.moveTo(x, level(x));
  };
  line();
  g.lineTo(w + 4, h);
  g.lineTo(0, h);
  g.closePath();
  g.fillStyle = gradient(g, mid - 30, h, [[0, `${tint}e8`], [0.6, `${tint}48`], [1, `${tint}00`]]);
  g.fill();
  line();
  g.strokeStyle = CREST;
  g.lineWidth = 2.4;
  g.stroke();
  g.strokeStyle = INK;
  g.globalAlpha = 0.5;
  g.lineWidth = 1.4;
  g.setLineDash([4, 6]);
  g.beginPath();
  g.moveTo(20, mid);
  g.lineTo(w - 20, mid);
  g.stroke();
  g.setLineDash([]);
  g.textAlign = "center";
  for (let i = 0; i < 4; i++) {
    const r = Math.round(off[i]);
    g.globalAlpha = ui.cell < 0 || ui.cell === i ? 1 : 0.45;
    g.fillStyle = INK;
    g.font = font(18);
    g.fillText(r > 0 ? `+${r}` : r < 0 ? `−${-r}` : "0", X(i), Math.min(level(X(i)), mid) - 14);
    g.font = font(12, 600);
    g.fillText(`№ ${i + 1}`, X(i), h - 26);
  }
  g.globalAlpha = 1;
  g.fillStyle = DIM;
  g.font = font(12, 500);
  g.fillText(`пунктир это среднее, ${ru(avg, 3)} В`, w / 2, h - 4);
}

/* ---------- График одного дня ---------- */
const text = (x, y, value, rest = "") => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" ${rest}>${value}</text>`;
let uid = 0;

/** say(строка) получает подпись, пока палец ведут по графику, и пустую строку, когда отпустили. Без say рисуется маленький график без подписей. */
export function drawDay(svg, day, hoursLeft, say) {
  const w = svg.clientWidth;
  if (!w) return;
  const h = say ? 252 : 132, L = 20, R = w - 20, top = say ? 30 : 14, b = h - 26, id = `d${++uid}`;
  const x = (t) => L + clamp((t - day.t0) / (day.t1 - day.t0), 0, 1) * (R - L), y = (q) => b - ((b - top) * q) / 100;
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.style.height = `${h}px`;

  const shade = Object.entries(COLOR).map(([m, c]) => `<linearGradient id="${id}${m}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${top}" y2="${b}"><stop stop-color="${c}" stop-opacity=".72"/><stop offset="1" stop-color="${c}" stop-opacity=".1"/></linearGradient>`).join("");
  const body = day.segs.map((s) => {
    // Участок рисуем кусками: сплошной линией то, что видели сами, пунктиром то, что посчитали
    const runs = [];
    s.pts.forEach((p, i) => {
      if (!i) return;
      const last = runs.at(-1);
      if (last && last.guess === !!p.guess) last.pts.push(p);
      else runs.push({ guess: !!p.guess, pts: [s.pts[i - 1], p] });
    });
    return runs.map(({ guess, pts }) => {
      const line = pts.map((p) => `${x(p.t).toFixed(1)} ${y(p.y).toFixed(1)}`).join("L");
      return `<path d="M${line}V${b}H${x(pts[0].t).toFixed(1)}Z" fill="url(#${id}${s.m})"${guess ? ' opacity=".45"' : ""}/><path d="M${line}" fill="none" stroke="${COLOR[s.m]}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"${guess ? ' stroke-dasharray="1 7"' : ""}/>`;
    }).join("");
  }).join("");

  const last = day.segs.at(-1), live = last?.live && ui.link === "on";
  let ahead = "";
  if (live && S.mode === "use" && hoursLeft > 0) {
    const t1 = Math.min(day.t1, last.t1 + hoursLeft * HOUR), end = S.fine - ((S.fine - LOW) * (t1 - last.t1)) / (hoursLeft * HOUR);
    ahead = `<path d="M${x(last.t1)} ${y(S.fine)}L${x(t1)} ${y(end)}" stroke="${COLOR.use}" stroke-width="2.5" stroke-dasharray="2 7" stroke-linecap="round"/>`;
  }
  const names = !say ? "" : day.segs.filter((s) => s.m !== "idle" && x(s.t1) - x(s.t0) > 80)
    .map((s) => text((x(s.t0) + x(s.t1)) / 2, b - 7, s.m === "use" ? "компьютер" : "зарядка", 'text-anchor="middle" style="fill:var(--ink);font-weight:600"')).join("");
  const turns = [];
  day.segs.forEach((s, i) => {
    if (!say || !i || (turns.length && x(s.t0) - x(turns.at(-1).t) < 96) || (live && x(last.t1) - x(s.t0) < 60)) return;
    turns.push({ t: s.t0, soc: s.a, fine: s.pts[0].y, above: day.segs[i - 1].m === "charge" || s.a > 60 });
  });
  const dots = turns.map((q) => `<circle cx="${x(q.t)}" cy="${y(q.fine)}" r="4.500" fill="var(--ink)"/>${text(clamp(x(q.t), 62, w - 62), y(q.fine) + (q.above ? -12 : 19), `${q.soc}% в ${hm(q.t)}`, 'text-anchor="middle" class="tp"')}`).join("");
  let now = "";
  if (live) {
    const X = x(last.t1), end = X > w - 112;
    now = `<circle class="ping" cx="${X}" cy="${y(S.fine)}" r="6" fill="${COLOR[S.mode]}"/><circle cx="${X}" cy="${y(S.fine)}" r="5" fill="var(--ink)"/>${!say ? "" : text(end ? w - 20 : X + 10, y(S.fine) - 13, `сейчас ${S.soc}%`, `text-anchor="${end ? "end" : "start"}" class="tp"`)}`;
  }
  const hours = [0, 6, 12, 18, 24].map((q) => text(L + (q / 24) * (R - L), h - 6, `${q}:00`, `text-anchor="${q === 0 ? "start" : q === 24 ? "end" : "middle"}"`)).join("");
  svg.innerHTML = `<defs>${shade}</defs><path d="M${L} ${b}H${R}" stroke="var(--line)"/><g class="${say || !svg.childElementCount ? "wp" : ""}">${body}</g>${ahead}<path d="M${L} ${y(LOW)}H${R}" stroke="${COLOR.use}" stroke-dasharray="3 6" opacity=".8"/>${names}${dots}${now}${hours}<g class="cur" opacity="0"><path d="M0 ${top - 6}V${b}" stroke="var(--ink)" stroke-opacity=".6"/><circle r="6" fill="var(--ink)"/></g>`;

  if (!say) return;
  const cursor = $(".cur", svg);
  svg.onpointerdown = svg.onpointermove = (e) => {
    if (!day.pts.length) return;
    const t = day.t0 + ((e.clientX - svg.getBoundingClientRect().left - L) / (R - L)) * (day.t1 - day.t0);
    const { t: at, y: soc, w: watts, m, guess } = nearest(day, t);
    cursor.setAttribute("opacity", 1);
    cursor.setAttribute("transform", `translate(${x(at)})`);
    $("circle", cursor).setAttribute("cy", y(soc));
    const about = guess ? "примерно " : "";
    say(`В ${hm(at)} было ${about}${ru(soc)}%, ${m === "use" ? `компьютер брал ${about}${ru(Math.abs(watts))} Вт` : m === "charge" ? `сеть давала ${about}${ru(Math.abs(watts))} Вт` : "батарея отдыхала"}`);
  };
  svg.onpointerleave = svg.onpointercancel = () => {
    cursor.setAttribute("opacity", 0);
    say("");
  };
}

/** Точка дня под пальцем. Внутри посчитанного куска значение берём по прямой между его концами. */
function nearest(day, t) {
  const pts = day.pts, i = pts.findIndex((p) => p.t >= t);
  if (i < 0) return pts.at(-1);
  const b = pts[i], a = pts[i - 1];
  if (!b.guess || !a || b.t - a.t < MIN) return a && t - a.t < b.t - t && !b.guess ? a : b;
  return { ...b, t, y: a.y + ((b.y - a.y) * (t - a.t)) / (b.t - a.t) };
}
