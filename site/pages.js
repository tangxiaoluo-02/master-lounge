/* 大師會客室：第 3 階段頁面（族群、選股、回測、個股過去訊號成績） */
(function () {
  "use strict";
  const { $, esc, num, sign, pct, get, app } = window.ML;
  const loading = t => { app.innerHTML = `<div class="loading"><span></span>${t}</div>`; };
  const pc = v => v === null || v === undefined ? "-" : `<span class="${sign(v)}">${pct(v)}</span>`;
  const STR = { "強勢": `<span class="bd ok">強勢</span>`, "弱勢": `<span class="bd no" style="color:#19e6a0">弱勢</span>`, "中性": `<span class="bd no">中性</span>` };
  const strength = v => STR[v] || "-";
  const verdictBadge = (sig, v) => !sig ? `<span class="dim">-</span>`
    : `<span class="bd ${v === "可進場" ? "ok" : "mid"}" title="${esc(v)}">${esc(sig)}</span>`;
  const stockLink = (code, name) => `<a href="#/s/${code}"><span class="mono">${code}</span> ${esc(name)}</a>`;

  async function loadBoard() {
    const b = await get("data/board.json");
    if (!b._objs) b._objs = b.rows.map(r => Object.fromEntries(b.cols.map((c, k) => [c, r[k]])));
    return b._objs;
  }

  // ── 通用表格：點表頭排序、顯示更多 ──
  function table(el, cols, rows, opt = {}) {
    let sortK = opt.sort, dir = opt.dir || -1, limit = opt.limit || 100;
    const draw = () => {
      const col = cols.find(c => c.k === sortK);
      const val = r => col && col.v ? col.v(r) : r[sortK];
      const data = sortK ? [...rows].sort((a, b) => {
        const x = val(a), y = val(b);
        if (x === y) return 0; if (x === null || x === undefined) return 1; if (y === null || y === undefined) return -1;
        return (x > y ? 1 : -1) * dir;
      }) : rows;
      el.innerHTML = `<div class="tbl"><table><thead><tr>${cols.map(c =>
        `<th data-k="${c.k}" class="${c.num ? "n" : ""} ${c.k === sortK ? "on" : ""}">${c.label}${c.k === sortK ? (dir > 0 ? " ▲" : " ▼") : ""}</th>`).join("")}</tr></thead>
        <tbody>${data.slice(0, limit).map(r => `<tr>${cols.map(c => `<td class="${c.num ? "n" : ""}">${c.f ? c.f(r[c.k], r) : esc(r[c.k] ?? "-")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
        ${data.length > limit ? `<button class="tab more">顯示更多（還有 ${data.length - limit} 檔）</button>` : ""}
        ${!data.length ? `<div class="empty">${opt.empty || "沒有符合的股票"}</div>` : ""}`;
      el.querySelectorAll("th").forEach(th => th.addEventListener("click", () => {
        const k = th.dataset.k; if (k === sortK) dir = -dir; else { sortK = k; dir = cols.find(c => c.k === k).num ? -1 : 1; } draw();
      }));
      const m = el.querySelector(".more"); if (m) m.addEventListener("click", () => { limit += 200; draw(); });
    };
    draw();
  }

  // ═════════════ 族群總覽 ═════════════
  async function pageSectors() {
    loading("整理族群資料中…");
    const [mk, board] = await Promise.all([get("data/market.json"), loadBoard()]);
    const S = mk.sectors, M = mk.market;
    const leaders = name => board.filter(r => r.industry === name && r.liquid).sort((a, b) => b.ret20 - a.ret20).slice(0, 3);
    app.innerHTML = `
      <section class="panel">
        <div class="ph"><h2>族群強弱總覽</h2><span class="en">SECTORS</span><span class="r">大盤近 20 日 ${pct(M.ret20)}</span></div>
        <p class="say">🧭 朱家泓：先挑「比大盤強」的前 3 名族群，再挑族群裡最強的 1～3 檔。張捷：族群一起動才是真的「亮點產業」。<br>
          <small class="dim">族群漲跌＝族群內每檔股票等權平均；「上漲比例」＝近 5 日上漲的股票占幾成（越高代表越多股票一起漲）。點族群看成員。</small></p>
        <div class="cands" style="grid-template-columns:repeat(auto-fill,minmax(250px,1fr))">${S.slice(0, 3).map((s, k) => `
          <a class="cand" href="#/sector/${encodeURIComponent(s.industry)}">
            <div class="hd"><span class="code">No.${k + 1}</span><span class="nm">${esc(s.industry)}</span><span class="px ${sign(s.ret20)}">${pct(s.ret20)}</span></div>
            <div class="ind">${s.n} 檔｜5 日 ${pct(s.ret5)}｜上漲比例 ${s.up_ratio}%｜${s.vs_mkt}</div>
            <div class="badges">${leaders(s.industry).map(r => `<span class="bd ok">${r.code} ${esc(r.name)} ${pct(r.ret20)}</span>`).join("")}</div>
          </a>`).join("")}</div>
        <div id="sectbl" style="margin-top:16px"></div>
      </section>`;
    table($("#sectbl"), [
      { k: "rank", label: "排名", num: true },
      { k: "industry", label: "族群", f: v => `<a href="#/sector/${encodeURIComponent(v)}">${esc(v)}</a>` },
      { k: "n", label: "檔數", num: true },
      { k: "ret5", label: "5 日", num: true, f: pc },
      { k: "ret20", label: "20 日", num: true, f: pc },
      { k: "up_ratio", label: "上漲比例", num: true, f: v => `<span class="meter"><i style="width:${v}%"></i></span>${v}%` },
      { k: "vs_mkt", label: "對大盤", f: v => v === "強於大盤" ? `<span class="bd ok">強於大盤</span>` : `<span class="dim">弱於大盤</span>` },
    ], S, { sort: "rank", dir: 1, limit: 99 });
  }

  // ═════════════ 單一族群 ═════════════
  async function pageSector(name) {
    loading("讀取族群成員…");
    const [mk, board] = await Promise.all([get("data/market.json"), loadBoard()]);
    const s = mk.sectors.find(x => x.industry === name);
    const rows = board.filter(r => r.industry === name);
    const lead = rows.filter(r => r.liquid).sort((a, b) => b.ret20 - a.ret20).slice(0, 3);
    app.innerHTML = `
      <div class="sthead"><h1>${esc(name)}</h1><span class="tagl">${rows.length} 檔</span>
        ${s ? `<span class="tagl">族群排名 ${s.rank}/${mk.sectors.length}</span><span class="tagl">${s.vs_mkt}</span>
        <span class="px ${sign(s.ret20)}" style="font-size:22px">近 20 日 ${pct(s.ret20)}</span>` : ""}</div>
      <section class="panel">
        <div class="ph"><h2>族群領頭羊</h2><span class="en">LEADERS</span><span class="r">近 20 日最強、且成交量夠的前 3 名</span></div>
        <div class="cands">${lead.map(r => `<a class="cand" href="#/s/${r.code}">
          <div class="hd"><span class="code">${r.code}</span><span class="nm">${esc(r.name)}</span><span class="px ${sign(r.chg)}">${num(r.close)} ${pct(r.chg)}</span></div>
          <div class="ind">20 日 ${pct(r.ret20)}｜趨勢 ${esc(r.trend)}｜${esc(r.strength || "")}</div>
          <div class="badges">${verdictBadge(r.zsig, r.zv)}${verdictBadge(r.dsig, r.dv)}${r.race ? `<span class="bd ok">賽馬</span>` : ""}</div></a>`).join("") || `<div class="empty">成交量足夠的股票不多</div>`}</div>
        <p class="mini">張捷：同族群一起漲，才是有基本面撐腰的「亮點產業」；只有一檔孤軍上漲，要小心是單一消息。</p>
      </section>
      <section class="panel" style="margin-top:18px">
        <div class="ph"><h2>全部成員</h2><span class="en">MEMBERS</span><span class="r">點表頭可排序</span></div>
        <div id="mtbl"></div>
      </section>`;
    table($("#mtbl"), boardCols(["code", "close", "chg", "ret5", "ret20", "vol", "trend", "strength", "zsig", "dsig"]), rows, { sort: "ret20", limit: 300 });
  }

  // 全市場表格的欄位定義
  const BCOL = {
    code: { k: "code", label: "股票", f: (v, r) => stockLink(v, r.name) },
    industry: { k: "industry", label: "族群", f: v => `<a href="#/sector/${encodeURIComponent(v)}" class="dim">${esc(v)}</a>` },
    close: { k: "close", label: "收盤", num: true, f: v => num(v) },
    chg: { k: "chg", label: "漲跌", num: true, f: pc },
    ret5: { k: "ret5", label: "5 日", num: true, f: pc },
    ret20: { k: "ret20", label: "20 日", num: true, f: pc },
    vol: { k: "vol", label: "量(張)", num: true, f: v => (v ?? 0).toLocaleString() },
    vr: { k: "vr", label: "量比", num: true, f: v => num(v, 1) },
    trend: { k: "trend", label: "趨勢", f: v => `<span class="${v === "多頭" ? "up" : v === "空頭" ? "down" : "dim"}">${esc(v)}</span>` },
    strength: { k: "strength", label: "強弱", f: strength },
    zsig: { k: "zsig", label: "朱家泓", f: (v, r) => verdictBadge(v, r.zv), v: r => r.zsig ? (r.zv === "可進場" ? 2 : 1) : 0 },
    dsig: { k: "dsig", label: "達文熙", f: (v, r) => verdictBadge(v, r.dv) + (r.race ? ` <span class="bd ok">賽馬</span>` : ""), v: r => (r.dsig ? 2 : 0) + (r.race ? 1 : 0) },
    risk: { k: "risk", label: "停損幅度", num: true, f: v => v ? `-${v}%` : "-" },
    ma4: { k: "ma4", label: "4線多排", f: v => v ? `<span class="bd ok">4線多排</span>` : `<span class="dim">-</span>`, v: r => r.ma4 ? 1 : 0 },
    loss: { k: "loss", label: "1張約賠", num: true, f: v => v ? `<span class="up">${v.toLocaleString()}</span>` : "-" },
  };
  const boardCols = ks => ks.map(k => BCOL[k]);

  // ═════════════ 選股 ═════════════
  async function pageScreen(tab) {
    tab = tab || "signal";
    loading("載入全市場資料…");
    const [board, prep, mk] = await Promise.all([loadBoard(), get("data/prep.json"), get("data/market.json")]);
    const mkOf = Object.fromEntries(board.map(r => [r.code, r.market]));
    const inds = [...new Set(board.map(r => r.industry))].sort();
    const T = {
      signal: ["今日訊號", "今天出現進場訊號的股票。綠色＝大師說可進場；黃色＝有訊號但犯戒律或不符選股條件。"],
      prep: ["準備突破", "達文熙：好機會要先準備。這些股票符合賽馬選股法，股價在箱子上緣 5% 以內，還沒突破。等收盤紅K突破箱頂再說，不要提前買。"],
      zhu: ["多頭觀察", "朱家泓：多頭架構還在（頭頭高、底底高、均線多頭排列），等「回檔不破前低，再出現帶量紅K站上 5 日線」的位置。"],
      all: ["全部股票", "全市場今天有交易的股票，可以自由排序和篩選。"],
    };
    const bad = ["orange", "red"].includes(mk.market.light);
    app.innerHTML = `
      <section class="panel">
        <div class="ph"><h2>大師選股</h2><span class="en">SCREENER</span></div>
        <div class="tabs" id="stabs">${Object.entries(T).map(([k, v]) => `<a class="tab ${k === tab ? "on" : ""}" href="#/screen/${k}">${v[0]}</a>`).join("")}</div>
        <p class="say ${bad && tab !== "all" ? "warn" : ""}">${T[tab][1]}${bad && tab !== "all" ? "<br>⚠️ 目前大盤亮橘／紅燈，回測顯示這種時候進場的平均成績明顯變差，名單只供觀察。" : ""}</p>
        <div class="filters">
          <select id="fm"><option value="">上市＋上櫃</option><option value="TW">只看上市</option><option value="TWO">只看上櫃</option></select>
          <select id="fi"><option value="">全部族群</option>${inds.map(i => `<option>${esc(i)}</option>`).join("")}</select>
          <label><input type="checkbox" id="fl" checked> 量 ≥1000 張、股價 ≥5 元</label>
          <label title="MA5＞MA10＞MA20＞MA60 且都往上。回測顯示朱家泓訊號加上這個條件，平均成績明顯較好"><input type="checkbox" id="f4"> 只看均線 4 線多排</label>
          <input id="fq" type="search" placeholder="名稱或代號">
          <span class="dim" id="fn"></span>
        </div>
        <div id="stbl"></div>
      </section>`;
    let rows, cols, opt;
    if (tab === "prep") {
      rows = prep.da.map(r => ({ ...r, market: mkOf[r.code], liquid: true }));
      cols = [BCOL.code, BCOL.industry, BCOL.close, BCOL.chg,
        { k: "top", label: "箱頂", num: true, f: v => num(v) }, { k: "bot", label: "箱底", num: true, f: v => num(v) },
        { k: "height", label: "箱高", num: true, f: v => v + "%" },
        { k: "to_top", label: "距箱頂", num: true, f: v => `<b>${v}%</b>` },
        { k: "stop_if", label: "突破後停損", num: true, f: v => `<span class="up">${num(v)}</span>` },
        BCOL.strength, BCOL.ma4, { k: "sec_rank", label: "族群排名", num: true }];
      opt = { sort: "to_top", dir: 1, empty: "今天沒有符合條件的股票。<br>大盤走弱時，賽馬名單會變少，這是正常的：大師說沒有好球就不揮棒。" };
    } else if (tab === "zhu") {
      rows = prep.zhu.map(r => ({ ...r, market: mkOf[r.code], liquid: true }));
      cols = [BCOL.code, BCOL.industry, BCOL.close, BCOL.chg, BCOL.ret20,
        { k: "ma_text", label: "均線" }, { k: "stage", label: "位置" }, BCOL.strength, { k: "sec_rank", label: "族群排名", num: true }];
      opt = { sort: "ret20" };
    } else if (tab === "signal") {
      rows = board.filter(r => r.zsig || r.dsig);
      cols = boardCols(["code", "industry", "close", "chg", "vr", "zsig", "dsig", "ma4", "strength", "risk", "loss"]);
      opt = { sort: "zsig" };
    } else {
      rows = board;
      cols = boardCols(["code", "industry", "close", "chg", "ret5", "ret20", "vol", "trend", "ma4", "strength", "zsig", "dsig"]);
      opt = { sort: "ret20" };
    }
    const apply = () => {
      const m = $("#fm").value, ind = $("#fi").value, liq = $("#fl").checked, only4 = $("#f4").checked, q = $("#fq").value.trim();
      const r = rows.filter(x => (!m || x.market === m) && (!ind || x.industry === ind) && (!liq || x.liquid) && (!only4 || x.ma4)
        && (!q || x.code.startsWith(q) || (x.name || "").includes(q)));
      $("#fn").textContent = `共 ${r.length} 檔`;
      table($("#stbl"), cols, r, opt);
    };
    ["fm", "fi", "fl", "f4"].forEach(id => $("#" + id).addEventListener("change", apply));
    $("#fq").addEventListener("input", apply);
    apply();
  }

  // ═════════════ 回測 ═════════════
  async function pageBacktest() {
    loading("翻閱過去兩年的交易紀錄…");
    const B = await get("data/backtest.json");
    const S = Object.fromEntries(B.summary.map(s => [s.key, s]));
    const total = B.summary[0].n + B.summary[2].n;
    const card = s => {
      const mx = Math.max(...s.hist.map(h => h[1]), 1);
      return `<div class="panel bt">
        <div class="ph"><h2 style="font-size:15px">${esc(s.name)}</h2></div>
        <div class="kpis">
          <div><small>交易筆數</small><b>${s.closed.toLocaleString()}</b></div>
          <div><small>勝率</small><b>${s.win_rate}%</b></div>
          <div><small>平均每筆</small><b class="${sign(s.avg_ret)}">${pct(s.avg_ret)}</b></div>
          <div><small>賺的時候平均</small><b class="up">${pct(s.avg_win)}</b></div>
          <div><small>賠的時候平均</small><b class="down">${pct(s.avg_loss)}</b></div>
          <div><small>獲利因子</small><b>${s.profit_factor ?? "-"}</b></div>
        </div>
        <div class="histo">${s.hist.map(([l, c]) => `<div class="hb" title="${l}：${c} 筆"><i style="height:${c / mx * 100}%" class="${l.startsWith("-") || l.startsWith("<") ? "neg" : "pos"}"></i><span>${l.replace("～", "<br>")}</span></div>`).join("")}</div>
        <p class="mini">持有天數中位數 ${s.median_days} 天｜出場原因：${s.reasons.map(([r, c]) => `${esc(r)} ${c}`).join("、")}</p>
      </div>`;
    };
    const cmp = (title, a, b, la, lb) => `<div class="vs"><div class="vs-t">${title}</div>
      <div class="vs-row"><span>${la}</span><b class="${sign(a)}">${pct(a)}</b></div>
      <div class="vs-row"><span>${lb}</span><b class="${sign(b)}">${pct(b)}</b></div></div>`;
    const ns = S.zhu_all.no_stop || {}, nd = S.da_ok.no_stop || {};
    app.innerHTML = `
      <section class="panel">
        <div class="ph"><h2>訊號回測</h2><span class="en">BACKTEST</span><span class="r mono">${B.from} ～ ${B.to}</span></div>
        <p class="say">📜 把過去 2 年、全部上市櫃股票，每一次出現的大師訊號，<b>照書中的停損、停利規則機械式操作</b>，總共 ${total.toLocaleString()} 筆交易。
          每一天只用當天收盤以前看得到的資料判斷，報酬已扣手續費和證交稅（來回 ${B.cost_pct}%）。</p>
      </section>

      <div class="grid g-home" style="margin-top:18px">
        <section class="panel">
          <div class="ph"><h2>發現 1：大盤前提真的重要</h2><span class="en">MARKET FIRST</span></div>
          ${cmp("達文熙・箱頂突破（全部）", S.da_all.by_market.good.avg_ret, S.da_all.by_market.bad.avg_ret, "大盤綠／黃燈時進場", "大盤橘／紅燈時進場")}
          ${cmp("朱家泓・進場訊號（全部）", S.zhu_all.by_market.good.avg_ret, S.zhu_all.by_market.bad.avg_ret, "大盤綠／黃燈時進場", "大盤橘／紅燈時進場")}
          <p class="mini">同樣的訊號，大盤不好時進場，平均每筆成績明顯變差。這就是朱家泓說的「做多的大前提」。</p>
        </section>
        <section class="panel">
          <div class="ph"><h2>發現 2：選股條件會過濾掉爛訊號</h2><span class="en">FILTERS WORK</span></div>
          ${cmp("達文熙・箱頂突破", S.da_all.avg_ret, S.da_ok.avg_ret, "所有突破都買", "只買符合賽馬選股法的")}
          ${cmp("朱家泓・進場訊號", S.zhu_all.avg_ret, S.zhu_ok.avg_ret, "所有訊號都買", "只買戒律全過的")}
          <p class="mini">平均每筆報酬。大師們的選股條件和戒律，不是囉嗦，是幫你把一半的爛球擋掉。</p>
        </section>
        <section class="panel">
          <div class="ph"><h2>發現 3：勝率低也能賺，前提是讓獲利奔跑</h2><span class="en">LET WINNERS RUN</span></div>
          <div class="kpis">
            <div><small>箱子＋賽馬 勝率</small><b>${S.da_ok.win_rate}%</b></div>
            <div><small>賺的時候平均賺</small><b class="up">${pct(S.da_ok.avg_win)}</b></div>
            <div><small>賠的時候平均賠</small><b class="down">${pct(S.da_ok.avg_loss)}</b></div>
          </div>
          <p class="say">最賺的前 10% 交易，貢獻了全部獲利的 <b>${S.da_ok.top10_share}%</b>（朱家泓訊號是 ${S.zhu_ok.top10_share}%）。<br>
            意思是：大部分交易都是小賠出場，少數幾筆大賺撐起整體成績。如果賺 5% 就急著跑，等於把這幾筆大魚放走了。</p>
        </section>
        <section class="panel">
          <div class="ph"><h2>發現 4：「不賣就不算賠」的真相</h2><span class="en">THE COST OF HOPE</span></div>
          <p class="say warn">被停損的交易裡，如果當時<b>捨不得賣、繼續抱 60 天</b>：<br>
            📉 朱家泓訊號：有 <b>${ns.pct_worse15}%</b> 的股票，後來曾經跌到比買進價還低 15% 以上（平均最慘時 ${pct(ns.avg_worst)}）<br>
            📉 箱子＋賽馬：有 <b>${nd.pct_worse15}%</b> 曾經跌超過 15%（平均最慘時 ${pct(nd.avg_worst)}）<br>
            只有大約 ${ns.pct_recover}% 在 60 天後回到買進價以上。</p>
          <p class="mini">停損時平均賠 ${pct(ns.avg_stop_ret)}；不停損的話，中途平均要先忍受 ${pct(ns.avg_worst)} 的帳面虧損，而且錢被卡住 60 天，不能拿去買更強的股票（機會成本）。</p>
        </section>
      </div>

      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr));margin-top:18px">${B.summary.map(card).join("")}</div>

      ${B.by_signal ? `<section class="panel" style="margin-top:18px">
        <div class="ph"><h2>依訊號分組的成績</h2><span class="en">BY SIGNAL</span><span class="r">點任一列，看該訊號的模擬紀錄</span></div>
        <p class="mini" style="margin-top:0">同一位老師的不同訊號，成績可能差很多。「平均每筆」和「獲利因子」（賺的總額 ÷ 賠的總額，大於 1 才是整體賺錢）比勝率更重要。</p>
        <div class="tabs" id="sigcond" style="margin-bottom:12px">
          <button class="tab" data-l="0">全部訊號</button><button class="tab on" data-l="1">戒律全過／符合賽馬</button><button class="tab" data-l="2">再加 4 線多排</button></div>
        <p class="mini" id="sigdesc" style="margin-top:0"></p>
        <div id="sigtbl"></div><div id="sigcards" class="sigcards"></div>
        <p class="mini">🧪＝試驗訊號：書中其他進場位置，小龍依文字轉成程式的近似版，目前只做回測，每日個股評語和選股名單還沒採用。</p>
      </section>` : ""}

      <section class="panel" style="margin-top:18px" id="rsec">
        <div class="ph"><h2>依訊號模擬進出場紀錄</h2><span class="en">RECENT TRADES</span><span class="r" id="rnote">只列符合賽馬／戒律全過的</span></div>
        <div id="rtbl"></div>
      </section>

      <section class="panel" style="margin-top:18px">
        <div class="ph"><h2>回測怎麼做的？有什麼限制？</h2><span class="en">METHOD</span></div>
        <ul class="method">
          <li><b>達文熙・箱頂突破</b>：收紅K突破箱頂 → 隔天買進（隔天開盤在箱頂上用開盤價；開低但盤中站回就用箱頂價；整天站不回去就不買）。停損＝箱頂往下一檔；每當新的箱底確立，停損上移到「新箱底往下一檔」。</li>
          <li><b>朱家泓・進場訊號</b>：盤整的突破／回後買上漲／突破前高續攻，當天收盤買。出場依「短線獲利方程式」：收盤跌破停損、出現頭頭低、獲利 10% 後跌破 5 日線、獲利 20% 後高檔轉弱 K 線。</li>
          <li><b>🧪 試驗訊號</b>（朱家泓書 11-1「8 種進場位置」、12-1「做多高勝率進場位置」）：進場K棒條件和上面相同，再加各自的位置條件——
            <b>強勢回檔續攻</b>：多頭中強勢股回檔 1～2 天，大量紅K突破回檔K棒高點；<b>K線橫盤突破</b>：多頭中 3 天以上橫盤（高低差 5% 內），大量突破；
            <b>突破大量黑K</b>：大量黑K跌破前一天低點或 5 日線後 3 天內，大量紅K突破那根黑K的最高點；<b>均線糾結突破</b>：前一天 5、10、20 日線（及季線）擠在 1.5% 內，大量紅K站上全部均線；
            <b>假跌破真上漲</b>：盤整中 10 天內曾收盤跌破下頸線，再大量紅K突破上頸線。停損、出場、戒律和三種主要訊號相同（屬於突破盤整的三種不算「盤整區內勿進場」）。
            <b>達文熙・箱底反彈</b>：開盤在箱底 3% 內、出現轉強K線組合的紅K，當天收盤買，停損＝紅K開盤價，新箱底確立就上移停損。</li>
          <li>「突破前高續攻」是當初寫程式時自訂的名稱（多頭中帶量突破前一個高點），書中 2-2 的多頭進場口訣只有「回後買上漲」「盤整的突破」兩個。</li>
          <li>一律以<b>收盤價</b>判斷出場；同一檔股票同一個方法，手上有部位時不重複進場；只算成交量 ≥1000 張、股價 ≥5 元的訊號。</li>
          <li>⚠️ 限制：沒算滑價；只包含目前還在交易的股票（已下市的不在裡面，成績會稍微偏樂觀）；股價用還原權值；只有 2 年資料，而且包含一段大漲和一段大跌，換成別的年份結果可能不同。</li>
          <li>⚠️ 回測是「照規則機械式操作」的成績，不代表未來，也不是投資建議。它最大的用處是：讓你用數字相信紀律。</li>
        </ul>
      </section>`;
    const tradeCols = [
      { k: "code", label: "股票", f: (v, r) => stockLink(v, r.name) },
      { k: "s", label: "方法", f: (v, r) => (v === "da" ? "箱頂突破" : esc(r.sig || "朱家泓")) + (r.ok ? "" : ` <span class="bd no">${v.startsWith("da") ? "不符賽馬" : "犯戒律"}</span>`) + (r.ma4 ? ` <span class="bd ok">4線多排</span>` : "") },
      { k: "d", label: "買進日", f: v => `<span class="mono">${v}</span>` },
      { k: "entry", label: "買價", num: true, f: v => num(v) },
      { k: "stop0", label: "停損", num: true, f: v => num(v) },
      { k: "exit_d", label: "賣出日", f: v => v ? `<span class="mono">${v}</span>` : `<span class="bd mid">持有中</span>` },
      { k: "ret", label: "報酬", num: true, f: pc },
      { k: "reason", label: "出場原因" },
    ];
    table($("#rtbl"), tradeCols, B.recent, { sort: "d", dir: -1, limit: 30 });

    // 依訊號分組：上方切換條件，點一列 → 下方紀錄換成該組
    if (B.by_signal) {
      const G = B.by_signal, who = m => ({ da: "達文熙", bb: "布林", ext: "國外名家" })[m] || "朱家泓";
      const wr = v => v === null || v === undefined ? "-" : `${v}%`;
      const NOTE = { "突破前高續攻": "（程式自訂）" };
      const name = g => `<span class="dim">${who(g.master)}・</span>${g.exp ? "🧪" : ""}<b>${esc(g.sig)}</b><span class="dim">${NOTE[g.sig] || ""}</span>`;
      const DESC = ["每一次出現訊號都買，不管戒律。", "朱家泓訊號只算戒律全過的；達文熙只算符合賽馬選股法的。",
        "在「戒律全過／符合賽馬」之外，再要求均線 4 線多頭排列（MA5＞MA10＞MA20＞MA60 且都往上，書中高勝率進場位置的條件）。"];
      const show = lv => {
        const rows = G.filter(g => g.level === lv);
        $("#sigdesc").textContent = DESC[lv];
        table($("#sigtbl"), [
          { k: "sig", label: "訊號", v: r => r.key, f: (v, r) => `<a href="javascript:void 0" class="pickg" data-g="${r.key}">${name(r)}</a>` },
          { k: "closed", label: "筆數", num: true, f: v => (v || 0).toLocaleString() },
          { k: "win_rate", label: "勝率", num: true, f: wr },
          { k: "avg_ret", label: "平均每筆", num: true, f: pc },
          { k: "profit_factor", label: "獲利因子", num: true, f: v => v === null || v === undefined ? "-" : `<b class="${v >= 1 ? "up" : "down"}">${v}</b>` },
          { k: "avg_win", label: "賺時平均", num: true, f: pc },
          { k: "avg_loss", label: "賠時平均", num: true, f: pc },
          { k: "gd", label: "大盤綠黃燈", num: true, v: r => r.good.avg_ret, f: (v, r) => pc(r.good.avg_ret) },
          { k: "bd", label: "大盤橘紅燈", num: true, v: r => r.bad.avg_ret, f: (v, r) => pc(r.bad.avg_ret) },
          { k: "median_days", label: "持有天數", num: true, f: v => v ?? "-" },
        ], rows, { limit: 50 });
        // 手機版：每個訊號一張卡片
        $("#sigcards").innerHTML = rows.map(g => `<div class="sigc" data-g="${g.key}">
            <div class="sigc-h"><span>${name(g)}</span></div>
            <div class="sigc-k">
              <div><small>筆數</small><b>${(g.closed || 0).toLocaleString()}</b></div>
              <div><small>勝率</small><b>${wr(g.win_rate)}</b></div>
              <div><small>平均每筆</small><b>${pc(g.avg_ret)}</b></div>
              <div><small>獲利因子</small><b class="${(g.profit_factor ?? 0) >= 1 ? "up" : "down"}">${g.profit_factor ?? "-"}</b></div>
            </div>
            <div class="sigc-f">賺時 ${pc(g.avg_win)}・賠時 ${pc(g.avg_loss)}｜大盤綠黃燈 ${pc(g.good.avg_ret)}・橘紅燈 ${pc(g.bad.avg_ret)}
              ${(g.closed || 0) < 100 ? `<br><span style="color:var(--gold)">⚠ 筆數少於 100，成績容易是運氣</span>` : ""}</div>
            <div class="sigc-go">看模擬紀錄 ›</div>
          </div>`).join("");
      };
      show(1);
      $("#sigcond").addEventListener("click", e => {
        const b = e.target.closest(".tab"); if (!b) return;
        $("#sigcond").querySelectorAll(".tab").forEach(x => x.classList.toggle("on", x === b)); show(+b.dataset.l);
      });
      const pick = e => {
        const el = e.target.closest(".pickg, .sigc") || (e.target.closest("tr") && e.target.closest("tr").querySelector(".pickg"));
        if (!el) return; e.preventDefault();
        const g = G.find(x => x.key === el.dataset.g); if (!g) return;
        $("#rsec h2").textContent = `${who(g.master)}・${g.exp ? "🧪" : ""}${g.sig}（${g.cond}）模擬紀錄`;
        $("#rnote").innerHTML = `最近 ${g.trades.length} 筆｜<a href="javascript:void 0" id="rreset">回到預設</a>`;
        table($("#rtbl"), tradeCols, g.trades, { sort: "d", dir: -1, limit: 30, empty: "這個訊號沒有交易紀錄" });
        $("#rreset").addEventListener("click", () => {
          $("#rsec h2").textContent = "依訊號模擬進出場紀錄"; $("#rnote").textContent = "只列符合賽馬／戒律全過的";
          table($("#rtbl"), tradeCols, B.recent, { sort: "d", dir: -1, limit: 30 });
        });
        $("#rsec").scrollIntoView({ behavior: "smooth", block: "start" });
      };
      $("#sigtbl").addEventListener("click", pick); $("#sigcards").addEventListener("click", pick);
    }
  }

  // ═════════════ 個股頁：過去訊號成績 ═════════════
  window.ML.onStock = (doc, chart) => {
    const T = (doc.trades || []).slice().reverse();
    chart.setTrades(doc.trades || []);
    const tools = $("#tools .gap");
    if (tools) {
      const b = document.createElement("button"); b.className = "tg"; b.dataset.k = "trades"; b.textContent = "回測買賣點";
      tools.before(b);
    }
    const grid = document.querySelector(".g-stock"); if (!grid) return;
    const sum = s => { const x = T.filter(t => t.s === s && t.exit_d); const w = x.filter(t => t.ret > 0);
      return x.length ? `${x.length} 筆、賺 ${w.length} 筆、平均 ${pct(x.reduce((a, t) => a + t.ret, 0) / x.length)}` : "沒有訊號"; };
    const sec = document.createElement("section"); sec.className = "panel span2";
    sec.innerHTML = `<div class="ph"><h2>這檔過去的訊號成績</h2><span class="en">TRACK RECORD</span><span class="r">照書中規則機械式操作，近 2 年</span></div>
      <p class="mini" style="margin-top:0">📦 箱頂突破：${sum("da")}　｜　📈 朱家泓訊號：${sum("zhu")}　｜　圖上按「回測買賣點」可看位置</p>
      <div id="ttbl"></div>`;
    grid.appendChild(sec);
    table($("#ttbl"), [
      { k: "s", label: "方法", f: (v, r) => (v === "da" ? "箱頂突破" : esc(r.sig || "朱家泓")) + (r.ok ? ` <span class="bd ok">可進場</span>` : "") },
      { k: "d", label: "買進日", f: v => `<span class="mono">${v}</span>` },
      { k: "entry", label: "買價", num: true, f: v => num(v) },
      { k: "stop0", label: "停損", num: true, f: v => num(v) },
      { k: "exit_d", label: "賣出日", f: v => v ? `<span class="mono">${v}</span>` : `<span class="bd mid">持有中</span>` },
      { k: "exit", label: "賣價", num: true, f: v => num(v) },
      { k: "ret", label: "報酬", num: true, f: pc },
      { k: "days", label: "天數", num: true },
      { k: "reason", label: "出場原因" },
    ], T, { sort: "d", dir: -1, limit: 20, empty: "近 2 年沒有出現大師訊號" });
  };

  window.ML.route(/^#\/sectors/, pageSectors, "sectors");
  window.ML.route(/^#\/sector\/(.+)$/, pageSector, "sectors");
  window.ML.route(/^#\/screen(?:\/(\w+))?/, pageScreen, "screen");
  window.ML.route(/^#\/backtest/, pageBacktest, "backtest");
})();
