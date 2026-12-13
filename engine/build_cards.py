# -*- coding: utf-8 -*-
"""把《大師規則卡.md》裡的「情境心法卡」「12 口訣」「三師共識」轉成網站用的 site/cards.json。
規則卡更新後重跑一次即可：python3 build_cards.py <規則卡路徑>"""

import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_SRC = os.path.join(HERE, "..", "..", "..", "..", "200_Reference", "投資大師書庫", "大師規則卡.md")
OUT = os.path.join(HERE, "..", "site", "cards.json")


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_SRC
    text = open(src, encoding="utf-8").read()
    situations, cur = [], None
    part = text.split("# 🗣️ 情境心法卡", 1)[1]
    for line in part.splitlines():
        m = re.match(r"^## (\S+) 情境 \d+：(.+?)【(.+?)】", line)
        if m:
            cur = {"emoji": m.group(1), "title": m.group(2), "tag": m.group(3), "items": []}
            situations.append(cur)
            continue
        if line.startswith("## "):
            cur = None
        m = re.match(r"^- (★|◇|⚖️)\s*(.+)$", line)
        if cur is not None and m:
            body = m.group(2).replace("**", "")
            txt, _, srcref = body.rpartition("──")
            if not txt:
                txt, srcref = body, ""
            kind = {"★": "quote", "◇": "idea", "⚖️": "balance"}[m.group(1)]
            cur["items"].append({"kind": kind, "text": txt.strip(), "src": srcref.strip()})
        elif cur is not None and line.strip().startswith("→") and cur["items"]:
            cur["items"][-1]["text"] += " " + line.strip().replace("**", "")

    consensus = []
    c = part.split("## 🤝 三師共識", 1)[1]
    for line in c.splitlines():
        m = re.match(r"^\d+\. (.+)$", line)
        if m:
            consensus.append(m.group(1).replace("**", ""))

    chants = []
    k = text.split("## M. 朱家泓 12 口訣", 1)[1].split("## N.", 1)[0]
    for line in k.splitlines():
        if line.startswith("- "):
            chants += [x.strip() for x in line[2:].split("｜") if x.strip()]

    out = {"situations": situations, "consensus": consensus, "chants": chants}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    n = sum(len(s["items"]) for s in situations)
    print(f"情境 {len(situations)} 類、心法卡 {n} 張、共識 {len(consensus)} 條、口訣 {len(chants)} 句 → {OUT}")


if __name__ == "__main__":
    main()
