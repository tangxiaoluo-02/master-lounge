# -*- coding: utf-8 -*-
"""用《箱子戰法》書中的實戰範例，驗證箱子演算法算出來的結果和書上一不一樣。"""

import sys
from datetime import datetime, timezone, timedelta
from data_sources import fetch_history
from structure import find_boxes

TW = timezone(timedelta(hours=8))

# (股票, 起, 迄, 書上的突破日, 書上的箱頂, 書上的進場價, 書上的停損價)
CASES = [
    ("2303.TW", "2020-03-01", "2020-12-31", "2020-09-28", 27.00, 27.5, 26.95),
    ("3515.TW", "2019-10-01", "2020-09-30", "2020-05-21", 129.0, 142.0, 128.5),
    ("3515.TW", "2019-10-01", "2020-09-30", "2020-07-06", 151.0, 158.0, 150.5),
    ("2308.TW", "2020-03-01", "2021-03-31", "2020-12-30", 258.0, 260.0, 257.5),
    ("2417.TW", "2020-01-01", "2020-10-31", "2020-06-30", 33.62, 36.25, 33.55),
]


def ts(s):
    return int(datetime.strptime(s, "%Y-%m-%d").replace(tzinfo=TW).timestamp())


def main():
    cache = {}
    ok = 0
    for sym, a, z, day, top, entry, stop in CASES:
        key = (sym, a, z)
        if key not in cache:
            cache[key] = fetch_history(sym, period1=ts(a), period2=ts(z))
        bars = cache[key]
        boxes, bos, _ = find_boxes(bars)
        hit = [x for x in bos if x["d"] == day]
        print(f"\n=== {sym} 書上：{day} 突破箱頂 {top}，進場 {entry}，停損 {stop}")
        if hit:
            h = hit[0]
            good = abs(h["box_top"] - top) < 0.01 and abs(h["stop"] - stop) < 0.01
            ok += good
            print(f"  程式：箱頂 {h['box_top']}  箱底 {h['box_bot']}  進場 {h['entry']}  停損 {h['stop']}  {h['result']}  {'✅ 一致' if good else '⚠️ 有差異'}")
        else:
            print("  程式：當天沒有偵測到突破 ⚠️")
            near = [x for x in bos if abs((datetime.strptime(x['d'], '%Y-%m-%d') - datetime.strptime(day, '%Y-%m-%d')).days) < 40]
            for x in near:
                print(f"    附近的突破：{x['d']} 箱頂 {x['box_top']} 停損 {x['stop']} {x['result']}")
            for bx in boxes:
                if abs((datetime.strptime(bars[bx['end']]['d'], '%Y-%m-%d') - datetime.strptime(day, '%Y-%m-%d')).days) < 60:
                    print(f"    箱子：{bars[bx['start']]['d']}~{bars[bx['end']]['d']} 頂 {bx['top']} 底 {bx['bot']} {bx['kind']} {bx['status']}")
    print(f"\n一致：{ok}/{len(CASES)}")


if __name__ == "__main__":
    main()
