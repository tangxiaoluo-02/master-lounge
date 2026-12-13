# -*- coding: utf-8 -*-
"""看盤軟體常見指標：均線、KD、MACD、RSI、布林通道、乖離率。
所有函式回傳和 bars 等長的 list，資料不足的位置是 None。"""


def sma(vals, n):
    out, s = [None] * len(vals), 0.0
    for i, v in enumerate(vals):
        s += v
        if i >= n:
            s -= vals[i - n]
        if i >= n - 1:
            out[i] = s / n
    return out


def ema(vals, n):
    out, k, e = [None] * len(vals), 2 / (n + 1), None
    for i, v in enumerate(vals):
        e = v if e is None else v * k + e * (1 - k)
        out[i] = e
    return out


def kd(bars, n=9):
    """台灣常用 KD(9,3,3)：K = 2/3 前K + 1/3 RSV，起始值 50。"""
    K, D = [None] * len(bars), [None] * len(bars)
    k = d = 50.0
    for i in range(len(bars)):
        if i < n - 1:
            continue
        win = bars[i - n + 1:i + 1]
        hi, lo = max(b["h"] for b in win), min(b["l"] for b in win)
        rsv = 50.0 if hi == lo else (bars[i]["c"] - lo) / (hi - lo) * 100
        k = k * 2 / 3 + rsv / 3
        d = d * 2 / 3 + k / 3
        K[i], D[i] = k, d
    return K, D


def macd(closes, fast=12, slow=26, sig=9):
    ef, es = ema(closes, fast), ema(closes, slow)
    dif = [a - b for a, b in zip(ef, es)]
    dea = ema(dif, sig)
    osc = [a - b for a, b in zip(dif, dea)]
    # 前 slow 根還不穩定，不輸出
    for arr in (dif, dea, osc):
        for i in range(min(slow, len(arr))):
            arr[i] = None
    return dif, dea, osc


def rsi(closes, n):
    out = [None] * len(closes)
    gain = loss = 0.0
    for i in range(1, len(closes)):
        ch = closes[i] - closes[i - 1]
        g, l = max(ch, 0), max(-ch, 0)
        if i <= n:
            gain += g / n
            loss += l / n
        else:
            gain = (gain * (n - 1) + g) / n
            loss = (loss * (n - 1) + l) / n
        if i >= n:
            out[i] = 100.0 if loss == 0 else 100 - 100 / (1 + gain / loss)
    return out


def bollinger(closes, n=20, k=2):
    mid = sma(closes, n)
    up, dn = [None] * len(closes), [None] * len(closes)
    for i in range(n - 1, len(closes)):
        win = closes[i - n + 1:i + 1]
        m = mid[i]
        sd = (sum((x - m) ** 2 for x in win) / n) ** 0.5
        up[i], dn[i] = m + k * sd, m - k * sd
    return up, mid, dn


def compute_all(bars):
    c = [b["c"] for b in bars]
    v = [b["v"] for b in bars]
    K, D = kd(bars)
    dif, dea, osc = macd(c)
    bu, bm, bd = bollinger(c)
    ind = {
        "ma5": sma(c, 5), "ma10": sma(c, 10), "ma20": sma(c, 20), "ma60": sma(c, 60),
        "vma5": sma(v, 5), "vma20": sma(v, 20),
        "k": K, "d": D, "dif": dif, "dea": dea, "osc": osc,
        "rsi6": rsi(c, 6), "rsi12": rsi(c, 12),
        "bb_up": bu, "bb_mid": bm, "bb_dn": bd,
    }
    ind["bias20"] = [None if m is None else (x / m - 1) * 100 for x, m in zip(c, ind["ma20"])]
    return ind


def rising(series, i, lookback=1):
    """均線是否上揚（今天比 lookback 天前高）"""
    if i - lookback < 0 or series[i] is None or series[i - lookback] is None:
        return False
    return series[i] > series[i - lookback]


def tick_size(p):
    """台股升降單位"""
    if p < 10:
        return 0.01
    if p < 50:
        return 0.05
    if p < 100:
        return 0.1
    if p < 500:
        return 0.5
    if p < 1000:
        return 1.0
    return 5.0


def one_tick_below(p):
    """價格往下一檔（例：27.00 → 26.95；50.00 → 49.95）"""
    t = tick_size(p - 1e-9)
    return round(round(p / t) * t - t, 2)


def round_tick(p):
    t = tick_size(p)
    return round(round(p / t) * t, 2)
