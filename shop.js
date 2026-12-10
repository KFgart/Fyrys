// Магазин ирисок на сайте: получатель (личная ссылка из бота или ID в MAX), пакет, e-mail для чека → оплата ЮKassa.
// Данные и платёж — через API бота (config.js → apiBase). Карта вводится только на странице ЮKassa.
(function () {
  "use strict";
  const cfg = window.FYRYS || {};
  const API = String(cfg.apiBase || "").replace(/\/+$/, "");
  const $ = (id) => document.getElementById(id);
  const money = (v) => new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v));
  const int = (v) => new Intl.NumberFormat("ru-RU").format(Number(v));
  const price4 = (v) => new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 4, maximumFractionDigits: 4 }).format(Number(v));
  const EMAIL = /^[^@\s<>"',;]{1,64}@[^@\s<>"',;]{1,185}\.[A-Za-zА-Яа-я0-9-]{2,24}$/;

  const state = {
    info: null, token: "", recipient: null, unknownOk: false,
    qty: 0, quote: null, busy: false,
  };

  // ---------- API ----------
  async function get(path) {
    const r = await fetch(API + path, { cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || "Сервис недоступен"); e.data = j; e.status = r.status; throw e; }
    return j;
  }
  async function post(path, body) {
    // text/plain — простой запрос без предварительной проверки CORS
    const r = await fetch(API + path, { method: "POST", headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || "Сервис недоступен"); e.data = j; e.status = r.status; throw e; }
    return j;
  }
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  // ---------- Получатель ----------
  function showLinkRecipient(u) {
    $("who-link").hidden = false;
    $("who-manual").hidden = true;
    $("who-name").textContent = u.name || "игрок";
    $("who-id").textContent = u.id;
  }
  function manualMode() {
    state.token = "";
    state.recipient = null;
    try { sessionStorage.removeItem("fyrys-shop-t"); } catch (e) { /* приватный режим */ }
    $("who-link").hidden = true;
    $("who-manual").hidden = false;
    $("uid").focus();
    checkUid();
  }
  const checkUid = debounce(async () => {
    const raw = $("uid").value.replace(/\s+/g, "");
    const out = $("who-check");
    state.recipient = null;
    state.unknownOk = false;
    $("unknown-ok").checked = false;
    $("unknown-box").hidden = true;
    out.className = "check";
    out.textContent = "";
    if (!raw) { refresh(); return; }
    if (!/^\d{1,19}$/.test(raw)) { out.className = "check bad"; out.textContent = "ID — только цифры."; refresh(); return; }
    out.textContent = "Проверяем…";
    try {
      const u = await get("/iriska/shop/user?id=" + raw);
      if (raw !== $("uid").value.replace(/\s+/g, "")) return;     // пока ждали, ID поменяли
      state.recipient = u;
      try { localStorage.setItem("fyrys-shop-id", raw); } catch (e) { /* приватный режим */ }
      if (u.known) {
        out.className = "check ok";
        out.textContent = "✓ Получатель: " + u.name;
      } else {
        out.className = "check bad";
        out.textContent = "Бот ещё не знает этот ID. Проверьте его: напишите боту «ид».";
        $("unknown-box").hidden = false;
      }
    } catch (e) {
      out.className = "check bad";
      out.textContent = e.message;
    }
    refresh();
  }, 450);

  // ---------- Количество и сумма ----------
  function renderPacks() {
    const box = $("packs");
    box.textContent = "";
    (state.info.packs || []).forEach((p) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pack";
      b.dataset.qty = p.qty;
      b.setAttribute("aria-pressed", "false");
      const q = document.createElement("b"); q.textContent = int(p.qty) + " 🍬";
      const s = document.createElement("span"); s.textContent = money(p.amount) + " ₽";
      b.append(q, s);
      b.addEventListener("click", () => { $("qty").value = p.qty; setQty(p.qty, p.amount); });
      box.append(b);
    });
    $("limits").textContent = `Один заказ — от ${int(state.info.min_qty)} до ${int(state.info.max_qty)} 🍬 ` +
      `(от ${money(state.info.min_rub)} до ${money(state.info.max_rub)} ₽).`;
  }
  function markPacks() {
    document.querySelectorAll(".pack").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.qty) === state.qty)));
  }
  function setQty(qty, amount) {
    state.qty = qty;
    state.quote = amount ? { qty, amount } : null;
    markPacks();
    if (!amount) quote();
    refresh();
  }
  const quote = debounce(async () => {
    const qty = state.qty;
    if (!qty) return;
    $("qty-err").textContent = "";
    try {
      const q = await get("/iriska/shop/quote?qty=" + qty);
      if (qty === state.qty) state.quote = q;
    } catch (e) {
      if (qty === state.qty) { state.quote = null; $("qty-err").textContent = e.message; }
    }
    refresh();
  }, 350);

  // ---------- Кнопка оплаты ----------
  function ready() {
    const who = state.token ? !!state.recipient : !!(state.recipient && (state.recipient.known || state.unknownOk));
    return who && state.quote && EMAIL.test($("email").value.trim()) && $("agree").checked && !state.busy &&
      state.info && state.info.enabled;
  }
  function refresh() {
    const q = state.quote;
    $("sum").textContent = q ? money(q.amount) + " ₽" : "—";
    $("sum-qty").textContent = q ? "за " + int(q.qty) + " 🍬" : "";
    const btn = $("pay");
    btn.disabled = !ready();
    btn.textContent = state.busy ? "Создаём заказ…" : q ? "Оплатить " + money(q.amount) + " ₽" : "Оплатить";
  }
  function showError(text, payUrl) {
    const el = $("err");
    el.hidden = !text;
    el.textContent = text || "";
    const cont = $("continue");
    cont.hidden = !payUrl;
    if (payUrl) cont.href = payUrl;
  }
  async function pay() {
    if (!ready()) return;
    showError("");
    state.busy = true;
    refresh();
    const body = { qty: state.qty, email: $("email").value.trim(), agree: true };
    if (state.token) body.t = state.token;
    else { body.id = $("uid").value.replace(/\s+/g, ""); if (state.unknownOk) body.confirm_unknown = true; }
    try {
      const o = await post("/iriska/shop/order", body);
      try { localStorage.setItem("fyrys-shop-last", o.id); } catch (e) { /* приватный режим */ }
      window.location.href = o.pay_url;
      return;
    } catch (e) {
      const d = e.data || {};
      if (d.need_confirm) { $("unknown-box").hidden = false; }
      showError(e.message, d.order && d.order.pay_url);
    }
    state.busy = false;
    refresh();
  }

  // ---------- Запуск ----------
  async function start() {
    const params = new URLSearchParams(window.location.search);
    let t = params.get("t") || "";
    try {
      if (t) sessionStorage.setItem("fyrys-shop-t", t); else t = sessionStorage.getItem("fyrys-shop-t") || "";
    } catch (e) { /* приватный режим */ }
    if (params.get("t")) {   // ссылку из адресной строки убираем: случайно не перешлёте её вместе со страницей
      history.replaceState(null, "", window.location.pathname + window.location.hash);
    }
    if (cfg.botUrl) document.querySelectorAll("[data-bot]").forEach((a) => { a.href = cfg.botUrl; });

    $("uid").addEventListener("input", checkUid);
    $("unknown-ok").addEventListener("change", (e) => { state.unknownOk = e.target.checked; refresh(); });
    $("who-change").addEventListener("click", manualMode);
    $("qty").addEventListener("input", () => {
      const v = Math.floor(Number($("qty").value));
      setQty(v > 0 ? v : 0);
    });
    ["email", "agree"].forEach((id) => $(id).addEventListener("input", refresh));
    $("agree").addEventListener("change", refresh);
    $("pay").addEventListener("click", pay);

    if (!API) { showError("Магазин ещё не подключён к боту."); return; }
    try {
      state.info = await get("/iriska/shop/info");
    } catch (e) {
      $("shop-off").hidden = false;
      $("shop-off").textContent = "Не удалось загрузить цены — обновите страницу через минуту. Купить ириски можно и в боте.";
      return;
    }
    document.querySelectorAll("[data-price]").forEach((el) => { el.textContent = price4(state.info.price); });
    renderPacks();
    if (!state.info.enabled) {
      $("shop-off").hidden = false;
      $("shop-off").textContent = "Приём оплаты на сайте через ЮKassa подключается. Пока ириски можно купить в боте.";
    }
    const first = (state.info.packs || []).find((p) => p.qty === 100) || (state.info.packs || [])[0];
    if (first) { $("qty").value = first.qty; setQty(first.qty, first.amount); }

    if (t) {
      try {
        const u = await get("/iriska/shop/user?t=" + encodeURIComponent(t));
        state.token = t;
        state.recipient = u;
        showLinkRecipient(u);
      } catch (e) {
        manualMode();
        $("who-check").className = "check bad";
        $("who-check").textContent = e.message;
      }
    } else {
      try { const saved = localStorage.getItem("fyrys-shop-id"); if (saved) { $("uid").value = saved; checkUid(); } }
      catch (e) { /* приватный режим */ }
    }
    refresh();
  }
  start();
})();
