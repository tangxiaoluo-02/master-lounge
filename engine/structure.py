# -*- coding: utf-8 -*-
"""走勢結構：
1. 朱家泓「轉折波」與多空趨勢（頭頭高底底高）
2. 達文熙「箱子」（只看K棒實體＋3日原則，疊箱合併）
"""

from indicators import one_tick_below


# ───────────────────────── 朱家泓：轉折波 ─────────────────────────

def turning_points(bars, ma):
    """以均線（短線 MA5／中線 MA10／長線 MA20）畫轉折波。
    收盤在均線之上的一段 K 棒＝正價群組；收盤跌破均線那天，取「正價群組＋當天」的最高點（含上影線）當作『頭』。
    收盤站上均線那天，取「負價群組＋當天」的最低點（含下影線）當作『底』。
    回傳 [{i: 頭/底所在的K棒, t:'H'/'L', p:價格, c: 被確認的K棒(穿越均線那天)}]"""
    pts = []
    side, gstart = None, None
    for i, b in enumerate(bars):
        m = ma[i]
        if m is None:
            continue
        s = "up" if b["c"] >= m else "dn"
        if side is None:
            side, gstart = s, i
            continue
        if s != side:
            grp = range(gstart, i + 1)
            if side == "up":
                j = max(grp, key=lambda k: bars[k]["h"])
                pts.append({"i": j, "t": "H", "p": bars[j]["h"], "c": i})
            else:
                j = min(grp, key=lambda k: bars[k]["l"])
                pts.append({"i": j, "t": "L", "p": bars[j]["l"], "c": i})
            side, gstart = s, i
    return pts


def trend_at(bars, pts, i):
    """在第 i 根K棒收盤時判斷趨勢：多頭／空頭／盤整。
    依朱家泓：由最後一天收盤往左，和最近的『頭』及最近的『底』比較。"""
    known = [p for p in pts if p["c"] <= i]
    highs = [p for p in known if p["t"] == "H"]
    lows = [p for p in known if p["t"] == "L"]
    info = {"trend": "資料不足", "H1": None, "H2": None, "L1": None, "L2": None}
    if len(highs) < 2 or len(lows) < 2:
        return info
    H1, H2, L1, L2 = highs[-2], highs[-1], lows[-2], lows[-1]
    info.update({"H1": H1, "H2": H2, "L1": L1, "L2": L2})
    c = bars[i]["c"]
    hh, hl = H2["p"] > H1["p"], L2["p"] > L1["p"]
    lh, ll = H2["p"] < H1["p"], L2["p"] < L1["p"]
    if c > H2["p"]:          # 正在創新高
        hh, lh = True, False
    if c < L2["p"]:          # 跌破前低 → 底底低
        hl, ll = False, True
    if hh and hl:
        info["trend"] = "多頭"
    elif lh and ll:
        info["trend"] = "空頭"
    else:
        info["trend"] = "盤整"
    info["hh"], info["hl"], info["lh"], info["ll"] = hh, hl, lh, ll
    return info


# ───────────────────────── 達文熙：箱子 ─────────────────────────

def _bt(b):
    return max(b["o"], b["c"])


def _bb(b):
    return min(b["o"], b["c"])


def find_boxes(bars, merge_gap=10, max_merge_height=0.35, max_box_height=0.40):
    """依達文熙的畫法找出所有箱子。
    - 只看實體上下緣，不看影線、不管紅黑
    - 3日原則：實體上緣出現後 3 天沒再創新高 → 箱頂確立；接著找箱底，3 天沒再創新低 → 箱子成形
    - 收盤突破箱頂且收紅K＝突破；隔天開盤在箱頂下且整天沒站回＝突破失敗（箱頂上修）
    - 收盤跌破箱底＝跌破
    - 新箱子和前一個箱子價格區間重疊（疊箱）→ 合併成大箱子；不重疊往上疊＝堆箱
    回傳 (boxes, breakouts, state)"""
    n = len(bars)
    boxes, breakouts = [], []
    if n < 5:
        return boxes, breakouts, {"state": "none"}

    state = "seek_top"
    ct_v, ct_i = _bt(bars[0]), 0          # 候選箱頂
    top_v = top_i = cb_v = cb_i = None    # 已確立箱頂 / 候選箱底
    pending = None                        # 等待隔天確認的突破

    def start_box(top_v, top_i, bot_v, bot_i, i):
        # 箱子起點：從箱頂往回找，K棒實體仍在箱子範圍內的最早位置（最多回推 30 根）
        s = top_i
        while s - 1 >= 0 and top_i - (s - 1) <= 30 and _bb(bars[s - 1]) >= bot_v and _bt(bars[s - 1]) <= top_v:
            s -= 1
        box = {"top": top_v, "bot": bot_v, "start": s, "end": i, "top_i": top_i, "bot_i": bot_i,
               "parts": 1, "status": "進行中", "kind": "箱子", "made": i, "bot0": bot_v}
        if boxes and box["bot"] > boxes[-1]["top"]:
            box["kind"] = "堆箱（往上疊）"
        boxes.append(box)
        cascade(i)
        return boxes[-1]

    def cascade(i):
        """疊箱：和前一個箱子價格重疊、時間相連 → 合併；合併後若又和更前面的重疊，繼續合併"""
        while len(boxes) >= 2:
            cur, prev = boxes[-1], boxes[-2]
            overlap = cur["bot"] <= prev["top"] and cur["top"] >= prev["bot"]
            new_top, new_bot = max(prev["top"], cur["top"]), min(prev["bot"], cur["bot"])
            too_tall = new_top / new_bot - 1 > max_merge_height   # 一路慢慢墊高的走勢不該合成一個巨型箱子
            if not (overlap and prev["end"] >= cur["start"] - merge_gap) or too_tall:
                break
            prev.update({"top": max(prev["top"], cur["top"]), "bot": min(prev["bot"], cur["bot"]),
                         "end": i, "parts": prev["parts"] + cur["parts"], "status": "進行中",
                         "kind": "合併箱（疊箱）"})
            boxes.pop()

    for i in range(1, n):
        b = bars[i]
        bt, bb = _bt(b), _bb(b)

        # 先處理昨天的突破是否成立
        if pending is not None:
            box = boxes[-1]
            if b["c"] < box["top"]:
                # 隔天收盤又跌回箱子裡＝突破失敗（開低沒站回不可買；已買的會觸及停損）
                pending["result"] = ("突破失敗：隔天開低且沒站回箱頂，不可買進" if b["h"] < box["top"]
                                     else "突破失敗：隔天跌回箱內")
                # 跳空開在箱頂之上的開盤價，會上修箱頂（達文熙：台達電範例）
                # 突破失敗那根紅K的實體上緣（以及隔天跳空在箱頂上的開盤價）會上修箱頂（達文熙：台達電範例 254→258）
                box["top"] = max(box["top"], _bt(bars[pending["i"]]), b["o"])
                box["end"] = i
                breakouts.append(pending)
                pending = None
                state = "in_box"
                cascade(i)
            else:
                pending["result"] = "突破成立"
                breakouts.append(pending)
                box["status"] = "已突破"
                box["end"] = pending["i"]
                pending = None
                state = "seek_top"
                ct_v, ct_i = _bt(bars[i - 1]), i - 1
                # 落到下面 seek_top 繼續處理今天

        if state == "seek_top":
            if bt > ct_v:
                ct_v, ct_i = bt, i
            elif i - ct_i >= 3:
                top_v, top_i = ct_v, ct_i
                seg = range(top_i + 1, i + 1)
                cb_i = min(seg, key=lambda k: _bb(bars[k]))
                cb_v = _bb(bars[cb_i])
                state = "seek_bot"
                if i - cb_i >= 3:   # 剛好已滿足 3 日不破低
                    start_box(top_v, top_i, cb_v, cb_i, i)
                    state = "in_box"
            continue

        if state == "seek_bot":
            if bt > top_v:
                if b["c"] > top_v and b["c"] > b["o"]:
                    # 箱頂已由 3 日原則確立，箱底還沒滿 3 天就收紅突破 → 仍視為箱頂突破（達文熙：圓剛範例）
                    start_box(top_v, top_i, cb_v, cb_i, i - 1)
                    state = "in_box"
                    # 落到下面 in_box 處理今天的突破
                else:                           # 黑K開高 → 重新找箱頂
                    state, ct_v, ct_i = "seek_top", bt, i
                    continue
            elif bb < cb_v:
                cb_v, cb_i = bb, i
                if top_v / cb_v - 1 > max_box_height:
                    # 一路往下殺、超過箱子該有的高度 → 這是下跌段不是箱子，從這裡重新找箱頂
                    state, ct_v, ct_i = "seek_top", bt, i
                continue
            elif i - cb_i >= 3:
                start_box(top_v, top_i, cb_v, cb_i, i)
                state = "in_box"
                continue
            else:
                continue

        if state == "in_box":
            box = boxes[-1]
            box["end"] = i
            if b["c"] > box["top"] and b["c"] > b["o"]:
                pending = {"i": i, "d": b["d"], "box_top": box["top"], "box_bot": box["bot"],
                           "entry": b["c"], "stop": one_tick_below(box["top"]), "result": "待隔天確認"}
                if i == n - 1:
                    breakouts.append(pending)
                    box["status"] = "今日突破"
                    pending = None
            elif b["c"] < box["bot"]:
                box["status"] = "已跌破"
                state, ct_v, ct_i = "seek_top", bt, i
            else:
                changed = False
                if bt > box["top"]:   # 黑K開高、收在箱內 → 箱頂上修
                    box["top"], changed = bt, True
                if bb < box["bot"]:   # 開低走高的紅K → 箱底下修
                    box["bot"], changed = bb, True
                if changed:
                    cascade(i)

    st = {"state": state}
    if state == "seek_bot":
        st["forming"] = {"top": top_v, "top_i": top_i, "bot": cb_v, "bot_i": cb_i}
    return boxes, breakouts, st


def current_box(boxes, state, last_i):
    """目前股價所在（或剛突破）的箱子"""
    if boxes and boxes[-1]["end"] >= last_i - 1 and boxes[-1]["status"] in ("進行中", "今日突破"):
        return boxes[-1]
    return None
