/* 大師會客室：K 線圖（自製 canvas 繪圖）
 * 主圖：K 棒、均線、布林通道、箱子、頭底轉折、突破標記、進場/停損/目標線
 * 副圖：成交量；指標（KD / MACD / RSI 切換）
 * 操作：滑鼠滾輪縮放、拖曳平移、十字游標；手機單指平移、雙指縮放 */
(function () {
  "use strict";

  // ── 指標計算（與 Python 引擎相同定義） ──
  const IND = {
    sma(a, n) { const o = new Array(a.length).fill(null); let s = 0;
      for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) o[i] = s / n; } return o; },
    ema(a, n) { const o = []; const k = 2 / (n + 1); let e = null;
      for (let i = 0; i < a.length; i++) { e = e === null ? a[i] : a[i] * k + e * (1 - k); o.push(e); } return o; },
    kd(H, L, C, n = 9) { const K = new Array(C.length).fill(null), D = K.slice(); let k = 50, d = 50;
      for (let i = n - 1; i < C.length; i++) { let hi = -Infinity, lo = Infinity;
        for (let j = i - n + 1; j <= i; j++) { hi = Math.max(hi, H[j]); lo = Math.min(lo, L[j]); }
        const rsv = hi === lo ? 50 : (C[i] - lo) / (hi - lo) * 100; k = k * 2 / 3 + rsv / 3; d = d * 2 / 3 + k / 3; K[i] = k; D[i] = d; }
      return [K, D]; },
    macd(C) { const f = IND.ema(C, 12), s = IND.ema(C, 26); const dif = f.map((x, i) => x - s[i]); const dea = IND.ema(dif, 9);
      const osc = dif.map((x, i) => x - dea[i]); for (let i = 0; i < Math.min(26, C.length); i++) { dif[i] = dea[i] = osc[i] = null; } return [dif, dea, osc]; },
    rsi(C, n) { const o = new Array(C.length).fill(null); let g = 0, l = 0;
      for (let i = 1; i < C.length; i++) { const ch = C[i] - C[i - 1], up = Math.max(ch, 0), dn = Math.max(-ch, 0);
        if (i <= n) { g += up / n; l += dn / n; } else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; }
        if (i >= n) o[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } return o; },
    boll(C, n = 20) { const m = IND.sma(C, n), u = m.slice(), d = m.slice();
      for (let i = n - 1; i < C.length; i++) { let s = 0; for (let j = i - n + 1; j <= i; j++) s += (C[j] - m[i]) ** 2;
        const sd = Math.sqrt(s / n); u[i] = m[i] + 2 * sd; d[i] = m[i] - 2 * sd; } return [u, m, d]; },
  };

  const COL = {
    up: "#ff3d6e", down: "#19e6a0", grid: "rgba(120,160,255,0.07)", axis: "#7f8db8", text: "#cfe0ff",
    ma5: "#ffd166", ma10: "#4cc9f0", ma20: "#f72585", ma60: "#b388ff",
    box: "0,229,255", boxNow: "255,214,10", entry: "#00e5ff", stop: "#ff4d6d", target: "#9dff6a",
  };

  class KChart {
    constructor(el, opts = {}) {
      this.el = el; this.opts = opts;
      this.show = { ma: true, boll: false, box: true, piv: true, plan: true, trades: false, sub: "KD" };
      this.trades = [];
      this.canvas = document.createElement("canvas"); this.canvas.className = "kc-canvas";
      this.tip = document.createElement("div"); this.tip.className = "kc-tip";
      el.innerHTML = ""; el.appendChild(this.canvas); el.appendChild(this.tip);
      this.ctx = this.canvas.getContext("2d");
      this.hover = null;
      this._bind();
      this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(el);
    }

    setData(doc, plan) {
      const B = doc.bars;
      this.d = B.map(b => b[0]); this.o = B.map(b => b[1]); this.h = B.map(b => b[2]); this.l = B.map(b => b[3]);
      this.c = B.map(b => b[4]); this.v = B.map(b => b[5]);
      const n = B.length;
      this.n = n;
      this.ma = { ma5: IND.sma(this.c, 5), ma10: IND.sma(this.c, 10), ma20: IND.sma(this.c, 20), ma60: IND.sma(this.c, 60) };
      this.vma5 = IND.sma(this.v, 5);
      [this.K, this.D] = IND.kd(this.h, this.l, this.c);
      [this.dif, this.dea, this.osc] = IND.macd(this.c);
      this.r6 = IND.rsi(this.c, 6); this.r12 = IND.rsi(this.c, 12);
      [this.bu, this.bm, this.bd] = IND.boll(this.c);
      const idx = {}; this.d.forEach((x, i) => idx[x] = i); this.idx = idx;
      this.boxes = (doc.boxes || []).map(b => ({ ...b, si: idx[b.s] ?? 0, ei: idx[b.e] ?? n - 1 }));
      this.pivots = (doc.pivots || []).filter(p => idx[p[0]] !== undefined).map(p => ({ i: idx[p[0]], t: p[1], p: p[2] }));
      this.bos = (doc.breakouts || []).filter(x => idx[x.d] !== undefined).map(x => ({ ...x, i: idx[x.d] }));
      this.plan = plan || null;
      this.count = Math.min(n, this.el.clientWidth < 600 ? 70 : 130);
      this.end = n; // 顯示到第 end-1 根
      this.resize();
    }

    setPlan(plan) { this.plan = plan; this.draw(); }
    setTrades(tr) { this.trades = tr || []; this.draw(); }
    toggle(key, val) { this.show[key] = val; this.draw(); }

    resize() {
      const r = this.el.getBoundingClientRect(); const dpr = window.devicePixelRatio || 1;
      this.W = Math.max(240, r.width); this.H = Math.max(360, r.height);
      this.canvas.width = this.W * dpr; this.canvas.height = this.H * dpr;
      this.canvas.style.width = this.W + "px"; this.canvas.style.height = this.H + "px";
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.draw();
    }

    // ── 版面 ──
    layout() {
      const padR = 72, gap = 8;
      // 均線數值一行放不下（手機窄螢幕）就換成兩行，上方多留一行空間
      const g = this.ctx; g.font = "11px 'JetBrains Mono', monospace";
      const big = fmt(Math.max(...(this.h && this.h.length ? this.h : [0])), 2);
      const need = g.measureText(`MA5 MA10 MA20 MA60 ${big} ${big} ${big} ${big}`).width + 8 + 36;
      this.legendRows = need > this.W - padR - 8 ? 2 : 1;
      const padT = this.legendRows === 2 ? 58 : 44;
      const usable = this.H - padT - 22;
      const mainH = Math.round(usable * 0.62), volH = Math.round(usable * 0.14), subH = usable - mainH - volH - gap * 2;
      return {
        padR, x0: 6, x1: this.W - padR,
        main: { y0: padT, y1: padT + mainH },
        vol: { y0: padT + mainH + gap, y1: padT + mainH + gap + volH },
        sub: { y0: padT + mainH + volH + gap * 2, y1: padT + mainH + volH + gap * 2 + subH },
      };
    }

    range() { const s = Math.max(0, this.end - this.count); return [s, this.end]; }

    draw() {
      if (!this.n) return;
      const g = this.ctx, L = this.layout(); this.L = L;
      g.clearRect(0, 0, this.W, this.H);
      const [s, e] = this.range(); this.s = s; this.e = e;
      const cw = (L.x1 - L.x0) / this.count; this.cw = cw;
      const X = i => L.x0 + (i - s + 0.5) * cw; this.X = X;

      // 主圖價格範圍
      let lo = Infinity, hi = -Infinity;
      for (let i = s; i < e; i++) { lo = Math.min(lo, this.l[i]); hi = Math.max(hi, this.h[i]); }
      if (this.show.box) for (const b of this.boxes) if (b.ei >= s && b.si < e) { lo = Math.min(lo, b.bot); hi = Math.max(hi, b.top); }
      if (this.show.plan && this.plan) { for (const k of ["stop", "entry"]) if (this.plan[k]) { lo = Math.min(lo, this.plan[k]); hi = Math.max(hi, this.plan[k]); } }
      const pad = (hi - lo) * 0.06 || 1; lo -= pad; hi += pad;
      const Y = p => L.main.y0 + (hi - p) / (hi - lo) * (L.main.y1 - L.main.y0); this.Y = Y; this.lo = lo; this.hi = hi;

      this._grid(L.main, lo, hi, Y, v => v.toFixed(v < 50 ? 2 : 1));
      this._panelFrame(L.vol); this._panelFrame(L.sub);

      // 箱子
      if (this.show.box) {
        for (const b of this.boxes) {
          if (b.ei < s || b.si >= e) continue;
          const live = b.status === "進行中" || b.status === "今日突破";
          const rgb = live ? COL.boxNow : COL.box;
          const xa = X(Math.max(b.si, s)) - cw / 2, xb = X(Math.min(b.ei, e - 1)) + cw / 2, ya = Y(b.top), yb = Y(b.bot);
          const grad = g.createLinearGradient(0, ya, 0, yb);
          grad.addColorStop(0, `rgba(${rgb},0.16)`); grad.addColorStop(1, `rgba(${rgb},0.03)`);
          g.fillStyle = grad; g.fillRect(xa, ya, xb - xa, yb - ya);
          g.save(); g.shadowColor = `rgba(${rgb},0.9)`; g.shadowBlur = 10; g.strokeStyle = `rgba(${rgb},0.85)`; g.lineWidth = 1.2;
          g.strokeRect(xa, ya, xb - xa, yb - ya); g.restore();
          g.font = "10px 'JetBrains Mono', monospace"; g.fillStyle = `rgba(${rgb},0.95)`;
          if (xb - xa > 46) { g.fillText(b.top, xa + 3, ya - 3); g.fillText(b.bot, xa + 3, yb + 11); }
        }
      }
      // 布林
      if (this.show.boll) { this._line(this.bu, "rgba(170,140,255,0.45)", Y, [4, 3]); this._line(this.bm, "rgba(170,140,255,0.35)", Y, [2, 3]); this._line(this.bd, "rgba(170,140,255,0.45)", Y, [4, 3]); }
      // K 棒
      for (let i = s; i < e; i++) {
        const up = this.c[i] >= this.o[i], col = up ? COL.up : COL.down, x = X(i);
        g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 1;
        g.beginPath(); g.moveTo(x, Y(this.h[i])); g.lineTo(x, Y(this.l[i])); g.stroke();
        const bw = Math.max(1, cw * 0.68), y1 = Y(Math.max(this.o[i], this.c[i])), y2 = Y(Math.min(this.o[i], this.c[i]));
        g.fillRect(x - bw / 2, y1, bw, Math.max(1, y2 - y1));
      }
      // 均線
      if (this.show.ma) for (const k of ["ma60", "ma20", "ma10", "ma5"]) this._line(this.ma[k], COL[k], Y, null, 1.3, true);
      // 頭底
      if (this.show.piv) {
        g.font = "bold 10px sans-serif"; g.textAlign = "center";
        let prev = null;
        g.setLineDash([2, 3]); g.strokeStyle = "rgba(200,220,255,0.35)"; g.beginPath();
        for (const p of this.pivots) { if (p.i < s || p.i >= e) continue; const x = X(p.i), y = Y(p.p); if (prev) g.lineTo(x, y); else g.moveTo(x, y); prev = p; }
        g.stroke(); g.setLineDash([]);
        for (const p of this.pivots) {
          if (p.i < s || p.i >= e) continue; const x = X(p.i), y = Y(p.p);
          g.fillStyle = p.t === "H" ? "#ffb3c6" : "#a8ffdf";
          if (cw >= 7) g.fillText(p.t === "H" ? "頭" : "底", x, p.t === "H" ? y - 5 : y + 13);
          else { g.beginPath(); g.arc(x, p.t === "H" ? y - 4 : y + 4, 2, 0, 7); g.fill(); }
        }
        g.textAlign = "left";
      }
      // 突破標記
      if (this.show.box) for (const b of this.bos) {
        if (b.i < s || b.i >= e) continue; const x = X(b.i), y = Y(this.l[b.i]) + 14;
        const ok = b.result.startsWith("突破成立") || b.result.startsWith("待");
        g.fillStyle = ok ? "#ffd60a" : "rgba(255,214,10,0.4)";
        g.beginPath(); g.moveTo(x, y - 8); g.lineTo(x - 5, y); g.lineTo(x + 5, y); g.closePath(); g.fill();
      }
      // 回測買賣點
      if (this.show.trades) {
        g.font = "bold 10px sans-serif"; g.textAlign = "center";
        for (const t of this.trades) {
          const bi = this.idx[t.d], si = t.exit_d ? this.idx[t.exit_d] : undefined;
          const col = t.ret > 0 ? "#ff3d6e" : "#19e6a0";
          if (bi !== undefined && bi >= s && bi < e) {
            const x = X(bi), y = Y(this.l[bi]) + 16;
            g.fillStyle = t.s === "da" ? "#00e5ff" : "#ffd166"; g.beginPath(); g.arc(x, y, 7, 0, 7); g.fill();
            g.fillStyle = "#050814"; g.fillText("買", x, y + 4);
          }
          if (si !== undefined && si >= s && si < e) {
            const x = X(si), y = Y(this.h[si]) - 16;
            g.fillStyle = col; g.beginPath(); g.arc(x, y, 7, 0, 7); g.fill();
            g.fillStyle = "#050814"; g.fillText("賣", x, y + 4);
          }
          if (bi !== undefined && si !== undefined && Math.max(bi, s) < Math.min(si, e - 1)) {
            g.save(); g.strokeStyle = col; g.globalAlpha = 0.5; g.setLineDash([2, 3]); g.beginPath();
            g.moveTo(X(Math.max(bi, s)), Y(t.entry)); g.lineTo(X(Math.min(si, e - 1)), Y(t.exit)); g.stroke(); g.restore();
          }
        }
        g.textAlign = "left";
      }
      // 進場 / 停損 / 目標
      if (this.show.plan && this.plan) {
        const P = this.plan;
        this._hlines([[P.target, COL.target, "壓力"], [P.entry, COL.entry, "進場"], [P.stop, COL.stop, "停損"]], Y, L);
      }

      // 成交量
      let vmax = 0; for (let i = s; i < e; i++) vmax = Math.max(vmax, this.v[i]);
      const VY = v => L.vol.y1 - v / (vmax || 1) * (L.vol.y1 - L.vol.y0 - 4);
      for (let i = s; i < e; i++) {
        const up = this.c[i] >= (i ? this.c[i - 1] : this.o[i]);
        g.fillStyle = up ? "rgba(255,61,110,0.55)" : "rgba(25,230,160,0.5)";
        const bw = Math.max(1, cw * 0.68); g.fillRect(X(i) - bw / 2, VY(this.v[i]), bw, L.vol.y1 - VY(this.v[i]));
      }
      this._line(this.vma5, "rgba(255,209,102,0.8)", VY, null, 1);
      this._label(L.vol, `成交量（張）  5日均量 ${fmt(this.vma5[e - 1], 0)}`);

      // 副圖
      const sub = this.show.sub;
      if (sub === "KD") {
        const SY = v => L.sub.y1 - v / 100 * (L.sub.y1 - L.sub.y0);
        for (const lv of [20, 80]) { g.strokeStyle = "rgba(160,180,255,0.18)"; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(L.x0, SY(lv)); g.lineTo(L.x1, SY(lv)); g.stroke(); g.setLineDash([]); }
        this._line(this.K, "#ffd166", SY, null, 1.3, true); this._line(this.D, "#4cc9f0", SY, null, 1.3, true);
        this._label(L.sub, `KD(9)  K ${fmt(this.K[e - 1], 1)}  D ${fmt(this.D[e - 1], 1)}`);
      } else if (sub === "MACD") {
        let m = 0; for (let i = s; i < e; i++) for (const a of [this.dif, this.dea, this.osc]) if (a[i] !== null) m = Math.max(m, Math.abs(a[i]));
        const mid = (L.sub.y0 + L.sub.y1) / 2, SY = v => mid - v / (m || 1) * (L.sub.y1 - L.sub.y0) / 2 * 0.92;
        for (let i = s; i < e; i++) { const o = this.osc[i]; if (o === null) continue; g.fillStyle = o >= 0 ? "rgba(255,61,110,0.7)" : "rgba(25,230,160,0.7)"; const bw = Math.max(1, cw * 0.5); g.fillRect(X(i) - bw / 2, Math.min(mid, SY(o)), bw, Math.abs(SY(o) - mid)); }
        this._line(this.dif, "#ffd166", SY, null, 1.2, true); this._line(this.dea, "#4cc9f0", SY, null, 1.2, true);
        this._label(L.sub, `MACD  DIF ${fmt(this.dif[e - 1], 2)}  MACD ${fmt(this.dea[e - 1], 2)}  OSC ${fmt(this.osc[e - 1], 2)}`);
      } else {
        const SY = v => L.sub.y1 - v / 100 * (L.sub.y1 - L.sub.y0);
        for (const lv of [20, 80]) { g.strokeStyle = "rgba(160,180,255,0.18)"; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(L.x0, SY(lv)); g.lineTo(L.x1, SY(lv)); g.stroke(); g.setLineDash([]); }
        this._line(this.r6, "#ffd166", SY, null, 1.2, true); this._line(this.r12, "#f72585", SY, null, 1.2, true);
        this._label(L.sub, `RSI  6日 ${fmt(this.r6[e - 1], 1)}  12日 ${fmt(this.r12[e - 1], 1)}`);
      }

      // 日期軸
      g.fillStyle = COL.axis; g.font = "10px 'JetBrains Mono', monospace";
      const step = Math.ceil(70 / cw);
      for (let i = s; i < e; i += step) g.fillText(this.d[i].slice(2), X(i) - 18, this.H - 6);

      // 十字游標
      if (this.hover !== null && this.hover >= s && this.hover < e) this._cross(this.hover);
      else this._legend(e - 1);
    }

    _panelFrame(p) { const g = this.ctx, L = this.L; g.strokeStyle = COL.grid; g.strokeRect(L.x0, p.y0, L.x1 - L.x0, p.y1 - p.y0); }
    _label(p, t) { const g = this.ctx; g.fillStyle = COL.axis; g.font = "10px 'JetBrains Mono', monospace"; g.fillText(t, this.L.x0 + 4, p.y0 + 11); }
    _grid(p, lo, hi, Y, f) {
      const g = this.ctx, L = this.L; g.strokeStyle = COL.grid; g.lineWidth = 1; g.fillStyle = COL.axis; g.font = "10px 'JetBrains Mono', monospace";
      for (let k = 0; k <= 5; k++) { const v = lo + (hi - lo) * k / 5, y = Y(v); g.beginPath(); g.moveTo(L.x0, y); g.lineTo(L.x1, y); g.stroke(); g.fillText(f(v), L.x1 + 6, y + 3); }
    }
    _line(arr, col, Y, dash, w = 1.2, glow = false) {
      const g = this.ctx; g.save(); g.strokeStyle = col; g.lineWidth = w; if (dash) g.setLineDash(dash);
      if (glow) { g.shadowColor = col; g.shadowBlur = 4; }
      g.beginPath(); let on = false;
      for (let i = this.s; i < this.e; i++) { const v = arr[i]; if (v === null || v === undefined) { on = false; continue; } const x = this.X(i), y = Y(v); if (on) g.lineTo(x, y); else { g.moveTo(x, y); on = true; } }
      g.stroke(); g.restore();
    }
    // 進場／停損／壓力：虛線畫在準確價位，文字併進右側價格標籤（不擋 K 棒）；標籤太近時自動上下錯開
    _hlines(items, Y, L) {
      const g = this.ctx, H = 14;
      const list = items.filter(([p]) => p != null).map(([p, col, name]) => ({ p, col, name, y: Y(p) }))
        .filter(t => t.y >= L.main.y0 && t.y <= L.main.y1).sort((a, b) => a.y - b.y);
      for (const t of list) {
        g.save(); g.strokeStyle = t.col; g.setLineDash([6, 4]); g.lineWidth = 1.2; g.shadowColor = t.col; g.shadowBlur = 6;
        g.beginPath(); g.moveTo(L.x0, t.y); g.lineTo(L.x1, t.y); g.stroke(); g.restore();
      }
      // 由上往下排，重疊就往下推；最後超出底部再整串往上推
      for (let k = 0; k < list.length; k++) list[k].ty = Math.max(list[k].y, k ? list[k - 1].ty + H + 1 : -1e9);
      const over = list.length ? list[list.length - 1].ty + H / 2 - L.main.y1 : 0;
      if (over > 0) list.forEach(t => t.ty -= over);
      g.textBaseline = "middle";
      for (const t of list) {
        g.font = "bold 10px sans-serif"; const wn = g.measureText(t.name).width;
        g.font = "bold 10px 'JetBrains Mono', monospace"; const wp = g.measureText(String(t.p)).width;
        const w = Math.max(L.padR - 4, wn + wp + 10), x = L.x1 + L.padR - 2 - w;
        g.fillStyle = t.col; g.fillRect(x, t.ty - H / 2, w, H);
        if (Math.abs(t.ty - t.y) > 1) { g.fillRect(L.x1 - 6, t.y - 1, 6, 2); }   // 錯開時用小橫條指回真正的價位
        g.fillStyle = "#050814";
        g.font = "bold 10px sans-serif"; g.fillText(t.name, x + 4, t.ty + 1);
        g.font = "bold 10px 'JetBrains Mono', monospace"; g.fillText(String(t.p), x + 6 + wn, t.ty + 1);
      }
      g.textBaseline = "alphabetic";
    }
    _legend(i) {
      const g = this.ctx; g.font = "11px 'JetBrains Mono', monospace";
      const items = [["MA5", this.ma.ma5[i], COL.ma5], ["MA10", this.ma.ma10[i], COL.ma10], ["MA20", this.ma.ma20[i], COL.ma20], ["MA60", this.ma.ma60[i], COL.ma60]];
      const two = this.legendRows === 2;   // 兩行時：MA5、MA10 一行，MA20、MA60 一行
      items.forEach(([k, v, c], n) => {
        if (n === 0 || (two && n === 2)) { this._lx = 8; this._ly = two ? (n ? 50 : 34) : 36; }
        g.fillStyle = c; const t = `${k} ${fmt(v, 2)}`; g.fillText(t, this._lx, this._ly); this._lx += g.measureText(t).width + 12;
      });
    }
    _cross(i) {
      const g = this.ctx, L = this.L, x = this.X(i);
      g.save(); g.strokeStyle = "rgba(0,229,255,0.45)"; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x, L.main.y0); g.lineTo(x, L.sub.y1); g.stroke();
      if (this.hy && this.hy > L.main.y0 && this.hy < L.main.y1) {
        g.beginPath(); g.moveTo(L.x0, this.hy); g.lineTo(L.x1, this.hy); g.stroke();
        const p = this.hi - (this.hy - L.main.y0) / (L.main.y1 - L.main.y0) * (this.hi - this.lo);
        g.setLineDash([]); g.fillStyle = "#00e5ff"; g.fillRect(L.x1 + 2, this.hy - 7, L.padR - 4, 14); g.fillStyle = "#050814"; g.font = "bold 10px 'JetBrains Mono', monospace"; g.fillText(p.toFixed(2), L.x1 + 5, this.hy + 4);
      }
      g.restore();
      this._legend(i);
      const chg = i ? (this.c[i] / this.c[i - 1] - 1) * 100 : 0;
      this.tip.innerHTML = `<b>${this.d[i]}</b><span>開 ${this.o[i]}</span><span>高 ${this.h[i]}</span><span>低 ${this.l[i]}</span>` +
        `<span>收 <em class="${chg >= 0 ? "up" : "down"}">${this.c[i]} (${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%)</em></span><span>量 ${this.v[i].toLocaleString()} 張</span>`;
      this.tip.style.display = "flex";
    }

    // ── 互動 ──
    _bind() {
      const cv = this.canvas;
      const idxAt = (px) => { const L = this.L; if (!L) return null; const i = this.s + Math.floor((px - L.x0) / this.cw); return Math.min(this.e - 1, Math.max(this.s, i)); };
      cv.addEventListener("mousemove", ev => {
        const r = cv.getBoundingClientRect(), px = ev.clientX - r.left;
        if (this.drag) { const di = Math.round((this.drag.x - px) / this.cw); this.end = clamp(this.drag.end + di, this.count, this.n); this.draw(); return; }
        this.hover = idxAt(px); this.hy = ev.clientY - r.top; this.draw();
      });
      cv.addEventListener("mouseleave", () => { this.hover = null; this.drag = null; this.tip.style.display = "none"; this.draw(); });
      cv.addEventListener("mousedown", ev => { const r = cv.getBoundingClientRect(); this.drag = { x: ev.clientX - r.left, end: this.end }; });
      window.addEventListener("mouseup", () => { this.drag = null; });
      cv.addEventListener("wheel", ev => {
        ev.preventDefault(); const f = ev.deltaY > 0 ? 1.12 : 1 / 1.12;
        this.count = clamp(Math.round(this.count * f), 20, this.n); this.end = clamp(this.end, this.count, this.n); this.draw();
      }, { passive: false });
      // 觸控
      let t0 = null;
      cv.addEventListener("touchstart", ev => {
        if (ev.touches.length === 1) { const r = cv.getBoundingClientRect(); t0 = { x: ev.touches[0].clientX - r.left, end: this.end, mode: "pan" }; this.hover = idxAt(t0.x); this.hy = ev.touches[0].clientY - r.top; this.draw(); }
        else if (ev.touches.length === 2) { t0 = { dist: Math.abs(ev.touches[0].clientX - ev.touches[1].clientX), count: this.count, mode: "zoom" }; }
      }, { passive: true });
      cv.addEventListener("touchmove", ev => {
        if (!t0) return; ev.preventDefault();
        if (t0.mode === "pan" && ev.touches.length === 1) { const r = cv.getBoundingClientRect(), px = ev.touches[0].clientX - r.left; const di = Math.round((t0.x - px) / this.cw); this.end = clamp(t0.end + di, this.count, this.n); this.hover = idxAt(px); this.draw(); }
        else if (t0.mode === "zoom" && ev.touches.length === 2) { const dd = Math.abs(ev.touches[0].clientX - ev.touches[1].clientX) || 1; this.count = clamp(Math.round(t0.count * t0.dist / dd), 20, this.n); this.end = clamp(this.end, this.count, this.n); this.draw(); }
      }, { passive: false });
      cv.addEventListener("touchend", () => { t0 = null; });
    }
  }

  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function fmt(v, d) { return v === null || v === undefined || isNaN(v) ? "-" : Number(v).toFixed(d); }

  window.KChart = KChart;
})();
