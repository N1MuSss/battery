// Мелкие помощники: поиск на странице, числа и время по-русски.
export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const calm = globalThis.matchMedia?.("(prefers-reduced-motion:reduce)").matches ?? false;

export const MIN = 60e3;
export const HOUR = 3600e3;

export function ru(n, digits = 0) {
  const rounded = Number(n.toFixed(digits)) || 0; // убирает «-0»
  return rounded
    .toLocaleString("ru-RU", { minimumFractionDigits: digits, maximumFractionDigits: digits })
    .replace("-", "−");
}

export const hm = (t) => new Date(t).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });

export const dayMonth = (t) => new Date(t).toLocaleDateString("ru-RU", { day: "numeric", month: "long" });

export const startOfDay = (t, shift = 0) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + shift).getTime();
};

/** Часы словами, меньше минуты не бывает. Больше трёх часов округляем до пяти минут: точнее прогноз всё равно не бывает. */
export function duration(hours) {
  let m = Math.max(1, Math.round(hours * 60));
  if (m > 180) m = Math.round(m / 5) * 5;
  return m >= 60 ? `${Math.floor(m / 60)} ч ${String(m % 60).padStart(2, "0")} мин` : `${m} мин`;
}

export function put(el, text) {
  const e = typeof el === "string" ? $(el) : el;
  if (e && e.textContent !== text) e.textContent = text;
}

/** Цифры, которые прокручиваются, как на счётчике. */
export function odometer(el, text) {
  if (el.dataset.v === text) return;
  const shape = text.replace(/\d/g, "0");
  const fresh = el.dataset.s !== shape;
  if (fresh) {
    el.dataset.s = shape;
    el.setAttribute("role", "img");
    const reel = `<i class="d"><span>${[..."0123456789"].map((n) => `<b>${n}</b>`).join("")}</span></i>`;
    el.innerHTML = `<span class="odo" aria-hidden="true">${[...text].map((c) => (/\d/.test(c) ? reel : `<i>${c}</i>`)).join("")}</span>`;
  }
  el.dataset.v = text;
  el.setAttribute("aria-label", text);
  const digits = [...text].filter((c) => /\d/.test(c));
  $$(".d span", el).forEach((reel, i) => {
    if (fresh) reel.style.transition = "none";
    reel.style.transform = `translateY(${-1.2 * digits[i]}em)`;
    if (fresh) {
      reel.getBoundingClientRect();
      reel.style.transition = "";
    }
  });
}
