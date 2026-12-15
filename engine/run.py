# -*- coding: utf-8 -*-
"""每天收盤後執行：抓全部上市櫃股票 → 算指標、箱子、轉折波 → 三位大師會診 → 輸出 JSON 給網站。

用法：
  python3 run.py                 # 全部股票
  python3 run.py --limit 50      # 只跑前 50 檔（測試用）
  python3 run.py --codes 2330,2303
輸出到 ../site/data/
"""

import argparse
import json
import os
import sys
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime

from data_sources import fetch_stock_list, fetch_history, TW
from indicators import compute_all
from masters import analyze_stock, analyze_market, r2
from indicators import one_tick_below
import backtest as BT
import lab as LAB

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "site", "data")
KEEP_BARS = 260          # 網頁上畫的 K 棒數（約一年）
MIN_BARS = 130


def fetch_one(s):
    sym = f"{s['code']}.{s['market']}"
    for attempt in range(3):
        try:
            return s, fetch_history(sym, "3y")
        except Exception as e:
            err = e
            time.sleep(2 + attempt * 3)
    return s, None


def compact_bars(bars):
    return [[b["d"], b["o"], b["h"], b["l"], b["c"], b["v"]] for b in bars]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--codes", default="")
    ap.add_argument("--workers", type=int, default=8)
    args = ap.parse_args()

    os.makedirs(os.path.join(OUT, "stocks"), exist_ok=True)
    t0 = time.time()

    # 1. 大盤
    tw_bars = fetch_history("^TWII", "3y")
    tw_ind = compute_all(tw_bars)
    market = analyze_market(tw_bars, tw_ind)
    print(f"大盤 {market['date']} {market['close']} 趨勢 {market['trend']} 燈號 {market['light']}", flush=True)
    # 回測用：每一天收盤時的大盤燈號（只用當天以前的資料）
    lights = {tw_bars[k]["d"]: analyze_market(tw_bars[:k + 1], tw_ind)["light"] for k in range(80, len(tw_bars))}
    light_of = lights.get

    # 2. 股票清單
    stocks = fetch_stock_list()
    if args.codes:
        want = set(args.codes.split(","))
        stocks = [s for s in stocks if s["code"] in want]
    if args.limit:
        stocks = stocks[:args.limit]
    print(f"股票數：{len(stocks)}", flush=True)

    # 3. 抓歷史股價（多執行緒）
    hist = {}
    failed = []
    with ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = [ex.submit(fetch_one, s) for s in stocks]
        for n, f in enumerate(as_completed(futs), 1):
            s, bars = f.result()
            if bars and len(bars) >= MIN_BARS:
                hist[s["code"]] = (s, bars)
            else:
                failed.append(s["code"])
            if n % 200 == 0:
                print(f"  已抓 {n}/{len(stocks)}（{int(time.time()-t0)} 秒）", flush=True)
    last_date = market["date"]
    # 只分析「今天有交易」的股票（停牌、資料沒更新的略過分析，但仍可查）
    print(f"抓到 {len(hist)} 檔，失敗或資料太少 {len(failed)} 檔", flush=True)

    # 4. 族群強弱（等權平均報酬）
    def ret(bars, n):
        return (bars[-1]["c"] / bars[-1 - n]["c"] - 1) * 100 if len(bars) > n else None

    sec = defaultdict(list)
    for code, (s, bars) in hist.items():
        r20, r5 = ret(bars, 20), ret(bars, 5)
        if r20 is not None and bars[-1]["d"] == last_date:
            sec[s["industry"]].append((code, r20, r5))
    sec_stats = []
    for name, rows in sec.items():
        if len(rows) < 3:
            continue
        sec_stats.append({"industry": name, "n": len(rows),
                          "ret20": r2(sum(r[1] for r in rows) / len(rows)),
                          "ret5": r2(sum(r[2] for r in rows) / len(rows)),
                          "up_ratio": r2(sum(1 for r in rows if r[2] > 0) / len(rows) * 100)})
    sec_stats.sort(key=lambda x: -x["ret20"])
    for k, x in enumerate(sec_stats, 1):
        x["rank"] = k
        x["vs_mkt"] = "強於大盤" if x["ret20"] > market["ret20"] else "弱於大盤"
    sec_map = {x["industry"]: x for x in sec_stats}
    in_sec_rank = {}
    for name, rows in sec.items():
        for k, (code, r20, _) in enumerate(sorted(rows, key=lambda r: -r[1]), 1):
            in_sec_rank[code] = (k, len(rows))

    # 5. 個股會診＋輸出
    lab = LAB.Lab(tw_bars)
    index, screen, board, prep_da, prep_zhu, all_trades = [], [], [], [], [], []
    for code, (s, bars) in hist.items():
        ind = compute_all(bars)
        sm = sec_map.get(s["industry"], {})
        rel = {"industry": s["industry"], "ret20": r2(ret(bars, 20)), "ret5": r2(ret(bars, 5)),
               "mkt_ret20": market["ret20"], "sec_ret20": sm.get("ret20"),
               "sec_rank": sm.get("rank"), "sec_total": len(sec_stats)}
        if code in in_sec_rank:
            rel["in_sec_rank"], rel["in_sec_total"] = in_sec_rank[code]
        try:
            a = analyze_stock(bars, ind, market, rel)
        except Exception as e:
            print(f"  分析失敗 {code}: {e}", file=sys.stderr)
            continue
        # last=True：連今天的訊號也算出來（給實驗室「今日符合」），今天的訊號不進回測統計
        F = LAB.bb_feats(bars, ind)
        trades = BT.backtest_da(bars, a["_breakouts"], a["_boxes"], light_of, ind, last=True) + BT.backtest_zhu(bars, ind, a["_pts5"], light_of, last=True)
        exp_trades = (BT.backtest_zhu_exp(bars, ind, a["_pts5"], light_of, last=True) + BT.backtest_da_bottom(bars, ind, a["_boxes"], light_of, last=True)
                      + LAB.backtest_bb(bars, ind, a["_pts5"], light_of, F, last=True)
                      + LAB.backtest_ext(bars, ind, light_of, F, lab.mclose, last=True))
        fresh = bars[-1]["d"] == last_date
        lab.collect(s, bars, ind)
        for tr in trades + exp_trades:
            lab.add(s, bars, ind, F, a["_pts5"], tr, fresh)
        trades = [t for t in trades if t["si"] < len(bars) - 1]
        exp_trades = [t for t in exp_trades if t["si"] < len(bars) - 1]
        for tr in trades + exp_trades:   # 試驗訊號只進回測統計，不放進個股頁
            all_trades.append(dict(BT.slim(tr), code=code, name=s["name"], light=tr["light"], hold=tr.get("hold")))
        off = max(0, len(bars) - KEEP_BARS)
        view = bars[off:]
        boxes = [{"s": bars[max(bx["start"], off)]["d"], "e": bars[bx["end"]]["d"], "top": bx["top"], "bot": bx["bot"],
                  "kind": bx["kind"], "status": bx["status"]}
                 for bx in a.pop("_boxes") if bx["end"] >= off]
        pts = [[bars[p["i"]]["d"], p["t"], p["p"]] for p in a.pop("_pts5") if p["i"] >= off]
        bos = [{"d": x["d"], "top": x["box_top"], "entry": x["entry"], "stop": x["stop"], "result": x["result"]}
               for x in a.pop("_breakouts") if x["i"] >= off]
        doc = {"code": code, "name": s["name"], "market": s["market"], "industry": s["industry"],
               "bars": compact_bars(view), "boxes": boxes, "pivots": pts, "breakouts": bos, "analysis": a,
               "trades": [BT.slim(tr) for tr in trades]}
        with open(os.path.join(OUT, "stocks", f"{code}.json"), "w", encoding="utf-8") as f:
            json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))

        stale = bars[-1]["d"] != last_date
        index.append([code, s["name"], s["industry"], s["market"]])
        liquid = bars[-1]["v"] >= 1000 and bars[-1]["c"] >= 5      # 朱家泓：去除成交量少於 1000 張、股價低於 5 元
        if stale:
            continue
        Z, D = a["zhu"], a["da"]
        best = D["plan"] or Z["plan"]
        bx = D["box"]
        board.append([code, s["name"], s["industry"], s["market"], a["close"], a["chg_pct"], rel["ret5"], rel["ret20"],
                      a["vol"], a["vol_ratio"], a["trend"], Z["signal"], Z["verdict"], D["signal"], D["verdict"],
                      D["race"]["pass"], a["zhang"].get("strength"), bx["pos_pct"] if bx else None,
                      r2((bx["top"] / a["close"] - 1) * 100) if bx else None,
                      best["risk_pct"] if best else None, best["loss_per_lot_with_cost"] if best else None, liquid, a["ma4"]])
        if not liquid:
            continue
        # 準備名單：快突破的賽馬箱子（達文熙：好機會要先準備）
        if bx and bx["status"] == "進行中" and D["race"]["pass"] and bx["top"] * 0.95 <= a["close"] <= bx["top"]:
            stop = one_tick_below(bx["top"])
            prep_da.append({"code": code, "name": s["name"], "industry": s["industry"], "close": a["close"],
                            "chg_pct": a["chg_pct"], "top": bx["top"], "bot": bx["bot"], "height": bx["height_pct"],
                            "to_top": r2((bx["top"] / a["close"] - 1) * 100), "stop_if": stop,
                            "strength": a["zhang"].get("strength"), "sec_rank": rel.get("sec_rank"), "trend": a["trend"], "ma4": a["ma4"]})
        # 朱家泓觀察：多頭架構還在，等回檔後再上漲
        if Z["verdict"] == "觀察":
            prep_zhu.append({"code": code, "name": s["name"], "industry": s["industry"], "close": a["close"],
                             "chg_pct": a["chg_pct"], "ret20": rel["ret20"], "ma_text": a["ma_text"],
                             "stage": a["stage"], "strength": a["zhang"].get("strength"), "sec_rank": rel.get("sec_rank"), "ma4": a["ma4"]})
        zs, ds = a["zhu"]["signal"], a["da"]["signal"]
        if zs or ds:
            best = None
            for m in (a["da"], a["zhu"]):
                if m["plan"] and (best is None or m["verdict"] == "可進場"):
                    best = m
            screen.append({
                "code": code, "name": s["name"], "industry": s["industry"], "close": a["close"],
                "chg_pct": a["chg_pct"], "vol": a["vol"], "vol_ratio": a["vol_ratio"],
                "zhu": {"signal": zs, "verdict": a["zhu"]["verdict"], "violations": len(a["zhu"]["violations"]),
                        "plan": a["zhu"]["plan"]},
                "da": {"signal": ds, "verdict": a["da"]["verdict"], "race": a["da"]["race"]["pass"], "plan": a["da"]["plan"]},
                "strength": a["zhang"].get("strength"), "sec_rank": rel.get("sec_rank"),
                "summary": a["summary"], "ma4": a["ma4"],
                "score": (2 if a["zhu"]["verdict"] == "可進場" else 0) + (2 if a["da"]["verdict"] == "可進場" else 0)
                         + (1 if a["zhang"].get("strength") == "強勢" else 0)
                         + (1 if (rel.get("sec_rank") or 99) <= 3 else 0)
                         + (1 if a["ma4"] else 0),          # 回測：加上均線 4 線多排，成績明顯較好
            })
    screen.sort(key=lambda x: (-x["score"], -(x["vol_ratio"] or 0)))
    prep_da.sort(key=lambda x: x["to_top"])
    prep_zhu.sort(key=lambda x: -(x["ret20"] or 0))
    cols = ["code", "name", "industry", "market", "close", "chg", "ret5", "ret20", "vol", "vr", "trend", "zsig", "zv",
            "dsig", "dv", "race", "strength", "boxpos", "to_top", "risk", "loss", "liquid", "ma4"]

    # 回測彙總
    bt = {"summary": BT.summarize(all_trades), "by_signal": BT.by_signal(all_trades), "cost_pct": round(BT.COST * 100, 3),
          "from": min((t["d"] for t in all_trades), default=None), "to": last_date,
          "recent": sorted([t for t in all_trades if t["ok"] and t["s"] in ("da", "zhu")], key=lambda t: t["d"], reverse=True)[:60],
          "holding": sorted([t for t in all_trades if t["ok"] and t["s"] in ("da", "zhu") and t["reason"] == "持有中"], key=lambda t: t["d"], reverse=True)}
    for t in bt["recent"] + bt["holding"]:
        t.pop("hold", None)
    print("回測：" + "；".join(f"{x['name']} {x.get('closed')}筆 勝率{x.get('win_rate')}% 平均{x.get('avg_ret')}%" for x in bt["summary"]), flush=True)
    index.sort()

    meta = {"updated": datetime.now(TW).strftime("%Y-%m-%d %H:%M"), "trade_date": last_date,
            "n_stocks": len(index), "n_failed": len(failed), "seconds": int(time.time() - t0)}
    lab.finalize()
    lab_index, lab_files, lab_today = lab.dump(meta["updated"], last_date)
    os.makedirs(os.path.join(OUT, "lab"), exist_ok=True)
    for k, obj in lab_files.items():
        with open(os.path.join(OUT, "lab", f"s{k}.json"), "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    print(f"實驗室事件庫：{lab_index['n']} 筆，今日訊號 {len(lab_today['rows'])} 筆", flush=True)
    for name, obj in (("lab/index", lab_index), ("lab_today", lab_today), ("market", {"market": market, "sectors": sec_stats}), ("screen", screen),
                      ("index", index), ("meta", meta), ("board", {"cols": cols, "rows": board}),
                      ("prep", {"da": prep_da, "zhu": prep_zhu}), ("backtest", bt)):
        with open(os.path.join(OUT, f"{name}.json"), "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    print(f"完成：{len(index)} 檔，篩選榜 {len(screen)} 檔，耗時 {meta['seconds']} 秒", flush=True)


if __name__ == "__main__":
    main()
