// Живой график ириски. Данные — готовые файлы на VPS (/iriska/api/state.json, /iriska/api/candles/<tf>.json),
// которые раз в 2 секунды обновляет служба iriska-cache; если их нет — прямой API бота.
(() => {
  "use strict";

  const LC = window.LightweightCharts;
  const cfg = window.FYRYS || {};
  const params = new URLSearchParams(location.search);
  const API = (params.get("api") || cfg.apiBase || "").trim().replace(/\/+$/, "");

  // Таймфреймы бота: сколько свечей грузить и как часто обновлять
  const TF = {
    "15s": { label: "15 сек", short: "15с", limit: 480, every: 3000, seconds: true },
    "1m": { label: "1 мин", short: "1м", limit: 720, every: 5000 },
    "1h": { label: "1 час", short: "1ч", limit: 720, every: 30000 },
    "1d": { label: "24 часа", short: "24ч", limit: 365, every: 60000, dateOnly: true },
    "1w": { label: "Неделя", short: "Нед", limit: 260, every: 60000, dateOnly: true },
    "1M": { label: "Месяц", short: "Мес", limit: 120, every: 60000, dateOnly: true },
  };
  const PERIODS = [["15m", "15 мин"], ["1h", "1 ч"], ["24h", "24 ч"], ["7d", "Неделя"], ["30d", "Месяц"]];
  const C = { up: "#26a69a", down: "#ef5350", text: "#d7dde4", muted: "#8a94a3", grid: "#1c232c" };
  const STATE_EVERY = 5000;
  const VISIBLE_BARS = 120;

  const $ = (id) => document.getElementById(id);
  const store = {
    get(k, d) { try { return localStorage.getItem(k) || d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* приватный режим */ } },
  };

  const view = {
    tf: TF[params.get("tf")] ? params.get("tf") : (TF[store.get("irk-tf")] ? store.get("irk-tf") : "1h"),
    style: (params.get("style") || store.get("irk-style", "candles")) === "line" ? "line" : "candles",
    bars: [], byTime: new Map(), gen: 0, candleTimer: null, stateTimer: null, failures: 0,
  };

  // ---------- Форматирование (время — московское) ----------
  const fmt4 = (v) => Number(v).toFixed(4);
  const rub = (v) => Math.round(Math.abs(v)).toLocaleString("ru-RU") + " ₽";
  const dtf = (opts) => new Intl.DateTimeFormat("ru-RU", Object.assign({ timeZone: "Europe/Moscow" }, opts));
  const fTime = dtf({ hour: "2-digit", minute: "2-digit" });
  const fTimeSec = dtf({ hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const fDay = dtf({ day: "2-digit", month: "2-digit" });
  const fDayYear = dtf({ day: "2-digit", month: "2-digit", year: "2-digit" });
  const fMonth = dtf({ month: "short", year: "numeric" });
  const fFull = dtf({ day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const fFullSec = dtf({ day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });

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

  function pct(v) {
    if (v === null || v === undefined || v === "") return { text: "—", cls: "flat" };
    const n = Number(v);
    const r = Math.round(Math.abs(n) * 100) / 100;
    if (!r) return { text: "0.00%", cls: "flat" };
    return { text: (n > 0 ? "▲ " : "▼ ") + r.toFixed(2) + "%", cls: n > 0 ? "up" : "down" };
  }

  // ---------- График ----------
  const chartEl = $("chart");
  const chart = LC.createChart(chartEl, {
    autoSize: true,
    layout: {
      background: { type: LC.ColorType.Solid, color: "transparent" },
      textColor: C.muted,
      fontSize: 12,
      fontFamily: getComputedStyle(document.body).fontFamily,
      panes: { separatorColor: C.grid, separatorHoverColor: "rgba(138,148,163,0.15)", enableResize: false },
    },
    grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
    rightPriceScale: { borderColor: C.grid },
    timeScale: { borderColor: C.grid, timeVisible: true, secondsVisible: false, rightOffset: 3, tickMarkFormatter: tickMark },
    crosshair: { mode: LC.CrosshairMode.Normal },
    localization: { locale: "ru-RU", timeFormatter: (t) => barTimeText(t) },
  });

  const priceFormat = { type: "price", precision: 4, minMove: 0.0001 };
  const candles = chart.addSeries(LC.CandlestickSeries, {
    upColor: C.up, downColor: C.down, wickUpColor: C.up, wickDownColor: C.down, borderVisible: false, priceFormat,
  });
  const line = chart.addSeries(LC.AreaSeries, {
    lineColor: C.up, topColor: "rgba(38,166,154,0.22)", bottomColor: "rgba(38,166,154,0)", lineWidth: 2, priceFormat,
  });
  // Объём — отдельная панель под ценой: покупки вверх, продажи и обмены вниз (рубли)
  const volFormat = { type: "custom", formatter: (v) => rub(v), minMove: 1 };
  const buyVol = chart.addSeries(LC.HistogramSeries, {
    color: "rgba(38,166,154,0.75)", priceFormat: volFormat, priceLineVisible: false, lastValueVisible: false,
  }, 1);
  const sellVol = chart.addSeries(LC.HistogramSeries, {
    color: "rgba(239,83,80,0.75)", priceFormat: volFormat, priceLineVisible: false, lastValueVisible: false,
  }, 1);
  const volPane = chart.panes()[1];
  if (volPane) volPane.setHeight(80);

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

  // ---------- Подпись под курсором и таблица ----------
  const legendEl = $("legend");
  function legend(b) {
    if (!b) { legendEl.innerHTML = "&nbsp;"; return; }
    const ch = b.open ? (b.close / b.open - 1) * 100 : 0;
    const p = pct(ch);
    legendEl.textContent = "";
    const parts = [
      [barTimeText(b.time), null],
      ["О ", fmt4(b.open)], ["Макс ", fmt4(b.high)], ["Мин ", fmt4(b.low)], ["З ", fmt4(b.close)],
    ];
    parts.forEach(([label, value], i) => {
      if (i) legendEl.append(" · ");
      if (value === null) { legendEl.append(label); return; }
      legendEl.append(label);
      const v = document.createElement("b");
      v.textContent = value;
      legendEl.append(v);
    });
    const d = document.createElement("span");
    d.className = p.cls;
    d.textContent = " " + p.text;
    legendEl.append(d);
    if (b.buy || b.sell) legendEl.append(` · покупки ${rub(b.buy)} · продажи ${rub(b.sell)}`);
  }

  chart.subscribeCrosshairMove((param) => {
    const b = param && param.time !== undefined ? view.byTime.get(param.time) : null;
    legend(b || view.bars[view.bars.length - 1]);
  });

  function table() {
    const tb = $("rows");
    tb.textContent = "";
    view.bars.slice(-12).reverse().forEach((b) => {
      const tr = document.createElement("tr");
      [barTimeText(b.time), fmt4(b.open), fmt4(b.high), fmt4(b.low), fmt4(b.close), rub(b.buy), rub(b.sell)]
        .forEach((v) => { const td = document.createElement("td"); td.textContent = v; tr.append(td); });
      tb.append(tr);
    });
  }

  // ---------- Данные ----------
  // Где брать данные: готовые файлы на VPS (сколько бы людей ни смотрели, бот получает одни и те же запросы)
  // или напрямую у бота. Если адрес отвечает 404, сайт сам переключается на другой способ.
  let STATIC = cfg.apiStatic !== false;
  const PATHS = {
    true: {
      state: () => "/iriska/api/state.json",
      full: (tf) => `/iriska/api/candles/${tf}.json`,
      tail: (tf) => `/iriska/api/candles/${tf}-tail.json`,
    },
    false: {
      state: () => "/iriska/api/state",
      full: (tf) => `/iriska/api/candles?tf=${tf}&limit=${TF[tf].limit}`,
      tail: (tf) => `/iriska/api/candles?tf=${tf}&limit=3`,
    },
  };
  async function api(kind, tf) {
    let mode = STATIC;
    for (let attempt = 0; ; attempt++) {
      let r;
      try {
        r = await fetch(API + PATHS[mode][kind](tf), { cache: "no-store" });
      } catch (e) {
        // Ответ без разрешения CORS (например, 404 от бота) браузер не показывает — пробуем другой способ
        if (attempt === 0) { mode = !mode; continue; }
        throw e;
      }
      if (r.status === 404 && attempt === 0) { mode = !mode; continue; }
      if (!r.ok) throw new Error("HTTP " + r.status);
      STATIC = mode;   // запоминаем способ, который сработал
      return r.json();
    }
  }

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
    if (bars.length > VISIBLE_BARS) {
      chart.timeScale().setVisibleLogicalRange({ from: bars.length - VISIBLE_BARS, to: bars.length + 2 });
    } else {
      chart.timeScale().fitContent();
    }
    paintLine();
    legend(bars[bars.length - 1]);
    table();
  }

  // Обновление: последние 3 свечи. Если между ними и уже загруженными есть разрыв
  // (вкладка была в фоне) — грузим всё заново.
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
    table();
  }

  async function refreshState() {
    const st = await api("state");
    $("price").textContent = fmt4(st.price);
    document.title = `${fmt4(st.price)} ₽ — Ириска · Fyrys`;
    const d = pct(st.change_24h_pct);
    const delta = $("delta24");
    delta.className = "hero-delta " + d.cls;
    delta.textContent = st.change_24h_pct === null || st.change_24h_pct === undefined ? "" : `${d.text} за 24 ч`;
    const ul = $("changes");
    ul.textContent = "";
    const ch = st.changes || {};
    if (PERIODS.some(([k]) => ch[k] !== null && ch[k] !== undefined)) {
      PERIODS.forEach(([k, label]) => {
        const p = pct(ch[k]);
        const li = document.createElement("li");
        li.append(label);
        const b = document.createElement("b");
        b.className = p.cls;
        b.textContent = p.text;
        li.append(b);
        ul.append(li);
      });
    }
    $("f-rate").textContent = `${Number(st.exchange_rate_fyrys || 100).toLocaleString("ru-RU")} 🪙`;
    $("f-fee").textContent = `${Number(st.sell_fee_pct || 0).toLocaleString("ru-RU", { maximumFractionDigits: 2 })}%`;
    $("f-max").textContent = rub(st.max_order_rub || 0);
    $("facts").hidden = false;
    if (st.disclaimer) $("disclaimer").textContent = st.disclaimer;
  }

  // ---------- Статус и циклы обновления ----------
  const statusEl = $("status");
  function ok() {
    view.failures = 0;
    statusEl.className = "status";
    statusEl.textContent = "обновлено в " + fTimeSec.format(new Date()) + " МСК · обновляется само";
  }
  function fail(e) {
    view.failures += 1;
    statusEl.className = "status warn";
    statusEl.textContent = "Нет связи с ботом — повторю через несколько секунд.";
    if (view.failures === 1) console.warn("API:", e);
  }

  function schedule() {
    clearTimeout(view.candleTimer);
    const wait = TF[view.tf].every * (view.failures ? 2 : 1);
    view.candleTimer = setTimeout(async () => {
      if (!document.hidden) {
        try { await refreshCandles(); ok(); } catch (e) { fail(e); }
      }
      schedule();
    }, wait);
  }

  function scheduleState() {
    clearTimeout(view.stateTimer);
    view.stateTimer = setTimeout(async () => {
      if (!document.hidden) {
        try { await refreshState(); } catch (e) { fail(e); }
      }
      scheduleState();
    }, STATE_EVERY * (view.failures ? 2 : 1));
  }

  async function switchTf(tf) {
    view.tf = tf;
    store.set("irk-tf", tf);
    markButtons();
    try { await loadAll(); ok(); } catch (e) { fail(e); }
    schedule();
  }

  function markButtons() {
    document.querySelectorAll("#tfs button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tf === view.tf)));
    document.querySelectorAll("#styles button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.style === view.style)));
  }

  // ---------- Старт ----------
  const tfs = $("tfs");
  Object.entries(TF).forEach(([tf, o]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.tf = tf;
    b.setAttribute("aria-label", o.label);
    const long = document.createElement("span");
    long.className = "l";
    long.textContent = o.label;
    const short = document.createElement("span");
    short.className = "s";
    short.textContent = o.short;
    b.append(long, short);
    b.addEventListener("click", () => { if (tf !== view.tf) switchTf(tf); });
    tfs.append(b);
  });
  document.querySelectorAll("#styles button").forEach((b) => b.addEventListener("click", () => {
    view.style = b.dataset.style;
    store.set("irk-style", view.style);
    markButtons();
    applyStyle();
  }));
  markButtons();
  applyStyle();

  if (cfg.botUrl) {
    const buy = $("buy");
    buy.href = cfg.botUrl;
    buy.hidden = false;
  }

  if (!API) {
    const n = $("notice");
    n.hidden = false;
    n.textContent = "Сайт ещё не подключён к боту: укажите адрес API в docs/config.js (apiBase).";
    statusEl.textContent = "";
    return;
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      refreshCandles().then(ok, fail);
      refreshState().catch(fail);
    }
  });

  Promise.all([loadAll(), refreshState()]).then(ok, fail).finally(() => { schedule(); scheduleState(); });
})();
