# -*- coding: utf-8 -*-
"""K 線型態偵測（朱家泓第 3 篇、第 7 篇、第 9 篇）。
每個偵測函式看第 i 根K棒（含前幾根），回傳 True/False。"""


def body(b):
    return abs(b["c"] - b["o"])


def rng(b):
    return max(b["h"] - b["l"], 1e-9)


def chg(bars, i):
    """當日漲跌幅（相對前一日收盤）"""
    return bars[i]["c"] / bars[i - 1]["c"] - 1 if i > 0 else 0


def is_red(b):
    return b["c"] > b["o"]


def is_black(b):
    return b["c"] < b["o"]


def long_red(bars, i, pct=0.03):
    """中長紅K：實體漲幅 ≥ 3%（朱家泓：雙K反轉的定義）"""
    b = bars[i]
    return is_red(b) and body(b) / bars[i - 1]["c"] >= pct if i > 0 else False


def long_black(bars, i, pct=0.03):
    b = bars[i]
    return is_black(b) and body(b) / bars[i - 1]["c"] >= pct if i > 0 else False


def mid(b):
    """K棒實體的二分之一價"""
    return (b["o"] + b["c"]) / 2


def turning_candle(b):
    """變盤線：實體很小（十字、紡錘），或影線至少是實體 2 倍（槌子、倒槌、長上影）"""
    bd, r = body(b), rng(b)
    upper = b["h"] - max(b["o"], b["c"])
    lower = min(b["o"], b["c"]) - b["l"]
    return bd <= r * 0.25 or upper >= 2 * max(bd, 1e-9) or lower >= 2 * max(bd, 1e-9)


def hammer(b):
    bd = max(body(b), 1e-9)
    lower = min(b["o"], b["c"]) - b["l"]
    upper = b["h"] - max(b["o"], b["c"])
    return lower >= 2 * bd and upper <= bd


def long_upper_shadow(b):
    bd = max(body(b), rng(b) * 0.05)
    return (b["h"] - max(b["o"], b["c"])) >= 2 * bd


# ── 高檔轉弱（紅K＋黑K） ──

def bear_engulf(bars, i):
    """長黑吞噬：黑K實體完全包住前一根紅K實體"""
    if i < 1:
        return False
    p, b = bars[i - 1], bars[i]
    return is_red(p) and is_black(b) and b["o"] >= p["c"] and b["c"] <= p["o"] and body(b) > body(p)


def bear_pierce(bars, i):
    """長黑貫穿：開盤沒有開高，一路跌破前一根中長紅的實體低點"""
    if i < 1:
        return False
    p, b = bars[i - 1], bars[i]
    return long_red(bars, i - 1) and is_black(b) and b["o"] <= p["c"] and b["c"] < p["o"]


def dark_cloud(bars, i):
    """長黑覆蓋（烏雲罩頂）：開高後收進紅K實體一半以下，但沒跌破紅K開盤"""
    if i < 1:
        return False
    p, b = bars[i - 1], bars[i]
    return long_red(bars, i - 1) and is_black(b) and b["o"] > p["c"] and p["o"] < b["c"] < mid(p)


def bear_harami(bars, i):
    """高檔母子懷抱：中長紅之後，出現不過高也不破低的黑K"""
    if i < 1:
        return False
    p, b = bars[i - 1], bars[i]
    return long_red(bars, i - 1) and is_black(b) and b["h"] <= p["h"] and b["l"] >= p["l"]


def evening_star(bars, i):
    """夜星：中長紅＋變盤線＋中長黑"""
    if i < 2:
        return False
    return long_red(bars, i - 2) and turning_candle(bars[i - 1]) and long_black(bars, i) and bars[i]["c"] < mid(bars[i - 2])


def three_line_black(bars, i):
    """三線反黑：一根黑K一次跌破前 2～3 根K棒的低點"""
    if i < 3 or not is_black(bars[i]):
        return False
    return bars[i]["c"] < min(bars[i - 1]["l"], bars[i - 2]["l"], bars[i - 3]["l"])


# ── 低檔轉強（黑K＋紅K） ──

def bull_engulf(bars, i):
    """長紅吞噬（主力進貨）"""
    if i < 1:
        return False
    p, b = bars[i - 1], bars[i]
    return is_black(p) and is_red(b) and b["o"] <= p["c"] and b["c"] >= p["o"] and body(b) > body(p)


def bull_pierce(bars, i):
    """長紅貫穿（一路向上）：收盤突破前一根黑K的高點"""
    if i < 1:
        return False
    p, b = bars[i - 1], bars[i]
    return long_black(bars, i - 1) and is_red(b) and b["c"] > p["h"]


def piercing_line(bars, i):
    """長紅覆蓋（旭日東升）：開低破新低，收盤突破黑K實體一半（強覆蓋）"""
    if i < 1:
        return False
    p, b = bars[i - 1], bars[i]
    return is_black(p) and is_red(b) and b["o"] < p["c"] and b["c"] > mid(p)


def bull_harami(bars, i):
    if i < 1:
        return False
    p, b = bars[i - 1], bars[i]
    return long_black(bars, i - 1) and is_red(b) and b["h"] <= p["h"] and b["l"] >= p["l"]


def morning_star(bars, i):
    """晨星：中長黑＋變盤線＋中長紅"""
    if i < 2:
        return False
    return long_black(bars, i - 2) and turning_candle(bars[i - 1]) and long_red(bars, i) and bars[i]["c"] > mid(bars[i - 2])


def outside_bull(bars, i):
    """外含線（達文熙）：長紅實體幾乎把前一根黑K完全包住"""
    if i < 1:
        return False
    p, b = bars[i - 1], bars[i]
    return is_black(p) and is_red(b) and b["c"] >= p["o"] and b["o"] <= p["c"] * 1.005


# ── 連續K與缺口 ──

def up_days(bars, i):
    """到今天為止連續收漲幾天"""
    k = 0
    while i - k > 0 and bars[i - k]["c"] > bars[i - k - 1]["c"]:
        k += 1
    return k


def gap_up(bars, i):
    return i > 0 and bars[i]["l"] > bars[i - 1]["h"]


def gap_down(bars, i):
    return i > 0 and bars[i]["h"] < bars[i - 1]["l"]


def three_day_two_gaps(bars, i):
    """向上 3 日 2 缺口"""
    return i >= 3 and sum(gap_up(bars, k) for k in (i - 2, i - 1, i)) >= 2 and all(is_red(bars[k]) for k in (i - 2, i - 1, i))


# ── 量 ──

def vol_ratio_prev(bars, i):
    return bars[i]["v"] / max(bars[i - 1]["v"], 1) if i > 0 else 0


def bullish_reversal(bars, i):
    """回傳今天出現的低檔轉強型態名稱（沒有則空 list）"""
    names = []
    if bull_engulf(bars, i):
        names.append("長紅吞噬")
    if bull_pierce(bars, i):
        names.append("長紅貫穿")
    if piercing_line(bars, i):
        names.append("長紅覆蓋（旭日東升）")
    if morning_star(bars, i):
        names.append("晨星")
    if outside_bull(bars, i) and "長紅吞噬" not in names:
        names.append("外含線")
    if bull_harami(bars, i):
        names.append("母子懷抱（光明在望）")
    return names


def bearish_reversal(bars, i):
    names = []
    if bear_engulf(bars, i):
        names.append("長黑吞噬")
    if bear_pierce(bars, i):
        names.append("長黑貫穿")
    if dark_cloud(bars, i):
        names.append("長黑覆蓋（烏雲罩頂）")
    if evening_star(bars, i):
        names.append("夜星")
    if three_line_black(bars, i):
        names.append("三線反黑")
    if bear_harami(bars, i):
        names.append("母子懷抱（不懷好意）")
    return names
