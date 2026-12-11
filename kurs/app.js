// Курс ириски: живой график, сделки, топ трейдеров, холдеры.
// Данные — готовые файлы на VPS (/iriska/api/*.json, их раз в пару секунд обновляет служба iriska-cache);
// если их нет — прямой API бота. Время — московское, суммы — в рублях.
(() => {
  "use strict";

  const LC = window.LightweightCharts;
  const cfg = window.FYRYS || {};
  const params = new URLSearchParams(location.search);
  // Внутри панели администратора (вкладка «Курс») своя шапка не нужна: у панели есть своя
  if (params.get("embed") === "1") document.documentElement.classList.add("embed");
  const API = (params.get("api") || cfg.apiBase || "").trim().replace(/\/+$/, "");
  const BOT = cfg.botUrl || "";

  // Таймфреймы: сколько свечей грузить и как часто обновлять
  const TF = {
    "15s": { label: "15 сек", short: "15с", limit: 480, every: 3000, seconds: true },
    "1m": { label: "1 мин", short: "1м", limit: 720, every: 5000 },
    "15m": { label: "15 мин", short: "15м", limit: 672, every: 10000 },
    "1h": { label: "1 час", short: "1ч", limit: 720, every: 30000 },
    "1d": { label: "24 часа", short: "Д", limit: 365, every: 60000, dateOnly: true },
    "1w": { label: "Неделя", short: "Нед", limit: 260, every: 60000, dateOnly: true },
    "1M": { label: "Месяц", short: "Мес", limit: 120, every: 60000, dateOnly: true },
  };
  const C = { up: "#26a69a", down: "#ef5350", muted: "#8a94a3", grid: "#1a2029" };
  const VISIBLE_BARS = 120;
  const EVERY = { state: 15000, stats: 5000, trades: 3000, top: 60000, holders: 30000 };
  // Три типа: покупка (зелёный) — покупки и сгоревшие комиссии (они поднимают курс), продажа (красный) —
  // продажи, обмены и траты, добыто (жёлтый) — майнинг создателей чатов
  const KIND = {
    buy: ["Покупка", "up"], gbuy: ["Покупка", "up"], lbuy: ["Покупка", "up"], agive: ["Покупка", "up"], fee: ["Покупка", "up"],
    sell: ["Продажа", "down"], lsell: ["Продажа", "down"], spend: ["Продажа", "down"], burn: ["Продажа", "down"],
    mine: ["Добыто", "mine"],
  };
  const ARROW = { up: "↑", down: "↓", mine: "+" };

  const $ = (id) => document.getElementById(id);
  const store = {
    get(k, d) { try { return localStorage.getItem(k) || d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* приватный режим */ } },
  };
  const view = {
    tf: TF[params.get("tf")] ? params.get("tf") : (TF[store.get("irk-tf2")] ? store.get("irk-tf2") : "15m"),
    style: (params.get("style") || store.get("irk-style", "candles")) === "line" ? "line" : "candles",
    tab: ["trades", "top", "holders"].includes(store.get("irk-tab")) ? store.get("irk-tab") : "trades",
    page: ["info", "both", "chart", "txns"].includes(store.get("irk-view")) ? store.get("irk-view") : "both",
    bars: [], byTime: new Map(), gen: 0, timers: {}, failures: 0, data: {},
  };

  // ---------- Форматирование ----------
  const nf = (d) => new Intl.NumberFormat("ru-RU", { minimumFractionDigits: d, maximumFractionDigits: d });
  const f2 = nf(2), f4 = nf(4), f0 = nf(0);
  const compact = new Intl.NumberFormat("ru-RU", { notation: "compact", maximumFractionDigits: 1 });
  const money = (v) => { const n = Number(v) || 0; return Math.abs(n) >= 100000 ? compact.format(n) : f2.format(n); };
  const qty = (v) => { const n = Number(v) || 0; return Math.abs(n) >= 100000 ? compact.format(n) : f2.format(n); };
  const short = (v) => { const n = Number(v) || 0; return Math.abs(n) >= 10000 ? compact.format(n) : f2.format(n); };
  const price4 = (v) => f4.format(Number(v) || 0);
  const dtf = (opts) => new Intl.DateTimeFormat("ru-RU", Object.assign({ timeZone: "Europe/Moscow" }, opts));
  const fTime = dtf({ hour: "2-digit", minute: "2-digit" });
  const fTimeSec = dtf({ hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const fDay = dtf({ day: "2-digit", month: "2-digit" });
  const fDayYear = dtf({ day: "2-digit", month: "2-digit", year: "2-digit" });
  const fMonth = dtf({ month: "short", year: "numeric" });
  const fFull = dtf({ day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const fFullSec = dtf({ day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });

  function pct(v) {
    if (v === null || v === undefined || v === "") return { text: "—", cls: "flat" };
    const n = Number(v);
    const r = Math.round(Math.abs(n) * 100) / 100;
    if (!r) return { text: f2.format(0) + "%", cls: "flat" };
    return { text: (n > 0 ? "" : "−") + f2.format(r) + "%", cls: n > 0 ? "up" : "down" };
  }
  function ago(iso) {
    const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
    if (s < 60) return s + " с";
    if (s < 3600) return Math.floor(s / 60) + " мин";
    if (s < 86400) return Math.floor(s / 3600) + " ч";
    return Math.floor(s / 86400) + " дн";
  }
  function barTimeText(t) {
    const d = new Date(t * 1000);
    if (view.tf === "1M") return fMonth.format(d);
    if (TF[view.tf].dateOnly) return fDayYear.format(d);
    return (TF[view.tf].seconds ? fFullSec : fFull).format(d);
  }
  function tickMark(time, type) {
    const d = new Date(time * 1000);
    if (type === LC.TickMarkType.Year) return dtf({ year: "numeric" }).format(d);
    if (type === LC.TickMarkType.Month) return fMonth.format(d);
    if (type === LC.TickMarkType.DayOfMonth) return fDay.format(d);
    if (type === LC.TickMarkType.TimeWithSeconds) return fTimeSec.format(d);
    return fTime.format(d);
  }
  // Влияние на цену: обычно 2 знака после запятой, маленькое — точнее (−0,0042%), чтобы не было «0,00%»
  const fImpact = new Intl.NumberFormat("ru-RU", { maximumSignificantDigits: 2 });
  function impactCell(v) {
    const n = Number(v);
    const td = el("td", "num wide");
    if (v === null || v === undefined || v === "" || Number.isNaN(n)) { td.textContent = "—"; td.classList.add("flat"); return td; }
    if (!n) { td.textContent = "0%"; td.classList.add("flat"); return td; }
    const a = Math.abs(n);
    td.textContent = (n > 0 ? "+" : "−") + (a >= 0.01 ? f2.format(a) : fImpact.format(a)) + "%";
    td.classList.add(n > 0 ? "up" : "down");
    return td;
  }
  // Ячейка с именем: длинное — с «…» по ширине колонки, целиком — при наведении
  function nameCell(cls, name) {
    const td = el("td", cls);
    const span = el("span", "nm", name || "—");
    span.title = name || "";
    span.dir = "auto";
    td.append(span);
    return td;
  }
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function openLocked() {
    const m = $("locked-info");
    m.hidden = false;
    $("locked-ok").focus();
  }
  function closeLocked() { $("locked-info").hidden = true; }
  function toast(text) {
    const t = $("toast");
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 2600);
  }

  // ---------- Вошли через MAX: баланс и результат покупок ----------
  // Сессию оставляет панель (мини-приложение) в этой же вкладке: страница курса открыта в ней на вкладке «Курс»
  function panelSession() {
    try { const v = JSON.parse(sessionStorage.getItem("fyrys-panel") || "null"); return v && v.s ? v.s : null; }
    catch (e) { return null; }
  }
  function setMe(on) {
    $("me").hidden = !on;
    $("login").hidden = on;
  }
  async function refreshMe() {
    const s = panelSession();
    if (!s || !API) { setMe(false); return; }
    let r;
    try {
      r = await fetch(API + "/panel/api/me", { method: "POST", headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: JSON.stringify({ s }) });
    } catch (e) { return; }                       // сети нет — оставляем как было
    if (r.status === 401) { setMe(false); return; }
    if (!r.ok) return;
    const m = await r.json().catch(() => null);
    if (!m) return;
    const name = (m.name || "Вы").trim();
    $("me-ava").textContent = (name[0] || "?").toUpperCase();
    $("me-name").textContent = name;
    $("me-bal").textContent = f2.format(Number(m.iriski) || 0) + " 🍬";
    $("me-val").textContent = "≈ " + money(m.value) + " ₽";
    $("me-avg").textContent = m.avg_price ? price4(m.avg_price) + " ₽" : "покупок нет";
    const pnl = $("me-pnl");
    if (m.pnl_pct === null || m.pnl_pct === undefined) {
      pnl.textContent = "—";
      pnl.className = "flat";
    } else {
      const v = Number(m.pnl_pct);
      pnl.textContent = (v > 0 ? "+" : v < 0 ? "−" : "") + f2.format(Math.abs(v)) + "%";
      pnl.className = v > 0 ? "up" : v < 0 ? "down" : "flat";
    }
    setMe(true);
  }

  // ---------- Данные ----------
  // Готовые файлы на VPS или прямой API бота. Если адрес отвечает 404 (или без CORS) — пробуем другой способ.
  let STATIC = cfg.apiStatic !== false;
  const PATHS = {
    true: {
      state: () => "/iriska/api/state.json", stats: () => "/iriska/api/stats.json",
      trades: () => "/iriska/api/trades.json", top: () => "/iriska/api/top.json", holders: () => "/iriska/api/holders.json",
      full: (tf) => `/iriska/api/candles/${tf}.json`, tail: (tf) => `/iriska/api/candles/${tf}-tail.json`,
    },
    false: {
      state: () => "/iriska/api/state", stats: () => "/iriska/api/stats",
      trades: () => "/iriska/api/trades", top: () => "/iriska/api/top", holders: () => "/iriska/api/holders",
      full: (tf) => `/iriska/api/candles?tf=${tf}&limit=${TF[tf].limit}`, tail: (tf) => `/iriska/api/candles?tf=${tf}&limit=3`,
    },
  };
  async function api(kind, tf) {
    let mode = STATIC;
    for (let attempt = 0; ; attempt++) {
      let r;
      try {
        r = await fetch(API + PATHS[mode][kind](tf), { cache: "no-store" });
      } catch (e) {
        if (attempt === 0) { mode = !mode; continue; }
        throw e;
      }
      if (r.status === 404 && attempt === 0) { mode = !mode; continue; }
      if (!r.ok) throw new Error("HTTP " + r.status);
      STATIC = mode;
      return r.json();
    }
  }

  // ---------- График ----------
  const chart = LC.createChart($("chart"), {
    autoSize: true,
    layout: {
      background: { type: LC.ColorType.Solid, color: "transparent" },
      textColor: C.muted, fontSize: 12, fontFamily: getComputedStyle(document.body).fontFamily,
      panes: { separatorColor: C.grid, separatorHoverColor: "rgba(138,148,163,0.15)", enableResize: false },
    },
    grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
    rightPriceScale: { borderColor: C.grid },
    timeScale: { borderColor: C.grid, timeVisible: true, secondsVisible: false, rightOffset: 3, tickMarkFormatter: tickMark },
    crosshair: { mode: LC.CrosshairMode.Normal },
    localization: { locale: "ru-RU", timeFormatter: (t) => barTimeText(t) },
  });
  const priceFormat = { type: "custom", formatter: (p) => f4.format(p), minMove: 0.0001 };
  const candles = chart.addSeries(LC.CandlestickSeries, {
    upColor: C.up, downColor: C.down, wickUpColor: C.up, wickDownColor: C.down, borderVisible: false, priceFormat,
  });
  const line = chart.addSeries(LC.AreaSeries, {
    lineColor: C.up, topColor: "rgba(38,166,154,0.22)", bottomColor: "rgba(38,166,154,0)", lineWidth: 2, priceFormat,
  });
  const volFormat = { type: "custom", formatter: (v) => f0.format(Math.abs(v)) + " ₽", minMove: 1 };
  const buyVol = chart.addSeries(LC.HistogramSeries, {
    color: "rgba(38,166,154,0.75)", priceFormat: volFormat, priceLineVisible: false, lastValueVisible: false,
  }, 1);
  const sellVol = chart.addSeries(LC.HistogramSeries, {
    color: "rgba(239,83,80,0.75)", priceFormat: volFormat, priceLineVisible: false, lastValueVisible: false,
  }, 1);
  const volPane = chart.panes()[1];
  if (volPane) volPane.setHeight(70);

  function applyStyle() {
    candles.applyOptions({ visible: view.style === "candles" });
    line.applyOptions({ visible: view.style === "line" });
    paintLine();
  }
  function paintLine() {
    const b = view.bars;
    if (!b.length) return;
    const up = b[b.length - 1].close >= b[0].open;
    line.applyOptions(up
      ? { lineColor: C.up, topColor: "rgba(38,166,154,0.22)", bottomColor: "rgba(38,166,154,0)" }
      : { lineColor: C.down, topColor: "rgba(239,83,80,0.22)", bottomColor: "rgba(239,83,80,0)" });
  }
  function setBar(b) {
    candles.update({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close });
    line.update({ time: b.time, value: b.close });
    buyVol.update({ time: b.time, value: b.buy });
    sellVol.update({ time: b.time, value: -b.sell });
  }
  const legendEl = $("legend");
  function legend(b) {
    legendEl.textContent = "";
    if (!b) { legendEl.innerHTML = "&nbsp;"; return; }
    const p = pct(b.open ? (b.close / b.open - 1) * 100 : 0);
    [["О ", b.open], ["М ", b.high], ["Мин ", b.low], ["З ", b.close]].forEach(([label, v], i) => {
      if (i) legendEl.append("  ");
      legendEl.append(label);
      legendEl.append(el("b", null, price4(v)));
    });
    legendEl.append(" ");
    legendEl.append(el("span", p.cls, (p.cls === "up" ? "+" : "") + p.text));
    if (b.buy || b.sell) legendEl.append(`  · объём ${f0.format(b.buy + b.sell)} ₽`);
  }
  chart.subscribeCrosshairMove((param) => {
    const b = param && param.time !== undefined ? view.byTime.get(param.time) : null;
    legend(b || view.bars[view.bars.length - 1]);
  });

  const toBar = (c) => ({
    time: Math.floor(Date.parse(c.t) / 1000), open: +c.o, high: +c.h, low: +c.l, close: +c.c,
    buy: +c.buy_rub || 0, sell: +c.spent_rub || 0,
  });
  async function loadAll() {
    const gen = ++view.gen;
    const tf = view.tf;
    const data = await api("full", tf);
    if (gen !== view.gen) return;
    const bars = data.candles.map(toBar);
    view.bars = bars;
    view.byTime = new Map(bars.map((b) => [b.time, b]));
    candles.setData(bars.map((b) => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close })));
    line.setData(bars.map((b) => ({ time: b.time, value: b.close })));
    buyVol.setData(bars.map((b) => ({ time: b.time, value: b.buy })));
    sellVol.setData(bars.map((b) => ({ time: b.time, value: -b.sell })));
    chart.applyOptions({ timeScale: { secondsVisible: !!TF[tf].seconds, timeVisible: !TF[tf].dateOnly } });
    if (bars.length > VISIBLE_BARS) chart.timeScale().setVisibleLogicalRange({ from: bars.length - VISIBLE_BARS, to: bars.length + 2 });
    else chart.timeScale().fitContent();
    paintLine();
    legend(bars[bars.length - 1]);
  }
  // Обновление: последние 3 свечи; если между ними и загруженными разрыв (вкладка была в фоне) — грузим всё заново
  async function refreshCandles() {
    const gen = view.gen;
    const data = await api("tail", view.tf);
    if (gen !== view.gen) return;
    const fresh = data.candles.map(toBar);
    const last = view.bars[view.bars.length - 1];
    if (!last || !fresh.length || fresh[0].time > last.time) return loadAll();
    for (const b of fresh) {
      const tail = view.bars[view.bars.length - 1];
      if (b.time < tail.time) continue;
      if (b.time === tail.time) view.bars[view.bars.length - 1] = b; else view.bars.push(b);
      view.byTime.set(b.time, b);
      setBar(b);
    }
    paintLine();
    legend(view.bars[view.bars.length - 1]);
  }

  // ---------- Боковая панель ----------
  function setBar100(id, a, b) {
    const sum = (Number(a) || 0) + (Number(b) || 0);
    $(id).style.width = (sum ? (Number(a) || 0) / sum * 100 : 50) + "%";
  }
  async function refreshStats() {
    const st = await api("stats");
    view.data.stats = st;
    $("s-price").textContent = price4(st.price);
    setRate(st.price);
    document.title = `${price4(st.price)} ₽ — Ириска / RUB · Fyrys`;
    $("s-mcap").textContent = short(st.mcap) + " ₽";
    $("s-supply").textContent = short(st.supply) + " 🍬";
    $("s-holders").textContent = f0.format(st.holders || 0);
    $("holders-count").textContent = st.holders ? `(${f0.format(st.holders)})` : "";
    document.querySelectorAll("#s-changes b").forEach((b) => {
      const p = pct((st.changes || {})[b.dataset.k]);
      b.className = p.cls;
      b.textContent = p.text;
    });
    const d = st.day || {};
    $("d-txns").textContent = f0.format(d.txns || 0);
    $("d-buys").textContent = f0.format(d.buys || 0);
    $("d-sells").textContent = f0.format(d.sells || 0);
    $("d-vol").textContent = short(d.volume) + " ₽";
    $("d-bvol").textContent = short(d.buy_volume) + " ₽";
    $("d-svol").textContent = short(d.sell_volume) + " ₽";
    $("d-traders").textContent = f0.format(d.traders || 0);
    $("d-buyers").textContent = f0.format(d.buyers || 0);
    $("d-sellers").textContent = f0.format(d.sellers || 0);
    $("d-mined").textContent = qty(d.mined) + " 🍬";
    setBar100("b-txns", d.buys, d.sells);
    setBar100("b-vol", d.buy_volume, d.sell_volume);
    setBar100("b-traders", d.buyers, d.sellers);
  }
  // Обмен на fyrys coin — по курсу ириски: 1 ₽ = coins_per_rub монет (цена 2 ₽ → 200 за 1 🍬)
  function setRate(price) {
    if (!view.coinsPerRub || !price) return;
    $("s-rate").textContent = f2.format(Number(price) * view.coinsPerRub);
  }
  async function refreshState() {
    const st = await api("state");
    view.coinsPerRub = Number(st.coins_per_rub) || 0;   // старый бот: твёрдый курс exchange_rate_fyrys
    if (view.coinsPerRub) setRate(view.data.stats ? view.data.stats.price : st.price);
    else $("s-rate").textContent = f0.format(Number(st.exchange_rate_fyrys || 100));
    if (st.disclaimer) $("disclaimer").textContent = st.disclaimer;
    if (!view.data.stats) {
      $("s-price").textContent = price4(st.price);
      document.title = `${price4(st.price)} ₽ — Ириска / RUB · Fyrys`;
    }
  }

  // ---------- Таблицы ----------
  function renderTrades(rows) {
    const tb = $("t-trades").tBodies[0];
    tb.textContent = "";
    rows.forEach((t) => {
      const [label, side] = KIND[t.kind] || ["Сделка", { buy: "up", fee: "up", mine: "mine" }[t.side] || "down"];
      const tr = el("tr");
      tr.append(el("td", "muted dt", ago(t.t)));
      const td = el("td");
      const type = el("span", "type " + side);
      // на телефоне вместо названия — сколько прошло (как в колонке TXN у DEX)
      type.append(el("span", "arrow " + side, ARROW[side] || "↓"), el("span", "lbl", label), el("span", "ago muted", ago(t.t)));
      td.append(type);
      tr.append(td);
      tr.append(el("td", "num " + side, money(t.rub)));
      tr.append(el("td", "num wide " + side, qty(t.iriski)));
      tr.append(impactCell(t.impact));
      tr.append(el("td", "num " + side, price4(t.price)));
      tr.append(nameCell("right name", t.name));
      tb.append(tr);
    });
    return rows.length;
  }
  function cell2(top, sub) {
    const td = el("td", "num");
    td.append(document.createTextNode(top));
    if (sub) td.append(el("span", "sub", sub));
    return td;
  }
  function renderTop(rows) {
    const tb = $("t-top").tBodies[0];
    tb.textContent = "";
    rows.forEach((t, i) => {
      const tr = el("tr");
      tr.append(el("td", "rank", "#" + (i + 1)));
      tr.append(nameCell("name", t.name));
      tr.append(el("td", "num", qty(t.turnover) + " 🍬"));
      tr.append(cell2(qty(t.bought) + " 🍬", money(t.bought_rub) + " ₽"));
      tr.append(cell2(qty(t.sold) + " 🍬", money(t.sold_rub) + " ₽"));
      const mined = cell2(qty(t.mined) + " 🍬"); mined.classList.add("wide"); tr.append(mined);
      const spent = cell2(qty(t.spent) + " 🍬"); spent.classList.add("wide"); tr.append(spent);
      tb.append(tr);
    });
    return rows.length;
  }
  // Строка «Заблокированные монеты» (баланс самого бота): без номера, стоит на своём месте по количеству, со знаком «?»
  function lockedName() {
    const td = el("td", "name");
    const wrap = el("span", "lockname");
    const nm = el("span", "nm", "Заблокированные монеты");
    nm.title = "Заблокированные монеты";
    const q = el("button", "q", "?");
    q.type = "button";
    q.title = "Что это?";
    q.setAttribute("aria-label", "Что такое заблокированные монеты");
    q.addEventListener("click", openLocked);
    wrap.append(nm, q);
    td.append(wrap);
    return td;
  }
  function renderHolders(data) {
    const tb = $("t-holders").tBodies[0];
    tb.textContent = "";
    let n = 0;
    (data.holders || []).forEach((h) => {
      const tr = el("tr");
      if (h.locked) {
        tr.className = "locked";
        const rk = el("td", "rank lock", "🔒");
        rk.title = "Без места в рейтинге";
        tr.append(rk, lockedName());
      } else {
        n += 1;
        tr.append(el("td", "rank", "#" + (h.rank || n)));
        tr.append(nameCell("name", h.name));
      }
      tr.append(el("td", "num", qty(h.iriski) + " 🍬"));
      const td = el("td", "num");
      const share = el("span", "share");
      const bar = el("i"); const fill = el("b"); fill.style.width = Math.min(100, Number(h.pct) || 0) + "%";
      bar.append(fill);
      share.append(bar, el("span", null, f2.format(Number(h.pct) || 0) + "%"));
      td.append(share);
      tr.append(td);
      tb.append(tr);
    });
    if (data.count) $("holders-count").textContent = `(${f0.format(data.count)})`;
    return (data.holders || []).length;
  }
  async function refreshTab() {
    const tab = view.tab;
    let n = 0;
    if (tab === "trades") n = renderTrades((await api("trades")).trades || []);
    else if (tab === "top") n = renderTop((await api("top")).traders || []);
    else n = renderHolders(await api("holders"));
    if (tab === view.tab) $("empty").hidden = n > 0;
  }
  function showTab(tab) {
    view.tab = tab;
    store.set("irk-tab", tab);
    document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
    ["trades", "top", "holders"].forEach((t) => { $("t-" + t).hidden = t !== tab; });
    $("empty").hidden = true;
    loop("tab", refreshTab, () => EVERY[view.tab], null, true);
  }

  // ---------- Статус и циклы обновления ----------
  const statusEl = $("status");
  function ok() {
    view.failures = 0;
    statusEl.className = "";
    statusEl.textContent = "обновлено в " + fTimeSec.format(new Date()) + " МСК";
  }
  function fail(e) {
    view.failures += 1;
    statusEl.className = "warn";
    statusEl.textContent = "Нет связи с ботом — повторю через несколько секунд.";
    if (view.failures === 1) console.warn("API:", e);
  }
  // Один цикл на задачу: сразу выполнить, потом раз в every мс (в фоновой вкладке — пауза).
  // soft — сбой не показывается как «нет связи» (сделки, топ, холдеры, сводка: их может ещё не быть у бота).
  function loop(name, fn, every, okFn, soft) {
    clearTimeout(view.timers[name]);
    const tick = async () => {
      let wait = every();
      if (!document.hidden) {
        try { await fn(); if (okFn) okFn(); } catch (e) {
          if (soft) { wait = Math.max(wait, 15000); if (name === "tab") $("empty").hidden = false; } else fail(e);
        }
      }
      view.timers[name] = setTimeout(tick, wait * (view.failures ? 2 : 1));
    };
    tick();
  }
  function clock() { $("clock").textContent = fTimeSec.format(new Date()) + " МСК"; }

  async function switchTf(tf) {
    view.tf = tf;
    store.set("irk-tf2", tf);           // новый ключ: у всех по умолчанию «15 мин», даже если раньше выбирали другой
    markButtons();
    try {
      await loadAll();
      ok();
    } catch (e) {
      // «15 мин» ещё не выложены кэшем на VPS — показываем «1 час», чтобы график не был пустым
      if (tf === "15m") { view.tf = "1h"; markButtons(); try { await loadAll(); ok(); } catch (e2) { fail(e2); } }
      else fail(e);
    }
    loop("candles", refreshCandles, () => TF[view.tf].every, ok);
  }
  function markButtons() {
    document.querySelectorAll("#tfs button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tf === view.tf)));
    document.querySelectorAll("#styles button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.style === view.style)));
    $("tf-name").textContent = TF[view.tf].short;
  }
  function setPage(page) {
    view.page = page;
    store.set("irk-view", page);
    document.body.dataset.view = page;
    document.querySelectorAll(".bottom-nav button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === page)));
  }

  // ---------- Старт ----------
  Object.entries(TF).forEach(([tf, o]) => {
    const b = el("button");
    b.type = "button";
    b.dataset.tf = tf;
    b.title = o.label;
    b.textContent = o.short;
    b.addEventListener("click", () => { if (tf !== view.tf) switchTf(tf); });
    $("tfs").append(b);
  });
  document.querySelectorAll("#styles button").forEach((b) => b.addEventListener("click", () => {
    view.style = b.dataset.style;
    store.set("irk-style", view.style);
    markButtons();
    applyStyle();
  }));
  document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.tab !== view.tab) showTab(b.dataset.tab);
  }));
  document.querySelectorAll(".bottom-nav button").forEach((b) => b.addEventListener("click", () => setPage(b.dataset.view)));
  // «Войти через MAX» ведёт в мини-приложение (панель): там вход по данным MAX или по ссылке из бота
  $("login").addEventListener("click", () => { location.href = "../app/"; });
  window.addEventListener("message", (e) => {
    if (e.origin === location.origin && e.data && e.data.type === "fyrys-session") refreshMe();
  });
  $("locked-ok").addEventListener("click", closeLocked);
  // «Обновление в разработке»: при каждом входе, до нажатия «Ок» (в этой вкладке)
  let devSeen = false;
  try { devSeen = sessionStorage.getItem("fyrys-dev-ok") === "1"; } catch (e) { /* приватный режим */ }
  if (!devSeen) {
    $("dev-notice").hidden = false;
  }
  $("dev-ok").addEventListener("click", () => {
    $("dev-notice").hidden = true;
    try { sessionStorage.setItem("fyrys-dev-ok", "1"); } catch (e) { /* приватный режим */ }
  });
  $("locked-info").addEventListener("click", (e) => { if (e.target === e.currentTarget) closeLocked(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("locked-info").hidden) closeLocked(); });
  ["l-bot", "b-buy", "b-sell", "locked-bot"].forEach((id) => {
    const a = $(id);
    if (BOT) a.href = BOT; else a.hidden = true;
  });
  markButtons();
  applyStyle();
  setPage(view.page);
  clock();
  setInterval(clock, 1000);

  if (!API) {
    const n = $("notice");
    n.hidden = false;
    n.textContent = "Сайт ещё не подключён к боту: укажите адрес API в config.js (apiBase).";
    statusEl.textContent = "";
    return;
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      refreshCandles().then(ok, fail);
      refreshStats().catch(() => {});
      refreshTab().catch(() => {});
    }
  });

  switchTf(view.tf);                   // первая загрузка (с запасным «1 час», если «15 мин» ещё нет в кэше)
  loop("stats", refreshStats, () => EVERY.stats, null, true);
  loop("state", refreshState, () => EVERY.state);
  refreshMe();
  setInterval(() => { if (!document.hidden) refreshMe(); }, 30000);
  showTab(view.tab);
})();
