"use strict";
/* Artem Polish: приложение на общей базе. Формат записей описан в ios/server/schema.sql. */

const URL_BASE = "https://kxvmvajgtoxgklbrsiqd.supabase.co";
const PUBLIC_KEY = "sb_publishable_3UNmphItj-3MBuuFijMHfA_ynM00bs3"; // открытый ключ: без входа данных не даёт

/* ---------- Данные: копия на телефоне, правки ждут отправки в pending ---------- */
const read = (key, blank) => { try { return JSON.parse(localStorage.getItem(key)) ?? blank; } catch { return blank; } };
let store = read("store", { records: {}, pending: [], cursor: 0 });
let session = read("session", null);
let state = "offline", message = "";

function persist(next) {
  try { localStorage.setItem("store", JSON.stringify(next)); } catch { toast("Не сохранилось: на телефоне нет места."); return false; }
  store = next;
  return true;
}
/** Правки человека: {ключ: запись или null, если удалить}. */
function change(edits) {
  const records = { ...store.records };
  for (const [key, body] of Object.entries(edits)) { if (body) records[key] = body; else delete records[key]; }
  const ok = persist({ ...store, records, pending: [...new Set([...store.pending, ...Object.keys(edits)])] });
  if (ok) { render(); sync(); }
  return ok;
}
const list = kind => Object.entries(store.records).filter(([k]) => k.startsWith(kind + "/")).map(([k, v]) => ({ ...v, id: k.slice(kind.length + 1) }));
const get = (kind, id) => { const v = store.records[`${kind}/${id}`]; return v ? { ...v, id } : null; };
const bare = ({ id, ...rest }) => rest;

/* ---------- Обмен ---------- */
class LoginExpired extends Error {}
let running = false, again = false;

async function send(path, body, token) {
  const headers = { apikey: PUBLIC_KEY };
  if (token) headers.Authorization = "Bearer " + token;
  if (body) headers["Content-Type"] = "application/json";
  const reply = await fetch(`${URL_BASE}/${path}`, { method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(20000) });
  if (reply.ok) { const text = await reply.text(); return text ? JSON.parse(text) : null; }
  if (reply.status === 401 || (!token && reply.status === 400)) throw new LoginExpired();
  throw Object.assign(new Error("server"), { code: reply.status });
}
async function authorize(grant, body) {
  const r = await send("auth/v1/token?grant_type=" + grant, body);
  session = { access: r.access_token, refresh: r.refresh_token, expires: Date.now() + (r.expires_in - 60) * 1000 };
  localStorage.setItem("session", JSON.stringify(session));
}
async function request(path, body) {
  if (session.expires < Date.now()) await authorize("refresh_token", { refresh_token: session.refresh });
  return send(path, body, session.access);
}
async function push() {
  for (let i = 0; i < 50 && store.pending.length; i++) {
    const keys = store.pending.slice(0, 200), sent = keys.map(k => JSON.stringify(store.records[k]));
    const items = keys.map((k, n) => { const cut = k.indexOf("/"); return { kind: k.slice(0, cut), id: k.slice(cut + 1), deleted: !sent[n], body: store.records[k] ?? {} }; });
    await request("rest/v1/rpc/push_records", { items, replace: true });
    // Что успели поправить во время отправки, остаётся в очереди.
    const done = new Set(keys.filter((k, n) => JSON.stringify(store.records[k]) === sent[n]));
    persist({ ...store, pending: store.pending.filter(k => !done.has(k)) });
  }
}
async function pull() {
  let changed = false;
  for (;;) {
    const rows = await request(`rest/v1/records?select=rev,kind,id,body,deleted&rev=gt.${store.cursor}&order=rev&limit=500`);
    if (!rows.length) return changed;
    const records = { ...store.records }, waiting = new Set(store.pending);
    let cursor = store.cursor;
    for (const r of rows) {
      const key = `${r.kind}/${r.id}`;
      cursor = Math.max(cursor, r.rev);
      if (waiting.has(key)) continue; // своя неотправленная правка важнее
      if (r.deleted) delete records[key]; else records[key] = r.body;
    }
    if (!persist({ ...store, records, cursor })) return changed;
    changed = true;
    if (rows.length < 500) return changed;
  }
}
async function sync() {
  if (!session) return;
  if (running) { again = true; return; }
  running = true;
  let changed = false;
  do {
    again = false;
    try { await push(); changed = await pull() || changed; state = "online"; }
    catch (e) {
      if (e instanceof LoginExpired) { session = null; localStorage.removeItem("session"); running = false; render(); return; }
      state = e.code ? "error" : "offline"; message = e.code || "";
    }
  } while (again && state === "online");
  running = false;
  if (changed) render(); else showStatus();
}
function statusText() {
  const n = store.pending.length;
  if (state === "error") return "Ошибка сервера " + message;
  if (state === "offline") return n ? `Нет связи, ждут отправки: ${n}` : "Нет связи";
  return n ? `Отправляю: ${n}` : "Всё сохранено";
}
const showStatus = () => { const e = document.getElementById("status"); if (e) e.textContent = statusText(); };

/* ---------- Формат ---------- */
const NB = "\u00a0";
const number = g => { const v = Math.abs(g), c = v % 100; return (g < 0 ? "−" : "") + String(Math.floor(v / 100)).replace(/\B(?=(\d{3})+$)/g, NB) + (c ? "," + String(c).padStart(2, "0") : ""); };
const money = g => number(g) + NB + "zł";
const plain = g => g == null ? "" : number(g).replaceAll(NB, "");
const parse = t => { const s = t.replace(/\s/g, "").replace(",", "."); return /^\d{1,7}(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : null; };
const p2 = n => String(n).padStart(2, "0");
const dayKey = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const today = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
const stamp = d => d.toISOString().slice(0, 19) + "Z";
const clock = d => `${d.getHours()}:${p2(d.getMinutes())}`;
const MONTHS = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
const OF = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const WEEK = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"], WD = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const daysTo = d => Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - today()) / 864e5);
const cap = s => s[0].toUpperCase() + s.slice(1);
const fullDay = d => `${WEEK[d.getDay()]} ${d.getDate()} ${OF[d.getMonth()]}`;
const relDay = d => { const n = daysTo(d); return n === 0 ? "Сегодня, " + fullDay(d) : n === 1 ? "Завтра, " + fullDay(d) : cap(fullDay(d)); };
const brief = d => { const n = daysTo(d); return n === 0 ? "сегодня " + clock(d) : n === 1 ? "завтра " + clock(d) : n > 1 && n < 7 ? `${WD[d.getDay()]} ${clock(d)}` : `${p2(d.getDate())}.${p2(d.getMonth() + 1)}`; };
const monthName = d => MONTHS[d.getMonth()] + (d.getFullYear() === new Date().getFullYear() ? "" : " " + d.getFullYear());
const STATUS = { waiting: "Ждёт ответа", booked: "Записан", done: "Готово", cancelled: "Отменено" };
const SHIFT = { work: "Смена 7:30–16:00", late: "Смена до закрытия", off: "Выходной" };
const join = (parts, by = ", ") => parts.filter(Boolean).join(by);

/* ---------- Выборки ---------- */
const jobs = () => list("jobs").map(j => ({ ...j, status: j.status || "booked", at: new Date(j.date) })).sort((a, b) => a.at - b.at);
const upcoming = () => jobs().filter(j => j.status === "booked" && j.at >= today());
const jobsOn = d => jobs().filter(j => j.status !== "cancelled" && dayKey(j.at) === dayKey(d));
const clientOf = j => get("clients", j.clientID) || { id: j.clientID, name: "Клиент" };
const title = c => join([c.name, c.car]);
const entries = d => list("entries").map(e => ({ ...e, at: new Date(e.date) })).filter(e => !d || (e.at.getFullYear() === d.getFullYear() && e.at.getMonth() === d.getMonth())).sort((a, b) => b.at - a.at);
const total = (kind, d) => entries(d).filter(e => e.kind === kind).reduce((s, e) => s + e.sum, 0);
const quarter = d => [0, 1, 2].map(n => new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3 + n, 1));
const quarterIncome = d => quarter(d).reduce((s, m) => s + total("income", m), 0);
const limitOf = d => get("limits", String(d.getFullYear()))?.value;
const entryOfJob = id => list("entries").find(e => e.jobID?.toLowerCase() === id);
function mainJob(client) {
  const own = jobs().filter(j => j.clientID.toLowerCase() === client.id && j.status !== "cancelled");
  return own.find(j => j.status !== "done" && j.at >= today()) || own.at(-1);
}

/* ---------- Разметка ---------- */
const ICONS = {
  today: "M4 11l8-7 8 7v9h-5v-6H9v6H4z", calendar: "M6.500 5h11a3 3 0 0 1 3 3v9.500a3 3 0 0 1-3 3h-11a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3zM3.500 10h17M8 3v4M16 3v4",
  clients: "M9 11.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM2.500 20c.8-3.500 3.400-5.500 6.500-5.500s5.700 2 6.500 5.500M16 4.800a3.500 3.500 0 0 1 0 6.400M18 14.800c1.800.7 3 2.500 3.500 5.200",
  money: "M4 20V11M10 20V5M16 20v-7M21 20H3", lak: "M12 3.500s6 6.700 6 11a6 6 0 0 1-12 0c0-4.300 6-11 6-11z",
  plus: "M12 5v14M5 12h14", left: "M15 5l-7 7 7 7", right: "M9 5l7 7-7 7", x: "M6 6l12 12M18 6L6 18", check: "M5 12.500l4.500 4.500L19 7.500",
  phone: "M6 3.500h3.500l1.500 4.500-2.200 1.600a12 12 0 0 0 5.600 5.600L16 13l4.500 1.500V18a2.500 2.500 0 0 1-2.700 2.500A15.500 15.500 0 0 1 3.500 6.200 2.500 2.500 0 0 1 6 3.500z",
  map: "M12 21s7-6.200 7-11.500a7 7 0 0 0-14 0C5 14.800 12 21 12 21zM12 12a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z", edit: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4", share: "M12 15V4M8 7.500L12 4l4 3.500M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5",
};
function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); path.setAttribute("d", ICONS[name]); svg.append(path);
  return svg;
}
/** Создаёт элемент. Данные всегда попадают на страницу текстом, а не разметкой. */
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "value") el.value = v;
    else if (k === "css") for (const [n, x] of Object.entries(v)) el.style.setProperty(n, x);
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat(3).filter(c => c != null && c !== false && c !== ""));
  return el;
}
const button = (cls, onclick, ...children) => h("button", { type: "button", class: cls, onclick }, ...children);
const pressed = (el, on) => { el.setAttribute("aria-pressed", String(!!on)); return el; };
const labeled = (el, text) => { el.setAttribute("aria-label", text); return el; };
const round = (name, label, onclick, main) => labeled(button("round" + (main ? " main" : ""), onclick, icon(name)), label);
let toastTimer;
function toast(text) { const t = document.getElementById("toast"); t.textContent = text; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, 3200); }
const go = hash => { location.hash = hash; };

/** Адрес для Google Карт: без пометок про паркинг, двор и улицу, они сбивают поиск. */
const mapQuery = address => encodeURIComponent(address.replace(/\([^)]*\)/g, "").split(",").map(s => s.trim()).filter(s => s && !/паркинг|гараж|на улице|во дворе|уточнить/i.test(s)).join(", ") || address);
const outside = (cls, href, ...children) => h("a", { class: cls, href, target: "_blank", rel: "noopener" }, ...children);
const mapLink = address => address && outside("link", "https://www.google.com/maps/search/?api=1&query=" + mapQuery(address), address);
/** Страница клиента: кнопка называется как его сеть. */
const pageName = url => [["facebook.com", "Facebook"], ["threads.", "Threads"], ["instagram.com", "Instagram"], ["t.me/", "Telegram"]].find(([part]) => url.includes(part))?.[1] || "Страница";
function contacts(address, { phone, chat }) {
  const digits = (phone || "").replace(/[^\d+]/g, "");
  const items = [
    /^https:\/\//.test(chat || "") && outside("wide", chat, icon("clients"), pageName(chat)),
    digits && h("a", { class: "wide", href: "tel:" + digits }, icon("phone"), "Позвонить"),
    address && outside("wide", "https://www.google.com/maps/dir/?api=1&destination=" + mapQuery(address), icon("map"), "Маршрут"),
  ].filter(Boolean);
  return items.length ? h("div", { class: "links" }, items) : null;
}
const jobRow = j => { const c = clientOf(j); return button("row", () => go("job/" + j.id),
  h("div", { class: "day" }, h("div", { class: "d" }, j.at.getDate()), h("span", { class: "muted small" }, WD[j.at.getDay()])),
  h("div", { class: "grow" }, h("b", null, title(c)), h("span", null, j.service)), h("div", { class: "end c-" + j.status }, clock(j.at))); };

/* ---------- Экраны ---------- */
let month = today(), selected = today(), filter = "all", query = "";
month.setDate(1);

function viewToday() {
  const next = upcoming(), job = next[0], limit = limitOf(new Date());
  const now = new Date();
  return [
    h("section", { class: "hero" },
      h("div", { class: "head" }, button("brand", accountSheet, h("b", null, "Artem Polish"), h("span", { id: "status" }, statusText())), round("plus", "Добавить операцию", () => entrySheet())),
      job ? [button("next", () => go("job/" + job.id), h("div", null, relDay(job.at)), h("div", { class: "clock" }, clock(job.at)), h("div", { class: "d" }, title(clientOf(job))),
          h("div", null, join([job.service, job.price != null ? money(job.price) : "цена не названа"])), h("div", null, job.address)), contacts(job.address, clientOf(job))]
        : [h("h1", { css: { margin: "26px 0 18px" } }, "Записей нет"), button("wide", () => jobSheet(newJob(today())), icon("plus"), "Записать клиента")]),
    h("section", { class: "pad stack" },
      h("a", { class: "two", href: "#money" }, h("div", null, h("span", { class: "muted small" }, "Прибыль за месяц"), h("b", null, money(total("income", now) - total("expense", now)))),
        limit > 0 && h("div", null, h("span", { class: "muted small" }, "Лимит квартала"), h("b", null, Math.floor(quarterIncome(now) * 100 / limit) + "%"))),
      next.length > 1 && h("div", null, h("h2", null, "Дальше"), next.slice(1, 7).map(jobRow))),
  ];
}

function viewCalendar() {
  const first = new Date(month), count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate(), all = jobs().filter(j => j.status !== "cancelled");
  const move = n => { month = new Date(month.getFullYear(), month.getMonth() + n, 1); selected = month.getMonth() === today().getMonth() && month.getFullYear() === today().getFullYear() ? today() : new Date(month); render(); };
  const cells = Array.from({ length: (first.getDay() + 6) % 7 }, () => h("span"));
  for (let n = 1; n <= count; n++) {
    const day = new Date(month.getFullYear(), month.getMonth(), n), key = dayKey(day), job = all.find(j => dayKey(j.at) === key), shift = get("shifts", key)?.value;
    const cell = button(["cell", job?.status, !job && day < today() && "past", key === dayKey(today()) && "today"].filter(Boolean).join(" "), () => { selected = day; render(); },
      h("b", null, n), shift && shift !== "off" && h("u", { class: shift }), job && h("small", null, job.status === "done" ? "готово" : clock(job.at)));
    cells.push(labeled(pressed(cell, key === dayKey(selected)), join([fullDay(day), job && `${STATUS[job.status]}, ${title(clientOf(job))}, ${clock(job.at)}`, SHIFT[shift]])));
  }
  const key = dayKey(selected), shift = get("shifts", key)?.value || "", day = jobsOn(selected);
  const select = h("select", { class: "f", onchange: e => change({ ["shifts/" + key]: e.target.value ? { value: e.target.value } : null }) },
    [["", "Смена не отмечена"], ...Object.entries(SHIFT)].map(([v, t]) => h("option", { value: v }, t)));
  select.value = shift;
  return h("section", { class: "pad stack" },
    h("div", { class: "head" }, h("h1", null, monthName(month)), h("div", { class: "pair" }, round("left", "Предыдущий месяц", () => move(-1)), round("right", "Следующий месяц", () => move(1)))),
    h("div", { class: "grid" }, ["пн", "вт", "ср", "чт", "пт", "сб", "вс"].map(d => h("i", { "aria-hidden": "true" }, d)), cells),
    h("div", { class: "legend", "aria-hidden": "true" }, h("span", { class: "k1" }, "записан"), h("span", { class: "k2" }, "готово"), h("span", { class: "k3" }, "ждём ответа"), h("span", { class: "k4" }, "смена")),
    h("div", { class: "card" }, h("b", null, relDay(selected)),
      day.map(j => [button("row", () => go("job/" + j.id), h("div", { class: "grow" }, h("b", null, title(clientOf(j))), h("span", null, join([clock(j.at), j.service, j.price != null && money(j.price)])), h("span", null, j.address)), icon("right")), contacts(j.address, clientOf(j))]),
      !day.length && button("wide main", () => jobSheet(newJob(selected)), icon("plus"), "Записать клиента"),
      labeled(select, "Смена в ресторане")));
}

const FILTERS = { all: "Все", booked: "Записаны", waiting: "Ждут", done: "Готово" };
function clientRows() {
  const words = query.trim().toLowerCase();
  const rows = list("clients").filter(c => !words || [c.name, c.car, c.phone, c.address, c.note].join(" ").toLowerCase().includes(words) || (words.replace(/\D/g, "").length > 4 && (c.phone || "").replace(/\D/g, "").includes(words.replace(/\D/g, ""))))
    .map(c => ({ c, j: mainJob(c) })).filter(r => filter === "all" || r.j?.status === filter);
  const rank = r => ({ booked: 0, waiting: 1, done: 2 })[r.j?.status] ?? 3;
  rows.sort((a, b) => rank(a) - rank(b) || (a.j && b.j ? (rank(a) === 2 ? b.j.at - a.j.at : a.j.at - b.j.at) : (a.c.name || "").localeCompare(b.c.name || "", "ru")));
  if (!rows.length) return [h("p", { class: "muted pad" }, store.cursor ? "Никого не нашлось." : "Загружаю клиентов…")];
  return rows.map(({ c, j }) => button("row", () => go("client/" + c.id), h("div", { class: "ava", "aria-hidden": "true" }, (c.name || "?")[0].toUpperCase()),
    h("div", { class: "grow" }, h("b", null, c.name), h("span", null, join([c.car, j?.service]))),
    j && h("div", { class: "end c-" + j.status }, j.status === "booked" ? brief(j.at) : STATUS[j.status].toLowerCase())));
}
function viewClients() {
  const box = h("div", null, clientRows()), again = () => box.replaceChildren(...clientRows());
  const chips = Object.entries(FILTERS).map(([k, t]) => pressed(button("chip", e => { filter = k; chips.forEach(c => pressed(c, c === e.currentTarget)); again(); }, t), filter === k));
  return h("section", { class: "pad stack" },
    h("div", { class: "head" }, h("h1", null, "Клиенты"), round("plus", "Записать клиента", () => jobSheet(newJob(today())), true)),
    h("input", { class: "find", type: "search", id: "find", placeholder: "Имя, авто, телефон", "aria-label": "Поиск", autocomplete: "off", value: query, oninput: e => { query = e.target.value; again(); } }),
    h("div", { class: "chips" }, chips), box);
}

function viewClient(id) {
  const c = get("clients", id);
  if (!c) return gone();
  const own = jobs().filter(j => j.clientID.toLowerCase() === id).reverse();
  return h("section", { class: "pad stack" }, back("clients", "Клиенты", () => clientSheet(c)),
    h("h1", null, c.name), c.car && h("p", { class: "d" }, c.car), contacts(c.address, c),
    button("wide main", () => jobSheet(newJob(today(), c)), icon("plus"), "Записать"),
    facts([["Телефон", c.phone], ["Адрес", mapLink(c.address)], ["Заметки", c.note]]),
    own.length > 0 && h("div", null, h("h2", null, "Записи"), own.map(j => button("row", () => go("job/" + j.id), h("div", { class: "grow" }, h("b", null, `${p2(j.at.getDate())}.${p2(j.at.getMonth() + 1)}.${j.at.getFullYear()}`), h("span", null, j.service)), h("div", { class: "end c-" + j.status }, STATUS[j.status])))));
}

function viewJob(id) {
  const j = jobs().find(x => x.id === id);
  if (!j) return gone();
  const c = clientOf(j), paid = entryOfJob(id);
  const finish = () => entrySheet(paid || { kind: "income", sum: j.price || 0, service: j.service || "", client: title(c), jobID: id });
  return h("section", { class: "pad stack" }, back("today", "Сегодня", () => jobSheet({ job: j, client: c })),
    h("div", null, h("a", { href: "#client/" + c.id }, h("h1", null, c.name)), c.car && h("p", { class: "d" }, c.car),
      h("p", { class: "c-booked", css: { "font-weight": "600", "margin-top": "6px" } }, `${relDay(j.at)}, ${clock(j.at)}`), j.status !== "booked" && h("p", { class: "c-" + j.status }, STATUS[j.status])),
    contacts(j.address, c),
    facts([["Услуга", j.service], ["Цена", j.price != null ? money(j.price) : "не названа"], ["Телефон", c.phone], ["Адрес", mapLink(j.address)], ["Место", j.place], ["Заметка", j.note]]),
    j.status !== "cancelled" && (paid ? button("wide", finish, icon("check"), "Получено " + money(paid.sum)) : button("wide main", finish, icon("check"), j.status === "done" ? "Записать доход" : "Работа сделана")));
}
const gone = () => h("section", { class: "pad stack" }, back("today", "Сегодня"), h("p", { class: "muted" }, "Этой записи больше нет."));
const back = (to, text, edit) => h("div", { class: "head" }, button("link", () => history.length > 1 && cameFrom ? history.back() : go(to), icon("left"), cameFrom ? "Назад" : text), edit && round("edit", "Изменить", edit));
const facts = rows => h("dl", null, rows.filter(r => r[1]).map(([k, v]) => [h("dt", null, k), h("dd", null, v)]));

function viewMoney() {
  const income = total("income", month), spent = total("expense", month), used = quarterIncome(month), limit = limitOf(month), rows = entries(month);
  const move = n => { month = new Date(month.getFullYear(), month.getMonth() + n, 1); render(); };
  const three = quarter(month).map(m => ({ m, a: total("income", m), b: total("expense", m) })), top = Math.max(1, ...three.flatMap(x => [x.a, x.b]));
  const cats = {}; rows.filter(e => e.kind === "expense").forEach(e => cats[e.category || "Другое"] = (cats[e.category || "Другое"] || 0) + e.sum);
  const spentBy = Object.entries(cats).sort((a, b) => b[1] - a[1]);
  const bar = (share, cls) => h("div", { class: "bar " + (cls || "") }, h("i", { css: { width: Math.min(100, share * 100) + "%" } }));
  return [
    h("section", { class: "hero" },
      h("div", { class: "head" }, h("div", { class: "arrows" }, labeled(button("", () => move(-1), icon("left")), "Предыдущий месяц"), h("b", null, monthName(month)), labeled(button("", () => move(1), icon("right")), "Следующий месяц")), round("plus", "Добавить операцию", () => entrySheet())),
      h("div", { css: { "margin-top": "10px" } }, "Прибыль до налогов"), h("div", { class: "sum" }, money(income - spent)),
      h("div", { class: "two" }, h("div", null, "Доход", h("b", null, money(income))), h("div", null, "Расход", h("b", null, money(spent))))),
    h("section", { class: "pad stack" },
      h("div", null, h("div", { class: "head" }, h("h2", null, `${Math.floor(month.getMonth() / 3) + 1}-й квартал`), button("link", limitSheet, limit == null ? "Вписать лимит" : "Лимит")),
        limit > 0 && [bar(used / limit, used > limit && "over"), h("p", { class: "small " + (used > limit ? "bad" : "muted"), css: { margin: "8px 0 14px" } }, used > limit ? "Лимит превышен на " + money(used - limit) : `${money(used)} из ${money(limit)}, осталось ${money(limit - used)}`)],
        h("div", { class: "cols" }, three.map(({ m, a, b }) => labeled(pressed(button("", () => { month = m; render(); }, h("div", null, [a, b].map(v => h("s", { css: { height: v ? Math.max(3, v / top * 112) + "px" : "0" } }))), MONTHS[m.getMonth()].slice(0, 3).toLowerCase()), +m === +month), `${MONTHS[m.getMonth()]}: доход ${money(a)}, расход ${money(b)}`))),
        h("div", { class: "legend", "aria-hidden": "true", css: { "justify-content": "center", "margin-top": "6px" } }, h("span", { class: "k5" }, "доход"), h("span", { class: "k6" }, "расход"))),
      h("div", null, h("h2", null, "Расходы"), !spentBy.length && h("p", { class: "muted" }, "Расходов нет. Добавьте их, и прибыль станет точной."),
        spentBy.map(([name, sum]) => h("div", { class: "exp" }, h("span", null, name), h("b", null, money(sum)), bar(sum / spentBy[0][1], "out")))),
      h("div", null, h("h2", null, "Операции"), !rows.length && h("p", { class: "muted" }, "За этот месяц записей нет."),
        rows.map(e => { const name = e.kind === "income" ? e.client || e.service || "Доход" : e.service || e.category || "Расход", extra = e.kind === "income" ? e.service : e.category;
          return button("row", () => entrySheet(e), h("div", { class: "muted small" }, `${p2(e.at.getDate())}.${p2(e.at.getMonth() + 1)}`), h("div", { class: "grow" }, h("b", null, name), h("span", null, join([extra !== name && extra, e.payment, e.note], " · ")), e.question && h("span", { class: "ask" }, "Уточнить: " + e.question)),
            h("div", { class: "end", css: { color: e.kind === "income" ? "var(--ink)" : "var(--outtext)" } }, (e.kind === "income" ? "+" : "−") + money(e.sum))); })),
      button("wide", () => shareCSV(month.getFullYear()), icon("share"), `Выгрузить ${month.getFullYear()} год для бухгалтера`)),
  ];
}

/* Магазины из lak-dlya-far.pdf, данные на 1 января 2027: название, адрес, телефон, часы, суббота 2 января ("" = закрыто, null = неизвестно), заметка. */
const SHOPS = {
  "Детейлинг-магазины": [
    ["Dbam o Auto", "Trubadurów 6e, Gdańsk", "534 918 253", "пн–сб 9–19", "9–19", "На сайте сети есть набор Meguiar’s для фар с защитным покрытием"],
    ["Detailing House", "Starogardzka 117, Straszyn", "797 950 140", "пн–пт 10–18, сб 10–15", "", "На сайте: K2 Vapron, Sonax Headlight Coating, Soft99 для фар. 6 января закрыто"],
    ["forDETAILING", "Hutnicza 11H, Gdynia", "504 296 288", "пн–пт 9–17", "", "Около 24 км от центра Гданьска"],
    ["CarSPA", "Rdestowa 51D, Gdynia", "505 505 999", "график уточнить", null, "Студия, в каталоге trojmiasto.pl указан магазин косметики"],
    ["Shiny Garage", "Bartnicza 4, Grabiny-Zameczek", "515 280 861", "пн–пт 7–15", "", "Производитель автокосметики. Спросить, продают ли на месте"],
    ["Clinea Car Shop", "Stoczniowców 7A, Rumia", "577 993 313", "пн–пт 8:30–16:30", "", "Около 28 км"],
  ],
  "Магазины автолаков": [
    ["S&M Kolor", "Łódzka 2b, Gdańsk", "726 250 750", "пн–пт 8–16", "9–13"],
    ["Aster", "Bora-Komorowskiego 1a, Gdańsk", "530 077 817", "пн–пт 9–20", "11–15"],
    ["Farbix", "Wielkopolska 6, Gdynia", "58 664 98 27", "пн–пт 9–17", "9–13"],
    ["Ecuacolor", "Hutnicza 14, Gdynia", "532 711 945", "пн–пт 8–17", "9–13", "Около 24 км. По отзыву, продают 2K-лак"],
    ["Parts MK Service", "Mickiewicza 2, Chwaszczyno", "570 979 868", "пн–пт 7:30–17:30", "8:30–12:30", "Запчасти и подбор автолака"],
    ["Car-Lack", "Kartuska 22, Gdańsk", "58 302 17 27", "пн–пт 8:30–17", ""],
    ["Masterpaint", "Kartuska 391A, Gdańsk", "511 544 962", "пн–пт 8–16", "", "Говорят по-русски и по-украински. 4–5 января, судя по карте, закрыто"],
    ["Rafix", "Gałczyńskiego 4, Gdańsk", "535 007 033", "пн–чт 9–16:30, пт 9–16", ""],
    ["Kameleon", "Biegańskiego 10/23, Gdańsk", "512 324 142", "пн–пт 8–16", ""],
    ["P.H. Czaiński", "Sikorskiego 3B, Pruszcz Gdański", "661 331 352", "пн–пт 8–16", "", "6 января закрыто"],
    ["Marko", "Chopina 36, Pruszcz Gdański", "601 958 181", "пн–пт 9–17", ""],
    ["Ploc", "Śląska 33, Gdynia", "58 620 92 02", "пн–пт 8:30–16:30", ""],
  ],
  "Автомагазины, запасной вариант": [
    ["Metalmot", "al. Grunwaldzka 487, Gdańsk", "604 190 828", "пн–пт 9–17", "9–14"],
    ["Auto Land", "al. Grunwaldzka 229, Gdańsk", "58 520 79 00", "пн–пт 7–17", "8–14"],
    ["Car Stuff", "Abrahama 41, Gdańsk", "58 351 44 24", "пн–пт 8–18", "9–13"],
    ["Car Stuff, Osowa", "Kielnieńska 186, Gdańsk", "58 351 44 24", "пн–пт 9–17", "10–14", "Вторая точка, телефон тот же"],
    ["Auto Sklep Pod Skarpą", "Kartuska 149/20, Gdańsk", "58 302 50 20", "пн–пт 9–17", "10–14"],
    ["Auto Partner", "Piekarnicza 12B, Gdańsk", "58 888 20 26", "пн–пт 8–17", "8–13"],
    ["Aviz-Europa", "Trakt św. Wojciecha 29, Gdańsk", "58 306 57 29", "пн–пт 9–18", "9–14"],
    ["Auto Caros", "Elbląska 66, Gdańsk", "502 028 968", "пн–пт 8–18", "9–14"],
    ["Filtrus", "Długa Grobla 8/1, Gdańsk", "502 903 741", "пн–пт 8–17:30", "9–13"],
  ],
};
function viewLak() {
  const showSaturday = today() <= new Date(2027, 0, 2);
  const card = ([name, address, phone, hours, saturday, note]) => h("div", { class: "card" },
    h("div", null, h("b", null, name), h("div", { class: "muted small" }, address), h("div", { class: "small" }, hours),
      showSaturday && saturday != null && h("div", { class: "small " + (saturday ? "open" : "bad") }, "Сб 2 января: " + (saturday || "закрыто")),
      note && h("div", { class: "muted small" }, note)),
    h("div", { class: "pair" },
      h("a", { class: "wide main call", href: "tel:+48" + phone.replaceAll(" ", "") }, icon("phone"), phone.replaceAll(" ", "\u00a0")),
      h("a", { class: "wide", href: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(name + ", " + address), target: "_blank", rel: "noopener" }, icon("map"), "Карта")));
  return h("section", { class: "pad stack" }, h("h1", null, "Лак для фар"),
    h("a", { class: "wide", href: "lak-dlya-far.pdf", target: "_blank", rel: "noopener" }, icon("share"), "Открыть PDF"),
    h("div", { class: "card" }, h("div", null, h("b", null, "Что спросить"), h("p", { lang: "pl" }, "Dzień dobry, czy mają Państwo od ręki bezbarwny lakier 2K do reflektorów, z filtrem UV, w sprayu?")),
      h("div", null, h("b", null, "Если нет"), h("p", { lang: "pl" }, "A może jest powłoka ochronna do reflektorów albo zestaw K2 Vapron?"))),
    Object.entries(SHOPS).map(([group, shops]) => [h("h2", null, group), shops.map(card)]),
    h("p", { class: "muted small" }, "Данные на 1 января 2027, наличие лака уточняй по телефону. 2K-спрей содержит изоцианаты: нужны респиратор с подходящим фильтром, перчатки и хорошая вентиляция."));
}

/* ---------- Отправка файлов ---------- */
async function shareFiles(files) {
  if (navigator.canShare?.({ files })) { try { await navigator.share({ files }); } catch (e) { if (e.name !== "AbortError") toast("Не получилось открыть «Поделиться»."); } return; }
  for (const file of files) { const url = URL.createObjectURL(file); h("a", { href: url, download: file.name }).click(); setTimeout(() => URL.revokeObjectURL(url), 5000); }
}
function csv(year) {
  const cell = v => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[;"\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
  const rows = entries().filter(e => e.at.getFullYear() === year).reverse().map(e => [dayKey(e.at), e.kind === "income" ? "доход" : "расход", plain(e.sum), e.payment, e.category, e.service, e.client, e.note, e.question]);
  return "\ufeff" + [["Дата", "Тип", "Сумма, zł", "Оплата", "Категория", "Услуга или покупка", "Клиент и авто", "Заметка", "Уточнить"], ...rows].map(r => r.map(cell).join(";")).join("\r\n");
}
const shareCSV = year => shareFiles([new File([csv(year)], `artem-polish-${year}.csv`, { type: "text/csv" })]);

/* ---------- Формы ---------- */
const dialog = document.getElementById("sheet");
/** submit возвращает текст ошибки или ничего, если всё сохранено. */
function sheet(name, build, action, submit, remove) {
  const error = h("p", { class: "bad small", role: "alert" }), save = h("button", { type: "submit", class: "wide main" }, action);
  let sure = false;
  const del = remove && button("wide danger", () => { if (!sure) { sure = true; del.textContent = "Точно удалить? Нажмите ещё раз"; return; } if (remove()) dialog.close(); }, "Удалить");
  const form = h("form", { novalidate: true, onsubmit: async e => {
    e.preventDefault(); save.disabled = true; error.textContent = "";
    try { const wrong = await submit(); if (wrong) error.textContent = wrong; else dialog.close(); } finally { save.disabled = false; }
  } }, h("div", { class: "head" }, h("h2", null, name), round("x", "Закрыть", () => dialog.close())), build, del, h("div", { class: "foot" }, error, save));
  dialog.replaceChildren(form);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
const field = (text, props) => { const input = h(props?.rows ? "textarea" : "input", { class: "f", autocomplete: "off", ...props }); return { input, el: h("label", null, text, input) }; };
function choice(name, items, value, pick) {
  const chips = items.map(t => pressed(button("chip", () => { pick(t); chips.forEach((c, i) => pressed(c, items[i] === t)); }, t), t === value));
  return h("div", { class: "group" }, name, h("div", { class: "chips" }, chips));
}
const uuid = () => crypto.randomUUID();
const FAILED = "Не сохранилось: на телефоне нет места.";

function entrySheet(old) {
  const e = { kind: "income", sum: 0, payment: "нал", service: "", client: "", category: "", note: "", question: "", date: stamp(new Date()), ...old };
  const id = e.id || uuid();
  const sum = h("input", { class: "amount", inputmode: "decimal", placeholder: "0", "aria-label": "Сумма в злотых", autocomplete: "off", value: e.sum ? plain(e.sum) : "" });
  const date = field("Дата", { type: "date", value: dayKey(new Date(e.date)) }), note = field("Заметка", { value: e.note });
  const service = field("Услуга", { value: e.service }), client = field("Клиент и авто", { value: e.client });
  const part = h("div", { class: "stack" });
  const draw = () => part.replaceChildren(...(e.kind === "income"
    ? [choice("Что делали", ["Фары", "1 фара", "Царапины", "Полировка", "Стекло", "Дорога"], service.input.value, t => service.input.value = t), service.el, client.el]
    : [choice("Категория", ["Материалы", "Инструмент", "Дорога", "Реклама", "Налоги и ZUS", "Другое"], e.category, t => e.category = t), service.el]));
  const kinds = [["income", "Доход"], ["expense", "Расход"]].map(([k, t]) => pressed(button("", () => { e.kind = k; kinds.forEach((b, i) => pressed(b, ["income", "expense"][i] === k)); service.el.firstChild.data = k === "income" ? "Услуга" : "Что купили"; draw(); }, t), e.kind === k));
  service.el.firstChild.data = e.kind === "income" ? "Услуга" : "Что купили";
  draw();
  const ask = e.question && h("div", { class: "card" }, "Уточнить: " + e.question, button("link", () => { e.question = ""; ask.remove(); }, "Проверил, убрать вопрос"));
  sheet(e.id ? "Изменить" : "Новая операция", [!e.jobID && h("div", { class: "seg" }, kinds), h("div", { class: "group", css: { "text-align": "center" } }, sum, "zł"), ask, part,
    choice("Оплата", ["нал", "BLIK", "перевод", "карта"], e.payment, t => e.payment = t), date.el, note.el], e.id ? "Сохранить" : "Записать", () => {
    const value = parse(sum.value);
    if (!value) { sum.focus(); return "Впишите сумму больше нуля, например 300 или 49,90."; }
    if (!date.input.value) return "Выберите дату.";
    const was = new Date(e.date), [y, m, d] = date.input.value.split("-").map(Number);
    const body = { ...bare(e), sum: value, date: dayKey(was) === date.input.value ? e.date : stamp(new Date(y, m - 1, d, 12)), service: service.input.value.trim(), note: note.input.value.trim(),
      client: e.kind === "income" ? client.input.value.trim() : "", category: e.kind === "expense" ? e.category || "Другое" : "" };
    delete body.at;
    const edits = { ["entries/" + id]: body }, job = e.jobID && get("jobs", e.jobID.toLowerCase());
    if (job && job.status !== "done") edits["jobs/" + job.id] = { ...bare(job), status: "done" };
    if (!change(edits)) return FAILED;
    toast(e.kind === "income" ? "Доход записан" : "Расход записан");
  }, e.id && (() => change({ ["entries/" + id]: null })));
}

function newJob(day, client) {
  const at = new Date(day); at.setHours(9, 0, 0, 0);
  if (at < new Date()) { const n = new Date(); if (dayKey(n) === dayKey(at)) at.setHours(n.getHours() + 1); }
  return { job: { date: stamp(at), service: "", address: client?.address || "", place: "", note: "", status: "booked" }, client: client || { name: "", car: "", phone: "", address: "", note: "" } };
}
function jobSheet({ job, client }) {
  const id = job.id || uuid(), at = new Date(job.date);
  const name = field("Имя клиента", { value: client.name }), car = field("Авто", { value: client.car }), phone = field("Телефон", { type: "tel", value: client.phone });
  const day = field("Дата", { type: "date", value: dayKey(at) }), time = field("Время", { type: "time", value: `${p2(at.getHours())}:${p2(at.getMinutes())}` });
  const service = field("Услуга", { value: job.service }), price = field("Цена, zł", { inputmode: "decimal", value: plain(job.price) });
  const address = field("Адрес", { value: job.address }), place = field("Место: паркинг, двор", { value: job.place }), note = field("Заметка", { rows: 3, value: job.note });
  const warn = h("p", { class: "warn" }), same = h("div", { class: "chips" });
  let status = job.status || "booked";
  const check = () => {
    if (!day.input.value) { warn.textContent = ""; return; }
    const [y, m, d] = day.input.value.split("-").map(Number), other = jobsOn(new Date(y, m - 1, d)).filter(j => j.id !== id), shift = get("shifts", day.input.value)?.value;
    warn.textContent = join([other.length && `В этот день уже есть ${title(clientOf(other[0]))}, ${clock(other[0].at)}. Обычно один клиент в день.`, shift && shift !== "off" && SHIFT[shift] + " в ресторане."], " ");
  };
  const suggest = () => {
    const w = name.input.value.trim().toLowerCase();
    same.replaceChildren(...(client.id || w.length < 2 ? [] : list("clients").filter(c => (c.name || "").toLowerCase().includes(w)).slice(0, 3)).map(c => button("chip", () => {
      client = c; name.input.value = c.name; car.input.value = c.car || ""; phone.input.value = c.phone || ""; if (!address.input.value) address.input.value = c.address || ""; same.replaceChildren();
    }, "Выбрать: " + title(c))));
  };
  day.input.addEventListener("change", check); name.input.addEventListener("input", suggest); check();
  sheet(job.id ? "Изменить запись" : "Новая запись", [name.el, same, car.el, phone.el, h("div", { class: "pair" }, day.el, time.el), warn,
    choice("Статус", Object.values(STATUS), STATUS[status], t => status = Object.keys(STATUS).find(k => STATUS[k] === t)), service.el, price.el, address.el, place.el, note.el], "Сохранить", () => {
    const who = name.input.value.trim(), cost = price.input.value.trim() ? parse(price.input.value) : undefined;
    if (!who) { name.input.focus(); return "Впишите имя клиента."; }
    if (!day.input.value || !time.input.value) return "Выберите дату и время.";
    if (cost === null) return "Цена должна быть числом, например 300 или 349,90.";
    const [y, m, d] = day.input.value.split("-").map(Number), [hh, mm] = time.input.value.split(":").map(Number), clientID = client.id || uuid(), where = address.input.value.trim();
    const body = { ...bare(job), clientID, date: stamp(new Date(y, m - 1, d, hh, mm)), service: service.input.value.trim(), price: cost, address: where, place: place.input.value.trim(), note: note.input.value.trim(), status };
    delete body.at; if (cost === undefined) delete body.price;
    const person = { ...bare(client), name: who, car: car.input.value.trim(), phone: phone.input.value.trim(), address: client.address || where };
    if (!change({ ["clients/" + clientID]: person, ["jobs/" + id]: body })) return FAILED;
    toast("Запись сохранена");
  }, job.id && (() => change({ ["jobs/" + id]: null })));
}
function clientSheet(c) {
  const f = { name: field("Имя", { value: c.name }), car: field("Авто", { value: c.car }), phone: field("Телефон", { type: "tel", value: c.phone }), chat: field("Ссылка на страницу", { type: "url", placeholder: "https://www.facebook.com/…", value: c.chat }), address: field("Адрес", { value: c.address }), note: field("Заметки", { rows: 8, value: c.note }) };
  sheet("Изменить клиента", Object.values(f).map(x => x.el), "Сохранить", () => {
    const body = bare(c); for (const k in f) body[k] = f[k].input.value.trim();
    if (!body.name) return "Впишите имя клиента.";
    if (body.chat && !/^https:\/\//.test(body.chat)) return "Ссылка на страницу должна начинаться с https://";
    if (!change({ ["clients/" + c.id]: body })) return FAILED;
  });
}
function limitSheet() {
  const year = month.getFullYear(), f = field(`Лимит дохода за квартал в ${year} году, zł`, { inputmode: "decimal", value: plain(limitOf(month)) });
  sheet("Лимит квартала", [f.el, h("p", { class: "muted small" }, "Для działalność nierejestrowana. В 2026 году это 10 813,50 zł. Считается весь доход, а не прибыль. 0 — не показывать.")], "Сохранить", () => {
    const v = parse(f.input.value);
    if (v === null) return "Впишите число, например 10813,50.";
    if (!change({ ["limits/" + year]: { value: v } })) return FAILED;
  });
}
function accountSheet() {
  sheet("Связь", [h("p", null, statusText()), h("p", { class: "muted small" }, "Приложение и агент работают с одной базой. Без интернета правки сохраняются на телефоне и уходят позже."),
    button("wide danger", () => {
      if (store.pending.length) { toast("Сначала дождитесь отправки правок."); return; }
      session = null; localStorage.removeItem("session"); localStorage.removeItem("store"); store = { records: {}, pending: [], cursor: 0 }; dialog.close(); render();
    }, "Выйти")], "Обновить сейчас", async () => { await sync(); if (state !== "online") return statusText(); toast("Обновлено"); });
}

function viewLogin() {
  const email = field("Почта", { type: "email", autocomplete: "username", autocapitalize: "none", id: "email" }), password = field("Пароль", { type: "password", autocomplete: "current-password", id: "password" });
  const error = h("p", { class: "bad small", role: "alert" }), enter = h("button", { type: "submit", class: "wide main" }, "Войти");
  return h("section", { class: "login" }, h("img", { src: "icons/192.png", alt: "" }), h("h1", null, "Artem Polish"), h("p", { class: "muted" }, "Войдите один раз, дальше приложение запомнит."),
    h("form", { onsubmit: async e => {
      e.preventDefault(); enter.disabled = true; error.textContent = "";
      try { await authorize("password", { email: email.input.value.trim(), password: password.input.value }); state = "online"; render(); sync(); }
      catch (x) { error.textContent = x instanceof LoginExpired ? "Почта или пароль не подошли." : x.code ? "Сервер ответил ошибкой " + x.code : "Нет связи. Проверьте интернет."; }
      enter.disabled = false;
    } }, email.el, password.el, error, enter));
}

/* ---------- Запуск ---------- */
const TABS = { today: ["Сегодня", viewToday], calendar: ["Календарь", viewCalendar], clients: ["Клиенты", viewClients], money: ["Деньги", viewMoney], lak: ["Лак", viewLak] };
const view = document.getElementById("view"), tabs = document.getElementById("tabs");
let cameFrom = false, shown = "";
function render() {
  if (!session) { tabs.hidden = true; if (dialog.open) dialog.close(); view.replaceChildren(viewLogin()); shown = ""; return; }
  const [name, id] = (location.hash.slice(1) || "today").split("/"), scroll = shown === location.hash ? scrollY : 0;
  // Ввод в поиске не прерываем: список обновится сам при следующем действии.
  if (shown === location.hash && document.activeElement?.id === "find") return;
  const content = name === "job" ? viewJob(id) : name === "client" ? viewClient(id) : (TABS[name] || TABS.today)[1]();
  view.replaceChildren(...[content].flat().filter(Boolean));
  const tab = name === "client" ? "clients" : name === "job" ? "today" : TABS[name] ? name : "today";
  tabs.hidden = false;
  tabs.replaceChildren(...Object.entries(TABS).map(([k, [t]]) => h("a", { href: "#" + k, "aria-current": k === tab ? "page" : null }, icon(k), t)));
  shown = location.hash;
  scrollTo(0, scroll);
}
addEventListener("hashchange", () => { cameFrom = true; if (dialog.open) dialog.close(); render(); });
addEventListener("online", sync);
addEventListener("offline", () => { state = "offline"; showStatus(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) { render(); sync(); } });
setInterval(() => { if (!document.hidden) sync(); }, 20000);
if (session) state = "online";
render();
sync();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
navigator.storage?.persist?.().catch(() => {});
