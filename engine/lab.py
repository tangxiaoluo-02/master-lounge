# -*- coding: utf-8 -*-
"""策略實驗室：把每一筆回測訊號在「訊號當天收盤」的各種條件記下來（事件庫），
網頁上就能自由組合條件、即時重算成績。也包含布林通道的特徵與「布林壓縮突破」試驗訊號。

布林相關規則的出處（小龍轉成程式的近似版）：
- OP凱文〈布林通道篇〉：壓縮（頻寬創 3 個月新低）→ 帶量長紅收盤突破上軌、開口張開 → 進場；沿上軌走續抱；
  跌破中軌出場；開口收斂（上軌不再上、下軌往上勾）先出一半、另一半守中軌
- FinLab〈布林通道台股 11 年回測〉：擠壓＝頻寬低於自己近 120 日中位數；%b；70 日動能；低波動（ATR20÷收盤）；
  布林廣度＝股票池裡收盤站上中軌的比例（取 10 日 EMA）當大盤風控
"""

import bisect
import re
from collections import defaultdict

import backtest as BT
import patterns as P
from indicators import rising
from masters import stage_of
from structure import trend_at

SQ_LOOK = 120                 # 擠壓：頻寬低於自己近 120 日中位數（FinLab）
BB_SIG = "布林壓縮突破"
TRENDS = ["多頭", "盤整", "空頭"]
LIGHTS = ["green", "yellow", "orange", "red"]
EXITS = ["原規則", "跌破中軌出場", "收口出一半＋守中軌", "固定抱 20 天"]
AGG_DAYS = 560                # 橫截面統計只算最近這麼多天（回測期間）


def _r(x, d=1):
    return None if x is None else round(x, d)


# ───────────────────────────── 布林特徵 ─────────────────────────────

def bb_feats(bars, ind):
    """每一天的：頻寬 bw（%）、是否擠壓 sq、頻寬在自己近 120 日的百分位 bwp（0＝最窄）、
    連續擠壓天數 run、近 60 日擠壓天數 sq60、頻寬創 60 日新低 low60、NATR（ATR20÷收盤 %）"""
    up, mid, dn = ind["bb_up"], ind["bb_mid"], ind["bb_dn"]
    n = len(bars)
    bw = [None if not mid[k] else (up[k] - dn[k]) / mid[k] * 100 for k in range(n)]
    sq, bwp, run, low60 = [False] * n, [None] * n, [0] * n, [False] * n
    for k in range(n):
        if bw[k] is not None:
            win = sorted(x for x in bw[max(0, k - SQ_LOOK + 1):k + 1] if x is not None)
            if len(win) >= 60:
                sq[k] = bw[k] < win[len(win) // 2]
                bwp[k] = bisect.bisect_left(win, bw[k]) / (len(win) - 1) * 100
            w60 = [x for x in bw[max(0, k - 59):k + 1] if x is not None]
            low60[k] = len(w60) >= 60 and bw[k] <= min(w60)
        run[k] = (run[k - 1] + 1 if k else 1) if sq[k] else 0
    pre = [0]
    for k in range(n):
        pre.append(pre[-1] + sq[k])
    sq60 = [pre[k + 1] - pre[max(0, k - 59)] for k in range(n)]
    tr = [bars[0]["h"] - bars[0]["l"]] + [max(bars[k]["h"], bars[k - 1]["c"]) - min(bars[k]["l"], bars[k - 1]["c"]) for k in range(1, n)]
    natr, s = [None] * n, 0.0
    for k in range(n):
        s += tr[k] - (tr[k - 20] if k >= 20 else 0)
        if k >= 19:
            natr[k] = s / 20 / bars[k]["c"] * 100
    return {"bw": bw, "sq": sq, "bwp": bwp, "run": run, "sq60": sq60, "low60": low60, "natr": natr}


def backtest_bb(bars, ind, pts5, light_of, F, last=False):
    """🧪 布林壓縮突破（OP凱文）：前一天還在擠壓中，今天紅K收盤第一次站上上軌 → 收盤買進。
    停損同朱家泓（紅K低點，太近改守轉折低點，最多 10%）；出場：收盤跌破中軌（20MA）。
    「帶量」＝量 ≥ 前 5 日均量 1.5 倍（回測頁的「帶量突破」）；擠壓多久、量多大等都在實驗室自己調。"""
    trades, n, busy = [], len(bars), -1
    up, mid = ind["bb_up"], ind["bb_mid"]
    for i in range(BT.WARMUP, n if last else n - 1):
        if i <= busy or up[i] is None or up[i - 1] is None:
            continue
        b, pb = bars[i], bars[i - 1]
        if not (b["c"] > up[i] and pb["c"] <= up[i - 1] and b["c"] > b["o"] and F["sq"][i - 1] and BT.liquid(b)):
            continue
        stop = BT._zhu_stop(bars, pts5, i)
        tr = {"s": "bb", "si": i, "i": i, "d": b["d"], "entry": b["c"], "stop": stop, "stop0": stop, "sig": BB_SIG,
              "ok": BT._vol_vs(bars, i, i - 5, i) >= 1.5, "light": light_of(b["d"]), "ma4": BT.ma4_at(ind, i)}
        for j in range(i + 1, n):
            c = bars[j]["c"]
            if c < tr["stop"]:
                BT._close(tr, bars, j, "停損")
                break
            if c < mid[j]:
                BT._close(tr, bars, j, "跌破中軌")
                break
        else:
            BT._open(tr, bars)
        trades.append(tr)
        busy = tr["exit_i"] if tr["exit_i"] is not None else n
    return trades


# ───────────────────────────── 🧪 國外名家策略（GitHub 開源專案常見的做法） ─────────────────────────────
# 規則是小龍參考 GitHub 上開源選股專案（如 myhhub/stock、tw-stock-strategy-framework）與各家公開說法的簡化版。

EXT_TURTLE, EXT_ONEIL, EXT_MA250 = "海龜：60 日新高", "歐尼爾：一年新高帶量", "回踩年線量縮"


def _sma(vals, n):
    out, s = [None] * len(vals), 0.0
    for k, v in enumerate(vals):
        s += v - (vals[k - n] if k >= n else 0)
        if k >= n - 1:
            out[k] = s / n
    return out


def _run_exit(tr, bars, test):
    """收盤跌破停損，或 test(j) 成立就出場（收盤價）"""
    n = len(bars)
    for j in range(tr["i"] + 1, n):
        c = bars[j]["c"]
        if c < tr["stop"]:
            BT._close(tr, bars, j, "停損")
            return
        why = test(j, c)
        if why:
            BT._close(tr, bars, j, why)
            return
    BT._open(tr, bars)


def backtest_ext(bars, ind, light_of, F, mclose, last=False):
    """三種國外名家的訊號。共同：收盤價進場、量價夠（liquid）；「大師條件全過」＝大盤綠／黃燈。
    海龜：收盤創 60 日新高（前一天還沒有）→ 停損＝進場價 − 2 倍 ATR；收盤跌破前 20 日最低收盤出場
    歐尼爾：收盤突破前 250 日最高價、量 ≥ 前 50 日均量 1.5 倍、近一年漲幅贏大盤 → 停損 −8%；收盤跌破 50 日線出場
    回踩年線量縮：近 50 天內創過 60 日新高後回檔 ≥ 10%、低點回到年線附近（5% 內）沒有收破年線太多、回檔低點的量
      不到高點那天的一半；今天紅K收盤站上昨高（止跌確認）→ 停損＝回檔低點（最多 10%）；收盤跌破年線 3% 出場"""
    n = len(bars)
    c = [b["c"] for b in bars]
    v = [b["v"] for b in bars]
    ma50, ma250 = _sma(c, 50), _sma(c, 250)
    trades, busy = [], {EXT_TURTLE: -1, EXT_ONEIL: -1, EXT_MA250: -1}
    for i in range(BT.WARMUP, n if last else n - 1):
        b, pb = bars[i], bars[i - 1]
        if not BT.liquid(b):
            continue
        good = light_of(b["d"]) in ("green", "yellow")
        base = {"si": i, "i": i, "d": b["d"], "entry": c[i], "s": "ext", "light": light_of(b["d"]), "ma4": BT.ma4_at(ind, i), "ok": good}
        # 海龜
        if i > busy[EXT_TURTLE] and c[i] > max(c[i - 60:i]) and c[i - 1] <= max(c[i - 61:i - 1]) and F["natr"][i]:
            atr = F["natr"][i] * c[i] / 100
            stop = round(c[i] - 2 * atr, 2)
            tr = dict(base, sig=EXT_TURTLE, stop=stop, stop0=stop)
            _run_exit(tr, bars, lambda j, cj: "跌破 20 日低點" if cj < min(c[j - 20:j]) else None)
            trades.append(tr)
            busy[EXT_TURTLE] = tr["exit_i"] if tr["exit_i"] is not None else n
        # 歐尼爾
        if i > busy[EXT_ONEIL] and c[i] > max(x["h"] for x in bars[i - 250:i]) and v[i] >= 1.5 * sum(v[i - 50:i]) / 50:
            d0 = bars[i - 250]["d"]
            mk = mclose.get(b["d"]), mclose.get(d0)
            if mk[0] and mk[1] and c[i] / c[i - 250] > mk[0] / mk[1]:
                stop = round(c[i] * 0.92, 2)
                tr = dict(base, sig=EXT_ONEIL, stop=stop, stop0=stop)
                _run_exit(tr, bars, lambda j, cj: "跌破 50 日線" if ma50[j] and cj < ma50[j] else None)
                trades.append(tr)
                busy[EXT_ONEIL] = tr["exit_i"] if tr["exit_i"] is not None else n
        # 回踩年線量縮
        if i > busy[EXT_MA250] and ma250[i] and c[i] > b["o"] and c[i] > pb["h"] and c[i] >= ma250[i]:
            h = max(range(i - 50, i), key=lambda k: c[k])
            if c[h] >= max(c[h - 60:h + 1]) and h < i - 3:
                lo = min(range(h + 1, i), key=lambda k: bars[k]["l"])
                low = bars[lo]["l"]
                m = ma250[lo]
                if (m and low <= m * 1.05 and min(c[h + 1:i]) >= m * 0.97 and low <= c[h] * 0.9
                        and v[lo] <= v[h] * 0.5 and ma250[i - 20] and ma250[i] >= ma250[i - 20]):
                    stop = round(max(low, c[i] * 0.9), 2)
                    tr = dict(base, sig=EXT_MA250, stop=stop, stop0=stop)
                    _run_exit(tr, bars, lambda j, cj: "跌破年線" if ma250[j] and cj < ma250[j] * 0.97 else None)
                    trades.append(tr)
                    busy[EXT_MA250] = tr["exit_i"] if tr["exit_i"] is not None else n
    return trades


# ───────────────────────────── 其他出場方式 ─────────────────────────────

def alt_exits(tr, bars, ind):
    """同一筆進場，換不同出場方式的結果 [(報酬%, 持有天數, 是否還持有), ...]，順序同 EXITS[1:]。
    都保留原本的停損價（收盤跌破就出場）。"""
    n = len(bars)
    up, mid, dn = ind["bb_up"], ind["bb_mid"], ind["bb_dn"]
    start = tr["i"] if tr["s"] == "da" else tr["i"] + 1          # 達文熙是開盤買，當天收盤就可能出場
    e, stop, i0 = tr["entry"], tr["stop0"], tr["i"]
    ret = lambda j: round((bars[j]["c"] / e - 1 - BT.COST) * 100, 2)

    def run(test):
        for j in range(start, n):
            c = bars[j]["c"]
            if c < stop or test(j, c):
                return ret(j), j - i0, 0
        return ret(n - 1), n - 1 - i0, 1

    below_mid = lambda j, c: mid[j] is not None and c < mid[j]
    narrowing = lambda j, c: below_mid(j, c) or (up[j - 1] is not None and up[j] < up[j - 1] and dn[j] > dn[j - 1])
    m = run(below_mid)
    a = run(narrowing)
    half = (round((m[0] + a[0]) / 2, 2), max(m[1], a[1]), m[2] or a[2])
    d20 = run(lambda j, c: j - i0 >= 20)
    return [m, half, d20]


# ───────────────────────────── 事件特徵 ─────────────────────────────

VBITS = ["戒律 1", "戒律 2", "戒律 3", "戒律 6", "戒律 7", "戒律 8", "戒律 9", "戒律 10",
         "短線守則 9", "短線守則 10", "接近 1 倍", "乖離", "大盤"]


def viol_bits(viol):
    """犯了哪些戒律 → 位元遮罩（第 k 位＝VBITS[k]）"""
    m = 0
    for v in viol or []:
        keys = {f"{a} {b}" for a, b in re.findall(r"(戒律|短線守則) (\d+)", v)}
        keys |= {k for k in ("接近 1 倍", "乖離", "大盤") if k in v}
        for k, name in enumerate(VBITS):
            if name in keys:
                m |= 1 << k
    return m


def features(bars, ind, F, pts5, si):
    b, pb = bars[si], bars[si - 1]
    c = b["c"]
    g = lambda k: ind[k][si]
    tp = trend_at(bars, pts5, si)["trend"]
    hi250 = max(x["h"] for x in bars[max(0, si - 249):si + 1])
    up, dn = g("bb_up"), g("bb_dn")
    osc, ma60 = g("osc"), g("ma60")
    return {
        "m4": int(bool(BT.ma4_at(ind, si))),
        "a60": None if not ma60 else int(c > ma60),
        "m20u": int(rising(ind["ma20"], si)),
        "bi": _r(g("bias20")),
        "tr": TRENDS.index(tp) if tp in TRENDS else None,
        "vr": _r(P.vol_ratio_prev(bars, si)),
        "v5": _r(BT._vol_vs(bars, si, si - 5, si)),
        "bd": _r((c - b["o"]) / pb["c"] * 100),
        "us": _r((b["h"] - max(b["o"], c)) / pb["c"] * 100),
        "ud": P.up_days(bars, si),
        "px": c, "vl": b["v"],
        "hi": _r((c / hi250 - 1) * 100),
        "stg": _r(stage_of(bars, si)[1], 0),
        "kk": _r(g("k"), 0), "rsi": _r(g("rsi12"), 0), "mc": None if osc is None else int(osc > 0),
        "r20": _r((c / bars[si - 20]["c"] - 1) * 100),
        "m70": _r((c / bars[si - 70]["c"] - 1) * 100),
        "na": _r(F["natr"][si]),
        "bw": _r(F["bw"][si]), "bwp": _r(F["bwp"][si], 0),
        "sqd": F["run"][si - 1], "sq6": F["sq60"][si - 1], "bwl": int(any(F["low60"][max(0, si - 5):si])),
        "pb": None if up is None or up == dn else _r((c - dn) / (up - dn) * 100, 0),
        "ex": None if ind["bb_up"][si - 1] is None else int(up > ind["bb_up"][si - 1] and dn < ind["bb_dn"][si - 1]),
    }


# ───────────────────────────── 事件庫 ─────────────────────────────

class Lab:
    def __init__(self, tw_bars):
        self.events, self.today = [], []
        self.stocks, self.sidx = [], {}
        self.mom70 = defaultdict(list)                   # 日期 → 全市場 70 日報酬
        self.above = defaultdict(lambda: [0, 0])         # 日期 → [站上中軌家數, 家數]
        self.secret = defaultdict(lambda: defaultdict(lambda: [0.0, 0]))   # 日期 → 族群 → [20 日報酬加總, 家數]
        c = {b["d"]: b["c"] for b in tw_bars}
        ds = [b["d"] for b in tw_bars]
        self.mclose = c
        self.mkt20 = {ds[k]: (c[ds[k]] / c[ds[k - 20]] - 1) * 100 for k in range(20, len(ds))}

    def collect(self, s, bars, ind):
        """收集橫截面資料（每檔股票呼叫一次）"""
        mid = ind["bb_mid"]
        for k in range(max(70, len(bars) - AGG_DAYS), len(bars)):
            d, c = bars[k]["d"], bars[k]["c"]
            self.mom70[d].append(c / bars[k - 70]["c"] - 1)
            if mid[k]:
                a = self.above[d]
                a[0] += c > mid[k]
                a[1] += 1
            x = self.secret[d][s["industry"]]
            x[0] += c / bars[k - 20]["c"] - 1
            x[1] += 1

    def add(self, s, bars, ind, F, pts5, tr, fresh=True):
        """fresh：這檔今天有交易。今天（布林壓縮突破：近 2 天）出現的訊號也放進「今日符合」名單"""
        if s["code"] not in self.sidx:
            self.sidx[s["code"]] = len(self.stocks)
            self.stocks.append([s["code"], s["name"], s["industry"], "上市" if s["market"] == "TW" else "上櫃"])
        si = tr["si"]
        ev = {"st": self.sidx[s["code"]], "s": tr["s"], "sig": tr.get("sig") or "箱頂突破", "d": bars[si]["d"],
              "en": tr["entry"], "sp": _r((tr["entry"] - tr["stop0"]) / tr["entry"] * 100),
              "ok": int(bool(tr["ok"])), "nv": len(tr["viol"]) if "viol" in tr else None, "vb": viol_bits(tr.get("viol")),
              "lt": LIGHTS.index(tr["light"]) if tr["light"] in LIGHTS else None, "bh": tr.get("bh"),
              **features(bars, ind, F, pts5, si)}
        k = len(bars) - 1 - si
        if fresh and (k == 0 or (k == 1 and tr["s"] == "bb")):
            self.today.append(dict(ev, k=k, stop=tr["stop0"]))
        if k == 0:                                         # 今天的訊號還沒有結果，不進事件庫
            return
        ev["out"] = [(tr["ret"], tr["days"], int(tr["exit_d"] is None))] + alt_exits(tr, bars, ind)
        ev["rs"] = tr["reason"]
        self.events.append(ev)

    def finalize(self):
        """補上要用到全市場才算得出的欄位：大盤 20 日漲幅、相對強弱、族群排名、70 日動能排名、布林廣度"""
        for d in self.mom70:
            self.mom70[d].sort()
        days = sorted(self.above)
        br, e = {}, None
        for d in days:                                     # 布林廣度：10 日 EMA（FinLab）
            a = self.above[d]
            v = a[0] / a[1] * 100 if a[1] else None
            if v is not None:
                e = v if e is None else e + (v - e) * 2 / 11
            br[d] = e
        srank = {}
        for d, secs in self.secret.items():
            avg = sorted(((x[0] / x[1], name) for name, x in secs.items() if x[1] >= 3), reverse=True)
            srank[d] = {name: k for k, (_, name) in enumerate(avg, 1)}
        for ev in self.events + self.today:
            d, ind_name = ev["d"], self.stocks[ev["st"]][2]
            mk = self.mkt20.get(d)
            ev["mk"] = _r(mk)
            ev["rel"] = None if mk is None or ev["r20"] is None else _r(ev["r20"] - mk)
            ev["sr"] = srank.get(d, {}).get(ind_name)
            arr = self.mom70.get(d)
            ev["m70r"] = None if not arr or ev["m70"] is None or len(arr) < 2 else \
                _r(min(100, bisect.bisect_left(arr, ev["m70"] / 100 - 1e-9) / (len(arr) - 1) * 100), 0)
            ev["br"] = _r(br.get(d), 0)
        self.br = br

    FEATS = ["ok", "nv", "vb", "lt", "bh", "m4", "a60", "m20u", "bi", "tr", "vr", "v5", "bd", "us", "ud", "px", "vl",
             "hi", "stg", "kk", "rsi", "mc", "r20", "m70", "na", "bw", "bwp", "sqd", "sq6", "bwl", "pb", "ex",
             "rel", "sr", "m70r", "sp"]

    def dump(self, updated, last_date):
        """事件庫以「欄」存（每個欄位一個陣列），每種訊號一個檔，網頁只下載選到的訊號。
        持有天數 d 若是負數 → 還沒出場（-天數-1）；大盤 20 日漲幅 mk、布林廣度 br 放在日期表"""
        self.events.sort(key=lambda e: e["d"])
        sigs = sorted({(e["s"], e["sig"]) for e in self.events + self.today})
        sig_i = {x: k for k, x in enumerate(sigs)}
        dates = sorted({e["d"] for e in self.events + self.today})
        date_i = {d: k for k, d in enumerate(dates)}
        reasons = sorted({e["rs"] for e in self.events})
        rs_i = {r: k for k, r in enumerate(reasons)}
        files = {}
        for k, sg in enumerate(sigs):
            E = [e for e in self.events if (e["s"], e["sig"]) == sg]
            cols = {"st": [e["st"] for e in E], "dt": [date_i[e["d"]] for e in E], "rs": [rs_i[e["rs"]] for e in E]}
            for f in self.FEATS:
                cols[f] = [e[f] for e in E]
            for x in range(len(EXITS)):
                cols[f"r{x}"] = [_r(e["out"][x][0], 1 if x else 2) for e in E]
                cols[f"d{x}"] = [-e["out"][x][1] - 1 if e["out"][x][2] else e["out"][x][1] for e in E]
            files[k] = {"n": len(E), "cols": cols}
        index = {"updated": updated, "to": last_date, "n": len(self.events), "sigs": [list(x) for x in sigs],
                 "counts": [files[k]["n"] for k in range(len(sigs))], "stocks": self.stocks, "dates": dates,
                 "mk": [_r(self.mkt20.get(d)) for d in dates], "br": [_r(self.br.get(d), 0) for d in dates],
                 "reasons": reasons, "exits": EXITS, "vbits": VBITS}
        today = {"updated": updated, "date": last_date, "sigs": index["sigs"], "stocks": self.stocks, "vbits": VBITS,
                 "rows": [{"sg": sig_i[(e["s"], e["sig"])], "st": e["st"], "d": e["d"], "k": e["k"], "stop": e["stop"],
                           "en": e["en"], "mk": e["mk"], "br": e["br"], **{f: e[f] for f in self.FEATS}}
                          for e in sorted(self.today, key=lambda e: (e["k"], e["st"]))]}
        return index, files, today
