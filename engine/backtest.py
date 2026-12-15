# -*- coding: utf-8 -*-
"""訊號回測：把過去每一次「箱頂突破」「朱家泓進場訊號」照書中的停損／停利規則走一遍。

原則：
- 每一天只用「那天收盤以前」看得到的資料做判斷（不偷看未來）
- 一律用收盤價判定（朱家泓：收盤跌破就當天出場）
- 同一檔股票、同一個策略，手上有部位時不重複進場
- 報酬已扣手續費（買賣各 0.1425%）與證交稅（0.3%）；沒算滑價、沒算券商折扣
- 只有目前還在交易的股票（已下市的不在資料裡 → 結果會稍微偏樂觀，所謂「倖存者偏差」）
"""

from indicators import one_tick_below, rising, round_tick
from masters import zhu_core, stage_of, black_break
from structure import find_boxes, turning_points, trend_at
import patterns as P

COST = 0.001425 * 2 + 0.003
WARMUP = 250            # 需要一年資料才開始找訊號（賽馬法要看 1～3 年高點）
AFTER = 60              # 停損後再追蹤 60 個交易日：「如果當時不停損會怎樣」


def _bt(b):
    return max(b["o"], b["c"])


def liquid(b):
    return b["v"] >= 1000 and b["c"] >= 5


def race_at(bars, i, box_top, box_bot):
    """賽馬選股法（回測用的近似版：只用第 i 天以前的資料）"""
    if i < WARMUP:
        return False
    prior = max(b["h"] for b in bars[max(0, i - 750):i - 60])
    recent = max(b["h"] for b in bars[i - 60:i + 1])
    highest_box = max(_bt(b) for b in bars[i - 250:i]) <= box_top * 1.03
    h = box_top / box_bot - 1
    return recent > prior and highest_box and 0.05 <= h <= 0.40


def _after_stop(bars, j, entry):
    """停損出場後：如果當時沒賣、繼續抱 60 天，最慘跌到哪、60 天後在哪"""
    seg = bars[j + 1:j + 1 + AFTER]
    if len(seg) < AFTER:
        return None
    return {"worst": round((min(b["c"] for b in seg) / entry - 1) * 100, 2),
            "end": round((seg[-1]["c"] / entry - 1) * 100, 2)}


def _close(tr, bars, j, reason):
    tr.update({"exit_i": j, "exit_d": bars[j]["d"], "exit": bars[j]["c"], "reason": reason,
               "ret": round((bars[j]["c"] / tr["entry"] - 1 - COST) * 100, 2), "days": j - tr["i"]})
    if reason == "停損":
        tr["hold"] = _after_stop(bars, j, tr["entry"])


def _open(tr, bars):
    n = len(bars) - 1
    tr.update({"exit_i": None, "exit_d": None, "exit": bars[n]["c"], "reason": "持有中",
               "ret": round((bars[n]["c"] / tr["entry"] - 1 - COST) * 100, 2), "days": n - tr["i"]})


def backtest_da(bars, breakouts, boxes, light_of, ind, last=False):
    """達文熙：收紅K突破箱頂 → 隔天買進（隔天開低、整天站不回箱頂就不買）
    停損＝箱頂往下一檔；之後每當新箱子的箱底確立，停損上移到「新箱底往下一檔」"""
    trades = []
    new_bot = {}                                     # 第 j 天確立的新箱底
    for bx in boxes:
        new_bot[bx["made"]] = max(new_bot.get(bx["made"], 0), bx["bot0"])
    busy_until = -1
    n = len(bars)
    for x in breakouts:
        i = x["i"]
        if i < WARMUP or i <= busy_until or i > n - 1 or not liquid(bars[i]):
            continue
        if i == n - 1:                               # 今天剛突破：明天才知道能不能買（只給實驗室「今日符合」用）
            if last:
                trades.append({"s": "da", "si": i, "i": i, "d": bars[i]["d"], "entry": x["box_top"], "stop": x["stop"],
                               "stop0": x["stop"], "ok": race_at(bars, i, x["box_top"], x["box_bot"]), "today": True,
                               "light": light_of(bars[i]["d"]), "ma4": ma4_at(ind, i), "bh": _bh(x["box_top"], x["box_bot"])})
            continue
        nb = bars[i + 1]
        if nb["h"] < x["box_top"]:                   # 隔天整天站不回箱頂 → 書上說不能買
            continue
        entry = nb["o"] if nb["o"] >= x["box_top"] else x["box_top"]
        tr = {"s": "da", "si": i, "i": i + 1, "d": nb["d"], "entry": entry, "stop": x["stop"], "stop0": x["stop"],
              "bh": _bh(x["box_top"], x["box_bot"]),
              "ok": race_at(bars, i, x["box_top"], x["box_bot"]), "light": light_of(bars[i]["d"]), "ma4": ma4_at(ind, i)}
        for j in range(i + 1, n):
            if bars[j]["c"] < tr["stop"]:
                _close(tr, bars, j, "停損" if tr["stop"] == tr["stop0"] else "移動停損")
                break
            if j in new_bot and j > i:
                tr["stop"] = max(tr["stop"], one_tick_below(new_bot[j]))
        else:
            _open(tr, bars)
        trades.append(tr)
        busy_until = tr["exit_i"] if tr["exit_i"] is not None else n
    return trades


def _bh(top, bot):
    return round((top / bot - 1) * 100, 1) if bot else None


def ma4_at(ind, i):
    """均線 4 線多頭排列（和個股頁「4 線多頭排列」同一個定義）：MA5>MA10>MA20>MA60，而且四條都往上"""
    v = [ind[k][i] for k in ("ma5", "ma10", "ma20", "ma60")]
    return (None not in v and v[0] > v[1] > v[2] > v[3]
            and all(rising(ind[k], i) for k in ("ma5", "ma10", "ma20", "ma60")))


def _zhu_exit(tr, bars, ma5, pts5, h_conf, i):
    """朱家泓「短線獲利方程式」出場：1 收盤跌破停損　2 頭頭低　3 獲利 10% 後跌破 5 日線　4 獲利 20% 後高檔轉弱"""
    n = len(bars)
    last_h = max((p for p in pts5 if p["t"] == "H" and p["c"] <= i), key=lambda p: p["c"], default=None)
    for j in range(i + 1, n):
        c = bars[j]["c"]
        gain = c / tr["entry"] - 1
        if c < tr["stop"]:
            _close(tr, bars, j, "停損")
            return
        h = h_conf.get(j)
        if h:
            if last_h and h["p"] < last_h["p"]:
                _close(tr, bars, j, "頭頭低")
                return
            last_h = h
        if gain >= 0.10 and ma5[j] and c < ma5[j]:
            _close(tr, bars, j, "獲利10%後跌破5日線")
            return
        if gain >= 0.20 and P.bearish_reversal(bars, j):
            _close(tr, bars, j, "獲利20%後高檔轉弱")
            return
    _open(tr, bars)


def backtest_zhu(bars, ind, pts5, light_of, last=False):
    """朱家泓：進場訊號＝當天收盤；出場依「短線獲利方程式」
    1 收盤跌破停損　2 出現頭頭低　3 獲利 10% 以上收盤跌破 5 日線　4 獲利 20% 以上出現高檔長黑反轉"""
    trades = []
    ma5 = ind["ma5"]
    n = len(bars)
    h_conf = {}                                      # 第 j 天確認的『頭』
    for p in pts5:
        if p["t"] == "H":
            h_conf[p["c"]] = p
    i = WARMUP
    end = n if last else n - 1                       # last：連今天的訊號也算（實驗室「今日符合」用）
    while i < end:
        b, pb = bars[i], bars[i - 1]
        if not (b["c"] > b["o"] and (b["c"] - b["o"]) / pb["c"] >= 0.02 and b["c"] > pb["h"]
                and ma5[i] and b["c"] > ma5[i] and liquid(b)):
            i += 1
            continue
        z = zhu_core(bars, ind, pts5, i, light_of(b["d"]))
        if not z["signal"]:
            i += 1
            continue
        tr = {"s": "zhu", "si": i, "i": i, "d": b["d"], "entry": b["c"], "stop": z["stop"], "stop0": z["stop"],
              "ok": not z["violations"], "viol": z["violations"], "sig": z["signal"], "light": light_of(b["d"]), "ma4": ma4_at(ind, i)}
        _zhu_exit(tr, bars, ma5, pts5, h_conf, i)
        trades.append(tr)
        i = tr["exit_i"] + 1 if tr["exit_i"] is not None else n
    return trades


# ───────────────────────────── 試驗訊號（書中其他進場位置，先只做回測） ─────────────────────────────
# 出處：朱家泓《活用技術分析寶典》11-1「技術分析選股 8 種進場位置」、12-1「做多高勝率進場位置」；
# 達文熙「箱底反彈」。規則是小龍依書中文字轉成程式的近似版，每日訊號尚未採用。

def _zhu_stop(bars, pts5, i):
    """同 zhu_core 的停損：進場紅K低點離進場價不到 5% 改守上漲轉折低點；超過 10% 用最大停損 10%"""
    b, c = bars[i], bars[i]["c"]
    if (c - b["l"]) / c < 0.05:
        lows = [p["p"] for p in pts5 if p["t"] == "L" and p["c"] <= i and p["p"] < c]
        stop = lows[-1] if lows else min(x["l"] for x in bars[i - 10:i + 1])
    else:
        stop = b["l"]
    if (c - stop) / c > 0.10:
        stop = c * 0.9
    return round_tick(stop)


def _vol_vs(bars, i, a, z):
    """第 i 天的量是 a～z-1 天平均量的幾倍"""
    seg = [bars[k]["v"] for k in range(max(0, a), z)]
    return bars[i]["v"] / max(sum(seg) / len(seg), 1) if seg else 0


def _sig_strong_pullback(bars, ind, pts5, i, tp):
    """12-1 第 5 種：強勢股回檔 1～2 天後，大量實體紅K收盤突破下跌K棒的高點"""
    if tp["trend"] != "多頭":
        return False
    for k in (1, 2):
        pull = range(i - k, i)
        if not all(bars[j]["c"] < bars[j - 1]["c"] for j in pull):
            continue
        top = i - k - 1                                   # 回檔前最後一天：要是強勢（站上 5 日線、3 線多排）
        m5, m10, m20 = ind["ma5"][top], ind["ma10"][top], ind["ma20"][top]
        if None in (m5, m10, m20) or not (bars[top]["c"] > m5 > m10 > m20) or bars[top]["c"] <= bars[top - 1]["c"]:
            continue
        if bars[i]["c"] > max(bars[j]["h"] for j in pull) and P.vol_ratio_prev(bars, i) >= 1.3:
            return True
    return False


def _sig_flat_break(bars, ind, pts5, i, tp):
    """11-1 第 5 種：多頭上漲中出現 3 天以上的 K 線橫盤（高低差 ≤5%），大量紅K突破橫盤"""
    if tp["trend"] != "多頭":
        return False
    n = 0
    for m in range(3, 11):                                 # 找最長的橫盤（3～10 天）
        seg = bars[i - m:i]
        if max(x["h"] for x in seg) / min(x["l"] for x in seg) - 1 <= 0.05:
            n = m
        else:
            break
    if not n:
        return False
    hi = max(x["h"] for x in bars[i - n:i])
    return bars[i]["c"] > hi and _vol_vs(bars, i, i - n, i) >= 1.3


def _sig_black_break(bars, ind, pts5, i, tp):
    """11-1 第 8 種：突破大量黑K（判斷寫在 masters.black_break，每日訊號共用）"""
    return black_break(bars, ind, i)


def _sig_ma_tangle(bars, ind, pts5, i, tp):
    """12-1 第 4 種：均線 3 線或 4 線糾結（一字底），大量實體紅K收盤突破"""
    ms = [ind[k][i - 1] for k in ("ma5", "ma10", "ma20")]
    if None in ms:
        return False
    if ind["ma60"][i - 1] is not None and abs(ind["ma60"][i - 1] / min(ms) - 1) <= 0.02:
        ms.append(ind["ma60"][i - 1])
    if max(ms) / min(ms) - 1 > 0.015:
        return False
    now = [ind[k][i] for k in ("ma5", "ma10", "ma20", "ma60") if ind[k][i] is not None]
    return bars[i]["c"] > max(now) and P.vol_ratio_prev(bars, i) >= 1.3


def _sig_false_break(bars, ind, pts5, i, tp):
    """12-1 第 6 種：盤整中先假跌破下頸線（10 天內），再大量實體紅K收盤突破上頸線"""
    if i < 12:
        return False
    t0 = trend_at(bars, pts5, i - 11)
    if t0["trend"] != "盤整" or not t0.get("L2") or not tp.get("H2"):
        return False
    low_neck, up_neck = t0["L2"]["p"], tp["H2"]["p"]
    if up_neck <= low_neck:
        return False
    fake = any(bars[k]["c"] < low_neck for k in range(i - 10, i))
    return fake and bars[i]["c"] > up_neck and P.vol_ratio_prev(bars, i) >= 1.3


EXP_ZHU = [("強勢回檔續攻", _sig_strong_pullback), ("K線橫盤突破", _sig_flat_break),
           ("突破大量黑K", _sig_black_break), ("均線糾結突破", _sig_ma_tangle), ("假跌破真上漲", _sig_false_break)]
BREAKOUT_TYPE = {"K線橫盤突破", "均線糾結突破", "假跌破真上漲"}     # 屬於「突破盤整」，戒律 7（盤整區內勿進場）不適用


def backtest_zhu_exp(bars, ind, pts5, light_of, last=False):
    """朱家泓書中其他進場位置（試驗）：進場條件＝書中進場K線（實體紅K≥2%、收盤站上 5 日線、突破昨高），
    加上各位置的條件；停損、出場、戒律都和三種主要訊號相同"""
    trades = []
    ma5 = ind["ma5"]
    n = len(bars)
    h_conf = {p["c"]: p for p in pts5 if p["t"] == "H"}
    busy = {name: -1 for name, _ in EXP_ZHU}
    for i in range(WARMUP, n if last else n - 1):
        b, pb = bars[i], bars[i - 1]
        if not (b["c"] > b["o"] and (b["c"] - b["o"]) / pb["c"] >= 0.02 and b["c"] > pb["h"]
                and ma5[i] and b["c"] > ma5[i] and liquid(b)):
            continue
        tp = None
        z = None
        for name, f in EXP_ZHU:
            if i <= busy[name]:
                continue
            if tp is None:
                tp = trend_at(bars, pts5, i - 1)
            if not f(bars, ind, pts5, i, tp):
                continue
            if z is None:
                z = zhu_core(bars, ind, pts5, i, light_of(b["d"]), t_prev=tp)
                K, Kp = ind["k"][i], ind["k"][i - 1]
                kd_down = K is not None and Kp is not None and K < Kp
            viol = [v for v in z["violations"] if not (name in BREAKOUT_TYPE and "戒律 7" in v)]
            if kd_down and not any("短線守則 9" in v for v in viol):
                viol.append("KD 的 K 值往下（短線守則 9）")
            stop = _zhu_stop(bars, pts5, i)
            tr = {"s": "zhu_x", "si": i, "i": i, "d": b["d"], "entry": b["c"], "stop": stop, "stop0": stop,
                  "ok": not viol, "viol": viol, "sig": name, "light": light_of(b["d"]), "ma4": ma4_at(ind, i)}
            _zhu_exit(tr, bars, ma5, pts5, h_conf, i)
            trades.append(tr)
            busy[name] = tr["exit_i"] if tr["exit_i"] is not None else n
    return trades


def backtest_da_bottom(bars, ind, boxes, light_of, last=False):
    """達文熙「箱底反彈」（試驗）：箱子還在時，開盤在箱底附近（3% 內）、出現轉強K線組合的紅K → 當天收盤買；
    停損＝這根紅K的開盤價；之後新箱底確立就上移停損（和箱頂突破相同）"""
    trades = []
    new_bot = {}
    for bx in boxes:
        new_bot[bx["made"]] = max(new_bot.get(bx["made"], 0), bx["bot0"])
    n, busy = len(bars), -1
    for i in range(WARMUP, n if last else n - 1):
        b = bars[i]
        if i <= busy or not (b["c"] > b["o"] and liquid(b)):
            continue
        box = next((bx for bx in reversed(boxes) if bx["made"] <= i - 1 and bx["start"] <= i <= bx["end"]), None)
        if not box or b["o"] > box["bot0"] * 1.03 or b["c"] >= box["top"] or not P.bullish_reversal(bars, i):
            continue
        stop = b["o"] if b["o"] < b["c"] else one_tick_below(b["c"])
        tr = {"s": "da_x", "si": i, "i": i, "d": b["d"], "entry": b["c"], "stop": stop, "stop0": stop, "sig": "箱底反彈",
              "bh": _bh(box["top"], box["bot0"]),
              "ok": race_at(bars, i, box["top"], box["bot0"]), "light": light_of(b["d"]), "ma4": ma4_at(ind, i)}
        for j in range(i + 1, n):
            if bars[j]["c"] < tr["stop"]:
                _close(tr, bars, j, "停損" if tr["stop"] == tr["stop0"] else "移動停損")
                break
            if j in new_bot:
                tr["stop"] = max(tr["stop"], one_tick_below(new_bot[j]))
        else:
            _open(tr, bars)
        trades.append(tr)
        busy = tr["exit_i"] if tr["exit_i"] is not None else n
    return trades


# ───────────────────────────── 統計 ─────────────────────────────

def stats(trades):
    closed = [t for t in trades if t["exit_d"] is not None]
    out = {"n": len(trades), "closed": len(closed), "open": len(trades) - len(closed)}
    if not closed:
        return out
    rets = [t["ret"] for t in closed]
    wins, losses = [r for r in rets if r > 0], [r for r in rets if r <= 0]
    avg = lambda a: round(sum(a) / len(a), 2) if a else 0
    gw, gl = sum(wins), -sum(losses)
    srt = sorted(rets, reverse=True)
    top10 = srt[:max(1, len(srt) // 10)]
    days = sorted(t["days"] for t in closed)
    out.update({
        "win_rate": round(len(wins) / len(closed) * 100, 1),
        "avg_ret": avg(rets), "avg_win": avg(wins), "avg_loss": avg(losses),
        "payoff": round(avg(wins) / -avg(losses), 2) if losses and avg(losses) else None,
        "profit_factor": round(gw / gl, 2) if gl else None,
        "max_win": max(rets), "max_loss": min(rets), "median_days": days[len(days) // 2],
        "top10_share": round(sum(x for x in top10 if x > 0) / gw * 100, 1) if gw else None,
        "hist": hist(rets),
        "reasons": count([t["reason"] for t in closed]),
    })
    stopped = [t for t in closed if t["reason"] == "停損" and t.get("hold")]
    if stopped:
        worse = [t for t in stopped if t["hold"]["worst"] <= -15]
        recov = [t for t in stopped if t["hold"]["end"] > 0]
        out["no_stop"] = {
            "n": len(stopped),
            "avg_stop_ret": avg([t["ret"] for t in stopped]),
            "avg_if_hold": avg([t["hold"]["end"] for t in stopped]),
            "avg_worst": avg([t["hold"]["worst"] for t in stopped]),
            "pct_worse15": round(len(worse) / len(stopped) * 100, 1),
            "pct_recover": round(len(recov) / len(stopped) * 100, 1),
        }
    return out


BINS = [-15, -10, -5, 0, 5, 10, 20, 30, 50]


def hist(rets):
    labels = ["< -15%"] + [f"{a}～{b}%" for a, b in zip(BINS, BINS[1:])] + ["> 50%"]
    cnt = [0] * len(labels)
    for r in rets:
        k = 0
        while k < len(BINS) and r >= BINS[k]:
            k += 1
        cnt[k] += 1
    return [[l, c] for l, c in zip(labels, cnt)]


def count(xs):
    d = {}
    for x in xs:
        d[x] = d.get(x, 0) + 1
    return sorted(d.items(), key=lambda kv: -kv[1])


def summarize(all_trades):
    """全市場彙總：四種做法＋依進場時大盤燈號分組"""
    groups = {
        "da_all": ("達文熙・箱頂突破（全部）", lambda t: t["s"] == "da"),
        "da_ok": ("達文熙・箱頂突破＋賽馬選股", lambda t: t["s"] == "da" and t["ok"]),
        "zhu_all": ("朱家泓・進場訊號（全部）", lambda t: t["s"] == "zhu"),
        "zhu_ok": ("朱家泓・訊號＋戒律全過", lambda t: t["s"] == "zhu" and t["ok"]),
    }
    out = []
    for key, (name, f) in groups.items():
        ts = [t for t in all_trades if f(t)]
        s = stats(ts)
        s.update({"key": key, "name": name})
        good = [t for t in ts if t["light"] in ("green", "yellow")]
        bad = [t for t in ts if t["light"] in ("orange", "red")]
        s["by_market"] = {"good": _brief(stats(good)), "bad": _brief(stats(bad))}
        out.append(s)
    return out


SIGNALS = [("da", "箱頂突破", False), ("da_x", "箱底反彈", True),
           ("zhu", "盤整的突破", False), ("zhu", "回後買上漲", False), ("zhu", "突破前高續攻", False)] + \
          [("zhu_x", name, True) for name, _ in EXP_ZHU] + [("bb", "布林壓縮突破", True)] + \
          [("ext", x, True) for x in ("海龜：60 日新高", "歐尼爾：一年新高帶量", "回踩年線量縮")]


def by_signal(all_trades, keep=60):
    """依訊號種類分組；每種訊號分三種條件：全部／符合條件（戒律全過、賽馬）／符合條件＋均線 4 線多排"""
    out = []
    for k, (s, sig, exp) in enumerate(SIGNALS):
        master = "da" if s.startswith("da") else s if s in ("bb", "ext") else "zhu"
        base = [t for t in all_trades if t["s"] == s and (s == "da" or t.get("sig") == sig)]
        okname = {"da": "符合賽馬", "bb": "帶量突破", "ext": "大盤綠黃燈"}.get(master, "戒律全過")
        for c, (cond, f) in enumerate([("全部", lambda t: True), (okname, lambda t: t["ok"]),
                                       (okname + "＋4線多排", lambda t: t["ok"] and t.get("ma4"))]):
            ts = [t for t in base if f(t)]
            st = stats(ts)
            good = [t for t in ts if t["light"] in ("green", "yellow")]
            bad = [t for t in ts if t["light"] in ("orange", "red")]
            recent = sorted(ts, key=lambda t: t["d"], reverse=True)[:keep]
            out.append({"key": f"g{k}_{c}", "master": master, "sig": sig, "cond": cond, "level": c, "exp": exp,
                        **{x: st.get(x) for x in ("n", "closed", "open", "win_rate", "avg_ret", "avg_win", "avg_loss",
                                                  "profit_factor", "median_days", "max_win", "max_loss")},
                        "good": _brief(stats(good)), "bad": _brief(stats(bad)),
                        "trades": [{x: t.get(x) for x in ("code", "name", "s", "sig", "ok", "ma4", "d", "entry", "stop0",
                                                          "exit_d", "ret", "reason")} for t in recent]})
    return out


def _brief(s):
    return {k: s.get(k) for k in ("closed", "win_rate", "avg_ret", "profit_factor")}


def slim(t):
    """存進個股檔／回測頁的精簡版"""
    return {k: t.get(k) for k in ("s", "d", "entry", "stop0", "ok", "sig", "ma4", "exit_d", "exit", "ret", "reason", "days")}
