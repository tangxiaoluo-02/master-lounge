/* 大師會客室：頁面邏輯（戰情室／個股會診／心法卡／紀律道場） */
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const app = $("#app");
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v, d = 2) => v === null || v === undefined ? "-" : Number(v).toLocaleString("zh-TW", { minimumFractionDigits: d, maximumFractionDigits: d });
  const sign = v => v > 0 ? "up" : v < 0 ? "down" : "";
  const pct = v => v === null || v === undefined ? "-" : (v > 0 ? "+" : "") + Number(v).toFixed(2) + "%";

  const EXTRA = [];   // pages.js 註冊的其他頁面
  const cache = {};
  async function get(path) {
    if (!cache[path]) cache[path] = fetch(path, { cache: "no-cache" }).then(r => { if (!r.ok) throw new Error(path + " " + r.status); return r.json(); });
    return cache[path];
  }

  // ── 共用資料 ──
  let INDEX = [], CARDS = null;
  async function boot() {
    try {
      const [meta, idx, cards] = await Promise.all([get("data/meta.json"), get("data/index.json"), get("cards.json")]);
      INDEX = idx; CARDS = cards;
      $("#meta").textContent = `資料日期 ${meta.trade_date}｜更新於 ${meta.updated}（台灣時間）｜共 ${meta.n_stocks} 檔上市櫃股票`;
    } catch (e) { app.innerHTML = `<div class="empty">資料載入失敗：${esc(e.message)}</div>`; return; }
    initSearch();
    window.addEventListener("hashchange", route);
    route();
  }

  function route() {
    const h = location.hash || "#/";
    window.scrollTo(0, 0);
    document.querySelectorAll("[data-nav]").forEach(a => a.classList.remove("on"));
    let m;
    if ((m = h.match(/^#\/s\/(\d{4})/))) return pageStock(m[1]);
    for (const r of EXTRA) { const mm = h.match(r.re); if (mm) { nav(r.nav); return r.fn(...mm.slice(1).map(decodeURIComponent)); } }
    if (h.startsWith("#/cards")) { nav("cards"); return pageCards(); }
    if (h.startsWith("#/dojo")) { nav("dojo"); return pageDojo(); }
    nav("home"); pageHome();
  }
  function nav(k) { const a = document.querySelector(`[data-nav="${k}"]`); if (a) a.classList.add("on"); }

  // ── 搜尋 ──
  function initSearch() {
    const q = $("#q"), sug = $("#sug"); let hits = [], sel = 0;
    const render = () => {
      sug.innerHTML = hits.map((s, k) => `<a href="#/s/${s[0]}" class="${k === sel ? "on" : ""}"><span class="c">${s[0]}</span><span>${esc(s[1])}</span><span class="i">${esc(s[2])}</span></a>`).join("");
      sug.style.display = hits.length ? "block" : "none";
    };
    q.addEventListener("input", () => {
      const t = q.value.trim(); sel = 0;
      hits = t ? INDEX.filter(s => s[0].startsWith(t) || s[1].includes(t)).slice(0, 8) : [];
      render();
    });
    q.addEventListener("keydown", e => {
      if (e.key === "ArrowDown") { sel = Math.min(sel + 1, hits.length - 1); render(); e.preventDefault(); }
      else if (e.key === "ArrowUp") { sel = Math.max(sel - 1, 0); render(); e.preventDefault(); }
      else if (e.key === "Enter" && hits[sel]) { location.hash = `#/s/${hits[sel][0]}`; close(); }
      else if (e.key === "Escape") close();
    });
    sug.addEventListener("click", () => close());
    document.addEventListener("click", e => { if (!e.target.closest(".search")) sug.style.display = "none"; });
    function close() { q.value = ""; hits = []; render(); q.blur(); }
  }

  // ── 心法卡工具 ──
  function cardsOf(tag) { const s = CARDS.situations.find(x => x.tag === tag); return s ? s.items : []; }
  function dayPick(arr, salt = 0) {
    const d = new Date(); const k = d.getFullYear() * 400 + d.getMonth() * 32 + d.getDate() + salt;
    return arr[k % arr.length];
  }
  function popCards(tags, n = 3) {
    const out = [];
    for (const t of tags) { const it = cardsOf(t); if (!it.length) continue; const s = CARDS.situations.find(x => x.tag === t);
      const pick = dayPick(it, out.length * 7); out.push({ ...pick, title: s.emoji + " " + s.title }); if (out.length >= n) break; }
    return out;
  }

  // ═════════════ 戰情室（首頁） ═════════════
  async function pageHome() {
    app.innerHTML = `<div class="loading"><span></span>讀取戰情中…</div>`;
    const [mk, screen] = await Promise.all([get("data/market.json"), get("data/screen.json")]);
    const M = mk.market, S = mk.sectors;
    const daily = dayPick(cardsOf("心態")), chant = dayPick(CARDS.chants, 3);
    const lampTxt = { green: "可以<br>做多", yellow: "盤整<br>挑剔", orange: "降低<br>持股", red: "空頭<br>防守" }[M.light];
    const bad = M.light === "orange" || M.light === "red";

    const maxAbs = Math.max(...S.map(s => Math.abs(s.ret20)), 1);
    const secRow = s => {
      const w = Math.abs(s.ret20) / maxAbs * 50, left = s.ret20 >= 0 ? 50 : 50 - w;
      const col = s.ret20 >= 0 ? "var(--up)" : "var(--down)";
      return `<div class="sec"><span class="rk">${s.rank}</span><span>${esc(s.industry)}</span>
        <span class="bar"><span class="zero"></span><i style="left:${left}%;width:${w}%;background:${col};box-shadow:0 0 8px ${col}"></i></span>
        <span class="val ${sign(s.ret20)}">${pct(s.ret20)}</span></div>`;
    };

    app.innerHTML = `
    <div class="grid g-home">
      <section class="panel">
        <div class="ph"><h2>大盤燈號</h2><span class="en">MARKET SIGNAL</span><span class="r mono">${esc(M.date)}</span></div>
        <div class="mkt">
          <div class="lamp ${M.light}">${lampTxt}</div>
          <div>
            <div class="big ${sign(M.chg_pct)}">${num(M.close)} <small style="font-size:16px">${pct(M.chg_pct)}</small></div>
            <div class="kv"><span>趨勢 <b>${esc(M.trend)}</b></span><span>月線 <b>${num(M.ma20)}</b> ${M.ma20_up ? "↗" : "↘"}</span>
              <span>季線 <b>${num(M.ma60)}</b></span><span>近20日 <b class="${sign(M.ret20)}">${pct(M.ret20)}</b></span></div>
            <div class="kv"><span>建議持股水位 <b style="color:var(--gold)">${esc(M.position)}</b></span></div>
          </div>
        </div>
        <p class="say ${bad ? "warn" : ""}">🧭 ${esc(M.say)}<br><small style="color:var(--dim)">── 依朱家泓「做多前提」與「隨大盤調整資金比例」</small></p>
      </section>

      <section class="panel">
        <div class="ph"><h2>今日心法</h2><span class="en">DAILY WISDOM</span></div>
        <div class="quote">${esc(daily.text)}<small>── ${esc(daily.src)}</small></div>
        <div class="chant"><b>口訣</b>${esc(chant)}</div>
        <div class="chant" style="color:var(--txt)"><b>三師共識</b>${esc(dayPick(CARDS.consensus, 1))}</div>
      </section>

      <section class="panel">
        <div class="ph"><h2>族群強弱</h2><span class="en">SECTOR STRENGTH</span><span class="r">近 20 日等權平均漲跌</span></div>
        <div class="secs">${S.slice(0, 8).map(secRow).join("")}<div class="sep"></div>${S.slice(-5).map(secRow).join("")}</div>
        <p class="mini">朱家泓：做多要選「比大盤強」的前 3 名族群，再挑族群裡最強的 1～3 檔。</p>
      </section>

      <section class="panel">
        <div class="ph"><h2>大師提醒</h2><span class="en">REMINDER</span></div>
        <div class="pops">${popCards(bad ? ["大盤", "等待", "停損"] : ["選股", "追高", "停利"]).map(c =>
          `<div class="pop"><span class="t">${esc(c.title)}</span><br>${esc(c.text)}<small>── ${esc(c.src)}</small></div>`).join("")}</div>
      </section>

      <section class="panel span2">
        <div class="ph"><h2>大師篩選榜</h2><span class="en">SCREENER</span><span class="r">今天出現進場訊號的股票（已排除成交量 &lt;1000 張、股價 &lt;5 元）｜<a href="#/screen">完整選股 →</a>｜<a href="#/backtest">這些訊號過去成績如何？</a></span></div>
        ${bad ? `<p class="say warn">⚠️ 大盤做多前提不成立：以下訊號<b>只供觀察</b>，朱老師的紀律是先等大盤站回月線。</p>` : ""}
        <div class="tabs" id="ftabs">
          <button class="tab on" data-f="all">全部 ${screen.length}</button>
          <button class="tab" data-f="both">兩師同意 ${screen.filter(x => x.zhu.verdict === "可進場" && x.da.verdict === "可進場").length}</button>
          <button class="tab" data-f="da">箱子突破 ${screen.filter(x => x.da.signal).length}</button>
          <button class="tab" data-f="zhu">朱家泓訊號 ${screen.filter(x => x.zhu.signal).length}</button>
          <button class="tab" data-f="strong">相對強勢 ${screen.filter(x => x.strength === "強勢").length}</button>
        </div>
        <div class="cands" id="cands"></div>
      </section>
    </div>`;

    const draw = f => {
      const list = screen.filter(x => f === "all" ? true : f === "both" ? (x.zhu.verdict === "可進場" && x.da.verdict === "可進場")
        : f === "da" ? !!x.da.signal : f === "zhu" ? !!x.zhu.signal : x.strength === "強勢");
      $("#cands").innerHTML = list.length ? list.map(candCard).join("") : `<div class="empty">今天沒有符合的股票。<br>「不用每一球都揮棒，只等最甜的那一球。」</div>`;
    };
    $("#ftabs").addEventListener("click", e => {
      const b = e.target.closest(".tab"); if (!b) return;
      document.querySelectorAll("#ftabs .tab").forEach(t => t.classList.remove("on")); b.classList.add("on"); draw(b.dataset.f);
    });
    draw("all");
  }

  function vBadge(who, sig, verdict) {
    if (!sig) return `<span class="bd no">${who}：無訊號</span>`;
    const cls = verdict === "可進場" ? "ok" : "mid";
    return `<span class="bd ${cls}">${who}：${esc(sig)}・${esc(verdict)}</span>`;
  }
  function candCard(x) {
    const p = x.da.plan || x.zhu.plan;
    return `<a class="cand" href="#/s/${x.code}">
      <div class="hd"><span class="code">${x.code}</span><span class="nm">${esc(x.name)}</span>
        <span class="px ${sign(x.chg_pct)}">${num(x.close)} ${pct(x.chg_pct)}</span></div>
      <div class="ind">${esc(x.industry)}｜量是昨天 ${num(x.vol_ratio, 1)} 倍${x.strength ? "｜" + esc(x.strength) : ""}</div>
      <div class="badges">${vBadge("達", x.da.signal, x.da.verdict)}${vBadge("朱", x.zhu.signal, x.zhu.verdict)}
        ${x.zhu.signal && x.zhu.violations ? `<span class="bd mid">犯戒律 ${x.zhu.violations} 條</span>` : ""}</div>
      ${p ? `<div class="risk"><span>進場 <b>${p.entry}</b></span><span>停損 <b>${p.stop}</b></span><span class="loss">1張約賠 ${p.loss_per_lot_with_cost.toLocaleString()}（-${p.risk_pct}%）</span></div>` : ""}
    </a>`;
  }

  // ═════════════ 個股會診 ═════════════
  let chart = null;
  async function pageStock(code) {
    app.innerHTML = `<div class="loading"><span></span>請大師就座…</div>`;
    let doc;
    try { doc = await get(`data/stocks/${code}.json`); }
    catch (e) { app.innerHTML = `<div class="empty">找不到 ${esc(code)} 的資料（可能是 ETF、新上市或停牌股）。</div>`; return; }
    const A = doc.analysis, Z = A.zhu, D = A.da, J = A.zhang;
    const plans = [];
    if (D.plan) plans.push(["達文熙・" + D.signal, D.plan]);
    if (Z.plan) plans.push(["朱家泓・" + Z.signal, Z.plan]);
    const tags = [...A.tags]; if (A.patterns_bear.length) tags.unshift("停利"); if (J.strength === "弱勢") tags.unshift("換股");

    app.innerHTML = `
    <div class="sthead">
      <h1>${esc(doc.name)}</h1><span class="code">${doc.code}</span>
      <span class="tagl">${esc(doc.industry)}</span><span class="tagl">${doc.market === "TW" ? "上市" : "上櫃"}</span>
      <span class="tagl">短線 ${esc(A.trend)}・中線 ${esc(A.trend_mid)}</span><span class="tagl">${esc(A.ma_text)}</span>
      <span class="px ${sign(A.chg_pct)}">${num(A.close)} <small style="font-size:15px">${pct(A.chg_pct)}</small></span>
    </div>
    <div class="grid g-stock">
      <section class="panel">
        <div class="tools" id="tools">
          <button class="tg on" data-k="ma">均線</button><button class="tg on" data-k="box">箱子</button>
          <button class="tg on" data-k="piv">頭／底</button><button class="tg on" data-k="plan">進場／停損</button>
          <button class="tg" data-k="boll">布林通道</button><span class="gap"></span>
          <button class="tg on" data-sub="KD">KD</button><button class="tg" data-sub="MACD">MACD</button><button class="tg" data-sub="RSI">RSI</button>
        </div>
        <div class="chartwrap" id="chart"></div>
        <div class="legend"><span><i style="background:#ffd166"></i>MA5</span><span><i style="background:#4cc9f0"></i>MA10</span>
          <span><i style="background:#f72585"></i>MA20 月線</span><span><i style="background:#b388ff"></i>MA60 季線</span>
          <span><i style="background:#ffd60a"></i>目前的箱子</span><span><i style="background:#00e5ff"></i>過去的箱子</span>
          <span>▲ 箱頂突破</span><span>滾輪縮放・拖曳平移</span></div>
      </section>

      <aside>
        <section class="panel">
          <div class="ph"><h2>會客室總評</h2><span class="en">VERDICT</span><span class="r mono">${esc(A.date)}</span></div>
          <div class="verdict">${esc(A.summary)}</div>
          <p class="mini">位置：${esc(A.stage)}（離近半年低點 +${A.up_from_low}%）｜量是昨天 ${num(A.vol_ratio, 1)} 倍</p>
        </section>
        <section class="panel plan" style="margin-top:18px">
          <div class="ph"><h2>停損試算</h2><span class="en">RISK PLAN</span></div>
          ${plans.length ? `<div class="pick tabs" id="ppick">${plans.map((p, k) => `<button class="tab ${k ? "" : "on"}" data-k="${k}">${esc(p[0])}</button>`).join("")}</div><div id="pbody"></div>`
            : `<p class="mini">今天沒有進場訊號，所以沒有進場計畫。下方可以用「假設今天收盤買進」試算：</p><div id="pbody"></div>`}
        </section>
        <section class="panel" style="margin-top:18px">
          <div class="ph"><h2>大師提醒</h2><span class="en">REMINDER</span></div>
          <div class="pops">${popCards(tags).map(c => `<div class="pop"><span class="t">${esc(c.title)}</span><br>${esc(c.text)}<small>── ${esc(c.src)}</small></div>`).join("")}</div>
        </section>
      </aside>

      <section class="panel span2">
        <div class="ph"><h2>三師會診</h2><span class="en">CONSULTATION</span></div>
        <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr))">
          ${masterBox("zhu", "朱", "朱家泓", "活用技術分析寶典・趨勢＋紀律", Z,
            [...Z.say.map(s => ["", s]), ...Z.violations.map(v => ["x", v])])}
          ${masterBox("da", "達", "達文熙", "箱子戰法・賽馬選股", D,
            [...D.say.filter(s => !s.includes("賽馬選股法")).map(s => ["", s]), ...D.race.checks.map(c => [c[1] ? "v" : "x", "賽馬：" + c[0]]),
             ...(D.plan && D.plan.note ? [["w", D.plan.note]] : [])])}
          ${masterBox("zj", "張", "張捷", "亮點產業・相對強弱與換股", J, J.say.map(s => ["", s]))}
        </div>
      </section>
    </div>`;

    // 圖表
    chart = new KChart($("#chart"));
    const sel = plans[0] ? plans[0][1] : null;
    chart.setData(doc, sel ? { ...sel, target: sel.target } : null);
    $("#tools").addEventListener("click", e => {
      const b = e.target.closest(".tg"); if (!b) return;
      if (b.dataset.sub) { document.querySelectorAll("#tools [data-sub]").forEach(x => x.classList.remove("on")); b.classList.add("on"); chart.toggle("sub", b.dataset.sub); }
      else { b.classList.toggle("on"); chart.toggle(b.dataset.k, b.classList.contains("on")); }
    });

    // 停損試算
    const close = A.close;
    const renderPlan = k => {
      const p = plans[k] ? plans[k][1] : { entry: close, stop: +(close * 0.95).toFixed(2), basis: "固定 5% 停損（朱家泓：一般可用固定 5%）" };
      $("#pbody").innerHTML = `
        <div class="row"><span>策略進場價</span><b>${p.entry}</b></div>
        <div class="row"><span>停損價</span><b style="color:var(--up)">${p.stop}</b></div>
        <div class="row"><span>停損幅度</span><b>-${((p.entry - p.stop) / p.entry * 100).toFixed(2)}%</b></div>
        ${p.target ? `<div class="row"><span>上方第一道壓力</span><b style="color:#9dff6a">${p.target}</b></div>` : ""}
        ${p.alt_stop_5pct ? `<div class="row"><span>固定 5% 停損（對照）</span><b>${p.alt_stop_5pct}</b></div>` : ""}
        <div class="lots">買 <input id="lots" type="number" min="1" value="1"> 張，若停損大約賠</div>
        <div class="lossbig" id="loss"></div>
        <div class="note">停損依據：${esc(p.basis)}<br>已含買賣手續費（0.1425%）與證交稅（0.3%），未計券商折扣。<br>「停損點在買進那天就要設好，設好之後不准改。」── 朱家泓</div>`;
      const calc = () => {
        const n = Math.max(1, +$("#lots").value || 1);
        const raw = (p.entry - p.stop) * 1000 * n, cost = (p.entry * 0.001425 + p.stop * 0.004425) * 1000 * n;
        $("#loss").textContent = "−" + Math.round(raw + cost).toLocaleString() + " 元";
      };
      $("#lots").addEventListener("input", calc); calc();
      if (plans[k]) chart.setPlan(p);
    };
    renderPlan(0);
    const pick = $("#ppick");
    if (pick) pick.addEventListener("click", e => {
      const b = e.target.closest(".tab"); if (!b) return;
      pick.querySelectorAll(".tab").forEach(t => t.classList.remove("on")); b.classList.add("on"); renderPlan(+b.dataset.k);
    });
    window.scrollTo(0, 0);
    if (window.ML.onStock) window.ML.onStock(doc, chart);
  }

  function masterBox(cls, ch, name, sub, m, lines) {
    const v = m.verdict ? `<span class="bd ${m.verdict === "可進場" ? "ok" : m.verdict === "不宜" ? "no" : "mid"} mv">${esc(m.verdict)}</span>` : "";
    return `<div class="master" style="margin-top:0">
      <div class="mh"><span class="av ${cls}">${ch}</span><div><div class="mn">${name}</div><div class="ms">${sub}</div></div>${v}</div>
      <ul>${lines.map(([c, t]) => `<li class="${c}">${esc(t)}</li>`).join("")}</ul></div>`;
  }

  // ═════════════ 心法卡 ═════════════
  function pageCards() {
    const S = CARDS.situations;
    app.innerHTML = `
      <section class="panel">
        <div class="ph"><h2>情境心法卡</h2><span class="en">WISDOM CARDS</span><span class="r">★ 原文短句　◇ 小龍濃縮的書中觀念</span></div>
        <div class="tabs" id="ctabs">${S.map((s, k) => `<button class="tab ${k ? "" : "on"}" data-k="${k}">${s.emoji} ${esc(s.tag)}</button>`).join("")}
          <button class="tab" data-k="chant">📜 12 口訣</button><button class="tab" data-k="cons">🤝 三師共識</button></div>
        <h3 id="ctitle" style="margin:18px 0 0;font-size:17px"></h3>
        <div class="cardgrid" id="cgrid"></div>
      </section>`;
    const show = k => {
      let title, html;
      if (k === "chant") { title = "朱家泓 12 口訣（第 11 篇）"; html = CARDS.chants.map(c => `<div class="wcard quote-k"><span class="k">CHANT</span><p>${esc(c)}</p></div>`).join(""); }
      else if (k === "cons") { title = "三位大師都這麼說"; html = CARDS.consensus.map(c => `<div class="wcard quote-k"><span class="k">CONSENSUS</span><p>${esc(c)}</p></div>`).join(""); }
      else {
        const s = S[+k]; title = `${s.emoji} ${s.title}`;
        html = s.items.map(it => `<div class="wcard ${it.kind === "quote" ? "quote-k" : ""}"><span class="k">${it.kind === "quote" ? "★ QUOTE" : it.kind === "balance" ? "⚖ BALANCE" : "◇ IDEA"}</span><p>${esc(it.text)}</p><small>── ${esc(it.src)}</small></div>`).join("");
      }
      $("#ctitle").textContent = title; $("#cgrid").innerHTML = html;
    };
    $("#ctabs").addEventListener("click", e => {
      const b = e.target.closest(".tab"); if (!b) return;
      document.querySelectorAll("#ctabs .tab").forEach(t => t.classList.remove("on")); b.classList.add("on"); show(b.dataset.k);
    });
    show("0");
  }

  // ═════════════ 紀律道場（第 4 階段） ═════════════
  function pageDojo() {
    const c = dayPick(cardsOf("換股"));
    app.innerHTML = `<section class="panel dojo">
      <h2>DISCIPLINE DOJO</h2>
      <p style="font-size:18px">🥋 紀律道場建置中</p>
      <p style="color:var(--dim);line-height:1.9">之後會在這裡：輸入持股 → 跌破停損亮紅燈、大師跳出提醒<br>弱勢股 vs 強勢股「換股試算」，用機會成本算給你看</p>
      <div class="pop" style="max-width:560px;margin:24px auto 0;text-align:left"><span class="t">🔁 先預習</span><br>${esc(c.text)}<small>── ${esc(c.src)}</small></div>
    </section>`;
  }

  window.ML = {
    $, esc, num, sign, pct, get, app,
    route: (re, fn, navKey) => EXTRA.push({ re, fn, nav: navKey }),
    cards: () => CARDS, dayPick, cardsOf, onStock: null,
  };
  boot();
})();
