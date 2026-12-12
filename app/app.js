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
      err.data = j;
      throw err;
    }
    return j;
  }
  async function call(op, body) {
    try {
      return await api(op, body);
    } catch (e) {
      if (e.data && e.data.need_sub && op !== "login") {
        // подписку на канал проверяют и в уже открытой панели: отписался — экран «Подпишитесь»
        sess.clear();
        state.session = null;
        state.loginError = e.message;
        state.loginSub = e.data;
        showLogin(e.message, true, e.data);
      }
      if (e.relogin && op !== "login") {
        sess.clear();
        state.session = null;
        if (await login()) return api(op, body);     // сессия кончилась — входим заново и повторяем
      }
      throw e;
    }
  }

  // ---------- Вход ----------
  function showLogin(text, withBot, sub) {
    show("login");
    $("login-text").textContent = text;
    const b = $("login-bot");
    b.hidden = !(withBot && cfg.botUrl) || !!sub;
    if (cfg.botUrl) b.href = cfg.botUrl;
    // вход только для подписчиков канала бота: кнопка «Открыть канал» и «Я подписался — войти»
    $("sub-box").hidden = !sub;
    if (sub) {
      const a = $("sub-open");
      a.hidden = !sub.channel_url;
      if (sub.channel_url) a.href = sub.channel_url;
    }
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
      if (state.session.open && !/^#(c=-?\d{1,19}|p=-?\d{1,19}|nets|n=\d{1,9}|kurs|ai)$/.test(location.hash)) {
        history.replaceState(null, "", "#c=" + state.session.open);
      }
      notifyKurs();
      return true;
    } catch (e) {
      state.loginError = e.message;
      state.loginSub = e.data && e.data.need_sub ? e.data : null;
      if (!quiet) showLogin(e.message, true, state.loginSub);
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
    ["login", "chats", "chat", "nets", "net", "post", "kurs", "ai"].forEach((v) => { $("v-" + v).hidden = v !== view; });
    $("main").classList.toggle("full", view === "kurs");
    // экран входа/подписки на вкладке «Курс» или «Furs AI» — подсвечиваем ту вкладку, которую открыли
    const want = view === "login" ? (/^#(kurs|ai)$/.exec(location.hash) || [])[1] : null;
    const tab = view === "kurs" || view === "ai" ? view : (want || "panel");
    document.querySelectorAll("#tabs button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tab === tab)));
    const inChat = view === "chat" || view === "nets" || view === "net" || view === "post";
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
    let j;
    try {
      j = await call("chats");
      state.chats = j.chats || [];
    } catch (e) {
      box.textContent = e.message;
      return;
    }
    box.textContent = "";
    $("chats-empty").hidden = state.chats.length > 0;
    // «+ сетка» — справа от «Где вы админ»: объединить чаты и каналы (с 5 ранга)
    const netBtn = () => {
      const b = el("button", "net-btn", j.nets ? `🔗 Сетки · ${j.nets}` : "＋ Сетка");
      b.type = "button";
      b.addEventListener("click", () => { location.hash = "nets"; });
      return b;
    };
    const hasAdmin = state.chats.some((c) => c.rank >= 1);
    if (j.can_net && !hasAdmin) {
      const g = el("div", "group row");
      g.append(el("span", null, "Сетки"), netBtn());
      box.append(g);
    }
    let group = null;
    state.chats.forEach((c, i) => {
      const g = c.rank >= 1 ? "admin" : "member";        // сначала чаты, где вы админ, потом — где участник
      if (g !== group) {
        group = g;
        if (g === "admin" && j.can_net) {
          const row = el("div", "group row");
          row.append(el("span", null, "Где вы админ"), netBtn());
          box.append(row);
        } else {
          box.append(el("p", "group", g === "admin" ? "Где вы админ" : "Где вы участник"));
        }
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
    $("c-id").textContent = `🆔 ID ${d.channel ? "канала" : "чата"}: ${d.chat.id} · скопировать`;
    $("c-id").dataset.id = d.chat.id;
    $("c-rank-name").textContent = d.rank_name;
    const rights = $("c-rights");
    rights.textContent = "";
    const open = d.commands.filter((c) => c.mine).length;
    rights.append(el("li", null, `✅ Вам доступно команд: ${open} из ${d.commands.length}`));
    const delegated = d.commands.filter((c) => c.can_set).length;
    rights.append(el("li", null, d.can_edit ? "✏️ Вы можете менять доступ команд в этом чате"
      : delegated ? `✏️ Вам доверено менять доступ к командам: ${delegated} (остальные — с ${d.edit_rank} ранга)`
        : `👁 Только просмотр — менять доступ команд можно с ${d.edit_rank} ранга`));
    const protectedN = d.commands.filter((c) => c.editor && c.editor > d.rank).length;
    if (d.can_edit && protectedN) rights.append(el("li", "muted", `🔒 Защищено старшим рангом: ${protectedN} — их доступ вы не меняете`));
    $("ed-mode-box").hidden = !d.can_editors;
    if (!d.can_editors) { state.editorMode = false; $("ed-mode").checked = false; }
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
    // создатель видит блок всегда (даже если выключил сообщения от бота — чтобы включить обратно шестерёнкой)
    const pc = d.post_cfg;
    $("post-box").hidden = !(d.can_post || (pc && pc.can));
    $("post-btn").hidden = !d.can_post;
    $("post-btn").textContent = d.channel ? "✍️ Написать пост" : "✍️ Сообщение от бота";
    $("post-off").hidden = !!d.can_post;
    $("post-off").textContent = d.channel ? "📢 Посты из панели выключены" : "✍️ Сообщения от бота выключены";
    $("post-gear").hidden = !pc;
    if (state.postCfgFor !== d.chat.id) { state.postCfgFor = d.chat.id; postCfgOpen(false); }
    renderPostCfg();
    $("silent-rank").value = String(d.silent_rank);
    renderCmds();
    const acc = $("sec-access");
    if (!acc.querySelector(".sec-head")) acc.prepend(secHead("Доступ команд", "access"));
    setSection("access");
  }

  // ---------- Шестерёнка у «Сообщения от бота» / «Написать пост»: настройки создателя ----------
  function signText(v, channel) {
    if (v <= 0) return channel ? "Посты уходят без подписи." : "Сообщения уходят без подписи — у всех.";
    if (v > 6) return "Подписываются все, даже создатель: внизу «— Имя отправителя».";
    const who = v === 6 ? "создателя" : `${v} ранга и выше`;
    return `Без подписи — у ${who}; у младших внизу будет «— Имя отправителя».`;
  }
  function postCfgOpen(open) {
    $("post-cfg").hidden = !open;
    $("post-gear").setAttribute("aria-expanded", String(!!open));
  }
  function renderPostCfg() {
    const d = state.chat;
    const pc = d && d.post_cfg;
    if (!pc) return;
    const ch = !!d.channel;
    $("post-cfg-title").textContent = ch ? "⚙️ Посты в канал" : "⚙️ Сообщения от бота";
    $("post-gear").setAttribute("aria-label", ch ? "Настройки постов в канал" : "Настройки сообщений от бота");
    $("post-cfg-rank-l").textContent = ch ? "Кто может публиковать посты через панель" : "Кто может писать в чат от имени бота";
    const ranks = [1, 2, 3, 4, 5, 6].map((r) => [r, `с ${r} ранга` + (r === 6 ? " — только создатель" : "")
      + (r === pc.rank_default ? " (по умолч.)" : "")]);
    ranks.push([7, "никому — выключено"]);
    options($("post-cfg-rank"), ranks, pc.rank);
    const signs = [[0, "никого не подписывать" + (pc.sign_default === 0 ? " (по умолч.)" : "")]];
    [6, 5, 4, 3, 2].forEach((r) => signs.push([r, `без подписи с ${r} ранга` + (r === pc.sign_default ? " (по умолч.)" : "")]));
    signs.push([7, "подписывать всех"]);
    options($("post-cfg-sign"), signs, pc.sign);
    $("post-cfg-rank").disabled = !pc.can;
    $("post-cfg-sign").disabled = !pc.can;
    $("post-cfg-note").textContent = pc.can
      ? "Эти настройки меняет только создатель. 5 ранг не включит себе обратно то, что вы выключили."
      : "🔒 Эти настройки меняет только создатель (6 ранг).";
    $("post-cfg-hint").textContent = signText(pc.sign, ch) + (pc.signed && d.can_post ? " Ваши сообщения будут подписаны." : "");
  }
  async function postCfgSave(field) {
    const d = state.chat;
    const sel = $(field === "rank" ? "post-cfg-rank" : "post-cfg-sign");
    const body = { chat: d.chat.id, silent: d.can_silent && $("silent").checked };
    body[field] = Number(sel.value);
    sel.disabled = true;
    try {
      const r = await call("post_cfg", body);
      toast(r.notified ? "Сохранено — бот написал об этом в чат" : "Сохранено");
      await openChat(d.chat.id);
      postCfgOpen(true);
    } catch (e) {
      toast(e.message, true);
      renderPostCfg();
    }
    sel.disabled = !(state.chat.post_cfg && state.chat.post_cfg.can);
  }

  // ---------- Справка «?»: нажали — под пунктом раскрывается пояснение, ещё раз — скрывается ----------
  const HELP = {
    editors: "Режим «Кто меняет доступ»: у каждой команды выбираете, с какого ранга можно менять её доступ. «Как обычно» — с 5 ранга, как раньше.\n\nНапример, поставьте «бан» → «с 6 ранга», чтобы 5 ранг не включил его обратно. Или «дуэль» → «с 3 ранга», чтобы её доступ мог настраивать младший модератор. Младший редактор (ниже 5 ранга) ставит доступ не выше своего ранга и не выключает команду.\n\nНазначать редакторов может создатель (настройка «редактор дк»). Нельзя назначить ранг выше своего и менять пункт, который защищён рангом выше вашего. Команды в чате: «редактор дк бан 6», «редактор дк бан сброс», «редакторы дк» — список.",
    access: "Команды идут от самых нужных к редким: сначала модерация и частые команды, массовые чистки — в самом низу; внутри — по тому, как часто ими пользуются во всех чатах бота. «i» у команды — что она делает и как ею пользоваться.\n\nС какого ранга работает команда в этом чате. «Всем» — любой участник; «С N ранга» — модераторы этого ранга и выше; «Выключена» — никто, даже создатель; «По умолч.» — стандартное значение бота. ✓ — команда доступна вам. «Лично открыта/закрыта» — личный доступ (ЛДК): он важнее ранга. Менять доступ можно с 5 ранга.",
    logs: "ДК — кто и что менял в доступе команд, фильтрах и наказаниях (с 5 ранга, как «лог дк»). Баны, муты, кики — журнал наказаний: кому, кто, за что и до какого времени, вместе с разбанами и размутами. Видно с 1 ранга (настройка «логи наказаний»). Журнал ведётся с обновления бота, более ранних наказаний в нём нет.",
    flt: "Фильтры удаляют сообщения-нарушения и наказывают нарушителя. Модераторов (ранг 1 и выше) фильтры не трогают. Менять фильтры и наказания можно с 4 ранга (настройка «унб»). Каждое изменение бот пишет в чат и в «лог дк».",
    admins: "Список модерации чата. Снимать можно только админов с рангом ниже вашего — с 4 ранга (настройка «снятие админов в панели»). Снятый получает ранг 0; бот пишет об этом в чат, в «модер лог» остаётся запись. Чтобы не снять случайно, кнопку нужно нажать дважды.",
    silent: "Если включено, бот не напишет в чат о ваших изменениях из панели. В «лог дк» они всё равно попадут — с пометкой «тихо». Доступно с ранга, который выбрал создатель чата.",
    postCfg: "Шестерёнка — настройки создателя чата или канала.\n\n«Кто может писать от имени бота» — с какого ранга доступна кнопка «Сообщение от бота» (в канале — «Написать пост»). По умолчанию в чатах — с 4 ранга, в каналах — с 5. Это же пункт «сообщения от бота» («посты в канал») в доступе команд, но менять его и давать личный доступ может только создатель: 5 ранг не включит себе обратно то, что выключил создатель. Если у автора забрали доступ или ранг, его запланированные и повторяющиеся сообщения останавливаются.\n\n«Подпись отправителя» — чьи сообщения уходят с подписью «— Имя» (ссылка на профиль). По умолчанию в чатах без подписи пишет только создатель, а сообщения 4 и 5 ранга подписываются; посты в канал — без подписи.\n\nВ канале, когда кому-то дают ранг, с которого доступны посты, бот добавляет к сообщению о повышении, что теперь он может публиковать посты через панель.",
    silentRank: "Создатель решает, кто может менять настройки без сообщения в чат: с 5 ранга, только создатель или никто — тогда бот пишет в чат о каждом изменении.",
    caps: "Сообщение считается капсом, если в нём не меньше указанного процента заглавных букв, а всего букв — не меньше «от букв». Пример: 70% и от 6 букв — «ВСЕМ ПРИВЕТ» удалится, «ОК» — нет: в нём всего 2 буквы.",
    stickers: "N = 1 — удаляется любой стикер. N = 3 — подряд можно 2 стикера, третий подряд удаляется. «Подряд» сбрасывается, когда человек пишет обычное сообщение, и через час.",
    voice: "Удаляются голосовые сообщения и кружки (в MAX это аудио- и видеосообщения).",
    mat: "Удаляются сообщения с матом. Бот узнаёт и замаскированные слова: латинские буквы вместо русских, растянутые и повторённые буквы.",
    slow: "Каждому участнику — не больше N сообщений за указанное число секунд, лишние удаляются. Пример: 3 за 60 — четвёртое сообщение в течение минуты удалится. Модераторов режим не касается.",
    events: "Что бот делает с участником после события в чате. Это те же триггеры, что задаются командами «+триггер ссылки», «+триггер варнлимит», «дуэль исход …», «кубы исход …», «рулетка исход …».\n\n«Стандартно» — убрать настройку и вернуть то, что бот делает по умолчанию (написано в списке). Варн — предупреждение; на лимите варнов срабатывает пункт «Лимит варнов». Мут — бот удаляет все сообщения человека весь срок. Кик — исключение из чата (вернуться можно по ссылке; в канале вместо кика — мут на 10 минут). Бан — исключение без возможности вернуться на срок или навсегда.\n\nМодераторов (ранг 1 и выше) эти наказания не трогают. Менять — с 4 ранга: ссылки, лимит варнов и рулетку — по настройке «унб», дуэль и кубы — по «исход дуэли» и «исход кубов». Каждое изменение бот пишет в чат и в «лог дк».",
    ev_links: "Срабатывает, когда бот удаляет ссылку, запрещённую в чате (командами «-ссылки», «-сайты», «-теги»; ссылки из белого списка не считаются). Стандартно сообщение только удаляется.\n\n«После нарушений» — наказание на N-й удалённой ссылке за выбранный период, до этого ссылки просто удаляются. После наказания счёт начинается заново. При 1 — наказание за каждую ссылку.\n\nЕсли включён старый лимит ссылок (команда «ссылки лимит 3»), он работает отдельно и банит по своим правилам — об этом написано под пунктом.",
    ev_warnlimit: "Срабатывает, когда участник набирает лимит варнов (лимит меняется командой «варны лимит 3»). Варны при этом сбрасываются.\n\nСтандартно — бан на срок из настроек варнов («варны чс 7 дней»; если срок не задан — навсегда). Здесь можно заменить его на мут, кик, бан на другой срок или «Только сбросить варны» — без наказания. Варн выбрать нельзя: он снова считался бы к лимиту.",
    ev_duel: "Что получает проигравший в дуэли. Стандартно — ничего, игра просто на интерес. Та же настройка, что команда «дуэль исход мут 10 минут».",
    ev_dice: "Что получает проигравший в кубах. Стандартно — ничего. Та же настройка, что команда «кубы исход кик».",
    ev_roulette: "Что получает участник, которому в «русской рулетке» выпал патрон. Стандартно — кик. Если у бота нет права исключать участников, игрок «оказывается бессмертным». Та же настройка, что команда «рулетка исход …».",
    antispam: "Наказывает только тех, кто спамит (как команда «+антиспам»):\n• сообщения — не больше 20 в минуту от участника, лишние удаляются; за превышение — бан, если наказание за медленный режим раньше не задавали;\n• стикеры — не больше 5 подряд, за лишние — варн, если наказание раньше не задавали.\n\nУже настроенное строже антиспам не ослабляет, выключение возвращает прежние настройки. Модераторов это не касается.",
    blacklist: "Общий чёрный список спамеров для всех чатов бота (как SCAM-база Ириса). Попадают те, кого забанили минимум в 3 чатах у разных владельцев. Бан засчитывается, только если чат от 150 участников и активный (как для майнинга), а человек сам вошёл в чат по ссылке и был в нём во время бана.\n\nВключён во всех чатах по умолчанию: таких участников бот исключает при входе и при первом сообщении. Модераторов не трогает. Выключить в чате — здесь или командой «-черный список» («-чс»). Исключение для одного участника — «антиспам исключение @ID».\n\nВыйти из списка человек может сам, за ириски: «выйти из чс» в личке бота — 50 🍬, потом 100, и каждый раз на 50 больше.",
    antiraid: "Отдельная защита от рейда (как команда «+антирейд»). Если за минуту в чат войдёт столько человек, сколько указано (по умолчанию 10), на 10 минут каждому новичку применяется «Вход во время рейда» — стандартно мут на 10 минут (меняется ниже, в «Наказаниях за события»). Приветствия и награды за приглашения в это время не идут, создателю приходит сообщение в личку. Закончить рейд раньше — команда «-рейд».\n\nЕсли ждёте честный наплыв людей (например, купили рекламу чата), антирейд лучше не включать: от спамеров защитит антиспам, а обычных новичков никто не тронет.",
    ev_raid: "Что получает новичок, который вошёл во время рейда (нужен включённый «Антиспам и антирейд»). Стандартно — мут на 10 минут: в MAX это значит, что бот удаляет все его сообщения. Можно поставить кик или бан — тогда рейдеры сразу вылетят. Работает, только когда включён «Антирейд». Это триггер «рейд» («+триггер рейд»).",
    photos: "До 10 фото в посте. Фото хранятся на серверах MAX, у бота — только ссылки на них. Перед загрузкой панель уменьшает фото (до 1600 точек по большей стороне), чтобы оно грузилось быстро.\n\nРазовые посты с фото — без ограничений. Повторяющиеся посты с фото — до 5 на аккаунт во всех ваших каналах и чатах; больше — с подпиской «Публикатор».",
    pub: "Подписка «Публикатор» — на ваш аккаунт, работает во всех каналах и чатах. Она увеличивает число повторяющихся постов с фото: без подписки 5, за 100 ирисок в неделю — 15, за 200 — 30, за 300 — 45, за 500 — 75. Разовые посты и посты без фото — без ограничений.\n\nОплата — ирисками с вашего баланса, на 7 дней; повторная покупка продлевает. Если сменить тариф, оставшиеся дни пересчитаются по цене в дни нового.\n\nЕсли подписка закончилась, а повторяющихся постов с фото больше лимита, самые новые из них замораживаются на неделю (не выходят). Продлите за эту неделю — они вернутся; не продлите — удалятся. За сутки до конца бот напомнит в личку.",
    phone: "Сообщения в чате бот отправляет от своего имени — участники видят их как сообщения бота. Чтобы за текст отвечал его автор, перед отправкой нужно один раз подтвердить номер телефона.\n\nБот пришлёт в личку кнопку «📱 Отправить мой номер». MAX отправит ваш контакт; бот принимает только ваш собственный (подделать чужой нельзя: в контакте MAX указан аккаунт владельца).\n\nНомер и ID аккаунта сохраняются только на случай жалобы на сообщение и никому не показываются — в панели виден в скрытом виде.",
    postText: "Всё, что вы набрали, сохраняется как черновик на этом устройстве: если случайно выйти, при следующем входе редактор восстановится. «Очистить» удаляет черновик.\n\nТекст поста. Чтобы наложить ссылку на слово, выделите его и нажмите «🔗 Ссылка на текст» — подписчики увидят слово, а при нажатии откроется ссылка. «Ж» — жирный, «К» — курсив, «З» — зачёркнутый. Разметка — как в MAX: **жирный**, *курсив*, ~~зачёркнутый~~, [текст](ссылка). До 4000 символов.",
    postBtns: "Кнопки-ссылки под постом: текст и адрес (https://…). До 12 кнопок, до 3 в одном ряду — отметьте «В один ряд с предыдущей». При нажатии кнопки у подписчика откроется ссылка.",
    postWhen: "«Сразу» — пост выйдет сейчас. «Запланировать» — в указанное время (по часам вашего устройства).\n\n«Повторять» — бот будет снова публиковать этот пост через выбранный промежуток, пока вы его не остановите. «Удалять прошлый» — перед новым выпуском бот удалит предыдущий такой пост, чтобы в канале не копились одинаковые.\n\nЕсли бот был выключен и пропустил время, пост выйдет при включении один раз, без «догоняния». Три неудачи подряд (например, у бота отобрали права) останавливают повтор.\n\nДля постов бот должен быть админом канала с правом писать. Публиковать можно с 5 ранга (настройка «посты в канал»).",
    posts: "Запланированные и повторяющиеся посты (сообщения) и последние отправленные. «🚀 Отправить сейчас» — отправить отложенный сразу, не дожидаясь времени: разовый после этого считается отправленным, у повторяющегося расписание сохранится. «Изменить» — открыть пост в редакторе: можно поменять текст, кнопки и расписание. «Остановить» — запланированный не выйдет, повтор прекратится. «Удалить из канала» — убрать последний выпуск поста из канала.",
    links: "Бот удаляет сообщения со ссылками, которые здесь запрещены. «Сайты» — обычные ссылки (example.com, https://…), «Теги-ссылки» — упоминания каналов и ботов через @. Модераторов (ранг 1 и выше) запрет не касается.\n\nБелый список: домен разрешает любые ссылки на этот сайт (youtube.com — и короткие youtu.be), ссылка или @имя — только её саму.\n\nНаказание за запрещённую ссылку настраивается ниже, в «Наказаниях за события». Запрет меняют по настройке «настройка ссылок» (с 4 ранга), белый список — по «унб».",
    guard: "Защита от админов, которые захотят «снести» чат: лимиты в сутки на каждого админа (баны с киками и варны) и автоматическое снятие прав за массовые исключения. По умолчанию лимиты — 15% участников чата. Создателя чата всё это не касается.",
    limBan: "Сколько человек один админ может забанить и кикнуть за сутки. Баны и кики считаются вместе, массовые чистки («кик неактив» и другие) — тоже, по числу исключённых. Исключения кнопками самого MAX бот тоже считает.\n\nЕсли число никто не задавал, лимит — 15% участников чата. Бот пересчитывает его раз в сутки, когда в полночь обнуляются счётчики. Создатель чата без лимита.\n\nСнизить лимит можно по настройке «лимит банов» (с 5 ранга), поднять выше нынешнего — только создатель. Иначе админ мог бы сначала поднять себе лимит, а потом «снести» чат.",
    limWarn: "Сколько варнов один админ может выдать за сутки. Если число никто не задавал — 15% участников чата, пересчёт раз в сутки вместе со сбросом счётчиков. Создатель чата без лимита. Снизить можно по настройке «лимит выдачи варнов» (с 5 ранга), поднять выше нынешнего — только создатель.",
    protect: "Защищает от админа, который решил «снести» чат. Защита срабатывает, если админ за 10 минут исключит больше указанного числа людей — банами и киками через бота или кнопками самого MAX. Ещё она срабатывает, если кнопками MAX он перевалит за дневной лимит. Тогда бот сразу:\n• снимает его ранг в боте;\n• снимает права админа в MAX (если у бота есть право назначать админов);\n• закрывает ему баны и кики до конца суток;\n• пишет об этом в чат и создателю в личку.\n\nМассовые чистки вроде «кик неактив» в порог за 10 минут не считаются, только в дневной лимит. Создателя чата защита не касается. Включать, выключать и менять порог может только создатель (настройка «защита от сноса»).\n\nОстановить исключение кнопками MAX бот не может — он реагирует сразу после него.",
    nets: "Сетка объединяет ваши чаты и каналы. В чатах сетки работают глобальные команды: «глобан» — бан сразу во всех чатах сетки (и в тех, что добавят позже), «глоразбан», «гломут» и «глоразмут», «глокик» — исключение из всех чатов.\n\nПо умолчанию их могут глобальные модераторы сетки и админы с 5 ранга в том чате, где пишут команду (в доступе команд это «глобан», «гломут», «глокик» — ранг можно поменять). Того, у кого хоть в одном чате сетки ранг не ниже вашего, так наказать нельзя.\n\nСоздать сетку может админ с 5 ранга, добавить чат — только если в нём у вас 5 ранг (настройка «установить сетку»). Это те же сетки, что команды «создать сетку» и «+сетка» в чате.",
    netNew: "Название — одно слово: буквы, цифры, «_» или «-», до 24 символов. У одного человека — до 10 своих сеток. После создания выберите, какие чаты и каналы в неё добавить.",
    netConsole: "Команда здесь выполняется сразу во всех чатах сетки. Сначала бот покажет, что сделает, — выполнит только после «Подтвердить». Неизвестную команду бот не выполнит и скажет об этом.\n\nПримеры: «дк бан 3» — бан с 3 ранга везде; «-ссылки» — запретить ссылки; «-капс 70 5» — запретить капс; «разрешить домен youtube.com»; «варны лимит 3»; «+лимит банов 20»; «глобан 123456789 спам» — бан по ID; «баны» — список глобанов. «помощь» — все команды.\n\nКоманды настройки чата бот выполняет в каждом чате с вашими правами (не ниже 5 ранга) и показывает, что ответил каждый чат. Настройки только для создателя (например, поднять лимит или защита от сноса) сработают там, где вы создатель.\n\nМенять настройки и доступ команд могут создатель и гладмины сетки, глобан и гломут по ID — также глмодеры.",
    netChats: "Чаты и каналы сетки. Чат может быть только в одной сетке. Убрать чат может создатель сетки, гладмин или админ с 5 ранга этого чата; бот напишет об этом в чат. Глобаны, выданные раньше, в убранном чате остаются — их снимают командой «разбан».",
    netAdd: "Здесь чаты, где у вас есть право «установить сетку» (по умолчанию 5 ранг). Чат из другой сетки сначала нужно убрать оттуда. При добавлении в чат сразу переносятся глобаны и гломуты сетки, а бот пишет в чат, что он теперь в сетке.",
    netSilent: "Если включено, бот не напишет об изменении в те чаты сетки, где ваш ранг позволяет менять тихо (это настраивает создатель каждого чата). В остальные чаты сообщение всё равно придёт. В «лог дк» каждого чата изменение попадёт в любом случае.",
    punish: "Что делать с нарушителем, кроме удаления сообщения. «Только удалить» — без наказания. Варн — предупреждение; при лимите варнов чата — бан или то, что задано триггером «варнлимит». Мут — бот удаляет все сообщения человека весь срок. Кик — исключение из чата (вернуться можно по ссылке). Бан — исключение без возможности вернуться на срок или навсегда.\n\n«После скольких нарушений» — наказание срабатывает на N-м нарушении за выбранный период, до этого сообщения просто удаляются. После наказания счёт начинается заново. При 1 — наказание за каждое нарушение (но не чаще раза в 30 секунд).\n\nЭто тот же триггер, что задаётся командой «+триггер капс» («стикеры», «гс», «маты», «мр»).",
  };
  function qBtn(key, after) {
    const b = el("button", "q", "?");
    b.type = "button";
    b.setAttribute("aria-label", "Подробнее");
    let box = null;
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (box) { box.remove(); box = null; b.classList.remove("on"); return; }
      box = el("p", "help", HELP[key]);
      (typeof after === "function" ? after() : after || b.parentElement).after(box);
      b.classList.add("on");
    });
    return b;
  }
  function secHead(title, key) {
    const h = el("div", "sec-head");
    h.append(el("b", null, title));
    h.append(qBtn(key, () => h));
    return h;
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
    if (reset) { box.textContent = ""; box.append(secHead("Логи", "logs")); }
    if (reset && !j.items.length) box.append(el("p", "note", "Пока пусто."));
    j.items.forEach((i) => box.append(logRow(i, kind)));
    state.logOffset += j.items.length;
    $("logs-more").hidden = !j.more;
  }
  // Ссылка на сообщение бота в чате (max.ru/c/…): в MAX открываем внутри приложения
  function openMax(url) {
    try {
      if (WA && typeof WA.openMaxLink === "function") return WA.openMaxLink(url);
      if (WA && typeof WA.openLink === "function") return WA.openLink(url);
    } catch (e) { /* старая версия MAX */ }
    window.open(url, "_blank", "noopener");
  }
  function msgLink(url) {
    const a = el("a", "msglink", "💬 Сообщение бота в чате");
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener";
    a.addEventListener("click", (e) => { e.preventDefault(); openMax(url); });
    return a;
  }
  function logRow(i, kind) {
    const row = el("div", "logrow");
    const head = el("div", "head");
    if (kind === "dk") {
      head.append(el("span", "tag dk", "ДК"), el("b", null, i.what || "—"));
      row.append(head, el("p", "why", `${i.from === null || i.from === undefined ? "по умолчанию" : i.from} → ${i.to}`),
        el("p", null, `Кто: ${i.who} · ${when(i.t)}`));
      if (i.url && /^https:\/\/max\.ru\//.test(i.url)) row.append(msgLink(i.url));
      return row;
    }
    const [label, cls] = PLOG[i.kind] || [i.kind, "kick"];
    head.append(el("span", "tag " + cls, label), el("b", null, i.target));
    row.append(head);
    if (i.reason) row.append(el("p", "why", "Причина: " + i.reason));
    if (i.kind === "mute" || i.kind === "ban") row.append(el("p", null, i.until ? "До " + when(i.until) : "Навсегда"));
    row.append(el("p", null, `Кто: ${i.who} · ${when(i.t)}`));
    if (i.url && /^https:\/\/max\.ru\//.test(i.url)) row.append(msgLink(i.url));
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
    box.append(secHead("Фильтры", "flt"));
    if (!j.can_edit) box.append(el("p", "note", `Только просмотр — менять фильтры можно с ${j.edit_rank} ранга.`));
    if (j.antispam) box.append(antispamCard(j.antispam), antiraidCard(j.antispam), blacklistCard(j.antispam));
    FLT.forEach((f) => box.append(fltCard(f, j.filters[f[0]], j.can_edit)));
    if (j.links) box.append(linksCard(j.links));
    if (j.guard) {
      const h = secHead("Защита чата", "guard");
      h.classList.add("gap");
      box.append(h, limitCard("ban", j.guard), limitCard("warn", j.guard), protectCard(j.guard));
    }
    if (j.events) {
      const h = secHead("Наказания за события", "events");
      h.classList.add("gap");
      box.append(h);
      EVENTS.forEach((e) => { if (j.events[e[0]]) box.append(evCard(e, j.events[e[0]])); });
    }
  }
  function fltCard(f, v, canEdit) {
    const [key, title, desc, params] = f;
    const card = el("div", "fcard");
    const top = el("div", "top");
    const name = el("div", "name");
    name.append(el("b", null, title), qBtn(key, () => top));
    top.append(name);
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
    if (v.on && state.flt.punish && state.flt.punish[key]) {
      card.append(punishBox(state.flt.punish[key], canEdit, (body) => savePunish(f, body, card),
        { kinds: PUNISH_KINDS, count: true }));
    }
    on.addEventListener("change", () => saveFilter(f, on.checked, inputs, card));
    return card;
  }

  // Антиспам и антирейд — две отдельные карточки
  function asSwitch(top, label, checked, enabled) {
    const sw = el("label", "switch");
    const on = el("input");
    on.type = "checkbox";
    on.checked = checked;
    on.disabled = !enabled;
    on.setAttribute("aria-label", label);
    sw.append(on, el("span", "slider"));
    top.append(sw);
    return on;
  }
  async function saveAntispam(card, body, rebuild) {
    card.classList.add("saving");
    try {
      const r = await call("antispam_set", Object.assign({ chat: state.chat.chat.id, silent: fsilent() }, body));
      toast(r.notified ? "Сохранено — бот напишет об этом в чат" : "Сохранено");
      if ("on" in body || "raid" in body) { loadFilters(); return; }    // меняются фильтры и события — весь раздел заново
      state.flt.antispam = r.antispam;
    } catch (e) {
      toast(e.message, true);
    }
    card.replaceWith(rebuild(state.flt.antispam));
  }
  function antispamCard(a) {
    const card = el("div", "fcard as");
    const top = el("div", "top");
    const name = el("div", "name");
    name.append(el("b", null, "🛡 Антиспам"), qBtn("antispam", () => top));
    top.append(name);
    const on = asSwitch(top, "Антиспам", a.on, a.can_edit);
    card.append(top, el("p", "desc", a.on
      ? `Не больше ${a.slow[0]} сообщений в минуту и ${a.stickers} стикеров подряд — наказывается только тот, кто спамит.`
      : "Выключен. Включите — бот ограничит флуд и стикеры и накажет только тех, кто спамит."));
    if (a.can_edit) on.addEventListener("change", () => saveAntispam(card, { on: on.checked }, antispamCard));
    else card.append(el("p", "desc", a.edit_rank > 6 ? "Менять: отключено в этом чате." : `Менять: с ${a.edit_rank} ранга.`));
    return card;
  }
  function blacklistCard(a) {
    const card = el("div", "fcard as");
    const top = el("div", "top");
    const name = el("div", "name");
    name.append(el("b", null, "🆘 Чёрный список спамеров"), qBtn("blacklist", () => top));
    top.append(name);
    const on = asSwitch(top, "Чёрный список", a.blacklist, a.can_edit);
    card.append(top, el("p", "desc", a.blacklist
      ? `Включён: тех, кого забанили во многих активных чатах бота, бот исключает сразу. В списке: ${a.blacklist_n}.`
      : "Выключен: участников из чёрного списка бот в этом чате не трогает."));
    if (a.can_edit) on.addEventListener("change", () => saveAntispam(card, { blacklist: on.checked }, blacklistCard));
    return card;
  }
  function antiraidCard(a) {
    const card = el("div", "fcard as");
    const top = el("div", "top");
    const name = el("div", "name");
    name.append(el("b", null, "🚨 Антирейд"), qBtn("antiraid", () => top));
    top.append(name);
    const on = asSwitch(top, "Антирейд", a.raid, a.can_edit);
    card.append(top, el("p", "desc", a.raid
      ? `Если за минуту войдёт ${a.raid_n} человек и больше — 10 минут защиты: новичкам «Вход во время рейда».`
      : "Выключен: новичков при наплыве не трогает. Включите, если боитесь нашествия ботов."));
    if (a.raid_active) card.append(el("p", "raid-now", "🚨 Сейчас идёт рейд: новичкам применяется «Вход во время рейда»."));
    const row = el("div", "params");
    const nL = el("label", null, "Рейд — входов за минуту");
    const n = el("input");
    n.type = "number"; n.min = 3; n.max = 100; n.value = a.raid_n; n.inputMode = "numeric"; n.disabled = !a.can_edit;
    nL.append(n);
    row.append(nL);
    if (a.can_edit) {
      const b = el("button", "btn small", "Сохранить");
      b.type = "button";
      b.addEventListener("click", () => saveAntispam(card, { raid_n: Number(n.value) }, antiraidCard));
      row.append(b);
      on.addEventListener("change", () => saveAntispam(card, { raid: on.checked }, antiraidCard));
    }
    card.append(row);
    if (!a.can_edit) card.append(el("p", "desc", a.edit_rank > 6 ? "Менять: отключено в этом чате." : `Менять: с ${a.edit_rank} ранга.`));
    return card;
  }

  // Запрещённые ссылки: сайты и теги-ссылки, белый список
  const fsilent = () => !!(state.flt.can_silent && $("silent").checked);
  function switchRow(label, on, disabled, onChange) {
    const row = el("label", "switch row-sw");
    const i = el("input");
    i.type = "checkbox";
    i.checked = on;
    i.disabled = disabled;
    i.addEventListener("change", () => onChange(i.checked));
    row.append(i, el("span", "slider"), el("span", null, label));
    return row;
  }
  function linksCard(l) {
    const card = el("div", "fcard");
    const top = el("div", "top");
    const name = el("div", "name");
    name.append(el("b", null, "Запрещённые ссылки"), qBtn("links", () => top));
    top.append(name);
    card.append(top, el("p", "desc", "Сообщения с запрещёнными ссылками бот удаляет."));
    const save = async (sites, tags) => {
      card.classList.add("saving");
      try {
        const r = await call("links_set", { chat: state.chat.chat.id, sites, tags, silent: fsilent() });
        state.flt.links = r.links;
        toast(r.notified ? "Сохранено — бот напишет об этом в чат" : "Сохранено");
      } catch (e) {
        toast(e.message, true);
      }
      card.replaceWith(linksCard(state.flt.links));
    };
    card.append(switchRow("Запретить ссылки на сайты", !l.sites, !l.can_edit, (v) => save(!v, l.tags)),
      switchRow("Запретить теги-ссылки (@канал, @бот)", !l.tags, !l.can_edit, (v) => save(l.sites, !v)));
    if (!l.can_edit) card.append(el("p", "desc", l.edit_rank > 6 ? "Менять: отключено в этом чате." : `Менять: с ${l.edit_rank} ранга.`));
    const wl = el("div", "punish");
    const head = el("div", "phead");
    head.append(el("b", null, "Белый список"));
    wl.append(head);
    const items = l.domains.map((d) => ["🌐 " + d, d]).concat(l.links.map((x) => ["🔗 " + x, x]));
    const chips = el("div", "wl");
    if (!items.length) chips.append(el("span", "desc", "Пусто — запрет действует на все ссылки."));
    items.forEach(([label, v]) => {
      const c = el("span", "wl-item", label);
      if (l.can_edit_wl) {
        const x = el("button", null, "✕");
        x.type = "button";
        x.setAttribute("aria-label", "Убрать " + v);
        x.addEventListener("click", () => wlChange(card, { remove: v }));
        c.append(x);
      }
      chips.append(c);
    });
    wl.append(chips);
    if (l.can_edit_wl) {
      const f = el("form", "inline");
      const inp = el("input");
      inp.type = "text";
      inp.placeholder = "youtube.com или ссылка";
      inp.maxLength = 200;
      inp.setAttribute("aria-label", "Разрешить домен или ссылку");
      const b = el("button", "btn small", "Разрешить");
      b.type = "submit";
      f.append(inp, b);
      f.addEventListener("submit", (e) => { e.preventDefault(); if (inp.value.trim()) wlChange(card, { add: inp.value.trim() }); });
      wl.append(f);
    }
    card.append(wl);
    return card;
  }
  async function wlChange(card, body) {
    card.classList.add("saving");
    try {
      const r = await call("links_wl", Object.assign({ chat: state.chat.chat.id, silent: fsilent() }, body));
      state.flt.links = r.links;
      toast(body.add ? "Разрешено" : "Убрано из белого списка");
    } catch (e) {
      toast(e.message, true);
    }
    card.replaceWith(linksCard(state.flt.links));
  }

  // Защита чата: дневные лимиты на админа и защита от сноса
  function limitCard(kind, g) {
    const v = g[kind];
    const title = kind === "ban" ? "Лимит банов и киков" : "Лимит варнов";
    const card = el("div", "fcard");
    const top = el("div", "top");
    const name = el("div", "name");
    name.append(el("b", null, title), qBtn(kind === "ban" ? "limBan" : "limWarn", () => top));
    top.append(name);
    card.append(top);
    const now = v.auto ? (v.members ? `${v.limit} в сутки на админа — авто: ${g.pct}% от ${v.members} участников`
      : `${v.limit} в сутки на админа — авто (число участников пока неизвестно)`) : `${v.limit} в сутки на админа`;
    card.append(el("p", "desc", "Сейчас: " + now + "."));
    card.append(el("p", "desc", g.exempt ? "Вы создатель — вас лимит не касается."
      : `Сегодня у вас: ${v.used} из ${v.limit}` + (kind === "ban" ? " (баны и кики вместе)." : ".")));
    if (v.can_edit) {
      const row = el("div", "params");
      const modeL = el("label", null, "Лимит");
      const mode = el("select");
      options(mode, [["auto", `Авто — ${g.pct}% участников`], ["custom", "Своё число"]], v.auto ? "auto" : "custom");
      modeL.append(mode);
      const nL = el("label", null, "В сутки");
      const n = el("input");
      n.type = "number"; n.min = 0; n.max = 100000; n.value = v.limit; n.inputMode = "numeric";
      nL.append(n);
      const sync = () => { nL.hidden = mode.value === "auto"; };
      mode.addEventListener("change", sync);
      sync();
      const b = el("button", "btn small", "Сохранить");
      b.type = "button";
      b.addEventListener("click", () => saveGuard(card, { what: kind, value: mode.value === "auto" ? "auto" : Number(n.value) }));
      row.append(modeL, nL, b);
      card.append(row);
      if (!v.can_raise) card.append(el("p", "desc", `Снизить можно, поднять выше ${v.limit} — только создатель чата.`));
    } else {
      card.append(el("p", "desc", v.edit_rank > 6 ? "Менять: отключено в этом чате." : `Менять: с ${v.edit_rank} ранга.`));
    }
    return card;
  }
  function protectCard(g) {
    const p = g.protect;
    const card = el("div", "fcard");
    const top = el("div", "top");
    const name = el("div", "name");
    name.append(el("b", null, "Защита от сноса"), qBtn("protect", () => top));
    top.append(name);
    const sw = el("label", "switch");
    const on = el("input");
    on.type = "checkbox";
    on.checked = p.on;
    on.disabled = !p.can_edit;
    on.setAttribute("aria-label", "Защита от сноса");
    sw.append(on, el("span", "slider"));
    top.append(sw);
    card.append(top, el("p", "desc", p.on
      ? `Админ, который за 10 минут исключит больше ${p.burst} человек, сразу теряет права.`
      : "Выключена: дневные лимиты действуют, но права за «снос» не снимаются."));
    const row = el("div", "params");
    const nL = el("label", null, "Больше чем, за 10 минут");
    const n = el("input");
    n.type = "number"; n.min = 3; n.max = 100; n.value = p.burst; n.inputMode = "numeric"; n.disabled = !p.can_edit;
    nL.append(n);
    row.append(nL);
    if (p.can_edit) {
      const b = el("button", "btn small", "Сохранить");
      b.type = "button";
      b.addEventListener("click", () => saveGuard(card, { what: "protect", on: on.checked, burst: Number(n.value) }));
      row.append(b);
      on.addEventListener("change", () => saveGuard(card, { what: "protect", on: on.checked, burst: Number(n.value) }));
    }
    card.append(row);
    if (!p.can_edit) card.append(el("p", "desc", p.edit_rank > 6 ? "Менять: отключено в этом чате." : `Менять: ${p.edit_rank >= 6 ? "только создатель" : "с " + p.edit_rank + " ранга"}.`));
    return card;
  }
  async function saveGuard(card, body) {
    card.classList.add("saving");
    try {
      const r = await call("guard_set", Object.assign({ chat: state.chat.chat.id, silent: fsilent() }, body));
      state.flt.guard = r.guard;
      toast(r.notified ? "Сохранено — бот напишет об этом в чат" : "Сохранено");
    } catch (e) {
      toast(e.message, true);
    }
    const g = state.flt.guard;
    card.replaceWith(body.what === "protect" ? protectCard(g) : limitCard(body.what, g));
  }

  // Наказание за фильтр: что сделать и после скольких нарушений за период
  const PUNISH_KINDS = [["none", "Только удалить сообщение"], ["warn", "Варн"], ["mute", "Мут"], ["kick", "Кик"], ["ban", "Бан"]];
  const MUTE_SECS = [[0, "срок по умолчанию чата"], [300, "5 минут"], [600, "10 минут"], [1800, "30 минут"], [3600, "1 час"],
    [10800, "3 часа"], [43200, "12 часов"], [86400, "1 день"], [259200, "3 дня"], [604800, "7 дней"], [2592000, "30 дней"]];
  const BAN_SECS = [[0, "навсегда"], [3600, "1 час"], [86400, "1 день"], [259200, "3 дня"], [604800, "7 дней"], [2592000, "30 дней"]];
  const WINS = [[600, "10 минут"], [3600, "час"], [86400, "сутки"], [604800, "неделю"]];
  function options(sel, list, value) {
    sel.textContent = "";
    let found = false;
    list.forEach(([v, label]) => {
      const o = el("option", null, label);
      o.value = String(v);
      sel.append(o);
      if (String(v) === String(value)) found = true;
    });
    if (!found && value) {                         // срок, заданный командой, которого нет в списке
      const o = el("option", null, Math.round(value / 60) + " мин");
      o.value = String(value);
      sel.append(o);
    }
    sel.value = String(value);
  }
  // opt.kinds — варианты «что сделать», opt.count — можно ли «после N нарушений», opt.std — есть «Стандартно»
  function punishBox(p, canEdit, save, opt) {
    const box = el("div", "punish");
    const head = el("div", "phead");
    head.append(el("b", null, "Наказание"));
    if (opt.help !== false) head.append(qBtn("punish", () => head));
    box.append(head);
    const row = el("div", "params");
    const kindL = el("label", null, "Что сделать");
    const kind = el("select");
    options(kind, opt.kinds, opt.value || (opt.std && !p.custom ? "default" : p.kind));
    kindL.append(kind);
    const secL = el("label", null, "Срок");
    const sec = el("select");
    secL.append(sec);
    const nL = el("label", null, "После нарушений");
    const n = el("input");
    n.type = "number"; n.min = 1; n.max = 20; n.value = p.n; n.inputMode = "numeric";
    nL.append(n);
    const winL = el("label", null, "За период");
    const win = el("select");
    options(win, WINS, p.win);
    winL.append(win);
    [kind, sec, n, win].forEach((x) => { x.disabled = !canEdit; });
    const passive = (k) => k === "none" || k === "default";
    const sync = () => {
      const k = kind.value;
      secL.hidden = k !== "mute" && k !== "ban";
      if (!secL.hidden) options(sec, k === "ban" ? BAN_SECS : MUTE_SECS, k === p.kind ? p.sec : 0);
      nL.hidden = !opt.count || passive(k);
      winL.hidden = nL.hidden || Number(n.value) <= 1;
    };
    kind.addEventListener("change", sync);
    n.addEventListener("input", () => { winL.hidden = nL.hidden || Number(n.value) <= 1; });
    sync();
    row.append(kindL, secL, nL, winL);
    if (canEdit) {
      const b = el("button", "btn small", "Сохранить");
      b.type = "button";
      b.addEventListener("click", () => save({ kind: kind.value, sec: Number(sec.value || 0),
        n: opt.count ? Number(n.value) : 1, win: Number(win.value) }));
      row.append(b);
    }
    box.append(row, el("p", "desc", "Сейчас: " + p.text + (opt.std && !p.custom ? " (стандартно)" : "") +
      (p.multi ? " (несколько действий заданы командой — сохранение заменит их одним)" : "")));
    return box;
  }

  // Наказания за события: запрещённая ссылка, лимит варнов, проигрыш в играх
  const EVENTS = [
    ["links", "Запрещённая ссылка", "Бот удалил ссылку, которую в чате запретили.", "Только удалить сообщение"],
    ["warnlimit", "Лимит варнов", "Участник набрал лимит варнов.", "Только сбросить варны"],
    ["duel", "Проигрыш в дуэли", "Проигравший в дуэли.", "Без наказания"],
    ["dice", "Проигрыш в кубах", "Проигравший в кубах.", "Без наказания"],
    ["roulette", "Русская рулетка", "Участник, которому выпал патрон.", "Без наказания"],
    ["raid", "Вход во время рейда", "Новички, которые вошли во время рейда (нужен «Антирейд»).", "Без наказания"],
  ];
  function evCard(e, p) {
    const [key, title, desc, noneLabel] = e;
    const card = el("div", "fcard");
    const top = el("div", "top");
    const name = el("div", "name");
    name.append(el("b", null, title), qBtn("ev_" + key, () => top));
    top.append(name);
    card.append(top, el("p", "desc", desc));
    if (!p.can_edit) {
      card.append(el("p", "desc", p.edit_rank > 6 ? "Менять: отключено в этом чате." : `Менять: с ${p.edit_rank} ранга.`));
    }
    // если стандартно и так «без наказания», отдельный пункт «без наказания» не нужен
    const plain = p.default === "без наказания";
    const kinds = (plain ? [["default", noneLabel + " (стандартно)"]]
      : [["default", "Стандартно: " + p.default], ["none", noneLabel]])
      .concat(PUNISH_KINDS.slice(1).filter(([k]) => !(key === "warnlimit" && k === "warn")));
    card.append(punishBox(p, p.can_edit, (body) => saveEvent(e, body, card),
      { kinds, count: !!p.count, std: true, help: false, value: plain && p.kind === "none" ? "default" : null }));
    if (p.extra) card.append(el("p", "desc", p.extra));
    return card;
  }
  async function saveEvent(e, body, card) {
    const key = e[0];
    card.classList.add("saving");
    try {
      const r = await call("event_punish", Object.assign({ chat: state.chat.chat.id, what: key,
        silent: !!(state.flt.can_silent && $("silent").checked) }, body));
      state.flt.events[key] = r.punish;
      toast(r.notified ? "Сохранено — бот напишет об этом в чат" : "Сохранено");
    } catch (err) {
      toast(err.message, true);
    }
    card.replaceWith(evCard(e, state.flt.events[key]));
  }
  async function savePunish(f, body, card) {
    const key = f[0];
    card.classList.add("saving");
    try {
      const r = await call("filter_punish", Object.assign({ chat: state.chat.chat.id, what: key,
        silent: !!(state.flt.can_silent && $("silent").checked) }, body));
      state.flt.punish[key] = r.punish;
      toast(r.notified ? "Сохранено — бот напишет об этом в чат" : "Сохранено");
    } catch (e) {
      toast(e.message, true);
    }
    card.replaceWith(fltCard(f, state.flt.filters[key], state.flt.can_edit));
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
    box.append(secHead("Админы", "admins"));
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
    const my = state.chat ? state.chat.rank : 6;
    const top = my >= 5 ? 6 : my;                                   // младший редактор — не выше своего ранга
    for (let v = min; v <= top; v++) opts.push([String(v), v === 0 ? "Всем" : "С " + v + " ранга"]);
    if (my >= 5) opts.push(["7", "Выключена"]);
    if (my >= 5 || c.default <= my) opts.push(["default", "По умолч.: " + rankText(c.default).toLowerCase()]);
    if (!opts.some(([v]) => v === (c.custom ? String(c.rank) : "default"))) {
      opts.push([c.custom ? String(c.rank) : "default", (c.custom ? rankText(c.rank) : "По умолч.") + " (сейчас)"]);
    }
    return opts;
  }
  function editorOptions(c) {
    const my = state.chat ? state.chat.rank : 6;
    const base = state.chat ? state.chat.edit_default || 5 : 5;
    const opts = [["default", `Меняют: как для всех (с ${base})`]];
    for (let v = 1; v <= Math.min(6, my); v++) opts.push([String(v), `Меняют: с ${v} ранга`]);
    if (c.editor && c.editor > my) opts.push([String(c.editor), `Меняют: с ${c.editor} ранга`]);
    return opts;
  }
  function cmdRow(c) {
    const d = state.chat;
    const row = el("div", "cmd");
    row.append(el("span", "st " + (c.mine ? "yes" : "no"), c.mine ? "✓" : "✕"));
    const txt = el("div", "txt");
    const name = el("b", null, c.name);
    if (c.info) {
      // «ⓘ» — что делает команда (описание под строкой, нажать ещё раз — скрыть)
      const ib = el("button", "q info", "i");
      ib.type = "button";
      ib.setAttribute("aria-label", "Что делает команда «" + c.name + "»");
      let box = null;
      ib.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (box) { box.remove(); box = null; ib.classList.remove("on"); return; }
        box = el("p", "cmd-info", c.info);
        txt.append(box);
        ib.classList.add("on");
      });
      name.append(" ", ib);
    }
    txt.append(name);
    let sub = `№ ${c.n} · ` + (c.rank > 6 ? "выключена" : c.rank === 0 ? "доступна всем" : `с ${c.rank} ранга`);
    if (!c.custom) sub += " (по умолчанию)";
    if (c.editor) sub += ` · ✏️ меняют с ${c.editor}`;
    const s = el("span", null, sub);
    if (c.ldk) s.append(el("span", "ldk", c.ldk === "open" ? "лично открыта" : "лично закрыта"));
    txt.append(s);
    row.append(txt);
    if (state.editorMode && d.can_editors) {
      // режим «Кто меняет доступ»: ранг редактора этого пункта ДК
      const sel = el("select");
      sel.setAttribute("aria-label", "Кто меняет доступ к «" + c.name + "»");
      editorOptions(c).forEach(([v, label]) => { const o = el("option", null, label); o.value = v; sel.append(o); });
      sel.value = c.editor ? String(c.editor) : "default";
      sel.disabled = c.key === "ix_dk_editors" || (c.editor || 5) > d.rank;
      sel.addEventListener("change", () => saveEditor(c, sel, row));
      row.append(sel);
    } else if (c.can_set) {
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
  async function saveEditor(c, sel, row) {
    const d = state.chat;
    const silent = d.can_silent && $("silent").checked;
    row.classList.add("saving");
    sel.disabled = true;
    try {
      const r = await call("dk_editor", { chat: d.chat.id, key: c.key, value: sel.value === "default" ? "default" : Number(sel.value), silent });
      c.editor = r.editor;
      c.can_set = r.can_set;
      toast(r.notified ? "Сохранено — бот напишет об этом в чат" : "Сохранено");
    } catch (e) {
      toast(e.message, true);
    }
    row.replaceWith(cmdRow(c));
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

  // ---------- Сетки ----------
  async function openNets() {
    setBar("Сетки", state.session ? state.session.user.name : "");
    show("nets");
    const head = $("nets-head");
    if (!head.querySelector(".q")) head.append(qBtn("nets", () => head));
    const nh = $("net-new-head");
    if (!nh.querySelector(".q")) nh.append(qBtn("netNew", () => nh));
    const box = $("nets");
    box.textContent = "Загружаем…";
    let j;
    try {
      j = await call("nets");
    } catch (e) {
      note(box, e.message);
      return;
    }
    box.textContent = "";
    if (!j.nets.length) box.append(el("p", "note", "Сеток пока нет. Создайте первую ниже — потом выберите, какие чаты в неё добавить."));
    j.nets.forEach((n, i) => {
      const b = el("button", "chat");
      b.type = "button";
      const ava = el("span", "ava", "🔗");
      ava.style.background = COLORS[(i + 3) % COLORS.length];
      const txt = el("span", "txt");
      txt.append(el("b", null, n.title), el("span", null, `${n.role_name[0].toUpperCase() + n.role_name.slice(1)} · чатов: ${n.chats}`));
      b.append(ava, txt, el("span", "chev", "›"));
      b.addEventListener("click", () => { location.hash = "n=" + n.id; });
      box.append(b);
    });
    $("net-form").hidden = !j.can_create;
    $("net-new-note").textContent = j.can_create ? `Ваших сеток: ${j.own} из ${j.limit}.`
      : j.own >= j.limit ? `У вас уже ${j.limit} сеток — это максимум.`
      : `Создать сетку можно, если хотя бы в одном чате с ботом у вас ${j.need_rank} ранг.`;
  }
  async function createNet(e) {
    e.preventDefault();
    const name = $("net-name").value.trim();
    if (!name) { toast("Напишите название сетки", true); return; }
    const f = $("net-form");
    f.classList.add("saving");
    try {
      const r = await call("net_create", { name });
      $("net-name").value = "";
      toast("Сетка создана — добавьте в неё чаты");
      state.netSection = "chats";
      location.hash = "n=" + r.net;
    } catch (err) {
      toast(err.message, true);
    }
    f.classList.remove("saving");
  }

  state.netLogs = {};
  async function openNet(id) {
    show("net");
    setBar("Сетка", "Загружаем…");
    let d;
    try {
      d = await call("net", { net: id });
    } catch (e) {
      $("n-title").textContent = e.message;
      $("n-role").textContent = "";
      $("n-stats").textContent = "";
      return;
    }
    state.net = d;
    const n = d.net;
    setBar(n.title, "Сетка");
    $("n-title").textContent = "🔗 Сетка " + n.title;
    $("n-role").textContent = `Вы — ${n.role_name}` + (n.role === "owner" ? "" : ` · создатель: ${n.owner}`);
    const st = $("n-stats");
    st.textContent = "";
    st.append(el("li", null, `Чатов и каналов: ${d.chats.length}`), el("li", null, `Глобанов: ${d.bans} · глобальных мутов: ${d.mutes}`));
    if (d.roles.length) st.append(el("li", null, "Глобальные роли: " + d.roles.map((r) => `${r.name} (${r.role})`).join(", ")));
    const sb = $("n-silent-box");
    sb.hidden = false;
    if (!sb.querySelector(".q")) sb.querySelector("span:last-child").append(" ", qBtn("netSilent", () => sb));
    $("n-silent").checked = store.get("fyrys-net-silent:" + n.id) === "1";
    $("n-delete").hidden = !n.can_delete;
    resetDelete();
    renderNetChats();
    renderConsole();
    setNetSection(state.netSection || (d.chats.length ? "console" : "chats"));
    state.netSection = null;
  }
  function setNetSection(sec) {
    document.querySelectorAll("#n-sections button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.ns === sec)));
    $("ns-console").hidden = sec !== "console";
    $("ns-chats").hidden = sec !== "chats";
  }
  const netSilent = () => $("n-silent").checked;

  function renderNetChats() {
    const d = state.net;
    const box = $("n-chats");
    box.textContent = "";
    box.append(secHead("Чаты сетки", "netChats"));
    if (!d.chats.length) box.append(el("p", "note", "В сетке пока нет чатов." + (d.net.can_admin ? " Отметьте их ниже." : "")));
    d.chats.forEach((c, i) => {
      const row = el("div", "adm netrow");
      const ava = el("span", "ava", c.channel ? "📢" : (c.title.trim()[0] || "#").toUpperCase());
      ava.style.background = COLORS[i % COLORS.length];
      const txt = el("div", "txt");
      const b = el("b", null, c.title);
      txt.append(b, el("span", null, (c.channel ? "Канал" : "Чат") + (c.rank ? ` · ваш ранг ${c.rank}` : "")));
      if (c.hidden) txt.querySelector("span").append(el("span", "tag", "скрыт из «чаты»"));
      row.append(ava, txt);
      if (c.can_remove) row.append(twoTap("Убрать", "Точно убрать?", async () => {
        await call("net_remove", { net: d.net.id, chat: c.id, silent: netSilent() });
        toast("Чат убран из сетки");
        state.netSection = "chats";
        openNet(d.net.id);
      }));
      box.append(row);
    });
    const add = $("n-add");
    add.textContent = "";
    if (!d.net.can_admin) return;
    const h = secHead("Добавить чаты", "netAdd");
    h.classList.add("gap");
    add.append(h);
    if (!d.candidates.length) {
      add.append(el("p", "note", "Больше нечего добавить: чатов, где у вас 5 ранг (право «установить сетку») и которых ещё нет в сетке, нет."));
      return;
    }
    const picked = new Set();
    const btn = el("button", "btn primary", "Добавить");
    btn.type = "button";
    const sync = () => { btn.disabled = !picked.size; btn.textContent = picked.size ? `Добавить (${picked.size})` : "Отметьте чаты"; };
    d.candidates.forEach((c) => {
      const row = el("label", "pick" + (c.busy ? " busy" : ""));
      const cb = el("input");
      cb.type = "checkbox";
      cb.disabled = !!c.busy;
      cb.addEventListener("change", () => { if (cb.checked) picked.add(c.id); else picked.delete(c.id); sync(); });
      const txt = el("span", "txt");
      txt.append(el("b", null, c.title), el("span", null, c.busy ? `Уже в сетке ${c.busy} — сначала уберите оттуда`
        : (c.channel ? "Канал" : "Чат") + ` · ваш ранг ${c.rank}`));
      row.append(cb, txt);
      add.append(row);
    });
    sync();
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        const r = await call("net_add", { net: d.net.id, chats: Array.from(picked), silent: netSilent() });
        toast(`Добавлено: ${r.added}` + (r.errors.length ? ` · не удалось: ${r.errors.length}` : ""), !!r.errors.length && !r.added);
        if (r.errors.length) setTimeout(() => toast(r.errors[0], true), 3300);
        state.netSection = "chats";
        openNet(d.net.id);
      } catch (e) {
        toast(e.message, true);
        sync();
      }
    });
    const p = el("p", "center");
    p.append(btn);
    add.append(p);
  }
  // Кнопка «нажми дважды»: случайно не удалишь
  function twoTap(label, sure, action) {
    const b = el("button", "btn small danger", label);
    b.type = "button";
    let armed = false;
    let timer;
    const reset = () => { armed = false; b.textContent = label; b.classList.remove("sure"); b.disabled = false; };
    b.addEventListener("click", async () => {
      if (!armed) {
        armed = true;
        b.textContent = sure;
        b.classList.add("sure");
        timer = setTimeout(reset, 4000);
        return;
      }
      clearTimeout(timer);
      b.disabled = true;
      try { await action(); } catch (e) { toast(e.message, true); reset(); }
    });
    return b;
  }
  let delArmed = false;
  function resetDelete() { delArmed = false; $("n-delete").textContent = "Удалить сетку"; $("n-delete").classList.remove("sure"); }
  async function deleteNet() {
    const b = $("n-delete");
    if (!delArmed) {
      delArmed = true;
      b.textContent = "Точно удалить сетку? Нажмите ещё раз";
      b.classList.add("sure");
      setTimeout(resetDelete, 5000);
      return;
    }
    b.disabled = true;
    try {
      await call("net_delete", { net: state.net.net.id, silent: netSilent() });
      toast("Сетка удалена");
      location.hash = "nets";
    } catch (e) {
      toast(e.message, true);
    }
    b.disabled = false;
    resetDelete();
  }

  // Консоль сетки: команда → бот показывает, что изменится → «Подтвердить»
  function logOf() {
    const id = state.net.net.id;
    if (!state.netLogs[id]) {
      state.netLogs[id] = [{ who: "bot", text: "Команды здесь действуют во всех чатах сетки. Например: «дк бан 3» — бан с 3 ранга везде. " +
        "Перед изменением я покажу, что поменяется, и попрошу подтвердить. «помощь» — все команды." }];
    }
    return state.netLogs[id];
  }
  function renderConsole() {
    const head = $("n-console-head");
    if (!head.querySelector(".q")) head.append(qBtn("netConsole", () => head));
    const box = $("n-log");
    box.textContent = "";
    logOf().forEach((m) => box.append(msgEl(m)));
    box.scrollTop = box.scrollHeight;
    const chips = $("n-chips");
    if (!chips.firstChild) {
      ["помощь", "чаты", "баны", "муты"].forEach((t) => {
        const b = el("button", null, t);
        b.type = "button";
        b.addEventListener("click", () => sendCmd(t));
        chips.append(b);
      });
    }
  }
  function msgEl(m) {
    const b = el("div", "msg " + m.who, m.text);
    if (m.token && !m.closed) {
      const acts = el("div", "acts");
      const ok = el("button", "btn primary", "✅ Подтвердить");
      ok.type = "button";
      const no = el("button", "btn", "Отмена");
      no.type = "button";
      ok.addEventListener("click", () => confirmCmd(m));
      no.addEventListener("click", () => { m.closed = true; push({ who: "bot", text: "Отменено — ничего не поменялось." }); });
      acts.append(ok, no);
      b.append(acts);
    }
    return b;
  }
  function push(m) {
    const log = logOf();
    log.push(m);
    if (log.length > 60) log.splice(1, log.length - 60);
    renderConsole();
  }
  async function sendCmd(text) {
    text = (text || "").trim();
    if (!text) return;
    const id = state.net.net.id;
    logOf().forEach((m) => { if (m.token) m.closed = true; });    // старые подтверждения больше не действуют
    push({ who: "me", text });
    try {
      const r = await call("net_cmd", { net: id, text });
      if (state.net.net.id !== id) return;
      if (r.reply) push({ who: "bot", text: r.reply });
      else push({ who: "bot", text: r.preview + "\n\nПрименить?", token: r.token, cmd: text });
    } catch (e) {
      push({ who: "err", text: e.message });
    }
  }
  async function confirmCmd(m) {
    m.closed = true;
    const id = state.net.net.id;
    renderConsole();
    try {
      const r = await call("net_cmd", { net: id, text: m.cmd, token: m.token, silent: netSilent() });
      push({ who: r.partial ? "bot" : "ok", text: r.done + (r.notified ? "\nБот напишет об этом в чаты." : "") });
      if (/^(глобан|глоразбан|гломут|глоразмут)/i.test(m.cmd.replace(/^[!/\s]*(сетка\s+)?/i, ""))) {
        const d = await call("net", { net: id }).catch(() => null);
        if (d && state.net.net.id === id) {
          state.net = d;
          $("n-stats").firstChild.nextSibling.textContent = `Глобанов: ${d.bans} · глобальных мутов: ${d.mutes}`;
        }
      }
    } catch (e) {
      push({ who: "err", text: e.message });
    }
  }

  // ---------- Пост в канал ----------
  const REPEATS = [[0, "Не повторять"], [3600, "Каждый час"], [7200, "Каждые 2 часа"], [10800, "Каждые 3 часа"],
    [21600, "Каждые 6 часов"], [43200, "Каждые 12 часов"], [86400, "Раз в сутки"], [172800, "Раз в двое суток"],
    [604800, "Раз в неделю"]];
  const REPEAT_TEXT = Object.fromEntries(REPEATS.map(([v, t]) => [v, t.toLowerCase()]));
  const fLocal = new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const whenLocal = (t) => (t ? fLocal.format(new Date(Number(t) * 1000)).replace(",", "") : "");
  state.post = { chat: null, id: null, when: "now", buttons: [], kind: "channel", phoneOk: true, photos: [], photosMax: 10 };
  const PK = {
    channel: { sub: "Пост в канал", title: "Новый пост", edit: "Изменить пост", now: "Опубликовать", nowRep: "Опубликовать и повторять",
      sent: "Пост опубликован", unpost: "Удалить из канала", unposted: "Удалён из канала", what: "поста" },
    chat: { sub: "Сообщение от бота", title: "Новое сообщение от бота", edit: "Изменить сообщение", now: "Отправить",
      nowRep: "Отправить и повторять", sent: "Сообщение отправлено", unpost: "Удалить из чата", unposted: "Удалено из чата",
      what: "сообщения" },
  };
  const pk = () => PK[state.post.kind] || PK.channel;
  function applyKindTexts() {
    const chat = state.post.kind === "chat";
    $("post-text").placeholder = (chat ? "Текст сообщения" : "Текст поста") +
      ". Выделите слово и нажмите «Ссылка», чтобы наложить на него ссылку.";
    $("btns-head").querySelector("b").textContent = chat ? "Кнопки под сообщением" : "Кнопки под постом";
    if (!state.post.id) $("post-title").textContent = pk().title;
  }

  // Черновик: всё, что набрано в редакторе, сохраняется на этом устройстве (по чату) и возвращается при входе
  const DRAFT_TTL = 14 * 86400e3;
  let draftTimer = null, draftMute = false;
  const draftKey = () => "fyrys-draft:" + state.post.chat;
  function draftSave() {
    if (draftMute || !state.post.chat) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      const ps = state.post;
      const d = { t: Date.now(), id: ps.id, text: $("post-text").value, when: ps.when, at: $("post-at").value,
        repeat: $("post-repeat").value, del: $("post-del").checked, silent: $("post-silent").checked,
        buttons: ps.buttons.map((b) => ({ text: b.text, url: b.url, same: !!b.same })),
        photos: ps.photos.filter((p) => p.token).map((p) => ({ token: p.token, url: p.url || null, thumb: p.thumb || null })) };
      const empty = !d.text.trim() && !d.buttons.length && !d.photos.length && !d.id;
      try {
        if (empty) localStorage.removeItem(draftKey()); else localStorage.setItem(draftKey(), JSON.stringify(d));
      } catch (e) { /* место кончилось или приватный режим — черновик не сохраним */ }
    }, 300);
  }
  function draftClear() {
    clearTimeout(draftTimer);
    try { localStorage.removeItem(draftKey()); } catch (e) { /* приватный режим */ }
  }
  function draftLoad() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(draftKey()) || "null"); } catch (e) { d = null; }
    if (!d || Date.now() - (d.t || 0) > DRAFT_TTL) return false;
    const ps = state.post;
    draftMute = true;
    ps.id = d.id || null;
    $("post-text").value = d.text || "";
    ps.when = d.when === "at" ? "at" : "now";
    if (d.at) $("post-at").value = d.at;
    $("post-repeat").value = String(d.repeat || 0);
    $("post-del").checked = !!d.del;
    $("post-silent").checked = !!d.silent;
    ps.buttons = (d.buttons || []).map((b) => ({ text: b.text || "", url: b.url || "", same: !!b.same }));
    ps.photos = (d.photos || []).map((p) => ({ token: p.token, url: p.url, thumb: p.thumb }));
    $("post-title").textContent = ps.id ? `${pk().edit} №${ps.id}` : pk().title;
    renderPhotos();
    postSync();
    draftMute = false;
    return true;
  }

  function postResetForm() {
    const ps = state.post;
    ps.id = null;
    ps.when = "now";
    ps.buttons = [];
    ps.photos = [];
    renderPhotos();
    $("post-text").value = "";
    $("post-repeat").value = "0";
    $("post-del").checked = false;
    $("post-silent").checked = false;
    const d = new Date(Date.now() + 3600e3);
    d.setMinutes(0, 0, 0);
    $("post-at").value = toLocalInput(d);
    $("post-title").textContent = pk().title;
    $("linkbar").hidden = true;
    postSync();
    draftSave();
  }
  function toLocalInput(d) {
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  async function openPost(id) {
    show("post");
    const known = state.chats.find((c) => c.id === id) || (state.chat && state.chat.chat.id === id ? state.chat.chat : null);
    const kind = state.chat && state.chat.chat.id === id ? (state.chat.channel ? "channel" : "chat") : state.post.kind;
    state.post.kind = kind;
    setBar(known ? known.title : "Чат", pk().sub);
    applyKindTexts();
    if (state.post.chat !== id) {
      state.post.chat = id;
      if (!$("post-repeat").options.length) options($("post-repeat"), REPEATS, 0);
      draftMute = true;
      postResetForm();
      draftMute = false;
      if (draftLoad()) toast("📝 Черновик восстановлен");
    }
    [["post-head", "postText"], ["btns-head", "postBtns"], ["when-head", "postWhen"], ["photos-head", "photos"],
      ["pub-head", "pub"]].forEach(([h, k]) => {
      const el_ = $(h);
      if (!el_.querySelector(".q")) el_.append(qBtn(k, () => el_));
    });
    loadPosts();
  }

  // Разметка: обернуть выделенное
  function wrapSel(before, after, placeholder) {
    const t = $("post-text");
    const a = t.selectionStart, b = t.selectionEnd;
    const sel = t.value.slice(a, b) || placeholder || "";
    t.value = t.value.slice(0, a) + before + sel + after + t.value.slice(b);
    t.focus();
    t.setSelectionRange(a + before.length, a + before.length + sel.length);
    postSync();
  }
  let linkSel = null;
  function toolClick(kind) {
    if (kind === "b") return wrapSel("**", "**", "жирный");
    if (kind === "i") return wrapSel("*", "*", "курсив");
    if (kind === "s") return wrapSel("~~", "~~", "текст");
    const t = $("post-text");
    linkSel = [t.selectionStart, t.selectionEnd];         // запомнили выделение: поле ссылки заберёт фокус
    $("linkbar").hidden = false;
    $("link-url").value = "";
    $("link-url").focus();
  }
  function insertLink(e) {
    e.preventDefault();
    const url = $("link-url").value.trim();
    if (!/^https?:\/\/\S+$/i.test(url)) { toast("Ссылка должна начинаться с https://", true); return; }
    const t = $("post-text");
    const [a, b] = linkSel || [t.value.length, t.value.length];
    const sel = t.value.slice(a, b).replace(/[\[\]]/g, "") || "текст ссылки";
    const md = `[${sel}](${url.replace(/\)/g, "%29")})`;
    t.value = t.value.slice(0, a) + md + t.value.slice(b);
    $("linkbar").hidden = true;
    t.focus();
    t.setSelectionRange(a + 1, a + 1 + sel.length);
    postSync();
  }

  // Безопасный предпросмотр разметки (только наши шаблоны, всё остальное — текст)
  function mdPreview(text) {
    const esc = (x) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    let h = esc(text);
    h = h.replace(/`([^`\n]+)`/g, "<code>$1</code>");
    h = h.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    h = h.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>").replace(/__([^_\n]+)__/g, "<b>$1</b>");
    h = h.replace(/~~([^~\n]+)~~/g, "<s>$1</s>");
    h = h.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<i>$2</i>").replace(/(^|[^\w])_([^_\n]+)_/g, "$1<i>$2</i>");
    return h;
  }
  function buttonRows() {
    const rows = [];
    state.post.buttons.forEach((b, i) => {
      const item = { text: b.text.trim(), url: b.url.trim() };
      if (!item.text && !item.url) return;
      if (i > 0 && b.same && rows.length && rows[rows.length - 1].length < 3) rows[rows.length - 1].push(item);
      else rows.push([item]);
    });
    return rows;
  }
  function renderPostButtons() {
    const box = $("post-btns");
    box.textContent = "";
    if (!state.post.buttons.length) box.append(el("p", "desc", "Кнопок нет. Добавьте, если нужны ссылки под постом."));
    state.post.buttons.forEach((b, i) => {
      const row = el("div", "pbtn");
      const t = el("input");
      t.type = "text"; t.placeholder = "Текст кнопки"; t.maxLength = 40; t.value = b.text;
      t.addEventListener("input", () => { b.text = t.value; postPreview(); draftSave(); });
      const u = el("input");
      u.type = "url"; u.placeholder = "https://…"; u.value = b.url;
      u.addEventListener("input", () => { b.url = u.value; postPreview(); draftSave(); });
      const x = el("button", "x", "✕");
      x.type = "button";
      x.setAttribute("aria-label", "Убрать кнопку");
      x.addEventListener("click", () => { state.post.buttons.splice(i, 1); renderPostButtons(); postPreview(); draftSave(); });
      row.append(t, u, x);
      if (i > 0) {
        const l = el("label", "same");
        const c = el("input");
        c.type = "checkbox"; c.checked = !!b.same;
        c.addEventListener("change", () => { b.same = c.checked; postPreview(); draftSave(); });
        l.append(c, el("span", null, "В один ряд с предыдущей"));
        row.append(l);
      }
      box.append(row);
    });
    $("btn-add").disabled = state.post.buttons.length >= 12;
  }
  function postPreview() {
    const pv = $("post-preview");
    const text = $("post-text").value;
    pv.innerHTML = text.trim() ? mdPreview(text) : (state.post.photos.length ? "" : '<span class="muted">Здесь появится текст поста</span>');
    if (state.post.photos.length) {
      const g = el("div", "pv-photos");
      state.post.photos.forEach((p) => {
        const src = p.local || p.thumb || p.url;
        if (src) { const im = el("img"); im.src = src; im.alt = ""; g.append(im); } else g.append(el("span", null, "📷"));
      });
      pv.prepend(g);
    }
    if (state.post.sign && (text.trim() || state.post.photos.length)) pv.append(el("div", "pv-sign", state.post.sign));
    const rows = buttonRows();
    if (rows.length) {
      const bb = el("div", "pv-btns");
      rows.forEach((r) => {
        const rr = el("div", "pv-row");
        r.forEach((b) => rr.append(el("span", null, b.text || "Кнопка")));
        bb.append(rr);
      });
      pv.append(bb);
    }
  }
  function postSync() {
    const ps = state.post;
    document.querySelectorAll("#post-when button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.w === ps.when)));
    $("post-at-box").hidden = ps.when !== "at";
    const rep = Number($("post-repeat").value);
    $("post-del-box").hidden = !rep;
    draftSave();
    $("post-count").textContent = `${$("post-text").value.length} / 4000`;
    $("post-send").textContent = ps.id ? "Сохранить" : ps.when === "now" ? (rep ? pk().nowRep : pk().now) : "Запланировать";
    $("post-send").disabled = !ps.phoneOk;
    renderPostButtons();
    postPreview();
  }
  async function postSend() {
    const ps = state.post;
    const text = $("post-text").value.trim();
    if (state.post.photos.some((p) => !p.token)) { toast("Фото ещё загружаются — подождите", true); return; }
    if (!text && !state.post.photos.length) { toast("Напишите текст или добавьте фото", true); return; }
    const bad = state.post.buttons.find((b) => (b.text.trim() || b.url.trim()) && !/^https?:\/\/\S+$/i.test(b.url.trim()));
    if (bad) { toast(`Ссылка кнопки «${bad.text || "без текста"}» должна начинаться с https://`, true); return; }
    const body = { chat: ps.chat, text, buttons: buttonRows(), photos: ps.photos.map((p) => ({ token: p.token, url: p.url || null })),
      when: ps.when, repeat_sec: Number($("post-repeat").value),
      delete_prev: $("post-del").checked, silent: $("post-silent").checked };
    if (ps.id) body.id = ps.id;
    if (ps.when === "at") {
      const t = new Date($("post-at").value).getTime();
      if (!t) { toast("Укажите дату и время", true); return; }
      body.send_at = Math.floor(t / 1000);
    }
    const btn = $("post-send");
    btn.disabled = true;
    try {
      const r = await call("post_save", body);
      toast(ps.when === "now" ? pk().sent : `Запланировано на ${whenLocal(r.post.send_at)}`);
      draftClear();
      postResetForm();
      loadPosts();
    } catch (e) {
      toast(e.message, true);
    }
    btn.disabled = false;
  }
  function postEdit(p) {
    const ps = state.post;
    ps.id = p.id;
    $("post-text").value = p.text;
    ps.buttons = [];
    p.buttons.forEach((row) => row.forEach((b, j) => ps.buttons.push({ text: b.text, url: b.url, same: j > 0 })));
    ps.photos = (p.photos || []).map((x) => ({ token: x.token, url: x.url }));
    renderPhotos();
    $("post-repeat").value = String(p.repeat_sec || 0);
    $("post-del").checked = p.delete_prev;
    $("post-silent").checked = p.silent;
    const future = p.send_at && p.send_at * 1000 > Date.now() + 60e3 && (p.status === "scheduled" || p.status === "repeat");
    ps.when = future ? "at" : "now";
    if (future) $("post-at").value = toLocalInput(new Date(p.send_at * 1000));
    $("post-title").textContent = `${pk().edit} №${p.id}`;
    postSync();
    draftSave();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function loadPosts() {
    const box = $("post-list");
    box.textContent = "";
    let j;
    try {
      j = await call("posts", { chat: state.post.chat });
    } catch (e) {
      note(box, e.message);
      return;
    }
    state.post.kind = j.kind || state.post.kind;
    state.post.photosMax = j.photos_max || 10;
    if (j.pub) renderPub(j.pub);
    setBar($("bar-title").textContent, pk().sub);
    phoneGate(j);
    state.post.sign = j.sign ? j.sign.replace(/^— \[(.*)\]\(.*\)$/, "— $1") : null;
    postPreview();
    $("sign-note").hidden = !j.sign;
    if (j.sign) $("sign-note").textContent = `✍️ Внизу будет подпись: ${state.post.sign} (так настроил создатель).`;
    applyKindTexts();
    $("post-send").textContent = state.post.id ? "Сохранить" : state.post.when === "now"
      ? (Number($("post-repeat").value) ? pk().nowRep : pk().now) : "Запланировать";
    box.append(secHead("Запланированные и повторяющиеся", "posts"));
    if (!j.active.length) box.append(el("p", "note", "Таких постов нет."));
    j.active.forEach((p) => box.append(postItem(p)));
    if (j.done.length) {
      const h = el("div", "sec-head gap");
      h.append(el("b", null, "Отправленные и остановленные"));
      box.append(h);
      j.done.forEach((p) => box.append(postItem(p)));
    }
  }
  function postItem(p) {
    const it = el("div", "pitem");
    it.append(el("div", "ptext", p.text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[*~_`]/g, "")));
    const parts = [];
    if (p.status === "scheduled") parts.push("⏰ Выйдет " + whenLocal(p.send_at));
    if (p.status === "repeat") parts.push(`🔁 ${REPEAT_TEXT[p.repeat_sec] || "по кругу"} · следующий ${whenLocal(p.send_at)}`);
    if (p.status === "sent") parts.push("✅ Отправлен " + whenLocal(p.last_sent));
    if (p.status === "stopped") parts.push("⏹ Остановлен");
    if (p.status === "error") parts.push("⚠️ Не отправлен");
    if (p.status === "frozen") parts.push(`❄️ Заморожен до ${whenLocal(p.frozen_until)} — продлите подписку «Публикатор», иначе пост удалится`);
    if (p.photos && p.photos.length) parts.push(`фото: ${p.photos.length}`);
    if (p.sent_count && p.status !== "sent") parts.push(`выходил ${p.sent_count} раз` + (p.last_sent ? `, последний — ${whenLocal(p.last_sent)}` : ""));
    if (p.delete_prev && p.repeat_sec) parts.push("прошлый удаляется");
    if (p.buttons.length) parts.push(`кнопок: ${p.buttons.reduce((n, r) => n + r.length, 0)}`);
    it.append(el("div", "pst", parts.join(" · ")));
    if (p.error) it.append(el("div", "pst err", p.error));
    const acts = el("div", "acts");
    const act = (label, action, cls) => {
      const b = el("button", "btn small" + (cls ? " " + cls : ""), label);
      b.type = "button";
      b.addEventListener("click", () => postAction(p, action, b));
      return b;
    };
    const ed = el("button", "btn small", "Изменить");
    ed.type = "button";
    ed.addEventListener("click", () => postEdit(p));
    if (p.status === "scheduled" || p.status === "repeat") {
      // отложенный — можно отправить сразу, не дожидаясь времени (у повторяющегося расписание сохранится)
      acts.append(act("🚀 Отправить сейчас", "send", "primary"), ed);
    } else {
      acts.append(ed, act("Отправить ещё раз", "send"));
    }
    if (p.status === "scheduled" || p.status === "repeat") acts.append(act("Остановить", "stop"));
    if (p.has_msg) acts.append(twoTap(pk().unpost, "Точно удалить?", () => postAction(p, "unpost")));
    if (p.status !== "scheduled" && p.status !== "repeat") acts.append(twoTap("Убрать из списка", "Точно убрать?", () => postAction(p, "forget")));
    if (p.url) acts.append(msgLink(p.url));
    it.append(acts);
    return it;
  }
  // Фото: сжимаем в браузере (до 1600 px, JPEG) и загружаем по одному — бот кладёт их на сервер MAX
  function renderPhotos() {
    const box = $("post-photos");
    box.textContent = "";
    state.post.photos.forEach((p, i) => {
      const d = el("div", "photo" + (p.token ? "" : " loading"));
      if (p.local || p.thumb || p.url) { const im = el("img"); im.src = p.local || p.thumb || p.url; im.alt = "Фото " + (i + 1); d.append(im); }
      else d.append(el("span", null, "📷 " + (i + 1)));
      const x = el("button", "x", "✕");
      x.type = "button";
      x.setAttribute("aria-label", "Убрать фото");
      x.addEventListener("click", () => { state.post.photos.splice(i, 1); renderPhotos(); postPreview(); draftSave(); });
      d.append(x);
      box.append(d);
    });
    $("photo-count").textContent = `${state.post.photos.length} из ${state.post.photosMax}`;
  }
  function shrinkImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 1600 / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        let q = 0.85, data = c.toDataURL("image/jpeg", q);
        while (data.length > 1.5e6 && q > 0.3) { q -= 0.1; data = c.toDataURL("image/jpeg", q); }   // запрос до 2 МБ (Caddy)
        const tk = Math.min(1, 200 / Math.max(img.width, img.height));        // миниатюра — для черновика
        const t = document.createElement("canvas");
        t.width = Math.max(1, Math.round(img.width * tk)); t.height = Math.max(1, Math.round(img.height * tk));
        t.getContext("2d").drawImage(img, 0, 0, t.width, t.height);
        resolve({ data, local: url, thumb: t.toDataURL("image/jpeg", 0.6) });
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Не удалось открыть фото")); };
      img.src = url;
    });
  }
  async function addPhotos(files) {
    const ps = state.post;
    for (const f of Array.from(files || [])) {
      if (ps.photos.length >= ps.photosMax) { toast(`Фото — не больше ${ps.photosMax}`, true); break; }
      if (!/^image\//.test(f.type)) continue;
      const item = { token: null, url: null, local: null };
      ps.photos.push(item);
      renderPhotos();
      try {
        const sh = await shrinkImage(f);
        item.local = sh.local;
        item.thumb = sh.thumb;
        renderPhotos();
        const r = await call("photo_upload", { chat: ps.chat, data: sh.data });
        item.token = r.token;
        draftSave();
      } catch (e) {
        ps.photos.splice(ps.photos.indexOf(item), 1);
        toast(e.message, true);
      }
      renderPhotos();
      postPreview();
    }
  }

  // Подписка «Публикатор»
  function renderPub(p) {
    state.pub = p;
    $("pub-line").textContent = `Повторяющихся постов с фото: ${p.used} из ${p.limit}` +
      (p.frozen ? ` · ❄️ заморожено: ${p.frozen}` : "") + (p.tier ? ` · ⭐ до ${whenLocal(p.until)}` : "");
    $("pub-state").textContent = p.tier
      ? `Ваш тариф: ${p.tier} ирисок в неделю — до ${p.limit} повторяющихся постов с фото. Действует до ${whenLocal(p.until)}.`
      : `Без подписки — до ${p.free} повторяющихся постов с фото (во всех каналах и чатах). Разовые посты — без ограничений.`;
    const box = $("pub-tiers");
    box.textContent = "";
    p.tiers.forEach(([price, lim]) => {
      const b = el("button", "pub-tier" + (p.tier === price ? " cur" : ""));
      b.type = "button";
      b.append(el("b", null, `${price} 🍬 / неделя`), el("span", null, `до ${lim} постов с фото` + (p.tier === price ? " · продлить" : "")));
      let armed = false;
      b.addEventListener("click", async () => {
        if (!armed) {                                      // второе нажатие — покупка
          armed = true;
          b.querySelector("span").textContent = `Купить за ${price} 🍬? Нажмите ещё раз`;
          setTimeout(() => { armed = false; renderPub(state.pub); }, 4000);
          return;
        }
        b.disabled = true;
        try {
          const r = await call("pub_buy", { tier: price });
          toast(`Подписка оформлена до ${whenLocal(r.pub.until)}`);
          renderPub(r.pub);
          loadPosts();
        } catch (e) {
          toast(e.message, true);
          renderPub(state.pub);
        }
      });
      box.append(b);
    });
    $("pub-bal").textContent = `Ваш баланс: ${p.balance} 🍬. Ириски за подписку уходят боту и выбывают из оборота.`;
  }

  // Подтверждение номера (только для сообщений в чат)
  let phoneTimer = null;
  function phoneGate(j) {
    const need = !!j.phone_required;
    state.post.phoneOk = !need || !!j.phone;
    $("phone-box").hidden = !need || !!j.phone;
    $("phone-ok").hidden = !need || !j.phone;
    if (need && j.phone) $("phone-ok").textContent = `📱 Номер подтверждён: ${j.phone}. Вы отвечаете за текст сообщений от имени бота.`;
    const h = $("phone-head");
    if (!h.querySelector(".q")) h.append(qBtn("phone", () => h));
    $("post-send").disabled = !state.post.phoneOk;
    if (state.post.phoneOk && phoneTimer) { clearInterval(phoneTimer); phoneTimer = null; }
  }
  async function phoneCheck(quiet) {
    try {
      const r = await call("phone_status", {});
      if (r.verified) {
        phoneGate({ phone_required: true, phone: r.phone });
        if (!quiet) toast("Номер подтверждён");
      } else if (!quiet) {
        toast("Пока не пришло. Нажмите в личке с ботом «📱 Отправить мой номер».", true);
      }
    } catch (e) {
      if (!quiet) toast(e.message, true);
    }
  }
  async function phoneRequest() {
    const b = $("phone-req");
    b.disabled = true;
    try {
      await call("phone_request", {});
      $("phone-text").textContent = "Бот прислал вам сообщение в личку. Откройте диалог с ботом, нажмите «📱 Отправить мой номер» и вернитесь сюда — проверим сами.";
      toast("Сообщение в личке — нажмите там кнопку");
      if (phoneTimer) clearInterval(phoneTimer);
      let n = 0;
      phoneTimer = setInterval(() => {                     // две минуты ждём подтверждения
        if (++n > 30 || $("v-post").hidden) { clearInterval(phoneTimer); phoneTimer = null; return; }
        phoneCheck(true);
      }, 4000);
    } catch (e) {
      toast(e.message, true);
    }
    b.disabled = false;
  }

  async function postAction(p, action, btn) {
    if (btn) btn.disabled = true;
    try {
      await call("post_action", { chat: state.post.chat, id: p.id, action });
      toast({ send: pk().sent, stop: "Остановлен", unpost: pk().unposted, forget: "Убран из списка" }[action]);
    } catch (e) {
      toast(e.message, true);
    }
    loadPosts();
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
  const isRoute = (h) => /^(#?|#c=-?\d{1,19}|#p=-?\d{1,19}|#nets|#n=\d{1,9}|#kurs|#ai)$/.test(h || "");
  let loginWait = null;
  async function ensureLogin(quiet) {
    if (state.session) return true;
    if (!loginWait) loginWait = login(quiet).finally(() => { loginWait = null; });
    return loginWait;
  }
  // Открыто в MAX (мини-приложение): без входа — а значит, и без подписки на канал — не открывается ни одна
  // вкладка. На сайте в браузере «Курс» и «Furs AI» открыты всем.
  const inMax = () => !!(WA && (WA.initData || state.launchFragment));
  async function route() {
    const h = location.hash;
    if ((h === "#kurs" || h === "#ai") && inMax() && !(await ensureLogin())) {
      showLogin(state.loginError || "Не удалось войти.", true, state.loginSub);
      return;
    }
    if (h === "#kurs") return openKurs();
    if (h === "#ai") return openAi();
    if (!(await ensureLogin())) {
      // вход шёл в фоне (без экрана входа) и не удался — показываем причину
      if ($("v-login").hidden && !/^#(kurs|ai)$/.test(location.hash)) showLogin(state.loginError || "Не удалось войти.", true, state.loginSub);
      return;
    }
    const m = /^#c=(-?\d{1,19})$/.exec(location.hash);
    const n = /^#n=(\d{1,9})$/.exec(location.hash);
    const pc = /^#p=(-?\d{1,19})$/.exec(location.hash);
    if (m) openChat(m[1]);
    else if (pc) openPost(pc[1]);
    else if (n) openNet(n[1]);
    else if (location.hash === "#nets") openNets();
    else if (location.hash !== "#kurs" && location.hash !== "#ai") openChats();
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
  function goBack() {
    const p = /^#p=(-?\d{1,19})$/.exec(location.hash);
    location.hash = p ? "c=" + p[1] : /^#n=/.test(location.hash) ? "nets" : "";
  }
  async function start() {
    if (WA) {
      try { if (WA.ready) WA.ready(); } catch (e) { /* нет в этой версии */ }
      try { if (WA.BackButton) WA.BackButton.onClick(goBack); } catch (e) { /* нет в этой версии */ }
    }
    document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => {
      const want = b.dataset.tab === "panel" ? "" : "#" + b.dataset.tab;
      if (location.hash !== want) location.hash = want; else route();
    }));
    headVars();
    window.addEventListener("resize", headVars);
    window.addEventListener("scroll", () => { if ($("v-kurs").hidden) onScrollY(window.scrollY); }, { passive: true });
    // «Назад» — всегда к списку чатов: панель могли открыть сразу на чате (кнопкой из чата), и истории позади нет
    $("back").addEventListener("click", goBack);
    $("c-id").addEventListener("click", async () => {
      const id = $("c-id").dataset.id || "";
      try { await navigator.clipboard.writeText(id); toast("ID скопирован: " + id); }
      catch (e) { toast("ID: " + id); }                 // в старом окне MAX без доступа к буферу — просто покажем
    });
    $("sub-open").addEventListener("click", (e) => {
      const u = $("sub-open").href;
      if (WA && /^https:\/\/max\.ru\//.test(u)) { e.preventDefault(); openMax(u); }
    });
    $("sub-check").addEventListener("click", async () => {
      const b = $("sub-check");
      b.disabled = true;
      $("login-text").textContent = "Проверяем подписку…";
      if (await ensureLogin(false)) route();
      b.disabled = false;
    });
    $("net-form").addEventListener("submit", createNet);
    $("post-btn").addEventListener("click", () => { if (state.chat) location.hash = "p=" + state.chat.chat.id; });
    $("post-gear").addEventListener("click", () => postCfgOpen($("post-cfg").hidden));
    $("post-cfg-rank").addEventListener("change", () => postCfgSave("rank"));
    $("post-cfg-sign").addEventListener("change", () => postCfgSave("sign"));
    $("post-cfg-head").append(qBtn("postCfg", () => $("post-cfg-head")));
    document.querySelectorAll("#post-tools button").forEach((b) => b.addEventListener("click", () => toolClick(b.dataset.md)));
    $("linkbar").addEventListener("submit", insertLink);
    $("post-text").addEventListener("input", () => { $("post-count").textContent = `${$("post-text").value.length} / 4000`; postPreview(); draftSave(); });
    ["post-at", "post-del", "post-silent"].forEach((i) => $(i).addEventListener("change", draftSave));
    $("btn-add").addEventListener("click", () => { state.post.buttons.push({ text: "", url: "", same: false }); renderPostButtons(); postPreview(); draftSave(); });
    document.querySelectorAll("#post-when button").forEach((b) => b.addEventListener("click", () => { state.post.when = b.dataset.w; postSync(); }));
    $("post-repeat").addEventListener("change", postSync);
    $("post-send").addEventListener("click", postSend);
    $("post-reset").addEventListener("click", () => { draftClear(); postResetForm(); });
    $("phone-req").addEventListener("click", phoneRequest);
    $("photo-input").addEventListener("change", (e) => { addPhotos(e.target.files); e.target.value = ""; });
    $("pub-btn").addEventListener("click", () => { $("pub-card").hidden = !$("pub-card").hidden; });
    $("phone-check").addEventListener("click", () => phoneCheck(false));
    $("n-form").addEventListener("submit", (e) => { e.preventDefault(); const t = $("n-input").value; $("n-input").value = ""; sendCmd(t); });
    $("n-delete").addEventListener("click", deleteNet);
    $("n-silent").addEventListener("change", () => {
      if (state.net) store.set("fyrys-net-silent:" + state.net.net.id, $("n-silent").checked ? "1" : "0");
    });
    document.querySelectorAll("#n-sections button").forEach((b) => b.addEventListener("click", () => setNetSection(b.dataset.ns)));
    $("q").addEventListener("input", renderCmds);
    $("ed-mode").addEventListener("change", () => { state.editorMode = $("ed-mode").checked; renderCmds(); });
    $("ed-mode-box").querySelector("span").append(" ", qBtn("editors", () => $("ed-mode-box")));
    $("silent-box").querySelector("span:last-child").append(" ", qBtn("silent", () => $("silent-box")));
    document.querySelector('label[for="silent-rank"]').append(" ", qBtn("silentRank", () => document.querySelector('label[for="silent-rank"]')));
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
    // в MAX входим заново при каждом открытии: так проверяется подписка на канал (сохранённую сессию не берём)
    if (saved && saved.s && !hasLink && !inMax() && (!who || !saved.user || saved.user.id === who)) state.session = saved;
    // Открыли сразу «Курс» или «Furs AI» — входим в фоне: на странице курса будут баланс и результат покупок
    if (!state.session && /^#(kurs|ai)$/.test(location.hash)) ensureLogin(true);
    route();
  }
  start();
})();
