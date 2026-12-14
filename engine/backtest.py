# -*- coding: utf-8 -*-
"""訊號回測：把過去每一次「箱頂突破」「朱家泓進場訊號」照書中的停損／停利規則走一遍。

原則：
- 每一天只用「那天收盤以前」看得到的資料做判斷（不偷看未來）
- 一律用收盤價判定（朱家泓：收盤跌破就當天出場）
- 同一檔股票、同一個策略，手上有部位時不重複進場
- 報酬已扣手續費（買賣各 0.1425%）與證交稅（0.3%）；沒算滑價、沒算券商折扣
- 只有目前還在交易的股票（已下市的不在資料裡 → 結果會稍微偏樂觀，所謂「倖存者偏差」）
"""

from indicators import one_tick_below
from masters import zhu_core, stage_of
from structure import find_boxes, turning_points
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


def backtest_da(bars, breakouts, boxes, light_of):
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
        if i < WARMUP or i <= busy_until or i >= n - 1 or not liquid(bars[i]):
            continue
        nb = bars[i + 1]
        if nb["h"] < x["box_top"]:                   # 隔天整天站不回箱頂 → 書上說不能買
            continue
        entry = nb["o"] if nb["o"] >= x["box_top"] else x["box_top"]
        tr = {"s": "da", "i": i + 1, "d": nb["d"], "entry": entry, "stop": x["stop"], "stop0": x["stop"],
              "ok": race_at(bars, i, x["box_top"], x["box_bot"]), "light": light_of(bars[i]["d"])}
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


def backtest_zhu(bars, ind, pts5, light_of):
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
    while i < n - 1:
        b, pb = bars[i], bars[i - 1]
        if not (b["c"] > b["o"] and (b["c"] - b["o"]) / pb["c"] >= 0.02 and b["c"] > pb["h"]
                and ma5[i] and b["c"] > ma5[i] and liquid(b)):
            i += 1
            continue
        z = zhu_core(bars, ind, pts5, i, light_of(b["d"]))
        if not z["signal"]:
            i += 1
            continue
        tr = {"s": "zhu", "i": i, "d": b["d"], "entry": b["c"], "stop": z["stop"], "stop0": z["stop"],
              "ok": not z["violations"], "sig": z["signal"], "light": light_of(b["d"])}
        last_h = max((p for p in pts5 if p["t"] == "H" and p["c"] <= i), key=lambda p: p["c"], default=None)
        for j in range(i + 1, n):
            c = bars[j]["c"]
            gain = c / tr["entry"] - 1
            if c < tr["stop"]:
                _close(tr, bars, j, "停損")
                break
            h = h_conf.get(j)
            if h:
                if last_h and h["p"] < last_h["p"]:
                    _close(tr, bars, j, "頭頭低")
                    break
                last_h = h
            if gain >= 0.10 and ma5[j] and c < ma5[j]:
                _close(tr, bars, j, "獲利10%後跌破5日線")
                break
            if gain >= 0.20 and P.bearish_reversal(bars, j):
                _close(tr, bars, j, "獲利20%後高檔轉弱")
                break
        else:
            _open(tr, bars)
        trades.append(tr)
        i = tr["exit_i"] + 1 if tr["exit_i"] is not None else n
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


ZHU_SIGS = ["盤整的突破", "回後買上漲", "突破前高續攻"]


def by_signal(all_trades, keep=60):
    """依訊號種類分組：每一種訊號「全部」和「符合條件（戒律全過／賽馬）」各算一次成績，並附最近的模擬紀錄"""
    groups = [("da", "箱頂突破", "全部", lambda t: t["s"] == "da"),
              ("da", "箱頂突破", "符合賽馬", lambda t: t["s"] == "da" and t["ok"])]
    for sig in ZHU_SIGS:
        groups.append(("zhu", sig, "全部", lambda t, sig=sig: t["s"] == "zhu" and t.get("sig") == sig))
        groups.append(("zhu", sig, "戒律全過", lambda t, sig=sig: t["s"] == "zhu" and t.get("sig") == sig and t["ok"]))
    out = []
    for k, (master, sig, cond, f) in enumerate(groups):
        ts = [t for t in all_trades if f(t)]
        s = stats(ts)
        good = [t for t in ts if t["light"] in ("green", "yellow")]
        bad = [t for t in ts if t["light"] in ("orange", "red")]
        recent = sorted(ts, key=lambda t: t["d"], reverse=True)[:keep]
        out.append({"key": f"g{k}", "master": master, "sig": sig, "cond": cond,
                    **{x: s.get(x) for x in ("n", "closed", "open", "win_rate", "avg_ret", "avg_win", "avg_loss",
                                             "profit_factor", "median_days", "max_win", "max_loss")},
                    "good": _brief(stats(good)), "bad": _brief(stats(bad)),
                    "trades": [{x: t.get(x) for x in ("code", "name", "s", "sig", "ok", "d", "entry", "stop0",
                                                      "exit_d", "ret", "reason")} for t in recent]})
    return out


def _brief(s):
    return {k: s.get(k) for k in ("closed", "win_rate", "avg_ret", "profit_factor")}


def slim(t):
    """存進個股檔／回測頁的精簡版"""
    return {k: t.get(k) for k in ("s", "d", "entry", "stop0", "ok", "sig", "exit_d", "exit", "ret", "reason", "days")}
