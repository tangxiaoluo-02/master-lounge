# -*- coding: utf-8 -*-
"""三位大師的判斷邏輯。每一條判斷都對應《大師規則卡.md》裡的規則。
輸出用白話文，讓沒有金融背景的人也看得懂。"""

from indicators import rising, one_tick_below, round_tick
from structure import turning_points, trend_at, find_boxes, current_box
import patterns as P

LOT = 1000                 # 1 張 = 1000 股
FEE = 0.001425             # 手續費（未打折）
TAX = 0.003                # 證交稅（賣出時）


def r2(x):
    return None if x is None else round(x, 2)


def loss_per_lot(entry, stop):
    """買 1 張、在停損價賣出，大約會賠多少（含手續費與證交稅）"""
    raw = (entry - stop) * LOT
    cost = entry * LOT * FEE + stop * LOT * (FEE + TAX)
    return int(round(raw)), int(round(raw + cost))


def plan(entry, stop, basis):
    entry, stop = r2(entry), r2(stop)
    raw, total = loss_per_lot(entry, stop)
    return {"entry": entry, "stop": stop, "risk_pct": r2((entry - stop) / entry * 100),
            "loss_per_lot": raw, "loss_per_lot_with_cost": total, "basis": basis}


# ───────────────────────────── 大盤 ─────────────────────────────

def analyze_market(bars, ind):
    i = len(bars) - 1
    pts = turning_points(bars, ind["ma5"])
    t = trend_at(bars, pts, i)
    c, ma20, ma60 = bars[i]["c"], ind["ma20"][i], ind["ma60"][i]
    above20, up20 = c > ma20, rising(ind["ma20"], i)
    bear4 = ind["ma5"][i] < ind["ma10"][i] < ma20 < ma60
    if above20 and up20 and t["trend"] != "空頭":
        light, pos, say = "green", "最多 9 成", "大盤站上月線、月線往上，做多的大前提成立。"
    elif bear4 and t["trend"] == "空頭":
        light, pos, say = "red", "3 成以內", "大盤是空頭，而且均線往下排列（中期空頭），持股要降到 3 成以內。"
    elif t["trend"] == "空頭" or not above20:
        light, pos, say = "orange", "5 成以內", "大盤跌破月線或轉成空頭，持股先降到 5 成以內，新的多單要更挑。"
    else:
        light, pos, say = "yellow", "7 成以內（小龍的折衷建議）", "大盤在盤整，方向還沒出來，進場要更挑剔。"
    return {"date": bars[i]["d"], "close": r2(c), "chg_pct": r2(P.chg(bars, i) * 100),
            "ma20": r2(ma20), "ma60": r2(ma60), "above_ma20": above20, "ma20_up": up20,
            "trend": t["trend"], "light": light, "position": pos, "say": say,
            "ret5": r2((c / bars[i - 5]["c"] - 1) * 100), "ret20": r2((c / bars[i - 20]["c"] - 1) * 100)}


# ───────────────────────────── 個股 ─────────────────────────────

def stage_of(bars, i):
    """粗估目前在上漲的哪個階段（以近 120 日最低點起算的漲幅）"""
    lo = min(b["l"] for b in bars[max(0, i - 120):i + 1])
    up = bars[i]["c"] / lo - 1
    if up < 0.25:
        name = "初升段（或打底）"
    elif up < 0.7:
        name = "主升段"
    else:
        name = "末升段"
    return name, r2(up * 100)


def nearest_resistance(bars, pts, boxes, i, c):
    cands = [p["p"] for p in pts if p["t"] == "H" and p["c"] <= i and p["i"] >= i - 250 and p["p"] > c * 1.01]
    cands += [b["top"] for b in boxes if b["end"] >= i - 250 and b["top"] > c * 1.01]
    return r2(min(cands)) if cands else None


def race_horse(bars, boxes, i):
    """達文熙「賽馬選股法」三條件"""
    res = {"pass": False, "checks": []}
    if i < 250:
        res["checks"].append(("資料不足一年，無法判斷是否突破歷史高點", False))
        return res
    prior = max(b["h"] for b in bars[max(0, i - 750):i - 60])
    recent = max(b["h"] for b in bars[i - 60:i + 1])
    c1 = recent > prior
    res["checks"].append((f"近 3 個月突破先前（約 1～3 年內）的高點 {r2(prior)}", c1))
    box = boxes[-1] if boxes else None
    hi_box = max((b["top"] for b in boxes if b["end"] >= i - 250), default=None)
    active = box and box["end"] >= i - 1 and box["status"] in ("進行中", "今日突破")
    c2 = bool(active and hi_box and box["top"] >= hi_box * 0.97)
    res["checks"].append(("股價在目前最高的那個箱子裡（或剛突破它）", c2))
    c3 = bool(box and c2 and 0.05 <= box["top"] / box["bot"] - 1 <= 0.40)
    res["checks"].append(("在箱子裡活潑地波動（箱子高度 5%～40%）", c3))
    res["pass"] = c1 and c2 and c3
    return res


def black_break(bars, ind, i):
    """朱家泓書 11-1 第 8 種進場位置「突破大量黑K」：多頭上漲一波後（站上上揚的月線），
    大量黑K（量 ≥ 前 5 日均量 1.5 倍）跌破前一天低點或 5 日線，之後 3 天內大量紅K（量 ≥ 昨天 1.3 倍）收盤突破那根黑K的最高點"""
    m20 = ind["ma20"][i]
    if i < 10 or not m20 or bars[i]["c"] < m20 or not rising(ind["ma20"], i):
        return False
    for j in range(i - 3, i):
        bj = bars[j]
        avg5 = sum(bars[k]["v"] for k in range(j - 5, j)) / 5
        if not (bj["c"] < bj["o"] and bj["v"] >= avg5 * 1.5):
            continue
        if not (bj["c"] < bars[j - 1]["l"] or (ind["ma5"][j] and bj["c"] < ind["ma5"][j])):
            continue
        if all(bars[k]["c"] <= bj["h"] for k in range(j + 1, i)) and bars[i]["c"] > bj["h"] and P.vol_ratio_prev(bars, i) >= 1.3:
            return True
    return False


EXP_BLACK = "突破大量黑K（試驗）"


def zhu_core(bars, ind, pts5, i, market_light=None, t_prev=None, t_now=None, extra=False):
    """朱家泓：第 i 天收盤時的進場訊號、犯了哪些戒律、停損價。只用到第 i 天以前的資料（回測也用這個）"""
    b, pb = bars[i], bars[i - 1]
    c = b["c"]
    ma5, ma20 = ind["ma5"][i], ind["ma20"][i]
    K, Kp = ind["k"][i], ind["k"][i - 1]
    vr = P.vol_ratio_prev(bars, i)
    ups = P.up_days(bars, i)
    up_from_low = stage_of(bars, i)[1]
    if t_prev is None:
        t_prev = trend_at(bars, pts5, i - 1)
    if t_now is None:
        t_now = trend_at(bars, pts5, i)
    zhu = {"signal": None, "violations": []}
    body_pct = (b["c"] - b["o"]) / pb["c"]
    k_ok = P.is_red(b) and body_pct >= 0.02 and c > pb["c"]
    v_ok = vr >= 1.3
    neck = t_prev["H2"]["p"] if t_prev.get("H2") else None
    recent_pullback = any(bars[k]["c"] < ind["ma5"][k] for k in range(max(0, i - 8), i) if ind["ma5"][k])

    if k_ok and c > ma5 and c > pb["h"]:
        if t_prev["trend"] in ("盤整", "空頭") and neck and c > neck and v_ok:
            zhu["signal"] = "盤整的突破"
        elif t_prev["trend"] == "多頭" and recent_pullback:
            zhu["signal"] = "回後買上漲"
        elif t_prev["trend"] == "多頭" and neck and c > neck and v_ok:
            zhu["signal"] = "突破前高續攻"
        elif extra and black_break(bars, ind, i):          # 每日才看；回測的主要三訊號不含它（它在試驗回測裡另外算）
            zhu["signal"] = EXP_BLACK

    # 進場 10 大戒律＋短線守則
    V = zhu["violations"]
    if ma20 and c < ma20:
        V.append("股價還在月線（20日均線）之下，勿做多（戒律 1、5）")
    if ups >= 3:
        V.append(f"已經連漲 {ups} 天，上漲第 3 根以上不追高（戒律 2）")
    if K and K > 80 and ind["bias20"][i] and ind["bias20"][i] > 10 and vr < 1 and c > pb["c"]:
        V.append("價漲量縮＋KD 高檔＋乖離大，勿進場（戒律 3）")
    if t_prev["trend"] == "多頭" and t_now["trend"] != "多頭":
        V.append("回檔跌破前低，多頭架構被破壞（戒律 6）")
    if t_now["trend"] == "盤整" and zhu["signal"] != "盤整的突破":
        V.append("目前在盤整區內，勿進場（戒律 7）")
    if t_now["trend"] == "空頭":
        V.append("空頭趨勢中的反彈，勿做多（戒律 8）")
    if ups >= 3 and c / bars[i - 3]["c"] - 1 > 0.15 and vr >= 1.5:
        V.append("連續急漲後的高檔大量長紅，勿追（戒律 9）")
    if P.is_black(b):
        V.append("今天收黑K，不是做多的進場K棒（戒律 10）")
    if P.is_red(b) and (b["h"] - b["c"]) > (b["h"] - b["l"]) / 2:
        V.append("紅K上影線超過一半，先不買，看隔天（短線守則 10）")
    if K is not None and Kp is not None and K < Kp and zhu["signal"]:
        V.append("KD 的 K 值往下，等 K 值翻上再買（短線守則 9）")
    if up_from_low >= 90:
        V.append(f"從近期低點已上漲約 {up_from_low}%（接近 1 倍），只適合短線、守 5 日線")
    if ind["bias20"][i] and ind["bias20"][i] > 15:
        V.append(f"股價離月線太遠（乖離 {r2(ind['bias20'][i])}%），等乖離修正再說")
    if market_light in ("orange", "red"):
        V.append("大盤在月線之下或空頭，做多的大前提不成立")

    if zhu["signal"]:
        dist = (c - b["l"]) / c
        if dist < 0.05:
            lows = [p["p"] for p in pts5 if p["t"] == "L" and p["c"] <= i and p["p"] < c]
            swing = lows[-1] if lows else min(x["l"] for x in bars[i - 10:i + 1])
            stop, basis = swing, "進場紅K低點離進場價不到 5%，改守「上漲轉折的最低點」"
        else:
            stop, basis = b["l"], "守進場紅K的最低點"
        if (c - stop) / c > 0.10:
            stop, basis = c * 0.9, basis + "；但距離超過 10%，改用最大停損 10%（朱家泓：停損不超過 10%）"
        zhu["stop"], zhu["basis"] = round_tick(stop), basis
    zhu["body_pct"] = body_pct
    return zhu


def analyze_stock(bars, ind, market=None, rel=None):
    """回傳一檔股票的完整會診結果。market＝大盤分析；rel＝相對強弱（由 run.py 算好傳進來）"""
    i = len(bars) - 1
    b, pb = bars[i], bars[i - 1]
    c = b["c"]
    ma5, ma10, ma20, ma60 = (ind[k][i] for k in ("ma5", "ma10", "ma20", "ma60"))
    K, Kp = ind["k"][i], ind["k"][i - 1]

    pts5 = turning_points(bars, ind["ma5"])
    pts10 = turning_points(bars, ind["ma10"])
    t_now = trend_at(bars, pts5, i)
    t_prev = trend_at(bars, pts5, i - 1)
    t_mid = trend_at(bars, pts10, i)
    boxes, breakouts, bstate = find_boxes(bars)

    align3 = None not in (ma5, ma10, ma20) and ma5 > ma10 > ma20 and all(rising(ind[k], i) for k in ("ma5", "ma10", "ma20"))
    align4 = align3 and ma60 is not None and ma20 > ma60 and rising(ind["ma60"], i)
    bear3 = None not in (ma5, ma10, ma20) and ma5 < ma10 < ma20
    ma_text = "4 線多頭排列" if align4 else "3 線多頭排列" if align3 else "空頭排列" if bear3 else "均線糾結或混亂"
    stage, up_from_low = stage_of(bars, i)
    ups = P.up_days(bars, i)
    vr = P.vol_ratio_prev(bars, i)
    bull_pat = P.bullish_reversal(bars, i)
    bear_pat = P.bearish_reversal(bars, i)

    # ═════════ 朱家泓 ═════════
    zc = zhu_core(bars, ind, pts5, i, market["light"] if market else None, t_prev, t_now, extra=True)
    zhu = {"master": "朱家泓", "say": [], "violations": zc["violations"], "signal": zc["signal"], "plan": None}
    V, body_pct = zc["violations"], zc["body_pct"]
    if zhu["signal"]:
        c = b["c"]
        zhu["plan"] = plan(c, zc["stop"], zc["basis"])
        zhu["plan"]["alt_stop_5pct"] = r2(round_tick(c * 0.95))
        zhu["plan"]["target"] = nearest_resistance(bars, pts10, boxes, i, c)

    # 白話評語
    zhu["trend"] = t_now["trend"]
    if zhu["signal"] == "盤整的突破":
        zhu["say"].append("今天帶量收盤突破盤整的上頸線，朱老師視為「多頭確認」。")
    if zhu["signal"] == EXP_BLACK:
        zhu["say"].append("🧪 今天出現「突破大量黑K」：前幾天的大量黑K沒有讓股價走弱，今天大量紅K收復它的最高點（書中 11-1 第 8 種進場位置）。這是試驗訊號，過去成績可到「回測」頁查。")
    if zhu["signal"] and align4:
        zhu["say"].append("✅ 均線 4 線多頭排列：回測顯示，朱老師的訊號加上這個條件，平均成績明顯比較好。")
    zhu["say"].append(f"短線趨勢：{t_now['trend']}（{'頭頭高、底底高' if t_now['trend']=='多頭' else '頭頭低、底底低' if t_now['trend']=='空頭' else '不是多頭也不是空頭'}）；中線趨勢：{t_mid['trend']}。")
    zhu["say"].append(f"均線：{ma_text}；位置：{stage}（離近半年低點 +{up_from_low}%）。")
    if zhu["signal"] and not V:
        zhu["verdict"] = "可進場"
        zhu["say"].append(f"今天出現「{zhu['signal']}」的進場訊號：紅K實體 {r2(body_pct*100)}%、量是昨天的 {r2(vr)} 倍、收盤站上 5 日線並突破昨天高點，條件都符合。")
    elif zhu["signal"]:
        zhu["verdict"] = "有訊號但犯戒律"
        zhu["say"].append(f"今天有「{zhu['signal']}」的樣子，但犯了 {len(V)} 條戒律，朱老師會說：再等等。")
    elif t_now["trend"] == "多頭" and align3:
        zhu["verdict"] = "觀察"
        zhu["say"].append("多頭架構還在，等「回檔不破前低、再出現帶量紅K站上 5 日線」的位置再進場（回後買上漲）。")
    else:
        zhu["verdict"] = "不宜"
        zhu["say"].append("目前不是朱老師的做多位置。依淘汰法，先刪掉。")
    if bear_pat:
        zhu["say"].append(f"⚠️ 今天出現高檔轉弱訊號：{'、'.join(bear_pat)}。手上有的話要提高警覺。")
    if bull_pat:
        zhu["say"].append(f"今天出現轉強K線組合：{'、'.join(bull_pat)}。")

    # ═════════ 達文熙（箱子） ═════════
    da = {"master": "達文熙", "say": [], "signal": None, "plan": None}
    race = race_horse(bars, boxes, i)
    da["race"] = race
    cur = current_box(boxes, bstate, i)
    today_bo = [x for x in breakouts if x["i"] == i]
    if cur:
        pos = (c - cur["bot"]) / max(cur["top"] - cur["bot"], 1e-9)
        da["box"] = {"top": cur["top"], "bot": cur["bot"], "kind": cur["kind"], "height_pct": r2((cur["top"] / cur["bot"] - 1) * 100),
                     "pos_pct": r2(pos * 100), "status": cur["status"]}
    else:
        da["box"] = None
    if today_bo:
        x = today_bo[0]
        da["signal"] = "箱頂突破"
        da["plan"] = plan(x["entry"], x["stop"], f"箱頂 {x['box_top']} 往下一檔（突破後不允許再跌回箱子）")
        da["plan"]["note"] = "書中作法：隔天買進；如果隔天開盤就跌回箱頂下、整天沒站回去，就不能買。"
    elif cur and P.is_red(b) and bull_pat and b["o"] <= cur["bot"] + 0.25 * (cur["top"] - cur["bot"]):
        da["signal"] = "箱底反彈"
        da["plan"] = plan(c, b["o"], "反轉紅K的開盤價")
    da["verdict"] = ("可進場" if da["signal"] and race["pass"] else
                     "有訊號但不符賽馬" if da["signal"] else
                     "觀察" if race["pass"] else "不宜")
    if da["box"]:
        bx = da["box"]
        where = ("已經收盤突破箱頂" if c > bx["top"] else
                 "在箱子上半部" if bx["pos_pct"] >= 50 else "在箱子下半部，靠近箱底" if bx["pos_pct"] <= 25 else "在箱子下半部")
        da["say"].append(f"目前的箱子：{bx['bot']}～{bx['top']}（{bx['kind']}，高度 {bx['height_pct']}%），股價{where}。")
    else:
        da["say"].append("目前沒有成形的箱子（可能剛突破或剛跌破，正在形成新箱子）。")
    if race["pass"]:
        da["say"].append("符合賽馬選股法：它是領先群裡的馬。")
    else:
        miss = [t for t, ok in race["checks"] if not ok]
        da["say"].append("不符合賽馬選股法，還差這幾項：" + "；".join("✗ " + m for m in miss) + "。")
    if da["signal"] == "箱頂突破":
        da["say"].append(f"今天收紅K突破箱頂！停損設在箱頂往下一檔 {da['plan']['stop']}，跌回箱子就證明看錯了。")
    elif da["signal"] == "箱底反彈":
        da["say"].append(f"在箱底出現轉強K線（{'、'.join(bull_pat)}），可用箱底反彈策略，停損設在這根紅K的開盤價 {da['plan']['stop']}。")
    elif cur:
        da["say"].append(f"等收盤用紅K突破箱頂 {cur['top']} 再說，沒突破前不預測。")

    # ═════════ 張捷（相對強弱、換股） ═════════
    zj = {"master": "張捷", "say": []}
    if rel:
        zj.update(rel)
        s, m, sec = rel.get("ret20"), rel.get("mkt_ret20"), rel.get("sec_ret20")
        if s is not None and m is not None:
            sec_txt = f"，同族群（{rel.get('industry')}）平均 {sec:+.1f}%" if sec is not None else ""
            zj["say"].append(f"近 20 天：這檔 {s:+.1f}%，大盤 {m:+.1f}%{sec_txt}。")
        if rel.get("sec_rank") and rel.get("in_sec_rank"):
            zj["say"].append(f"族群強弱排名：{rel['industry']} 在 {rel['sec_total']} 個族群中排第 {rel['sec_rank']} 名；這檔在族群內排第 {rel['in_sec_rank']}/{rel['in_sec_total']} 名。")
        have = s is not None and m is not None and sec is not None
        strong = have and s > m + 2 and s > sec + 2       # 至少贏 2 個百分點才算「強」
        weak = have and s < m - 2 and s < sec - 2
        zj["strength"] = "強勢" if strong else "弱勢" if weak else "中性"
        if strong and s > 0:
            zj["say"].append("比大盤強、也比同族群強，而且是上漲的：站在風口上。")
        elif strong:
            zj["say"].append("雖然也在跌，但跌得比大盤和同族群少，相對抗跌（漲時重勢，跌時重質）。")
        elif weak:
            zj["say"].append("比大盤弱、也比同族群弱。如果手上有這檔，問問自己：「當初買進的理由還在嗎？」")
        # 張捷看的是近 20 天；今天單日大漲大跌（±5% 以上）時補一句，避免和今天的表現對不上
        day = P.chg(bars, i) * 100
        if abs(day) >= 5:
            word = "大跌" if day < 0 else "大漲"
            if (day < 0 and strong) or (day > 0 and weak):
                turn = f"和上面「近 20 天{'相對強' if strong else '相對弱'}」的判斷方向相反；如果接下來幾天延續，相對強弱可能會翻轉。"
            elif strong or weak:
                turn = f"方向和「近 20 天{'相對強' if strong else '相對弱'}」一致，強弱的差距可能會再拉大。"
            else:
                turn = f"可能是轉{'弱' if day < 0 else '強'}的開始，接下來幾天要觀察能不能{'止跌' if day < 0 else '延續'}。"
            zj["say"].append(f"⚠️ 今天單日{word} {day:+.1f}%：以上是看近 20 天，今天這一根{turn}")
    zj["say"].append("提醒：張捷重視產業與基本面（新產品、新市場、寡占、高成長、國際大客戶，有 3 項才及格），這部分要自己再查。")

    # ═════════ 會客室總評 ═════════
    ok = [m["master"] for m in (zhu, da) if m["verdict"] == "可進場"]
    if len(ok) == 2:
        summary = "兩位技術派大師都說可以，列入明日進場計畫（記得先設好停損）。"
    elif ok:
        summary = f"{ok[0]}的方法說可以，另一位還沒點頭。可以小量試單，或等條件更完整。"
    elif zhu["signal"] or da["signal"]:
        summary = "有進場訊號，但被戒律或選股條件擋下來。紀律比機會重要，先觀察。"
    elif zhu["verdict"] == "觀察" or da["verdict"] == "觀察":
        summary = "體質不錯，但今天不是進場位置。放進觀察名單，等訊號。"
    else:
        summary = "目前不是大師們會出手的股票。"

    tags = []
    if zhu["signal"] or da["signal"]:
        tags.append("選股")
    if up_from_low >= 50 or race["pass"]:
        tags.append("追高")
    if not tags:
        tags.append("等待")

    return {
        "date": b["d"], "close": r2(c), "chg_pct": r2(P.chg(bars, i) * 100), "vol": b["v"],
        "vol_ratio": r2(vr), "trend": t_now["trend"], "trend_mid": t_mid["trend"], "ma_text": ma_text, "ma4": bool(align4),
        "stage": stage, "up_from_low": up_from_low, "patterns_bull": bull_pat, "patterns_bear": bear_pat,
        "zhu": zhu, "da": da, "zhang": zj, "summary": summary, "tags": tags,
        "_pts5": pts5, "_boxes": boxes, "_breakouts": breakouts,
    }
