/* 大師會客室：紀律道場（第 4 階段）
 * 持股來源：① 手動輸入（存在這台裝置的瀏覽器）② 投資管家（唯讀密語，每次打開自動讀最新持股，只讀不改）
 * 功能：持股紅綠燈＋大師提醒、停損價設定（附書中建議）、換股試算（機會成本）、匯出／匯入備份 */
(function () {
  "use strict";
  const { $, esc, num, sign, pct, get, app } = window.ML;
  const GAS_URL = "https://script.google.com/macros/s/AKfycbwS6u9ciWYaVqh4fcHXDuPfUarUDHTHkCmMQeutNbyYJ6Okr97QgChf_R2bJcF8U89D/exec";
  const KEY = "ml_dojo_v1", FEE = 0.001425, TAX = 0.003;

  // ── 本機資料（只存在這台裝置的瀏覽器） ──
  function load() {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { v: 1, manual: [], stops: {}, gasPass: "", capital: 0 };
    try {
      const d = JSON.parse(raw);
      return { v: 1, manual: Array.isArray(d.manual) ? d.manual : [], stops: d.stops || {}, gasPass: d.gasPass || "", capital: +d.capital || 0 };
    } catch (e) {
      // 資料壞掉時不要直接丟掉：先另存一份原始內容，再從空白開始
      localStorage.setItem(KEY + "_corrupt_" + Date.now(), raw);
      return { v: 1, manual: [], stops: {}, gasPass: "", capital: 0 };
    }
  }
  let ST = load();
  const save = () => localStorage.setItem(KEY, JSON.stringify(ST));

  // ── 台股升降單位 ──
  const tick = p => p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5;
  const roundTick = p => { const t = tick(p); return +(Math.floor(p / t + 1e-9) * t).toFixed(2); };
  const oneTickBelow = p => +(p - tick(p - 1e-9)).toFixed(2);
  const sma = (a, n, i) => i < n - 1 ? null : a.slice(i - n + 1, i + 1).reduce((s, x) => s + x, 0) / n;

  // ── 投資管家（一定會在 30 秒內有結果：成功或失敗） ──
  function gasCall(fn, pass) {
    return new Promise((resolve, reject) => {
      const ctl = new AbortController();
      const timer = setTimeout(() => { ctl.abort(); reject(new Error("投資管家 30 秒沒有回應，請稍後再試")); }, 30000);
      fetch(GAS_URL, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ fn, pass, args: [] }), signal: ctl.signal })
        .then(r => r.text())
        .then(t => {
          let j; try { j = JSON.parse(t); } catch (e) { throw new Error("投資管家回傳的資料看不懂，可能還沒重新部署"); }
          if (!j.ok) {
            const m = String(j.error || "");
            throw new Error(m.includes("參數錯誤") ? "這把是投資管家的「萬能密語」。道場為了安全，只接受「唯讀密語」，請看下方說明設定。"
              : m.includes("不正確") ? "唯讀密語不正確（或投資管家還沒設定唯讀密語、還沒重新部署）" : m);
          }
          return j.data;
        })
        .then(d => { clearTimeout(timer); resolve(d); }, e => { clearTimeout(timer); reject(e.name === "AbortError" ? new Error("投資管家 30 秒沒有回應，請稍後再試") : e); });
    });
  }

  // ── 單一持股的大師體檢 ──
  async function info(code) {
    if (!/^\d{4}$/.test(code) || code.startsWith("00")) return null;   // ETF 沒有個股資料
    try { return await get(`data/stocks/${code}.json`); } catch (e) { return null; }
  }

  function evaluate(h, doc) {
    const out = { level: "gray", reasons: [], tags: [], close: null };
    if (!doc) { out.reasons.push(["", "ETF 或資料不足，大師們不評論個股。請自己設定停損價，並照紀律執行。"]); return out; }
    const B = doc.bars, i = B.length - 1, C = B.map(b => b[4]), c = C[i], A = doc.analysis;
    const ma5 = sma(C, 5, i), ma20 = sma(C, 20, i);
    out.close = c; out.ma5 = ma5; out.ma20 = ma20; out.chg = A.chg_pct; out.date = A.date;
    const gain = h.cost ? c / h.cost - 1 : 0;
    out.gain = gain;
    out.net = h.cost ? (c * (1 - FEE - TAX)) / (h.cost * (1 + FEE)) - 1 : 0;
    const stop = h.stop, R = out.reasons;
    let red = false, orange = false, take = false;
    const lastBox = doc.boxes[doc.boxes.length - 1];

    if (stop && c < stop) { red = true; R.push(["x", `收盤 ${c} 已經跌破你設定的停損價 ${stop}。紀律：收盤跌破就出場，設好的停損不准改。`]); out.tags.push("停損"); }
    if (A.trend === "空頭" && ma20 && c < ma20) { red = true; R.push(["x", "趨勢已經轉成空頭（頭頭低、底底低），而且在月線之下。朱家泓：多頭反轉成空頭，是「絕對停損」的條件之一。"]); out.tags.push("停損"); }
    if (lastBox && lastBox.status === "已跌破" && lastBox.e === A.date) { red = true; R.push(["x", `今天收盤跌破箱底 ${lastBox.bot}。達文熙：買進的理由（箱子）消失了。`]); out.tags.push("停損"); }
    if (!stop && gain <= -0.07) R.push(["x", `已經跌破成本 −7%${gain <= -0.10 ? " 和 −10%" : ""}：照朱家泓的停損上限，這筆早就該出場了。現在才設停損，只能用「現價以下」的價位，越拖賠越多。`]);
    if (!stop && gain <= -0.10) {
      red = true;
      const lv = gain <= -0.30 ? "重度" : gain <= -0.20 ? "中度" : "輕度";
      R.push(["x", `帳面虧損 ${(gain * 100).toFixed(1)}%，又沒有設停損。朱家泓的分級：這已經是「${lv}套牢」。`]); out.tags.push("停損", "攤平");
    }
    if (gain >= 0.10 && ma5 && c < ma5) { take = true; R.push(["w", `已經賺 ${(gain * 100).toFixed(1)}%，今天收盤跌破 5 日線。朱家泓短線獲利方程式：獲利 10% 以上、收盤跌破 5 日線 → 停利。`]); out.tags.push("停利"); }
    if (gain >= 0.20 && A.patterns_bear.length) { take = true; R.push(["w", `已經賺 ${(gain * 100).toFixed(1)}%，今天出現高檔轉弱K線（${A.patterns_bear.join("、")}）。朱家泓：當天出場，或先賣一半。`]); out.tags.push("停利"); }

    if (stop && c >= stop && c < stop * 1.03) { orange = true; R.push(["w", `離停損價 ${stop} 只剩 ${((c / stop - 1) * 100).toFixed(1)}%，先想好：碰到就賣，不拗。`]); }
    if (!red && ma20 && c < ma20) { orange = true; R.push(["w", `收盤在月線（${ma20.toFixed(2)}）之下，中期轉弱。`]); }
    if (!red && A.trend === "空頭") { orange = true; R.push(["w", "短線趨勢是空頭（頭頭低、底底低）。"]); }
    if (A.zhang.strength === "弱勢") { orange = true; R.push(["w", `近 20 天這檔 ${pct(A.zhang.ret20)}，比大盤和同族群都弱。張捷：問問自己「當初買進的理由還在嗎？」`]); out.tags.push("換股"); }
    if (!take && A.patterns_bear.length) { orange = true; R.push(["w", `今天出現轉弱K線：${A.patterns_bear.join("、")}。`]); }
    if (!stop) { orange = true; R.push(["w", "還沒設停損價！達文熙：進場前沒想好停損，就是不及格的策略。請在下面選一個。"]); out.tags.push("停損"); }

    if (!R.length) {
      R.push(["v", `趨勢：${A.trend}；${A.ma_text}。沒碰到停損就一直抱著，「心中沒有任何雜念」（達文熙）。`]);
      if (gain > 0.05) out.tags.push("停利");
    }
    out.level = red ? "red" : take ? "gold" : orange ? "orange" : "green";
    if (!out.tags.length) out.tags.push("心態");
    out.suggest = stopSuggest(h, doc, c, ma20);
    return out;
  }

  function stopSuggest(h, doc, c, ma20) {
    const s = [];
    if (h.cost) {
      s.push(["成本 −7%", roundTick(h.cost * 0.93), "朱家泓：短線停損不能超過 7%"]);
      s.push(["成本 −10%", roundTick(h.cost * 0.90), "朱家泓：停損最多 10%"]);
    }
    const bx = doc.analysis.da.box;
    if (bx && bx.bot < c) s.push(["箱底下一檔", oneTickBelow(bx.bot), "達文熙：跌破箱底＝箱子不成立"]);
    if (ma20 && ma20 < c) s.push(["月線", roundTick(ma20), "朱家泓：中線守 20 日線"]);
    return s.filter(x => x[1] < c);          // 停損價一定要在現價之下，否則設了等於馬上出場
  }

  // ═════════════ 頁面 ═════════════
  let GAS_ROWS = null, GAS_ERR = "", GAS_AT = "", NEED_FETCH = true;   // 每次進道場只自動讀一次

  async function pageDojo() {
    app.innerHTML = `<div class="loading"><span></span>道場開門中…</div>`;
    const mk = await get("data/market.json");
    if (ST.gasPass && NEED_FETCH) { NEED_FETCH = false; await refreshGas(); }
    const holds = [
      ...ST.manual.map(m => ({ ...m, src: "manual" })),
      ...(GAS_ROWS || []).map(g => ({ id: "g_" + g.symbol, code: String(g.symbol), name: g.name, shares: +g.shares, cost: +g.cost, stop: ST.stops[g.symbol] || null, src: "gas" })),
    ];
    const docs = await Promise.all(holds.map(h => info(h.code)));
    const ev = holds.map((h, k) => ({ h, doc: docs[k], e: evaluate(h, docs[k]) }));
    const order = { red: 0, gold: 1, orange: 2, green: 3, gray: 4 };
    ev.sort((a, b) => order[a.e.level] - order[b.e.level]);
    render(mk.market, ev);
  }

  function render(M, ev) {
    const total = ev.reduce((s, x) => s + (x.e.close || x.h.cost || 0) * x.h.shares, 0);
    const cost = ev.reduce((s, x) => s + (x.h.cost || 0) * x.h.shares, 0);
    const cnt = l => ev.filter(x => x.e.level === l).length;
    const posPct = ST.capital ? total / ST.capital * 100 : null;
    const limit = { green: 90, yellow: 70, orange: 50, red: 30 }[M.light];
    const L = { red: ["🔴", "該出場"], gold: ["🟡", "該停利"], orange: ["🟠", "要警戒"], green: ["🟢", "續抱"], gray: ["⚪", "自行判斷"] };

    app.innerHTML = `
    <section class="panel">
      <div class="ph"><h2>紀律道場</h2><span class="en">DISCIPLINE DOJO</span><span class="r mono">資料日期 ${esc(M.date)}</span></div>
      <p class="say">🥋 朱家泓說過，技術分析大約半年就能學會，真正難的是紀律。這裡每天幫你照書檢查持股：該停損的、該停利的、該換股的，大師會直接說。</p>
      <div class="kpis" style="margin-top:14px;grid-template-columns:repeat(auto-fit,minmax(130px,1fr))">
        <div><small>持股檔數</small><b>${ev.length}</b></div>
        <div><small>市值（約）</small><b>${Math.round(total).toLocaleString()}</b></div>
        <div><small>帳面損益（未扣稅費）</small><b class="${sign(total - cost)}">${Math.round(total - cost).toLocaleString()}</b></div>
        <div><small>燈號</small><b style="font-size:15px">🔴${cnt("red")} 🟡${cnt("gold")} 🟠${cnt("orange")} 🟢${cnt("green")}</b></div>
      </div>
      <div class="capital">大盤是 <b class="lampdot ${M.light}"></b><b>${esc(M.position)}</b>（建議持股水位）。我的總資金
        <input id="cap" type="number" min="0" step="10000" value="${ST.capital || ""}" placeholder="選填，例：1000000"> 元
        ${posPct !== null ? `→ 目前持股約 <b class="${posPct > limit ? "up" : "down"}">${posPct.toFixed(0)}%</b>${posPct > limit ? `，<b class="up">超過大盤建議的 ${limit}%</b>，朱家泓：先降低持股，汰弱留強。` : "，在建議水位內 👍"}` : ""}
      </div>
    </section>

    <section class="panel" style="margin-top:18px">
      <div class="ph"><h2>持股體檢</h2><span class="en">HEALTH CHECK</span><span class="r">${GAS_ROWS ? `投資管家同步於 ${GAS_AT}` : ""}</span></div>
      ${GAS_ERR ? `<p class="say warn">⚠️ 投資管家讀取失敗：${esc(GAS_ERR)}<br><small>手動輸入的持股不受影響。</small> <button class="tab" id="retry">再試一次</button></p>` : ""}
      ${ev.length ? `<div class="holds">${ev.map((x, k) => holdCard(x, k, L)).join("")}</div>`
        : `<div class="empty">還沒有持股。<br>在下方「管理持股」手動新增，或連結投資管家。</div>`}
    </section>

    <section class="panel" style="margin-top:18px" id="swap">
      <div class="ph"><h2>換股試算</h2><span class="en">OPPORTUNITY COST</span></div>
      <div id="swapbody"></div>
    </section>

    <section class="panel" style="margin-top:18px">
      <div class="ph"><h2>管理持股</h2><span class="en">MY HOLDINGS</span></div>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr))">
        <div>
          <h3 class="h3">✍️ 手動輸入 <small class="dim">（只存在這台裝置）</small></h3>
          <div class="form">
            <label>股票代號<input id="mcode" placeholder="例：2330" maxlength="6"></label><span id="mname" class="dim"></span>
            <label>股數<input id="mshares" type="number" min="1" placeholder="1 張＝1000 股"></label>
            <label>平均成本（每股）<input id="mcost" type="number" min="0" step="0.01"></label>
            <label>停損價（可之後再設）<input id="mstop" type="number" min="0" step="0.01"></label>
            <button class="tab on" id="madd">新增持股</button>
          </div>
          ${ST.manual.length ? `<div class="tbl" style="margin-top:12px"><table><thead><tr><th>股票</th><th class="n">股數</th><th class="n">成本</th><th class="n">停損</th><th></th></tr></thead><tbody>
            ${ST.manual.map(m => `<tr><td>${m.code} ${esc(m.name || "")}</td><td class="n">${(+m.shares).toLocaleString()}</td><td class="n">${m.cost}</td><td class="n">${m.stop || "-"}</td>
            <td><button class="tg" data-del="${m.id}">刪除</button></td></tr>`).join("")}</tbody></table></div>` : ""}
        </div>
        <div>
          <h3 class="h3">🔗 連結投資管家 <small class="dim">（殿下專用）</small></h3>
          ${ST.gasPass ? `<p class="mini">✅ 已連結。每次打開道場都會自動讀取最新持股（只讀不改）。</p>
            <button class="tab" id="gasref">立即重新讀取</button> <button class="tab" id="gasoff">取消連結</button>`
          : `<div class="form"><label>唯讀密語<input id="gpass" type="password" autocomplete="off"></label><button class="tab on" id="gason">連結</button></div>
            <p class="mini">只接受投資管家的「唯讀密語」（只能看股票代號、名稱、股數、平均成本，不能修改任何東西）。密語只存在這台裝置的瀏覽器，不會上傳到其他地方。</p>`}
          <h3 class="h3" style="margin-top:20px">💾 備份</h3>
          <p class="mini">手動輸入的持股和停損價只存在這台裝置。換手機、清除瀏覽器資料前，請先匯出備份。（備份檔不含密語）</p>
          <button class="tab" id="exp">匯出備份</button> <label class="tab" style="cursor:pointer">匯入備份<input type="file" id="imp" accept=".json,application/json" hidden></label>
        </div>
      </div>
    </section>`;

    bind(ev);
    swapCalc(ev);
  }

  function holdCard(x, k, L) {
    const { h, e, doc } = x;
    const c = e.close;
    const quote = (() => { const t = e.tags[0]; const it = window.ML.cardsOf(t); return it.length ? window.ML.dayPick(it, k * 5) : null; })();
    return `<div class="hold lv-${e.level}">
      <div class="hd"><span class="lt">${L[e.level][0]} ${L[e.level][1]}</span>
        ${doc ? `<a href="#/s/${h.code}" class="nm">${esc(doc.name)} <span class="code">${h.code}</span></a>` : `<span class="nm">${esc(h.name || "")} <span class="code">${esc(h.code)}</span></span>`}
        <span class="bd no">${h.src === "gas" ? "投資管家" : "手動"}</span>
        ${c !== null ? `<span class="px ${sign(e.chg)}">${num(c)} <small>${pct(e.chg)}</small></span>` : ""}</div>
      <div class="kv"><span>股數 <b>${(+h.shares).toLocaleString()}</b></span><span>成本 <b>${num(h.cost)}</b></span>
        ${c !== null ? `<span>報酬 <b class="${sign(e.gain)}">${pct(e.gain * 100)}</b></span><span>扣稅費後約 <b class="${sign(e.net)}">${pct(e.net * 100)}</b></span>
        <span>損益 <b class="${sign(e.gain)}">${Math.round((c - h.cost) * h.shares).toLocaleString()}</b></span>` : ""}</div>
      <ul class="reasons">${e.reasons.map(([cl, t]) => `<li class="${cl}">${esc(t)}</li>`).join("")}</ul>
      <div class="stoprow"><span>停損價</span><input type="number" step="0.01" value="${h.stop || ""}" data-stop="${esc(h.id || h.code)}" data-src="${h.src}" data-code="${h.code}">
        ${(e.suggest || []).map(([l, v, why]) => `<button class="tg" title="${esc(why)}" data-set="${v}">${l} ${v}</button>`).join("")}</div>
      ${quote ? `<div class="pop" style="margin-top:10px"><span class="t">大師說</span><br>${esc(quote.text)}<small>── ${esc(quote.src)}</small></div>` : ""}
    </div>`;
  }

  function bind(ev) {
    const re = () => pageDojo();
    const cap = $("#cap"); cap.addEventListener("change", () => { ST.capital = Math.max(0, +cap.value || 0); save(); re(); });
    // 停損價
    document.querySelectorAll("[data-stop]").forEach(inp => {
      const apply = v => {
        v = v ? +(+v).toFixed(2) : null;
        if (inp.dataset.src === "gas") { if (v) ST.stops[inp.dataset.code] = v; else delete ST.stops[inp.dataset.code]; }
        else { const m = ST.manual.find(x => x.id === inp.dataset.stop); if (m) m.stop = v; }
        save(); re();
      };
      inp.addEventListener("change", () => apply(inp.value));
      inp.parentElement.querySelectorAll("[data-set]").forEach(b => b.addEventListener("click", () => apply(b.dataset.set)));
    });
    // 手動新增
    const code = $("#mcode");
    code.addEventListener("input", async () => {
      const c = code.value.trim(); const idx = await get("data/index.json");
      const hit = idx.find(s => s[0] === c); $("#mname").textContent = hit ? hit[1] : "";
    });
    $("#madd").addEventListener("click", async () => {
      const c = code.value.trim().toUpperCase(), sh = +$("#mshares").value, co = +$("#mcost").value, sp = +$("#mstop").value || null;
      if (!/^[0-9A-Z]{4,6}$/.test(c)) return alert("請輸入正確的股票代號");
      if (!(sh > 0) || !(co > 0)) return alert("請輸入股數和平均成本");
      const idx = await get("data/index.json"); const hit = idx.find(s => s[0] === c);
      ST.manual.push({ id: "m" + Date.now(), code: c, name: hit ? hit[1] : "", shares: sh, cost: co, stop: sp });
      save(); re();
    });
    document.querySelectorAll("[data-del]").forEach(b => b.addEventListener("click", () => {
      const m = ST.manual.find(x => x.id === b.dataset.del);
      if (m && confirm(`確定刪除 ${m.code} ${m.name || ""} 這筆持股？`)) { ST.manual = ST.manual.filter(x => x !== m); save(); re(); }
    }));
    // 投資管家
    const on = $("#gason");
    if (on) on.addEventListener("click", async () => {
      const p = $("#gpass").value.trim(); if (!p) return;
      on.disabled = true; on.textContent = "連結中…（最多 30 秒）";
      try { await gasCall("ping", p); ST.gasPass = p; save(); GAS_ROWS = null; NEED_FETCH = true; re(); }
      catch (e) { alert(e.message); on.disabled = false; on.textContent = "連結"; }
    });
    const ref = $("#gasref"); if (ref) ref.addEventListener("click", async () => { ref.disabled = true; ref.textContent = "讀取中…"; await refreshGas(); re(); });
    const rt = $("#retry"); if (rt) rt.addEventListener("click", async () => { rt.disabled = true; await refreshGas(); re(); });
    const off = $("#gasoff"); if (off) off.addEventListener("click", () => {
      if (confirm("取消連結後，這台裝置會忘記唯讀密語，道場不再顯示投資管家的持股（投資管家本身的資料不受影響）。確定嗎？")) { ST.gasPass = ""; GAS_ROWS = null; GAS_ERR = ""; save(); re(); }
    });
    // 備份
    $("#exp").addEventListener("click", () => {
      const data = { app: "master-lounge-dojo", v: 1, exported: new Date().toISOString(), manual: ST.manual, stops: ST.stops, capital: ST.capital };
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
      a.download = `大師會客室持股備份-${new Date().toISOString().slice(0, 10)}.json`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    });
    $("#imp").addEventListener("change", async ev2 => {
      const f = ev2.target.files[0]; if (!f) return;
      let d; try { d = JSON.parse(await f.text()); } catch (e) { return alert("這個檔案不是大師會客室的備份檔"); }
      if (d.app !== "master-lounge-dojo" || !Array.isArray(d.manual)) return alert("這個檔案不是大師會客室的備份檔");
      if (!confirm(`備份裡有 ${d.manual.length} 筆手動持股。匯入會「取代」這台裝置目前的 ${ST.manual.length} 筆手動持股和停損設定（目前的資料會先另存一份）。確定嗎？`)) return;
      localStorage.setItem(KEY + "_before_import_" + Date.now(), JSON.stringify(ST));
      ST.manual = d.manual; ST.stops = d.stops || {}; ST.capital = +d.capital || ST.capital; save(); re();
    });
  }

  async function refreshGas() {
    if (!ST.gasPass) return;
    try {
      GAS_ROWS = await gasCall("dojoHoldings", ST.gasPass);
      GAS_ERR = ""; GAS_AT = new Date().toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" });
    } catch (e) { GAS_ERR = e.message; }    // 失敗時保留上一次讀到的持股，不清空
  }

  // ═════════════ 換股試算 ═════════════
  async function swapCalc(ev) {
    const box = $("#swapbody");
    const mine = ev.filter(x => x.doc);
    if (!mine.length) { box.innerHTML = `<p class="mini">有持股（上市櫃個股）之後，就能在這裡試算「弱勢股換強勢股」。</p>`; return; }
    const [screen, prep, mk] = await Promise.all([get("data/screen.json"), get("data/prep.json"), get("data/market.json")]);
    const cand = [];
    screen.filter(s => s.zhu.verdict === "可進場" || s.da.verdict === "可進場").forEach(s => cand.push([s.code, s.name, "今日可進場訊號"]));
    prep.zhu.filter(s => s.strength === "強勢").slice(0, 15).forEach(s => cand.push([s.code, s.name, "多頭觀察・相對強勢"]));
    prep.da.forEach(s => cand.push([s.code, s.name, "準備突破"]));
    const weakFirst = [...mine].sort((a, b) => (a.doc.analysis.zhang.ret20 ?? 0) - (b.doc.analysis.zhang.ret20 ?? 0));
    box.innerHTML = `
      <p class="mini" style="margin-top:0">張捷：「買進的理由消失，就是換股的時候。」把卡在弱勢股的錢，和一檔強勢股比一比。</p>
      <div class="filters">
        <label>賣出 <select id="sw1">${weakFirst.map(x => `<option value="${x.h.code}">${x.h.code} ${esc(x.doc.name)}（20日 ${pct(x.doc.analysis.zhang.ret20)}）</option>`).join("")}</select></label>
        <label>換成 <select id="sw2"><option value="">選一檔候選股…</option>${cand.map(c => `<option value="${c[0]}">${c[0]} ${esc(c[1])}（${c[2]}）</option>`).join("")}</select></label>
        <label>或輸入代號 <input id="sw3" placeholder="例：2330" style="width:90px"></label>
      </div>
      <div id="swres"></div>`;
    const run = async () => {
      const a = mine.find(x => x.h.code === $("#sw1").value);
      const code = $("#sw3").value.trim() || $("#sw2").value;
      if (!a || !code) { $("#swres").innerHTML = `<p class="mini">選好兩檔就會開始試算。</p>`; return; }
      const bd = await info(code);
      if (!bd) { $("#swres").innerHTML = `<p class="mini">找不到 ${esc(code)} 的資料。</p>`; return; }
      $("#swres").innerHTML = swapReport(a, bd, mk.market);
    };
    ["sw1", "sw2"].forEach(id => $("#" + id).addEventListener("change", run));
    $("#sw3").addEventListener("change", run);
    run();
  }

  function swapReport(a, bd, M) {
    const h = a.h, A = a.doc.analysis, Bn = bd.analysis;
    const c = a.e.close, shares = h.shares;
    const value = c * shares, sellCost = value * (FEE + TAX), buyCost = (value - sellCost) * FEE;
    const back = h.cost > c ? (h.cost / c - 1) * 100 : 0;
    const rA = A.zhang.ret20 ?? 0, rB = Bn.zhang.ret20 ?? 0;
    const diff = value * (rB - rA) / 100;
    const row = (k, x, y) => `<tr><td>${k}</td><td>${x}</td><td>${y}</td></tr>`;
    const vd = m => `${esc(m.signal || "無訊號")}・${esc(m.verdict)}`;
    const reasons = [];
    if (A.zhang.strength === "弱勢") reasons.push("你的股票比大盤和同族群都弱（張捷：汰弱留強）");
    if (A.trend === "空頭") reasons.push("你的股票短線是空頭（朱家泓：空頭不做多）");
    if (a.e.level === "red") reasons.push("你的股票已經亮紅燈");
    if (Bn.trend === "空頭") reasons.push("⚠️ 候選股本身也是空頭，換過去不一定比較好");
    if (["orange", "red"].includes(M.light)) reasons.push("⚠️ 大盤亮" + (M.light === "red" ? "紅" : "橘") + "燈：也可以考慮「賣掉弱的、先不買」，降低持股水位");
    return `<div class="tbl" style="margin-top:6px"><table><thead><tr><th></th><th>賣出：${esc(a.doc.name)}</th><th>換成：${esc(bd.name)}</th></tr></thead><tbody>
        ${row("收盤", num(c), num(Bn.close))}
        ${row("近 20 天", pc(rA), pc(rB))}
        ${row("短線趨勢", esc(A.trend), esc(Bn.trend))}
        ${row("均線", esc(A.ma_text), esc(Bn.ma_text))}
        ${row("相對強弱（張捷）", esc(A.zhang.strength || "-"), esc(Bn.zhang.strength || "-"))}
        ${row("族群", `${esc(a.doc.industry)}（第 ${A.zhang.sec_rank ?? "-"} 名）`, `${esc(bd.industry)}（第 ${Bn.zhang.sec_rank ?? "-"} 名）`)}
        ${row("朱家泓", vd(A.zhu), vd(Bn.zhu))}
        ${row("達文熙", vd(A.da), vd(Bn.da))}
      </tbody></table></div>
      <div class="kpis" style="margin-top:14px;grid-template-columns:repeat(auto-fit,minmax(170px,1fr))">
        <div><small>賣出這檔約可拿回</small><b>${Math.round(value - sellCost).toLocaleString()}</b></div>
        <div><small>換股成本（稅＋手續費）</small><b>${Math.round(sellCost + buyCost).toLocaleString()}</b></div>
        <div><small>弱勢股要漲回成本還需要</small><b class="${back ? "up" : ""}">${back ? "+" + back.toFixed(1) + "%" : "已在成本之上"}</b></div>
        <div><small>過去 20 天，同一筆錢放在候選股會${diff >= 0 ? "多" : "少"}</small><b class="${sign(diff)}">${Math.round(Math.abs(diff)).toLocaleString()}</b></div>
      </div>
      ${reasons.length ? `<ul class="reasons" style="margin-top:12px">${reasons.map(r => `<li class="${r.startsWith("⚠️") ? "w" : "x"}">${esc(r.replace("⚠️ ", ""))}</li>`).join("")}</ul>` : ""}
      <p class="say" style="margin-top:12px">💡 機會成本：錢卡在弱勢股的每一天，都是放棄了把錢放在強勢股的機會。「不賣就不算賠」不成立：回測顯示，被停損的交易如果繼續抱 60 天，有 6～7 成後來曾跌到比買價低 15% 以上。<br>
        <small class="dim">「過去 20 天」只是用歷史數字說明機會成本，不代表未來。要不要換，由你自己決定。</small></p>`;
  }
  const pc = v => v === null || v === undefined ? "-" : `<span class="${sign(v)}">${pct(v)}</span>`;

  window.ML.route(/^#\/dojo/, () => { NEED_FETCH = true; return pageDojo(); }, "dojo");
})();
