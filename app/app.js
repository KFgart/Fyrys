// Панель Fyrys (админам — настройки, участникам — просмотр доступа команд): мини-приложение MAX (вход по данным запуска) или сайт (одноразовая ссылка из лички).
// Все данные — от API бота (config.js → apiBase). Тексты из чатов выводятся только через textContent.
(function () {
  "use strict";
  const cfg = window.FYRYS || {};
  const API = String(cfg.apiBase || "").replace(/\/+$/, "");
  const WA = window.WebApp || null;
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* приватный режим */ } },
  };
  const sess = {
    get() { try { return JSON.parse(sessionStorage.getItem("fyrys-panel") || "null"); } catch (e) { return null; } },
    set(v) { try { sessionStorage.setItem("fyrys-panel", JSON.stringify(v)); } catch (e) { /* приватный режим */ } },
    clear() { try { sessionStorage.removeItem("fyrys-panel"); } catch (e) { /* приватный режим */ } },
  };
  const state = { session: null, chats: [], chat: null, filter: "all", loginTried: false };
  const COLORS = ["#2f6bff", "#18945a", "#e2557a", "#a25ce6", "#e08a1e", "#1aa3b8", "#6b7484"];

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function toast(text, bad) {
    const t = $("toast");
    t.textContent = text;
    t.className = "toast" + (bad ? " bad" : "");
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 3200);
  }
  const rankText = (v) => (v > 6 ? "Выкл" : v === 0 ? "Всем" : "с " + v);

  // ---------- API ----------
  async function api(op, body) {
    const payload = Object.assign({}, body || {});
    if (op !== "login") payload.s = state.session && state.session.s;
    let r;
    try {
      r = await fetch(API + "/panel/api/" + op, { method: "POST", headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: JSON.stringify(payload) });
    } catch (e) {
      throw new Error("Нет связи с ботом. Проверьте интернет и попробуйте ещё раз.");
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = new Error(j.error || "Бот не ответил — попробуйте через минуту.");
      err.relogin = !!j.relogin;
      throw err;
    }
    return j;
  }
  async function call(op, body) {
    try {
      return await api(op, body);
    } catch (e) {
      if (e.relogin && op !== "login") {
        sess.clear();
        state.session = null;
        if (await login()) return api(op, body);     // сессия кончилась — входим заново и повторяем
      }
      throw e;
    }
  }

  // ---------- Вход ----------
  function showLogin(text, withBot) {
    show("login");
    $("login-text").textContent = text;
    const b = $("login-bot");
    b.hidden = !(withBot && cfg.botUrl);
    if (cfg.botUrl) b.href = cfg.botUrl;
  }
  // quiet — вход в фоне (открыта вкладка «Курс» или «Furs AI»): при ошибке экран входа не показываем
  async function login(quiet) {
    const params = new URLSearchParams(window.location.search);
    const t = params.get("t");
    let body = null;
    if (t) {
      body = { t };
      history.replaceState(null, "", window.location.pathname + window.location.hash);   // ссылку из адреса убираем
    } else if (WA && WA.initData) {
      body = { init_data: WA.initData };
    } else if (state.launchFragment) {
      body = { init_data: state.launchFragment };     // данные запуска из адреса (#WebAppData=…)
    }
    if (!body) {
      state.loginError = "Откройте панель из бота: напишите ему в личку «панель». В MAX нажмите «🛠 Открыть панель», " +
        "в браузере — «🌐 Открыть в браузере».";
      if (!quiet) showLogin(state.loginError, true);
      return false;
    }
    try {
      state.session = await api("login", body);
      sess.set(state.session);
      // открыли кнопкой «🛠 Открыть панель» из чата — сразу этот чат
      // (если человек уже не выбрал раздел сам: чат, «Курс» или «Furs AI»)
      if (state.session.open && !/^#(c=-?\d{1,19}|kurs|ai)$/.test(location.hash)) {
        history.replaceState(null, "", "#c=" + state.session.open);
      }
      notifyKurs();
      return true;
    } catch (e) {
      state.loginError = e.message;
      if (!quiet) showLogin(e.message, true);
      return false;
    }
  }
  // Страница курса (вкладка «Курс») берёт сессию из этой же вкладки — сообщаем ей, что вход выполнен
  function notifyKurs() {
    const f = document.querySelector(".kurs-frame");
    if (f && f.contentWindow) f.contentWindow.postMessage({ type: "fyrys-session" }, location.origin);
  }

  // ---------- Экраны ----------
  function show(view) {
    ["login", "chats", "chat", "kurs", "ai"].forEach((v) => { $("v-" + v).hidden = v !== view; });
    $("main").classList.toggle("full", view === "kurs");
    const tab = view === "kurs" || view === "ai" ? view : "panel";
    document.querySelectorAll("#tabs button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tab === tab)));
    const inChat = view === "chat";
    $("back").hidden = !inChat;
    if (WA && WA.BackButton) {
      try { if (inChat) WA.BackButton.show(); else WA.BackButton.hide(); } catch (e) { /* старая версия MAX */ }
    }
    window.scrollTo(0, 0);
    if (view === "kurs") {           // на «Курсе» прокручивается сама страница курса — по ней и решаем
      const f = document.querySelector(".kurs-frame");
      try { onScrollY(f && f.contentWindow ? f.contentWindow.scrollY : 0); } catch (e) { setCollapsed(false); }
    } else {
      setCollapsed(false);
    }
  }
  function setBar(title, sub) {
    $("bar-title").textContent = title;
    $("bar-sub").textContent = sub || "";
  }

  async function openChats() {
    setBar("Панель", state.session ? state.session.user.name : "");
    show("chats");
    const box = $("chats");
    if (!state.chats.length) box.textContent = "Загружаем чаты…";
    try {
      state.chats = (await call("chats")).chats || [];
    } catch (e) {
      box.textContent = e.message;
      return;
    }
    box.textContent = "";
    $("chats-empty").hidden = state.chats.length > 0;
    let group = null;
    state.chats.forEach((c, i) => {
      const g = c.rank >= 1 ? "admin" : "member";        // сначала чаты, где вы админ, потом — где участник
      if (g !== group) {
        group = g;
        box.append(el("p", "group", g === "admin" ? "Где вы админ" : "Где вы участник"));
      }
      const b = el("button", "chat");
      b.type = "button";
      const ava = el("span", "ava", (c.channel ? "📢" : (c.title.trim()[0] || "#").toUpperCase()));
      ava.style.background = COLORS[i % COLORS.length];
      const txt = el("span", "txt");
      txt.append(el("b", null, c.title), el("span", null, (c.channel ? "Канал · " : "") + c.rank_name));
      b.append(ava, txt, el("span", "rank-badge", String(c.rank)), el("span", "chev", "›"));
      b.addEventListener("click", () => { location.hash = "c=" + c.id; });
      box.append(b);
    });
  }

  async function openChat(id) {
    show("chat");
    const known = state.chats.find((c) => c.id === id);
    setBar(known ? known.title : "Чат", "Доступ команд");
    $("c-title").textContent = known ? known.title : "Загружаем…";
    $("cmds").textContent = "";
    let d;
    try {
      d = await call("chat", { chat: id });
    } catch (e) {
      $("c-title").textContent = e.message;
      $("c-rights").textContent = "";
      return;
    }
    state.chat = d;
    setBar(d.chat.title, "Доступ команд");
    $("c-title").textContent = d.chat.title;
    $("c-rank").textContent = String(d.rank);
    $("c-rank-name").textContent = d.rank_name;
    const rights = $("c-rights");
    rights.textContent = "";
    const open = d.commands.filter((c) => c.mine).length;
    rights.append(el("li", null, `✅ Вам доступно команд: ${open} из ${d.commands.length}`));
    rights.append(el("li", null, d.can_edit ? "✏️ Вы можете менять доступ команд в этом чате"
      : `👁 Только просмотр — менять доступ команд можно с ${d.edit_rank} ранга`));
    if (d.can_edit) {
      rights.append(el("li", null, d.can_silent
        ? "🔕 Можно менять тихо, без сообщения в чат"
        : "📣 Каждое ваше изменение бот пишет в чат"));
    }
    if (d.rank >= 1) rights.append(el("li", "muted", `Тихо менять настройки из панели: ${
      d.silent_rank > 6 ? "никому" : d.silent_rank === 6 ? "только создателю" : "с " + d.silent_rank + " ранга"}`));
    $("silent-box").hidden = !d.can_silent;
    $("silent").checked = d.can_silent && store.get("fyrys-panel-silent:" + d.chat.id) === "1";
    $("owner-box").hidden = !d.can_set_silent;
    $("silent-rank").value = String(d.silent_rank);
    renderCmds();
    setSection("access");
  }

  // ---------- Разделы чата: доступ команд, логи, фильтры, админы ----------
  const fDate = new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit",
    hour: "2-digit", minute: "2-digit" });
  const when = (t) => (t ? fDate.format(new Date(Number(t) * 1000)).replace(",", "") + " МСК" : "");
  const SECTION_TITLES = { access: "Доступ команд", logs: "Логи", flt: "Фильтры", admins: "Админы" };
  function setSection(sec) {
    state.section = sec;
    document.querySelectorAll("#sections button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.sec === sec)));
    $("access-tools").hidden = sec !== "access";
    $("log-kinds").hidden = sec !== "logs";
    ["access", "logs", "flt", "admins"].forEach((x) => { $("sec-" + x).hidden = x !== sec; });
    setBar(state.chat ? state.chat.chat.title : "Чат", SECTION_TITLES[sec]);
    if (sec === "logs") loadLogs(true);
    if (sec === "flt") loadFilters();
    if (sec === "admins") loadAdmins();
  }
  function note(box, text) { box.textContent = ""; box.append(el("p", "note", text)); }

  // Логи: ДК — изменения доступа команд и настроек; баны, муты, кики — журнал наказаний
  const PLOG = { ban: ["Бан", "ban"], unban: ["Разбан", "unban"], mute: ["Мут", "mute"], unmute: ["Размут", "unmute"],
    kick: ["Кик", "kick"] };
  state.logKind = "ban";
  async function loadLogs(reset) {
    const d = state.chat;
    if (!d) return;
    const box = $("logs");
    if (reset) { state.logOffset = 0; box.textContent = "Загружаем…"; $("logs-more").hidden = true; }
    const kind = state.logKind;
    let j;
    try {
      j = await call("logs", { chat: d.chat.id, kind, offset: state.logOffset });
    } catch (e) {
      note(box, e.message);
      $("logs-more").hidden = true;
      return;
    }
    if (kind !== state.logKind || state.section !== "logs") return;      // пока грузили, переключили раздел
    if (reset) box.textContent = "";
    if (reset && !j.items.length) box.append(el("p", "note", "Пока пусто."));
    j.items.forEach((i) => box.append(logRow(i, kind)));
    state.logOffset += j.items.length;
    $("logs-more").hidden = !j.more;
  }
  function logRow(i, kind) {
    const row = el("div", "logrow");
    const head = el("div", "head");
    if (kind === "dk") {
      head.append(el("span", "tag dk", "ДК"), el("b", null, i.what || "—"));
      row.append(head, el("p", "why", `${i.from === null || i.from === undefined ? "по умолчанию" : i.from} → ${i.to}`),
        el("p", null, `Кто: ${i.who} · ${when(i.t)}`));
      return row;
    }
    const [label, cls] = PLOG[i.kind] || [i.kind, "kick"];
    head.append(el("span", "tag " + cls, label), el("b", null, i.target));
    row.append(head);
    if (i.reason) row.append(el("p", "why", "Причина: " + i.reason));
    if (i.kind === "mute" || i.kind === "ban") row.append(el("p", null, i.until ? "До " + when(i.until) : "Навсегда"));
    row.append(el("p", null, `Кто: ${i.who} · ${when(i.t)}`));
    return row;
  }

  // Фильтры чата (как команда «фильтры»)
  const FLT = [
    ["caps", "Капс", "Сообщения, где много заглавных букв.", [["pct", "% заглавных", 50, 100], ["min", "от букв", 1, 500]]],
    ["stickers", "Стикеры", "1 — стикеры запрещены, N — не больше N−1 подряд.", [["n", "N", 1, 20]]],
    ["voice", "Голосовые", "Голосовые сообщения и кружки.", []],
    ["mat", "Маты", "Сообщения с матом.", []],
    ["slow", "Медленный режим", "Не больше N сообщений за указанное время.", [["n", "сообщений", 1, 100], ["sec", "за секунд", 5, 86400]]],
  ];
  async function loadFilters() {
    const d = state.chat;
    const box = $("flt");
    box.textContent = "Загружаем…";
    let j;
    try {
      j = await call("filters", { chat: d.chat.id });
    } catch (e) {
      note(box, e.message);
      return;
    }
    state.flt = j;
    box.textContent = "";
    box.append(el("p", "note", j.can_edit
      ? "Нарушителю — удаление сообщения и варн. Наказание меняется триггерами в чате: «+триггер капс», «стикеры», «гс», «маты», «мр». Модераторов фильтры не трогают."
      : `Только просмотр — менять фильтры можно с ${j.edit_rank} ранга.`));
    FLT.forEach((f) => box.append(fltCard(f, j.filters[f[0]], j.can_edit)));
  }
  function fltCard(f, v, canEdit) {
    const [key, title, desc, params] = f;
    const card = el("div", "fcard");
    const top = el("div", "top");
    top.append(el("b", null, title));
    const sw = el("label", "switch");
    const on = el("input");
    on.type = "checkbox";
    on.checked = v.on;
    on.disabled = !canEdit;
    on.setAttribute("aria-label", title);
    sw.append(on, el("span", "slider"));
    top.append(sw);
    card.append(top, el("p", "desc", desc));
    const inputs = {};
    if (params.length) {
      const box = el("div", "params");
      params.forEach(([name, label, lo, hi]) => {
        const l = el("label", null, label);
        const i = el("input");
        i.type = "number"; i.min = lo; i.max = hi; i.value = v[name]; i.disabled = !canEdit; i.inputMode = "numeric";
        inputs[name] = i;
        l.append(i);
        box.append(l);
      });
      if (canEdit) {
        const b = el("button", "btn small", "Сохранить");
        b.type = "button";
        b.addEventListener("click", () => saveFilter(f, true, inputs, card));
        box.append(b);
      }
      box.hidden = !v.on;
      card.append(box);
    }
    on.addEventListener("change", () => saveFilter(f, on.checked, inputs, card));
    return card;
  }
  async function saveFilter(f, on, inputs, card) {
    const key = f[0];
    const body = { chat: state.chat.chat.id, what: key, on, silent: !!(state.flt.can_silent && $("silent").checked) };
    Object.entries(inputs).forEach(([k, i]) => { body[k] = Number(i.value); });
    card.classList.add("saving");
    try {
      const r = await call("filter_set", body);
      state.flt.filters[key] = r.filter;
      toast(r.notified ? "Сохранено — бот напишет об этом в чат" : "Сохранено");
    } catch (e) {
      toast(e.message, true);
    }
    card.replaceWith(fltCard(f, state.flt.filters[key], state.flt.can_edit));
  }

  // Админы чата: снимать младших — с ранга «снятие админов в панели» (по умолчанию 4)
  async function loadAdmins() {
    const d = state.chat;
    const box = $("admins");
    box.textContent = "Загружаем…";
    let j;
    try {
      j = await call("admins", { chat: d.chat.id });
    } catch (e) {
      note(box, e.message);
      return;
    }
    box.textContent = "";
    box.append(el("p", "note", j.can_remove
      ? "Вы можете снимать админов младше вас по рангу. Бот напишет об этом в чат."
      : `Снимать младших админов можно с ${j.remove_rank} ранга.`));
    if (!j.admins.length) box.append(el("p", "note", "Админов пока нет."));
    j.admins.forEach((a, i) => box.append(admRow(a, i)));
  }
  function admRow(a, i) {
    const row = el("div", "adm");
    const ava = el("span", "ava", (a.name.trim()[0] || "?").toUpperCase());
    ava.style.background = COLORS[i % COLORS.length];
    const txt = el("div", "txt");
    txt.append(el("b", null, a.name + (a.me ? " (вы)" : "")), el("span", null, a.rank_name));
    row.append(ava, txt, el("span", "rank-badge", String(a.rank)));
    if (a.can_remove) {
      const b = el("button", "btn small danger", "Снять");
      b.type = "button";
      let armed = false;
      let timer;
      const reset = () => { armed = false; b.textContent = "Снять"; b.classList.remove("sure"); b.disabled = false; };
      b.addEventListener("click", async () => {
        if (!armed) {                      // второе нажатие подтверждает: случайно не снимешь
          armed = true;
          b.textContent = "Точно снять?";
          b.classList.add("sure");
          timer = setTimeout(reset, 4000);
          return;
        }
        clearTimeout(timer);
        b.disabled = true;
        try {
          await call("admin_remove", { chat: state.chat.chat.id, user: a.id });
          toast("Снят(а) с должности — бот напишет об этом в чат");
          loadAdmins();
        } catch (e) {
          toast(e.message, true);
          reset();
        }
      });
      row.append(b);
    }
    return row;
  }

  // ---------- Команды ----------
  function rankOptions(c) {
    const opts = [];
    const min = (c.key === "ban" || c.key === "mute") ? 1 : 0;     // как у «дк»: бан и мут — не ниже 1 ранга
    for (let v = min; v <= 6; v++) opts.push([String(v), v === 0 ? "Всем" : "С " + v + " ранга"]);
    opts.push(["7", "Выключена"]);
    opts.push(["default", "По умолч.: " + rankText(c.default).toLowerCase()]);
    return opts;
  }
  function cmdRow(c) {
    const d = state.chat;
    const row = el("div", "cmd");
    row.append(el("span", "st " + (c.mine ? "yes" : "no"), c.mine ? "✓" : "✕"));
    const txt = el("div", "txt");
    const name = el("b", null, c.name);
    txt.append(name);
    let sub = `№ ${c.n} · ` + (c.rank > 6 ? "выключена" : c.rank === 0 ? "доступна всем" : `с ${c.rank} ранга`);
    if (!c.custom) sub += " (по умолчанию)";
    const s = el("span", null, sub);
    if (c.ldk) s.append(el("span", "ldk", c.ldk === "open" ? "лично открыта" : "лично закрыта"));
    txt.append(s);
    row.append(txt);
    if (d.can_edit) {
      const sel = el("select");
      sel.setAttribute("aria-label", "Доступ к команде «" + c.name + "»");
      rankOptions(c).forEach(([v, label]) => { const o = el("option", null, label); o.value = v; sel.append(o); });
      sel.value = c.custom ? String(c.rank) : "default";
      sel.addEventListener("change", () => save(c, sel, row));
      row.append(sel);
    } else {
      row.append(el("span", "val", rankText(c.rank)));
    }
    return row;
  }
  function renderCmds() {
    const d = state.chat;
    if (!d) return;
    const q = $("q").value.trim().toLowerCase();
    const hideAll = $("hide-all").checked;
    const box = $("cmds");
    box.textContent = "";
    let shown = 0;
    d.commands.forEach((c) => {
      if (q && !c.name.toLowerCase().includes(q) && String(c.n) !== q) return;
      if (hideAll && c.rank === 0 && c.ldk !== "closed") return;
      if (state.filter === "yes" && !c.mine) return;
      if (state.filter === "no" && c.mine) return;
      box.append(cmdRow(c));
      shown++;
    });
    $("count").textContent = `Показано ${shown} из ${d.commands.length}`;
  }
  async function save(c, sel, row) {
    const d = state.chat;
    const value = sel.value === "default" ? "default" : Number(sel.value);
    const silent = d.can_silent && $("silent").checked;
    row.classList.add("saving");
    sel.disabled = true;
    try {
      const r = await call("set", { chat: d.chat.id, key: c.key, value, silent });
      Object.assign(c, r.command);
      toast(r.notified ? "Сохранено — бот напишет об этом в чат" : "Сохранено тихо");
    } catch (e) {
      toast(e.message, true);
    }
    const fresh = cmdRow(c);
    row.replaceWith(fresh);
  }

  // ---------- Курс и Furs AI ----------
  function openKurs() {
    setBar("Курс ириски", "Ириска / RUB");
    show("kurs");
    const box = $("v-kurs");
    if (!box.firstChild) {          // страница курса грузится один раз и дальше живёт в фоне
      const f = el("iframe", "kurs-frame");
      f.src = "../kurs/?embed=1";
      f.title = "Курс ириски";
      f.addEventListener("load", () => {
        try {
          const w = f.contentWindow;     // та же страница сайта — её прокрутку видно отсюда
          w.addEventListener("scroll", () => { if (!$("v-kurs").hidden) onScrollY(w.scrollY); }, { passive: true });
        } catch (e) { /* чужой адрес — шапка просто не сворачивается */ }
      });
      box.append(f);
    }
  }
  function openAi() {
    setBar("Furs AI", "В разработке");
    show("ai");
  }

  // ---------- Запуск ----------
  // Разделы панели в адресе: пусто (список), #c=<чат>, #kurs, #ai. Всё остальное после «#» — не наше.
  const isRoute = (h) => /^(#?|#c=-?\d{1,19}|#kurs|#ai)$/.test(h || "");
  let loginWait = null;
  async function ensureLogin(quiet) {
    if (state.session) return true;
    if (!loginWait) loginWait = login(quiet).finally(() => { loginWait = null; });
    return loginWait;
  }
  async function route() {
    const h = location.hash;
    if (h === "#kurs") return openKurs();
    if (h === "#ai") return openAi();
    if (!(await ensureLogin())) {
      // вход шёл в фоне (без экрана входа) и не удался — показываем причину
      if ($("v-login").hidden && !/^#(kurs|ai)$/.test(location.hash)) showLogin(state.loginError || "Не удалось войти.", true);
      return;
    }
    const m = /^#c=(-?\d{1,19})$/.exec(location.hash);
    if (m) openChat(m[1]); else if (location.hash !== "#kurs" && location.hash !== "#ai") openChats();
  }
  // ---------- Шапка: прячется при прокрутке вниз, возвращается у самого верха ----------
  let collapsed = false;
  function headVars() {
    const root = document.documentElement.style;
    const full = $("head").offsetHeight;
    const row = Math.max(0, $("tabs").offsetTop - 8);          // строка с заголовком, без вкладок
    root.setProperty("--head-h", full + "px");
    root.setProperty("--row-h", row + "px");
    root.setProperty("--head-vis", (collapsed ? full - row : full) + "px");
  }
  function setCollapsed(c) {
    if (c === collapsed) return;
    collapsed = c;
    $("head").classList.toggle("collapsed", c);
    headVars();
  }
  function onScrollY(y) {
    if (!collapsed && y > 40) setCollapsed(true);              // пролистали вниз — заголовок уезжает
    else if (collapsed && y <= 4) setCollapsed(false);         // вернулись к самому верху — выезжает обратно
  }
  async function start() {
    if (WA) {
      try { if (WA.ready) WA.ready(); } catch (e) { /* нет в этой версии */ }
      try { if (WA.BackButton) WA.BackButton.onClick(() => { location.hash = ""; }); } catch (e) { /* нет в этой версии */ }
    }
    document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => {
      const want = b.dataset.tab === "panel" ? "" : "#" + b.dataset.tab;
      if (location.hash !== want) location.hash = want; else route();
    }));
    headVars();
    window.addEventListener("resize", headVars);
    window.addEventListener("scroll", () => { if ($("v-kurs").hidden) onScrollY(window.scrollY); }, { passive: true });
    // «Назад» — всегда к списку чатов: панель могли открыть сразу на чате (кнопкой из чата), и истории позади нет
    $("back").addEventListener("click", () => { location.hash = ""; });
    $("q").addEventListener("input", renderCmds);
    document.querySelectorAll("#sections button").forEach((b) => b.addEventListener("click", () => setSection(b.dataset.sec)));
    document.querySelectorAll("#log-kinds button").forEach((b) => b.addEventListener("click", () => {
      state.logKind = b.dataset.k;
      document.querySelectorAll("#log-kinds button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      loadLogs(true);
    }));
    $("logs-more").addEventListener("click", () => loadLogs(false));
    $("hide-all").checked = store.get("fyrys-panel-hideall") === "1";
    $("hide-all").addEventListener("change", () => { store.set("fyrys-panel-hideall", $("hide-all").checked ? "1" : "0"); renderCmds(); });
    document.querySelectorAll("#seg button").forEach((b) => b.addEventListener("click", () => {
      state.filter = b.dataset.f;
      document.querySelectorAll("#seg button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      renderCmds();
    }));
    $("silent").addEventListener("change", () => {
      if (state.chat) store.set("fyrys-panel-silent:" + state.chat.chat.id, $("silent").checked ? "1" : "0");
    });
    $("silent-rank").addEventListener("change", async () => {
      const d = state.chat;
      const sel = $("silent-rank");
      sel.disabled = true;
      try {
        const r = await call("silent", { chat: d.chat.id, value: Number(sel.value), silent: d.can_silent && $("silent").checked });
        toast("Сохранено");
        d.silent_rank = r.silent_rank;
        await openChat(d.chat.id);
      } catch (e) {
        toast(e.message, true);
        sel.value = String(d.silent_rank);
      }
      sel.disabled = false;
    });
    window.addEventListener("hashchange", route);

    if (!API) { showLogin("Панель ещё не подключена к боту.", false); return; }
    // MAX передаёт данные запуска в адресе после «#» (WebAppData=…, WebAppStartParam=…). Раньше панель считала это
    // «уже открытым разделом» и не переходила в чат из кнопки — показывала общий список. Теперь данные запуска
    // разбираются отдельно, а в адресе остаётся только раздел панели.
    const launch = /WebApp/.test(location.hash) ? new URLSearchParams(location.hash.slice(1)) : new URLSearchParams("");
    if (launch.get("WebAppData")) state.launchFragment = location.hash.slice(1);
    const param = (text, key) => { try { return new URLSearchParams(text || "").get(key) || ""; } catch (e) { return ""; } };
    const sp = [WA && WA.initDataUnsafe && WA.initDataUnsafe.start_param, param(WA && WA.initData, "start_param"),
      launch.get("WebAppStartParam"), param(launch.get("WebAppData"), "start_param"),
      new URLSearchParams(location.search).get("WebAppStartParam")]
      .map((v) => String(v || "")).find((v) => /^c-?\d{1,19}$/.test(v)) || "";
    if (!isRoute(location.hash)) history.replaceState(null, "", location.pathname + location.search + (sp ? "#c=" + sp.slice(1) : ""));
    else if (sp && !location.hash) history.replaceState(null, "", "#c=" + sp.slice(1));
    // Сохранённая сессия — только если панель открыл тот же человек (на устройстве могли сменить аккаунт MAX)
    const saved = sess.get();
    const hasLink = new URLSearchParams(window.location.search).get("t");
    const who = WA && WA.initDataUnsafe && WA.initDataUnsafe.user && String(WA.initDataUnsafe.user.id || "");
    if (saved && saved.s && !hasLink && (!who || !saved.user || saved.user.id === who)) state.session = saved;
    // Открыли сразу «Курс» или «Furs AI» — входим в фоне: на странице курса будут баланс и результат покупок
    if (!state.session && /^#(kurs|ai)$/.test(location.hash)) ensureLogin(true);
    route();
  }
  start();
})();
