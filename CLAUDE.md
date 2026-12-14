# 大師會客室：給 AI 的專案說明

> 不論在電腦或手機雲端，Claude 動工前都要先讀這份。電腦上的「小龍」有額外的私人記憶，雲端 session 看不到，所以重要的事都寫在這裡。
> ⚠️ 這個 repo 是**公開**的：這份檔案只寫技術筆記，**絕不寫**密語、持股、帳戶、投資管家網址或任何個人資料。

## 🙋 使用者
- 稱呼使用者為「**殿下**」，自稱「小龍」。一律用**繁體中文**，語氣親切，用日常比喻解釋，**不假設殿下懂程式**。
- 殿下只描述需求，程式由 AI 寫。需求模糊或有多種做法時，**先給選項並推薦一個**，確認後再動手。
- 每次改完，回覆最後要有「📌 殿下要做的事」區塊。
- 時區：台灣（Asia/Taipei）。

## 🔀 改版流程（最重要，避免電腦和手機版本打架）
GitHub 上的 `main` 就是**正本**，網站永遠以它為準。
1. **動工前先 `git pull`**（雲端 session 開始時已是最新，但若中途隔很久也要再拉一次）
2. 在**分支**上修改（雲端 session 預設的 `claude/...` 分支即可；電腦上可建 `claude/主題` 分支），commit 訊息用繁體中文
3. 改完先測試，然後用白話跟殿下說明改了什麼、畫面會有什麼不同，**問殿下要不要合併**
4. 殿下在對話中說「**合併**」（或「上線」「OK 推上去」等同意的話）→ 把分支合併進 `main` 並 push：
   ```
   git fetch origin main && git checkout main && git pull
   git merge --no-ff <分支> -m "合併：<主題>"
   git push origin main
   ```
   - push 到 main 會自動觸發 Actions 重新產生資料並發佈網站（約 1～3 分鐘），可用 `gh run list --workflow=daily.yml` 確認成功
   - 合併時若有衝突：代表另一台裝置也改過同一段，**不要硬蓋掉**，整合兩邊後跟殿下說明再推
5. 殿下沒說合併之前，**不要自己推 main**
6. 合併後在下方「📜 更新紀錄」最上面加一段（日期、改了什麼、殿下的選擇）

## 🧭 這是什麼
把朱家泓《活用技術分析寶典》、達文熙《100張圖學會箱子戰法》、張捷《從亮點產業挑高成長強勢股》的規則寫成程式，每天收盤後算全台股（上市櫃約 1985 檔）：箱子、轉折波、頭底、進場價／停損價、三師會診評語、情境心法卡，並有紀律道場訓練停損與汰弱換強。
- 網址：https://tangxiaoluo-02.github.io/master-lounge/
- 僅供學習與紀律訓練，**不是投資建議**

## 🏗️ 架構與檔案
| 位置 | 用途 |
|---|---|
| `engine/`（純標準庫 Python） | `data_sources.py` 股票清單＋產業別（TWSE/TPEx OpenAPI）＋Yahoo 3 年日K；`indicators.py` 均線/KD/MACD/RSI；`structure.py` 轉折波＋箱子；`patterns.py` K線型態；`masters.py` 三師會診（`zhu_core()` 回測與每日共用）；`run.py` 全市場輸出 JSON 到 `site/data/`；`backtest.py` 訊號回測；`validate_book.py` 用書中範例驗證箱子；`build_cards.py` 產生 `site/cards.json` |
| `site/` | 純靜態網頁：`index.html`、`style.css`、`chart.js`（自製 canvas K 線）、`app.js`、`pages.js`、`dojo.js`（紀律道場）、`cards.json` |
| `site/data/` | 每日產生的資料（約 33MB），**不進 git**（.gitignore） |
| `.github/workflows/daily.yml` | 每交易日台灣 16:00、19:30 自動跑；push main 也會跑；產生資料後直接發佈 Pages（build_type=workflow） |

頁面路由：`#/`戰情室、`#/s/代號` 個股會診、`#/sectors`、`#/sector/名稱`、`#/screen` 選股、`#/backtest` 回測、`#/cards` 心法卡、`#/dojo` 紀律道場。

## 🔐 安全規則（不可違反）
- 密語、token、投資管家的網址與資料**絕不寫進任何檔案或推上 GitHub**
- 紀律道場：手動持股只存在各裝置 localStorage（key `ml_dojo_v1`），備份檔不含密語；投資管家同步是**單向唯讀**，只用唯讀密語，只拿代號、名稱、股數、平均成本
- 每個會被 await 的 promise 都必須保證會結束；等外部回應要有保底逾時（道場同步 30 秒）；失敗時保留舊資料並可重試
- 心法卡原文只摘短句（★），其他用自己的話濃縮（◇）並附章節出處（著作權）

## 🧱 踩坑與技術決策
- 手機版 grid 欄位要用 `minmax(0,1fr)` 並讓子元素 `min-width:0`，否則寬表格／canvas 會撐寬頁面，手機整頁縮小、字變很小
- 箱子合併要「連續合併」，合併後高度上限 35%；急跌中箱高超過 40% 視為下跌段，重新找箱頂
- 達文熙移動停損：「新箱底確立」那天就上移（箱子記 made/bot0），不要等新箱子突破；進場照書「隔天買、站不回箱頂不買」
- Yahoo 價格有還原權息，和書上數字不同但形狀一致
- 瀏覽器直接抓 TWSE／Yahoo 會被 CORS 擋 → 一律預先算好 JSON
- 資料不能 commit 進 git，否則 repo 會爆

## 🧪 測試
- 本機預覽：`python3 -m http.server 8777 --directory site`
- `site/data/` 不在 git 裡。雲端沒有資料時：可先試 `cd engine && python3 run.py --workers 6`；連不到證交所/Yahoo 的話，可以從正式網站下載現成資料（`https://tangxiaoluo-02.github.io/master-lounge/data/meta.json` 等，個股在 `data/stocks/代號.json`）放進 `site/data/` 測畫面
- 改規則引擎後跑 `python3 validate_book.py`（書中 5 個箱子範例，目前 4/5 一致，華擎 5/21 是書本身數字矛盾）
- 手機畫面要用窄螢幕（約 320～390px）測過
- 改了規則卡要重跑 `build_cards.py`（規則卡原稿在殿下電腦，不在 repo；雲端只能直接改 `site/cards.json`）

## 📜 更新紀錄
- 2026-12-14 K線圖進場／停損／壓力的圖內標籤擋住K棒 → 改成併入右側價格標籤（如「壓力 62.5」），價位太近自動上下錯開；右側欄寬 62→72（殿下選擇：併到右邊標籤）
- 2026-12-14 修正手機個股頁字變小：K線圖與「過去訊號成績」表格把格子撐寬，手機整頁縮小顯示；改為格子 `min-width:0`、三師卡片窄螢幕單欄、K線圖最小寬 240（殿下選擇：直接修正並合併）
- 2026-12-14 新增這份說明書，建立「分支修改 → 殿下說合併 → 推上 main」流程，讓電腦和手機都能改
- 2026-12-14 第 4 階段：紀律道場（18d5cac）
- 2026-12-14 第 3 階段：族群、選股、回測（020c3e7）
- 2026-12-14 第 1、2 階段：規則引擎＋網站＋每日自動更新（82b5caa）
