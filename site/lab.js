/* 大師會客室：策略實驗室（自己組合條件，看過去的成績）＋「今日符合我的策略」 */
(function () {
  "use strict";
  const { $, esc, num, sign, pct, app } = window.ML;
  const KEY = "ml_lab_v1";
  const pc = v => v === null || v === undefined ? "-" : `<span class="${sign(v)}">${pct(v)}</span>`;

  // ── 下載（有保底逾時；失敗不留快取，可重試） ──
  const cache = {};
  function load(path, ms = 30000) {
    if (!cache[path]) {
      cache[path] = new Promise((ok, bad) => {
        const ctl = new AbortController();
        const t = setTimeout(() => { ctl.abort(); bad(new Error("逾時（30 秒）")); }, ms);
        fetch(path, { cache: "no-cache", signal: ctl.signal })
          .then(r => { if (!r.ok) throw new Error(path + " " + r.status); return r.json(); })
          .then(ok, bad).finally(() => clearTimeout(t));
      }).catch(e => { delete cache[path]; throw e; });
    }
    return cache[path];
  }

  // ── 訊號 ──
  const WHO = { da: "達文熙", da_x: "達文熙", zhu: "朱家泓", zhu_x: "朱家泓", bb: "布林", ext: "國外名家" };
  const EXP = s => s === "da_x" || s === "zhu_x" || s === "bb" || s === "ext";
  const sigKey = sg => sg[0] + "|" + sg[1];
  const sigName = sg => `${EXP(sg[0]) ? "🧪" : ""}${sg[1]}`;
  const RULE = {
    da: "達文熙：跌破停損（箱頂下一檔）出場，新箱底確立就上移停損",
    da_x: "達文熙：跌破停損（反彈紅K開盤價）出場，新箱底確立就上移停損",
    zhu: "朱家泓短線獲利方程式：跌破停損、頭頭低、賺 10% 後跌破 5 日線、賺 20% 後高檔轉弱",
    zhu_x: "朱家泓短線獲利方程式（同上）",
    bb: "OP凱文：收盤跌破中軌（20 日線）或跌破停損就出場",
    ext: "國外名家：海龜＝停損 2 倍 ATR、跌破前 20 日最低收盤出場；歐尼爾＝虧 8% 停損、跌破 50 日線出場；回踩年線＝停損守回檔低點、跌破年線 3% 出場",
  };
  const EXIT_DESC = [
    "照各訊號原本的出場規則（每種訊號不同，見下方說明）",
    "收盤跌破布林中軌（20 日線）就出場；跌破停損也出場",
    "OP凱文：通道收口（上軌往下＋下軌往上）先賣一半，另一半等跌破中軌；跌破停損全出",
    "不管漲跌抱滿 20 個交易日；期間跌破停損就出場（拿來當「比較基準」）",
  ];

  // ── 條件清單 ──
  const LIGHT = ["綠燈", "黃燈", "橘燈", "紅燈"], TREND = ["多頭", "盤整", "空頭"];
  const C = [
    { g: "大師條件", k: "ok", l: "大師條件全過", t: "bool", h: "朱家泓＝戒律全過；達文熙＝符合賽馬選股法；布林＝帶量（≥ 前 5 日均量 1.5 倍）；國外名家＝大盤綠／黃燈" },
    { g: "大師條件", k: "nv", l: "朱家泓：犯了幾條戒律", t: "range", u: "條", h: "只有朱家泓的訊號有這一項，加了會排除其他訊號" },
    { g: "大師條件", k: "vb", l: "排除犯了這些戒律的", t: "bits", h: "點選要排除的情況（可複選）。只對朱家泓的訊號有作用；小字是書中的戒律／短線守則編號" },
    { g: "大盤", k: "lt", l: "大盤燈號", t: "multi", o: LIGHT },
    { g: "大盤", k: "mk", l: "大盤近 20 日漲跌", t: "range", u: "%" },
    { g: "大盤", k: "br", l: "布林廣度（全市場站上中軌的比例）", t: "range", u: "%", h: "FinLab 的大盤風控（取 10 日平均）：比例低＝多數股票轉弱。FinLab 用 42% 以上轉多、27% 以下轉空，但他們只算前 300 大，這裡是全市場" },
    { g: "趨勢與均線", k: "tr", l: "趨勢（頭底判斷）", t: "multi", o: TREND },
    { g: "趨勢與均線", k: "m4", l: "均線 4 線多排", t: "bool", h: "MA5>MA10>MA20>MA60，而且四條都往上" },
    { g: "趨勢與均線", k: "a60", l: "站上季線（60 日線）", t: "bool" },
    { g: "趨勢與均線", k: "m20u", l: "月線（20 日線）往上", t: "bool" },
    { g: "趨勢與均線", k: "bi", l: "月線乖離", t: "range", u: "%", h: "股價離 20 日線多遠" },
    { g: "量價與K棒", k: "v5", l: "成交量是前 5 日均量的幾倍", t: "range", u: "倍" },
    { g: "量價與K棒", k: "vr", l: "成交量是昨天的幾倍", t: "range", u: "倍" },
    { g: "量價與K棒", k: "bd", l: "K棒實體（開盤到收盤的漲幅）", t: "range", u: "%" },
    { g: "量價與K棒", k: "us", l: "上影線長度", t: "range", u: "%" },
    { g: "量價與K棒", k: "ud", l: "連續上漲天數", t: "range", u: "天" },
    { g: "量價與K棒", k: "px", l: "股價", t: "range", u: "元" },
    { g: "量價與K棒", k: "vl", l: "成交量", t: "range", u: "張" },
    { g: "位置", k: "hi", l: "距離一年最高點", t: "range", u: "%", h: "0＝正在創一年新高；-20＝比最高點低 20%" },
    { g: "位置", k: "stg", l: "從近半年低點已經漲了", t: "range", u: "%", h: "25% 以下約是初升段、25～70% 主升段、70% 以上末升段" },
    { g: "位置", k: "bh", l: "箱子高度", t: "range", u: "%", h: "只有達文熙的訊號有這一項" },
    { g: "指標", k: "kk", lim: [0, 100], l: "KD 的 K 值", t: "range" },
    { g: "指標", k: "rsi", lim: [0, 100], l: "RSI（12 日）", t: "range" },
    { g: "指標", k: "mc", l: "MACD 柱狀體在零軸上", t: "bool" },
    { g: "相對強弱", k: "rel", l: "近 20 日比大盤強多少（張捷）", t: "range", u: "%" },
    { g: "相對強弱", k: "r20", l: "近 20 日漲跌", t: "range", u: "%" },
    { g: "相對強弱", k: "sr", l: "所屬族群的強弱排名", t: "range", u: "名", h: "1＝近 20 日最強的族群" },
    { g: "相對強弱", k: "m70", l: "近 70 日漲跌（動能）", t: "range", u: "%" },
    { g: "相對強弱", k: "m70r", lim: [0, 100], l: "70 日動能在全市場的排名", t: "range", h: "0～100，100＝全市場最強。FinLab 文章裡最有效的選股因子" },
    { g: "布林通道", k: "bw", l: "布林帶寬（通道寬度÷中軌）", t: "range", u: "%" },
    { g: "布林通道", k: "bwp", lim: [0, 100], l: "帶寬在自己近 120 日的位置", t: "range", h: "0＝近半年最窄、100＝最寬；50 以下就是 FinLab 定義的「擠壓」" },
    { g: "布林通道", k: "sqd", l: "訊號前已「連續」擠壓幾天", t: "range", u: "天", lim: [0, null], h: "擠壓＝帶寬低於自己近 120 日中位數（FinLab）。想要「連續壓縮 3 個月以上」就用這個，例如 ≥ 60 天（中間只要鬆一天就重新算，比較嚴格）" },
    { g: "布林通道", k: "sq6", l: "訊號前 60 天裡有幾天在擠壓", t: "range", u: "天", lim: [0, 60], h: "只看最近 60 個交易日（≈ 3 個月），所以最多 60 天。例如 ≥ 48 天＝這 3 個月有 8 成時間在壓縮（偶爾鬆一下也算）。想看超過 3 個月，改用「連續擠壓幾天」" },
    { g: "布林通道", k: "bwl", l: "前 5 天內帶寬創 60 日新低", t: "bool", h: "OP凱文：Bwidth 創 3 個月新低＝壓縮到極致" },
    { g: "布林通道", k: "pb", l: "%b（股價在通道裡的位置）", t: "range", h: "0＝下軌、50＝中軌、100＝上軌，超過 100＝收在上軌之上" },
    { g: "布林通道", k: "ex", l: "通道開口張開（喇叭口）", t: "bool", h: "上軌往上、下軌往下" },
    { g: "風險", k: "sp", l: "停損距離（進場價到停損價）", t: "range", u: "%" },
    { g: "風險", k: "na", l: "波動度（近 20 日平均振幅÷股價）", t: "range", u: "%", h: "FinLab：波動低的股票加分" },
    { g: "其他", k: "mkt", l: "上市／上櫃", t: "multi", o: ["上市", "上櫃"] },
    { g: "其他", k: "ind", l: "產業別", t: "multi", o: null },
  ];
  const CM = Object.fromEntries(C.map(c => [c.k, c]));
  // 戒律代號 → 白話內容（和個股頁朱家泓的提醒同一套）
  const VB_TXT = {
    "戒律 1": "股價在月線之下", "戒律 2": "已連漲 3 天以上還追", "戒律 3": "價漲量縮＋KD 高檔＋乖離大",
    "戒律 6": "回檔跌破前低（多頭被破壞）", "戒律 7": "還在盤整區內", "戒律 8": "空頭趨勢中的反彈",
    "戒律 9": "連續急漲後的高檔大量長紅", "戒律 10": "當天收黑K", "短線守則 9": "KD 的 K 值往下",
    "短線守則 10": "紅K上影線超過一半", "接近 1 倍": "從低點已漲近 1 倍", "乖離": "離月線太遠（乖離 > 15%）",
    "大盤": "大盤在月線下或空頭",
  };
  const vbLabel = k => VB_TXT[k] || k;

  // ── 範本 ──
  const PRESETS = [
    { name: "殿下的布林構想", note: "壓縮約 3 個月＋帶量突破上軌", sigs: ["bb|布林壓縮突破"], exit: 0,
      conds: [{ k: "sq6", min: 48 }, { k: "v5", min: 1.5 }] },
    { name: "FinLab 風格", note: "動能強＋大盤廣度夠", sigs: ["da|箱頂突破", "zhu|盤整的突破", "zhu|回後買上漲", "bb|布林壓縮突破"], exit: 0,
      conds: [{ k: "m70r", min: 70 }, { k: "br", min: 42 }] },
    { name: "回測成績最好的組合", note: "回後買上漲＋戒律全過＋4 線多排", sigs: ["zhu|回後買上漲"], exit: 0,
      conds: [{ k: "ok", v: 1 }, { k: "m4", v: 1 }] },
  ];

  const store = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  const save = o => { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch (e) { /* 空間不足或私密模式 */ } };
  const clone = o => JSON.parse(JSON.stringify(o));

  // ── 判斷：一筆資料符不符合條件 ──
  // D：欄位資料（每個欄位一個陣列）；i：第幾筆
  function test(c, D, i, vbits) {
    const x = D[c.k][i];
    const def = CM[c.k];
    if (def.t === "bool") return x === c.v;
    if (def.t === "multi") return x !== null && x !== undefined && (c.set || []).includes(def.k === "lt" ? LIGHT[x] : def.k === "tr" ? TREND[x] : x);
    if (def.t === "bits") { let m = 0; (c.set || []).forEach(n => { const k = vbits.indexOf(n); if (k >= 0) m |= 1 << k; }); return (x & m) === 0; }
    if (x === null || x === undefined) return false;
    return (c.min === null || c.min === undefined || c.min === "" || x >= +c.min) && (c.max === null || c.max === undefined || c.max === "" || x <= +c.max);
  }
  const active = c => {
    const t = CM[c.k].t;
    if (t === "range") return !(c.min === null || c.min === undefined || c.min === "") || !(c.max === null || c.max === undefined || c.max === "");
    if (t === "multi") return (c.set || []).length > 0;
    if (t === "bits") return (c.set || []).length > 0;
    return true;
  };
  function match(conds, D, i, vbits) {
    // c.not：排除開關（符合這個條件的拿掉；缺資料的筆數不算符合，所以會留下）
    for (const c of conds) if (test(c, D, i, vbits) === !!c.not) return false;
    return true;
  }

  // ── 成績 ──
  function stats(list, x) {
    let n = 0, closed = 0, wins = 0, sum = 0, gw = 0, gl = 0, sw = 0, sl = 0;
    const days = [];
    for (const [D, i] of list) {
      n++;
      const d = D["d" + x][i];
      if (d < 0) continue;
      const r = D["r" + x][i];
      closed++; sum += r; days.push(d);
      if (r > 0) { wins++; gw += r; sw += r; } else { gl -= r; sl += r; }
    }
    if (!closed) return { n, closed };
    days.sort((a, b) => a - b);
    return { n, closed, win: wins / closed * 100, avg: sum / closed, pf: gl ? gw / gl : null,
             aw: wins ? sw / wins : null, al: closed - wins ? sl / (closed - wins) : null, md: days[days.length >> 1] };
  }

  // ═════════════ 頁面 ═════════════
  async function pageLab() {
    app.innerHTML = `<div class="loading"><span></span>打開實驗室…</div>`;
    let I;
    try { I = await load("data/lab/index.json"); }
    catch (e) { app.innerHTML = `<div class="empty">實驗室資料載入失敗：${esc(e.message)}<br><a class="tab" href="#/lab">重試</a><br><span class="mini">（剛更新網站時，要等下一次每日資料產生後才有實驗室資料）</span></div>`; return; }
    const S = store();
    let st = S.cur ? clone(S.cur) : clone(PRESETS[0]);
    const inds = [...new Set(I.stocks.map(s => s[2]))].sort();
    CM.ind.o = inds;
    const sigIdx = k => I.sigs.findIndex(sg => sigKey(sg) === k);

    app.innerHTML = `
      <section class="panel">
        <div class="ph"><h2>策略實驗室</h2><span class="en">STRATEGY LAB</span><span class="r mono">${esc(I.dates[0])} ～ ${esc(I.to)}</span></div>
        <p class="say">🧪 自己挑「進場訊號」，再加上想像中的條件，馬上看過去 2 年、全市場照這樣做的成績。共 ${I.n.toLocaleString()} 筆過去的訊號，
          每一筆都記下了訊號當天收盤看得到的資料（不偷看未來），報酬已扣手續費和證交稅。</p>
        <div class="lab-row"><span class="lab-lb">範本</span><div class="tabs" id="presets">
          ${PRESETS.map((p, k) => `<button class="tab" data-p="${k}" title="${esc(p.note)}">${esc(p.name)}</button>`).join("")}</div></div>
        <div class="lab-row"><span class="lab-lb">我的策略</span><div class="tabs" id="mine"></div></div>
      </section>

      <div class="grid lab-grid" style="margin-top:18px">
        <section class="panel">
          <div class="ph"><h2>① 進場訊號</h2><span class="en">SIGNALS</span></div>
          <p class="mini">可以複選，選到的訊號合在一起算。🧪＝試驗訊號。</p>
          <div class="sigpick" id="sigs"></div>

          <div class="ph" style="margin-top:16px"><h2>② 加上條件</h2><span class="en">FILTERS</span></div>
          <p class="mini">條件之間是「而且」。每個條件可以按「要符合」切換成「🚫 排除」（例：產業別勾航運＋排除＝不要航運股）。所有條件都看<b>訊號當天收盤</b>的狀態。</p>
          <div id="conds"></div>
          <select id="addc" class="lab-add"><option value="">＋ 加一個條件…</option>
            ${[...new Set(C.map(c => c.g))].map(g => `<optgroup label="${esc(g)}">${C.filter(c => c.g === g).map(c => `<option value="${c.k}">${esc(c.l)}</option>`).join("")}</optgroup>`).join("")}
          </select>

          <div class="ph" style="margin-top:16px"><h2>③ 出場方式</h2><span class="en">EXIT</span></div>
          <div class="tabs" id="exits">${I.exits.map((x, k) => `<button class="tab" data-x="${k}">${esc(x)}</button>`).join("")}</div>
          <p class="mini" id="exitdesc"></p>

          <div class="lab-save"><input id="sname" placeholder="幫這個策略取個名字" maxlength="20"><button class="tab" id="sbtn">💾 儲存</button></div>
        </section>

        <section class="panel">
          <div class="ph"><h2>成績</h2><span class="en">RESULT</span></div>
          <div id="res"><div class="loading"><span></span>計算中…</div></div>
        </section>
      </div>

      <section class="panel" style="margin-top:18px">
        <div class="ph"><h2>今天符合這個策略的股票</h2><span class="en">TODAY</span><span class="r mono" id="tdate"></span></div>
        <div id="today"></div>
      </section>

      <section class="panel" style="margin-top:18px" id="contribsec">
        <div class="ph"><h2>每個條件的貢獻</h2><span class="en">WHICH FILTER HELPS</span></div>
        <p class="mini">把條件「一次拿掉一個」重算：如果拿掉後成績變差很多，代表這個條件有用；差不多，代表它可有可無（條件越少越不容易是巧合）。</p>
        <div id="contrib"></div>
      </section>

      <section class="panel" style="margin-top:18px">
        <div class="ph"><h2>模擬交易紀錄</h2><span class="en">TRADES</span></div>
        <div id="trades"></div>
      </section>

      <section class="panel" style="margin-top:18px">
        <div class="ph"><h2>怎麼看、要注意什麼</h2><span class="en">READ ME</span></div>
        <ul class="mini lab-notes">
          <li><b>筆數少於 100 筆</b>的成績很可能是運氣，參考就好。</li>
          <li><b>前半段、後半段</b>：把符合的交易依日期切成兩半。兩段都賺才比較可信；只有一段好看，可能只是剛好碰上那段行情。</li>
          <li>條件越多、數字調得越細，越容易「湊」出好看的過去成績，但未來不一定有用（叫做「過度擬合」）。FinLab 的文章裡，參數稍微動一下成績就變差，就是這個道理。</li>
          <li>布林和 KD、RSI 都是用同一條股價算出來的，疊在一起資訊重複，不一定更準（FinLab 的提醒）。</li>
          <li>只有目前還在交易的股票（已下市的不在資料裡），結果會稍微偏樂觀；沒算滑價。</li>
          <li>「原規則」出場：${Object.entries(RULE).filter(([k]) => !k.endsWith("_x")).map(([, v]) => esc(v)).join("；")}。</li>
          <li>🧪 國外名家（參考 GitHub 開源選股專案的簡化版，都是收盤價進場）：
            <b>海龜：60 日新高</b>＝收盤創 60 日新高；<b>歐尼爾：一年新高帶量</b>＝收盤突破一年最高價、量 ≥ 前 50 日均量 1.5 倍、近一年漲幅贏大盤；
            <b>回踩年線量縮</b>＝近期創 60 日新高後回檔 10% 以上、回到年線（250 日線）附近、回檔低點的量不到高點那天的一半，今天紅K站上昨高（止跌確認）。</li>
          <li>🧪 布林壓縮突破：前一天還在擠壓（帶寬低於自己近 120 日中位數），今天紅K收盤第一次站上上軌 → 收盤買進；停損同朱家泓（紅K低點，太近改守轉折低點，最多 10%）。規則出自 OP凱文〈布林通道篇〉與 FinLab〈布林通道台股回測〉，是小龍轉成程式的近似版。</li>
        </ul>
      </section>`;

    // ── 畫面：訊號、條件、出場 ──
    function drawSigs() {
      $("#sigs").innerHTML = I.sigs.map((sg, k) => `<button class="tab ${st.sigs.includes(sigKey(sg)) ? "on" : ""}" data-k="${esc(sigKey(sg))}">
        <span class="dim">${WHO[sg[0]]}・</span>${esc(sigName(sg))} <small class="mono">${I.counts[k].toLocaleString()}</small></button>`).join("");
    }
    function limWarn(c) {   // 數字超出可能的範圍 → 提醒（例：60 天裡最多 60 天）
      const d = CM[c.k];
      if (d.t !== "range") return "";
      const [lo, hi] = d.lim || [null, null];
      const mn = c.min === "" || c.min == null ? null : +c.min, mx = c.max === "" || c.max == null ? null : +c.max;
      if (hi !== null && mn !== null && mn > hi) return `⚠ 這一項最多只有 ${hi}，設「≥ ${mn}」不會有任何股票符合`;
      if (lo !== null && mx !== null && mx < lo) return `⚠ 這一項最小是 ${lo}，設「≤ ${mx}」不會有任何股票符合`;
      if (mn !== null && mx !== null && mn > mx) return "⚠ 最小值比最大值還大，不會有任何股票符合";
      return "";
    }
    function condRow(c, j) {
      const d = CM[c.k];
      let body = "";
      if (d.t === "bool") body = `<select data-j="${j}" data-f="v"><option value="1" ${c.v === 1 ? "selected" : ""}>是</option><option value="0" ${c.v === 0 ? "selected" : ""}>否</option></select>`;
      else if (d.t === "range") body = `<input data-j="${j}" data-f="min" type="number" inputmode="decimal" step="any" placeholder="最小" value="${c.min ?? ""}"><span class="dim">～</span><input data-j="${j}" data-f="max" type="number" inputmode="decimal" step="any" placeholder="最大" value="${c.max ?? ""}"><span class="dim">${esc(d.u || "")}</span>`;
      else {
        const opts = d.t === "bits" ? I.vbits : d.o;
        body = `<div class="tabs">${opts.map(o => `<button class="tab sm ${(c.set || []).includes(o) ? "on" : ""}" data-j="${j}" data-o="${esc(o)}">${
          d.t === "bits" ? `${esc(vbLabel(o))}${/^(戒律|短線守則)/.test(o) ? ` <small>${esc(o.replace(" ", ""))}</small>` : ""}` : esc(o)}</button>`).join("")}</div>`;
      }
      const nb = d.t === "bits" ? "" : `<button class="tab sm nt ${c.not ? "on" : ""}" data-not="${j}" title="點一下：從「要符合」改成「要排除」">${c.not ? "🚫 排除" : "要符合"}</button>`;
      return `<div class="cond ${c.not ? "neg" : ""}"><div class="ch"><b>${c.not ? "🚫 排除：" : ""}${esc(d.l)}</b>${nb}<button class="x" data-del="${j}" title="拿掉">✕</button></div>
        <div class="cb">${body}</div><div class="cwarn" data-w="${j}">${limWarn(c)}</div>${d.h ? `<div class="mini">${esc(d.h)}</div>` : ""}</div>`;
    }
    function drawConds() {
      $("#conds").innerHTML = st.conds.length ? st.conds.map(condRow).join("") : `<p class="mini dim">（還沒有條件：就是「訊號出現就買」的成績）</p>`;
    }
    function drawExit() {
      document.querySelectorAll("#exits .tab").forEach(b => b.classList.toggle("on", +b.dataset.x === st.exit));
      $("#exitdesc").textContent = EXIT_DESC[st.exit];
    }
    function drawMine() {
      const my = store().saved || [];
      $("#mine").innerHTML = my.length ? my.map((p, k) => `<span class="mychip"><button class="tab" data-m="${k}">${esc(p.name)}</button><button class="x" data-mdel="${k}" title="刪除">✕</button></span>`).join("")
        : `<span class="mini dim">還沒有存過策略。調好條件後，在下方「儲存」。存好的策略會在戰情室首頁顯示今天符合的股票。</span>`;
    }
    function drawAll() { drawSigs(); drawConds(); drawExit(); drawMine(); recalc(); }

    // ── 計算 ──
    let ticket = 0, timer = null;
    const schedule = () => { clearTimeout(timer); timer = setTimeout(recalc, 250); };
    async function recalc() {
      const my = ++ticket;
      S.cur = st; const o = store(); o.cur = st; save(o);
      const ks = st.sigs.map(sigIdx).filter(k => k >= 0);
      drawToday(ks);
      if (!ks.length) { $("#res").innerHTML = `<div class="empty">先在左邊選至少一種進場訊號</div>`; $("#contrib").innerHTML = ""; $("#trades").innerHTML = ""; return; }
      $("#res").innerHTML = `<div class="loading"><span></span>下載訊號資料…</div>`;
      let files;
      try { files = await Promise.all(ks.map(k => load(`data/lab/s${k}.json`).then(f => prep(f, k)))); }
      catch (e) { if (my === ticket) $("#res").innerHTML = `<div class="empty">資料載入失敗：${esc(e.message)}<br><button class="tab" id="retry">重試</button></div>`;
        const r = $("#retry"); if (r) r.onclick = recalc; return; }
      if (my !== ticket || !$("#res")) return;
      const conds = st.conds.filter(active), x = st.exit;
      const all = [], hit = [];
      for (const D of files) for (let i = 0; i < D.n; i++) { all.push([D, i]); if (match(conds, D, i, I.vbits)) hit.push([D, i]); }
      hit.sort((a, b) => a[0].dt[a[1]] - b[0].dt[b[1]]);
      drawResult(stats(hit, x), stats(all, x), hit, x, conds.length);
      drawContrib(files, conds, x, stats(hit, x));
      drawTrades(hit, x);
    }
    function prep(f, k) {   // 補上「看別的表」才知道的欄位（大盤、廣度、上市櫃、產業）
      const D = f.cols;
      if (D._ok) return D;
      D.n = f.n; D.sig = k;
      D.mk = D.dt.map(d => I.mk[d]); D.br = D.dt.map(d => I.br[d]);
      D.mkt = D.st.map(s => I.stocks[s][3]); D.ind = D.st.map(s => I.stocks[s][2]);
      D._ok = true;
      return D;
    }

    const kpi = (lb, v, base, fmt, good) => {
      const dv = v === null || v === undefined || base === null || base === undefined ? null : v - base;
      const arrow = dv === null || Math.abs(dv) < 1e-9 ? "" : `<em class="${(dv > 0) === good ? "up" : "down"}">${dv > 0 ? "▲" : "▼"} ${fmt(Math.abs(dv), true)}</em>`;
      return `<div><small>${lb}</small><b>${v === null || v === undefined ? "-" : fmt(v)}</b>${arrow}</div>`;
    };
    const fp = (v, d) => (d ? "" : v > 0 ? "+" : "") + v.toFixed(2) + "%";
    function drawResult(s, b, hit, x, nc) {
      if (!s.closed) { $("#res").innerHTML = `<div class="empty">沒有符合條件、已經出場的交易（${s.n} 筆還持有中）。條件可能太嚴格了。</div>`; return; }
      const cls = hit.filter(([D, i]) => D["d" + x][i] >= 0);
      const mid = cls.length >> 1;
      const h1 = stats(cls.slice(0, mid), x), h2 = stats(cls.slice(mid), x);
      const dOf = ([D, i]) => I.dates[D.dt[i]];
      const warn = [];
      if (s.closed < 100) warn.push(`筆數只有 ${s.closed} 筆（少於 100），成績很可能是運氣`);
      if (mid >= 10 && (h1.avg > 0) !== (h2.avg > 0)) warn.push("前半段和後半段一賺一賠，不太穩定，可能只是碰上某段行情");
      if (nc >= 5) warn.push(`已經用了 ${nc} 個條件，條件越多越容易「湊」出好看的過去成績`);
      const half = (t, h, a, z) => `<div class="half"><div class="dim">${t}<br><span class="mono">${a} ～ ${z}</span></div>
        <div><b>${h.closed}</b> 筆｜勝率 <b>${h.win?.toFixed(1) ?? "-"}%</b>｜平均 <b class="${sign(h.avg)}">${h.avg === undefined ? "-" : fp(h.avg)}</b>｜獲利因子 <b>${h.pf?.toFixed(2) ?? "-"}</b></div></div>`;
      $("#res").innerHTML = `
        <div class="kpis">
          ${kpi("交易筆數", s.closed, null, v => v.toLocaleString())}
          ${kpi("勝率", s.win, b.win, (v, d) => v.toFixed(1) + (d ? " 點" : "%"), true)}
          ${kpi("平均每筆", s.avg, b.avg, fp, true)}
          ${kpi("獲利因子", s.pf, b.pf, v => v.toFixed(2), true)}
          ${kpi("賺的時候平均", s.aw, b.aw, fp, true)}
          ${kpi("賠的時候平均", s.al, b.al, fp, true)}
        </div>
        <p class="mini">▲▼ 是和「同樣訊號、不加任何條件」比較：▲＝數字比較大、▼＝比較小；<span class="up">紅色＝變好</span>、<span class="down">綠色＝變差</span>（台股習慣）。
          注意「賠的時候平均」是負數，▲ 代表賠得比較少，所以是紅色（變好）。<br>比較基準（${b.closed.toLocaleString()} 筆、平均 ${b.avg === undefined ? "-" : fp(b.avg)}、獲利因子 ${b.pf?.toFixed(2) ?? "-"}）。持有天數中位數 ${s.md} 天${s.n > s.closed ? `；另有 ${s.n - s.closed} 筆還持有中，沒算進成績` : ""}。獲利因子＝總賺÷總賠，大於 1 才是賺錢的方法。</p>
        ${warn.length ? `<div class="lab-warn">${warn.map(w => `⚠ ${esc(w)}`).join("<br>")}</div>` : ""}
        ${mid >= 2 ? `<div class="halves">${half("前半段", h1, dOf(cls[0]), dOf(cls[mid - 1]))}${half("後半段", h2, dOf(cls[mid]), dOf(cls[cls.length - 1]))}</div>` : ""}`;
    }
    function drawContrib(files, conds, x, cur) {
      if (!conds.length) { $("#contrib").innerHTML = `<p class="mini dim">還沒有條件。</p>`; return; }
      const rows = conds.map((c, j) => {
        const rest = conds.filter((_, q) => q !== j), hit = [];
        for (const D of files) for (let i = 0; i < D.n; i++) if (match(rest, D, i, I.vbits)) hit.push([D, i]);
        const s = stats(hit, x);
        return { c, s, d: cur.avg !== undefined && s.avg !== undefined ? cur.avg - s.avg : null };
      });
      const zero = !cur.closed;
      $("#contrib").innerHTML = (zero ? `<div class="lab-warn">⚠ 目前的條件下一筆交易都沒有，所以算不出每個條件的貢獻。
        看「拿掉後筆數」：拿掉哪個條件後筆數從 0 變很多，就是那個條件太嚴格（或數字設錯）。</div>` : "") + `<div class="tbl"><table><thead><tr><th>條件</th><th class="n">拿掉後筆數</th><th class="n">拿掉後平均</th><th class="n">這個條件讓平均每筆</th></tr></thead><tbody>
        ${rows.map(r => `<tr><td>${esc(CM[r.c.k].l)}<div class="mini dim">${esc(condText(r.c))}</div></td><td class="n">${r.s.closed.toLocaleString()}</td>
          <td class="n">${r.s.avg === undefined ? "-" : pc(+r.s.avg.toFixed(2))}</td>
          <td class="n">${r.d === null ? "-" : `<b class="${sign(r.d)}">${r.d > 0 ? "+" : ""}${r.d.toFixed(2)} 點</b>`}</td></tr>`).join("")}</tbody></table></div>`;
    }
    function condText(c) {
      return (c.not ? "排除：" : "") + condText0(c);
    }
    function condText0(c) {
      const d = CM[c.k];
      if (d.t === "bool") return c.v ? "是" : "否";
      if (d.t === "range") return [c.min !== "" && c.min !== undefined && c.min !== null ? `≥ ${c.min}` : "", c.max !== "" && c.max !== undefined && c.max !== null ? `≤ ${c.max}` : ""].filter(Boolean).join("、") + (d.u ? " " + d.u : "");
      return d.t === "bits" ? "排除：" + (c.set || []).map(vbLabel).join("、") : (c.set || []).join("、");
    }
    function drawTrades(hit, x) {
      let limit = 60;
      const list = [...hit].reverse();
      const draw = () => {
        $("#trades").innerHTML = `<p class="mini">最近的在上面。「進場價」是訊號當天收盤價（達文熙箱頂突破是隔天開盤買，實際價格以回測為準）。</p>
          <div class="tbl"><table><thead><tr><th>訊號日</th><th>股票</th><th>訊號</th><th class="n">停損距離</th><th class="n">報酬</th><th class="n">天數</th><th>出場</th></tr></thead><tbody>
          ${list.slice(0, limit).map(([D, i]) => {
            const s = I.stocks[D.st[i]], sg = I.sigs[D.sig], d = D["d" + x][i], open = d < 0;
            return `<tr><td class="mono">${I.dates[D.dt[i]]}</td><td><a href="#/s/${s[0]}"><span class="mono">${s[0]}</span> ${esc(s[1])}</a></td>
              <td>${esc(sigName(sg))}</td><td class="n">${D.sp[i] ?? "-"}%</td><td class="n">${pc(D["r" + x][i])}</td>
              <td class="n">${open ? -d - 1 : d}</td><td>${open ? `<span class="bd mid">持有中</span>` : x === 0 ? esc(I.reasons[D.rs[i]]) : esc(I.exits[x])}</td></tr>`;
          }).join("")}</tbody></table></div>
          ${list.length > limit ? `<button class="tab more">顯示更多（還有 ${list.length - limit} 筆）</button>` : ""}`;
        const m = $("#trades .more"); if (m) m.onclick = () => { limit += 100; draw(); };
      };
      draw();
    }

    // ── 今天符合 ──
    async function drawToday(ks) {
      let T;
      try { T = await load("data/lab_today.json"); }
      catch (e) { const el = $("#today"); if (el) el.innerHTML = `<div class="empty">今日資料載入失敗：${esc(e.message)}</div>`; return; }
      const el = $("#today");
      if (!el) return;                                  // 已經離開實驗室頁
      $("#tdate").textContent = T.date;
      const rows = todayMatch(T, st);
      el.innerHTML = rows.length ? todayTable(T, rows) : `<div class="empty">今天沒有符合這個策略的股票。<br>「不用每一球都揮棒，只等最甜的那一球。」</div>`;
    }

    // ── 事件 ──
    $("#sigs").addEventListener("click", e => {
      const b = e.target.closest("[data-k]"); if (!b) return;
      const k = b.dataset.k;
      st.sigs = st.sigs.includes(k) ? st.sigs.filter(x => x !== k) : [...st.sigs, k];
      drawSigs(); recalc();
    });
    $("#addc").addEventListener("change", e => {
      const k = e.target.value; e.target.value = ""; if (!k) return;
      const d = CM[k];
      st.conds.push(d.t === "bool" ? { k, v: 1 } : d.t === "range" ? { k, min: "", max: "" } : { k, set: [] });
      drawConds(); recalc();
    });
    $("#conds").addEventListener("click", e => {
      const del = e.target.closest("[data-del]");
      if (del) { st.conds.splice(+del.dataset.del, 1); drawConds(); recalc(); return; }
      const nt = e.target.closest("[data-not]");
      if (nt) { const c = st.conds[+nt.dataset.not]; c.not = !c.not; drawConds(); recalc(); return; }
      const o = e.target.closest("[data-o]"); if (!o) return;
      const c = st.conds[+o.dataset.j], v = o.dataset.o;
      c.set = (c.set || []).includes(v) ? c.set.filter(x => x !== v) : [...(c.set || []), v];
      o.classList.toggle("on"); recalc();
    });
    $("#conds").addEventListener("input", e => {
      const t = e.target; if (!t.dataset.f) return;
      const c = st.conds[+t.dataset.j];
      c[t.dataset.f] = t.dataset.f === "v" ? +t.value : t.value;
      const w = document.querySelector(`[data-w="${t.dataset.j}"]`); if (w) w.textContent = limWarn(c);
      schedule();
    });
    $("#conds").addEventListener("change", e => { if (e.target.tagName === "SELECT") { const t = e.target; st.conds[+t.dataset.j].v = +t.value; recalc(); } });
    $("#exits").addEventListener("click", e => { const b = e.target.closest("[data-x]"); if (!b) return; st.exit = +b.dataset.x; drawExit(); recalc(); });
    $("#presets").addEventListener("click", e => {
      const b = e.target.closest("[data-p]"); if (!b) return;
      st = clone(PRESETS[+b.dataset.p]); $("#sname").value = ""; drawAll();
    });
    $("#mine").addEventListener("click", e => {
      const o = store(), my = o.saved || [];
      const d = e.target.closest("[data-mdel]");
      if (d) { const p = my[+d.dataset.mdel]; if (p && confirm(`刪除策略「${p.name}」？`)) { my.splice(+d.dataset.mdel, 1); o.saved = my; save(o); drawMine(); } return; }
      const m = e.target.closest("[data-m]"); if (!m) return;
      st = clone(my[+m.dataset.m]); $("#sname").value = st.name || ""; drawAll();
    });
    $("#sbtn").addEventListener("click", () => {
      const name = $("#sname").value.trim();
      if (!name) { $("#sname").focus(); $("#sname").placeholder = "請先輸入名字"; return; }
      if (!st.sigs.length) { alert("先選至少一種進場訊號"); return; }
      const o = store(), my = o.saved || [];
      const p = { name, sigs: st.sigs, conds: st.conds.filter(active), exit: st.exit, saved: new Date().toISOString().slice(0, 10) };
      const k = my.findIndex(x => x.name === name);
      if (k >= 0) { if (!confirm(`已經有叫「${name}」的策略，要覆蓋嗎？`)) return; my[k] = p; } else my.push(p);
      o.saved = my; save(o); drawMine();
      $("#sbtn").textContent = "✓ 已儲存"; setTimeout(() => { const b = $("#sbtn"); if (b) b.textContent = "💾 儲存"; }, 1500);
    });
    drawAll();
  }

  // ── 今日符合（實驗室與首頁共用） ──
  function todayMatch(T, strat) {
    if (!T.rows.length) return [];
    if (!T._D) {   // 轉成和事件庫一樣的「欄」格式
      const D = {}; const keys = Object.keys(T.rows[0]);
      keys.forEach(k => { D[k] = T.rows.map(r => r[k]); });
      D.mkt = T.rows.map(r => T.stocks[r.st][3]); D.ind = T.rows.map(r => T.stocks[r.st][2]);
      T._D = D;
    }
    const D = T._D, vbits = T.vbits;
    const want = new Set(strat.sigs), conds = (strat.conds || []).filter(active), out = [];
    for (let i = 0; i < T.rows.length; i++) {
      if (!want.has(sigKey(T.sigs[D.sg[i]]))) continue;
      if (match(conds, D, i, vbits)) out.push(i);
    }
    return out;
  }
  function todayTable(T, rows) {
    const D = T._D;
    return `<div class="tbl"><table><thead><tr><th>股票</th><th>訊號</th><th class="n">收盤</th><th class="n">停損</th><th class="n">停損距離</th><th>說明</th></tr></thead><tbody>
      ${rows.map(i => {
        const s = T.stocks[D.st[i]], sg = T.sigs[D.sg[i]];
        const note = sg[0] === "da" ? `明天要站回箱頂 ${D.en[i]} 才買（隔天開低、整天站不回就不買）`
          : D.k[i] === 1 ? "昨天突破，今天是第 2 天" : "今天收盤出現訊號";
        return `<tr><td><a href="#/s/${s[0]}"><span class="mono">${s[0]}</span> ${esc(s[1])}</a> <span class="dim">${esc(s[2])}</span></td>
          <td>${esc(sigName(sg))}</td><td class="n">${num(D.px[i])}</td><td class="n">${num(D.stop[i])}</td>
          <td class="n">${D.sp[i] ?? "-"}%</td><td class="mini">${esc(note)}</td></tr>`;
      }).join("")}</tbody></table></div>
      <p class="mini">停損距離是用今天收盤估算。實驗室的成績是過去的統計，不代表這幾檔一定會漲；要不要買、買多少請自己決定。</p>`;
  }

  // 首頁：存好的策略今天有符合的股票 → 顯示一張卡
  async function onHome() {
    const my = store().saved || [];
    if (!my.length) return;
    let T;
    try { T = await load("data/lab_today.json"); } catch (e) { return; }
    const host = document.querySelector("#labhome");
    if (!host) return;
    const parts = my.map(p => ({ p, rows: todayMatch(T, p) }));
    host.innerHTML = `<section class="panel" style="margin-bottom:18px">
      <div class="ph"><h2>🧪 我的策略今天符合</h2><span class="en">MY STRATEGIES</span><span class="r mono">${esc(T.date)}</span></div>
      ${parts.map(({ p, rows }) => `<div class="mystrat"><div class="ms-h"><b>${esc(p.name)}</b> <span class="dim">${rows.length ? rows.length + " 檔" : "今天沒有"}</span></div>
        ${rows.length ? `<div class="ms-list">${rows.slice(0, 12).map(i => { const s = T.stocks[T._D.st[i]];
          return `<a href="#/s/${s[0]}"><span class="mono">${s[0]}</span> ${esc(s[1])}</a>`; }).join("")}${rows.length > 12 ? `<span class="dim">…等 ${rows.length} 檔</span>` : ""}</div>` : ""}</div>`).join("")}
      <p class="mini"><a href="#/lab">到策略實驗室看細節、調整條件 →</a></p></section>`;
  }

  window.ML.onHome = onHome;
  window.ML.route(/^#\/lab/, pageLab, "lab");
})();
