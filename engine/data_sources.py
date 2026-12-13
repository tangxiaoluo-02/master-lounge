# -*- coding: utf-8 -*-
"""資料來源：證交所／櫃買中心公開 API（股票清單、產業別）＋ Yahoo Finance（歷史日K）。
純標準庫，不需要安裝套件。"""

import json
import os
import ssl
import time
import urllib.request
import urllib.error
from datetime import datetime, timezone, timedelta

TW = timezone(timedelta(hours=8))
UA = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"}


def _ssl_context():
    """證交所的憑證缺少 Subject Key Identifier，Python 3.13+ 預設的嚴格模式會擋。
    這裡只關掉「嚴格格式檢查」這一項，憑證鏈與網域仍照常驗證。"""
    cafile = None
    for p in ("/etc/ssl/cert.pem", "/etc/ssl/certs/ca-certificates.crt"):
        if os.path.exists(p):
            cafile = p
            break
    ctx = ssl.create_default_context(cafile=cafile)
    if hasattr(ssl, "VERIFY_X509_STRICT"):
        ctx.verify_flags &= ~ssl.VERIFY_X509_STRICT
    return ctx


CTX = _ssl_context()


def http_json(url, timeout=20, retries=3):
    last = None
    for i in range(retries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:  # 網路錯誤就重試，最後一次仍失敗才往外丟
            last = e
            time.sleep(1.5 * (i + 1))
    raise last


# 證交所／櫃買共用的產業別代碼
INDUSTRY = {
    "01": "水泥", "02": "食品", "03": "塑膠", "04": "紡織纖維", "05": "電機機械",
    "06": "電器電纜", "08": "玻璃陶瓷", "09": "造紙", "10": "鋼鐵", "11": "橡膠",
    "12": "汽車", "14": "建材營造", "15": "航運", "16": "觀光餐旅", "17": "金融保險",
    "18": "貿易百貨", "19": "綜合", "20": "其他", "21": "化學", "22": "生技醫療",
    "23": "油電燃氣", "24": "半導體", "25": "電腦週邊", "26": "光電", "27": "通信網路",
    "28": "電子零組件", "29": "電子通路", "30": "資訊服務", "31": "其他電子",
    "32": "文化創意", "33": "農業科技", "34": "電子商務", "35": "綠能環保",
    "36": "數位雲端", "37": "運動休閒", "38": "居家生活", "80": "管理股票",
}


def fetch_stock_list():
    """回傳 [{code, name, market('TW'上市/'TWO'上櫃), industry}]，只收一般普通股（4 碼數字）。"""
    out = []
    for row in http_json("https://openapi.twse.com.tw/v1/opendata/t187ap03_L"):
        code = row.get("公司代號", "").strip()
        if len(code) == 4 and code.isdigit():
            out.append({"code": code, "name": row.get("公司簡稱", "").strip(), "market": "TW",
                        "industry": INDUSTRY.get(row.get("產業別", "").strip(), "其他")})
    for row in http_json("https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O"):
        code = row.get("SecuritiesCompanyCode", "").strip()
        if len(code) == 4 and code.isdigit():
            out.append({"code": code, "name": row.get("CompanyAbbreviation", "").strip(), "market": "TWO",
                        "industry": INDUSTRY.get(row.get("SecuritiesIndustryCode", "").strip(), "其他")})
    return out


def fetch_history(symbol, rng="2y", period1=None, period2=None):
    """Yahoo 日K。symbol 例：'2303.TW'、'6237.TWO'、'^TWII'。
    回傳 bars = [{d:'YYYY-MM-DD', o,h,l,c, v(張)}]，自動略過停牌的空值日。"""
    q = urllib.request.quote(symbol)
    if period1:
        url = f"https://query1.finance.yahoo.com/v8/finance/chart/{q}?interval=1d&period1={period1}&period2={period2}"
    else:
        url = f"https://query1.finance.yahoo.com/v8/finance/chart/{q}?interval=1d&range={rng}"
    data = http_json(url)
    res = (data.get("chart") or {}).get("result")
    if not res:
        return []
    r = res[0]
    ts = r.get("timestamp") or []
    qd = r["indicators"]["quote"][0]
    bars = []
    is_index = symbol.startswith("^")
    for i, t in enumerate(ts):
        o, h, l, c, v = (qd["open"][i], qd["high"][i], qd["low"][i], qd["close"][i], qd["volume"][i])
        if None in (o, h, l, c) or (not is_index and (v is None or v == 0)):
            continue
        d = datetime.fromtimestamp(t, TW).strftime("%Y-%m-%d")
        bar = {"d": d, "o": round(o, 2), "h": round(h, 2), "l": round(l, 2), "c": round(c, 2),
               "v": int(round((v or 0) / 1000))}  # 股 → 張
        if bars and bars[-1]["d"] == d:
            bars[-1] = bar
        else:
            bars.append(bar)
    return bars
