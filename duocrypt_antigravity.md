# 《地城雙契》（DuoCrypt）專案規格與開發指引（Antigravity Spec）

> **給 AI 開發代理（Antigravity）的閱讀說明：**
> 本文件為《地城雙契》（DuoCrypt）的單一事實來源（Single Source of Truth）。請嚴格遵守本文件定義的**零建置多檔案架構**、**全域命名空間契約**、**資料結構**與**分階段開發計畫（Phase 1～4）**。
> 每次開發任務請以「單一 Phase」為單位推進；開始撰寫任何程式碼前，請先確認目前目標 Phase 的驗收標準，並禁止擅自導入 Webpack、Vite、npm 或外部建置工具。

---

## 1. 專案總覽與工程硬性護欄

### 1.1 專案定位
* **遊戲名稱：** 《地城雙契》（*DuoCrypt*）
* **類型與視角：** 2.5D 固定斜角俯視（Three.js）奇幻地城 Roguelite 動作合作遊戲
* **隊伍規則：** 強制 **1 近戰 ＋ 1 遠程**（單人模式由 AI 隊友自動補足另一職業）
* **目標平台：** 手機橫屏 PWA 優先（透過 `?room=XXXX` 連結親友私密開房），同步支援電腦鍵鼠跨裝置遊玩
* **單局架構：** 三章連戰制（每章 5～7 場戰鬥關卡，共 15～21 關、含 3 隻章節 Boss；商店與營地不計入關卡數），提供章節過關暫存續打
* **商業定位：** 全免費同樂向，所有能力與 18 套以上分武器專精 Skin 皆靠遊玩與成就解鎖（純外觀無數值）

### 1.2 不可違反的工程護欄（Engineering Guardrails）
1. **零建置多檔案架構（Zero-Build Multi-File）：**
   * 僅使用純 HTML、CSS、原生 JavaScript 與傳統 `<script src="js/xxx.js?v=0.1.0">` 依序載入，不依賴 Node.js / Vite / Webpack / ES Module bundler，須支援直接開啟 `index.html` 本機離線試玩，並可直接透過 GitHub 連動 Vercel 部署。
2. **單一受控命名空間：**
   * 全專案統一掛載於 `window.__DUOCRYPT__`（簡稱 `NS`），禁止在 `window` 散落全域變數。
3. **確定性隨機與固定步長：**
   * 遊戲內所有隨機行為（地圖拓撲、掉寶、抽卡、暴擊、AI 決策）皆須走 `NS.utils.prng()`（`mulberry32` + `matchSeed` + `prngStep`），**嚴禁於戰鬥與關卡邏輯呼叫 `Math.random()`**。
   * 戰鬥模擬採用 `1/60s` 固定步長累積器（Fixed Timestep Accumulator），單幀 `dt` 上限截斷為 `0.05s` 防切分頁瞬移。
4. **安全與行動端防護：**
   * 嚴禁於 HTML 使用內聯事件（`onclick`、`onload` 等），一律用 `addEventListener`。
   * 所有動態文字渲染優先使用 `textContent` 或經 `NS.utils.escapeHtml()` 跳脫，防 XSS。
   * PWA 行動端樣式強制鎖定：`height: 100dvh`、`overflow: hidden`、`overscroll-behavior-y: none`、`touch-action: manipulation`、`user-select: none`、底部預留 `env(safe-area-inset-bottom)`；互動按鍵最小熱區 `44px × 44px`；底部 HUD 高度 `< 25dvh`。
   * `index.html` 頂部須內建捕獲期錯誤監聽器（`window.addEventListener('error', fn, true)` 與 `unhandledrejection`），發生載入缺檔或執行期例外時立即顯示可讀除錯遮罩，禁止白屏或黑屏。
5. **內建測試模式：**
   * `?debug=1`：開啟即時 FPS、座標、碰撞框（`Box3Helper`）、無敵、跳關、強制升等與強制觸發轉職面板。
   * `?smoketest=1`：自動載入核心戰鬥與木樁場景，無頭跑完 300 幀固定步長邏輯，驗證零錯誤與零記憶體洩漏並於畫面輸出結果。

---

## 2. 專案目錄與 `<script>` 載入順序契約

`index.html` 必須嚴格依照以下順序載入腳本：

```text
duocrypt/
├── index.html                  # 入口頁（頂部錯誤遮罩、PWA Meta、Canvas 容器、HUD DOM 骨架）
├── manifest.json               # PWA 設定（orientation: "landscape", display: "standalone"）
├── vercel.json                 # 安全標頭（CSP、X-Frame-Options: DENY、nosniff、Referrer-Policy）
├── vendor/
│   └── three.min.js            # Three.js 本機備援（CDN 失敗時自動降級載入）
└── js/
    ├── 01. config.js           # NS 初始化、版本常數、Supabase 設定欄位（留空即離線模式）
    ├── 02. prng-utils.js       # mulberry32 PRNG、座標整數量化、escapeHtml、Web Crypto SHA-256
    ├── 03. data-weapons.js     # 6 大武器數值、連段/蓄力參數、專屬技能 1/2 與三階覺醒表
    ├── 04. data-cards.js       # 升級卡池（Lv.1~5）、通關卡池、遺物池、商店與隨機事件表
    ├── 05. data-chapters.js    # Ch1~Ch3 地圖拓撲、怪物/Boss 樣板、Diff I~III 倍率與 4 合作事件定義
    ├── 06. data-meta.js        # 三樹三幣節點（含互斥專精槽）、18+ Skin 與配色表
    ├── 07. engine-rig.js       # 程式化低模 3D 骨架、動作狀態機、插槽換裝與外部 .glb 熱替換介面
    ├── 08. engine-audio.js     # Web Audio API 程式合成音效引擎 ＋ 外部 BGM 掛載與音量控制介面
    ├── 09. engine-storage.js   # 訪客 Local-First 存檔、單/雙人章節暫存槽、一鍵綁定 Supabase RPC 同步
    ├── 10. engine-net.js       # Supabase Realtime（Broadcast/Presence）3 層同步、ACK、房主離線無縫接管
    ├── 11. engine-combat.js    # 戰鬥主模擬器、仇恨、削韌/微頓幀、POE 藥水、合作事件狀態機
    ├── 12. engine-ai.js        # 單人 AI 隊友（自由/集火雙模式、85% 補償、優先救援、自動躲圈與配卡）
    ├── 13. engine-camera.js    # 獨立指數阻尼跟隨鏡頭、隊友螢幕邊緣指示器、牆體遮擋半透明
    ├── 14. engine-ui.js        # 3D 營火大廳與試招木樁、跟隨搖桿、拖曳蓄力、抽卡/營地/商店/雙人戰報 UI
    └── 15. engine-boot.js      # Preflight 自檢、主迴圈、visibilitychange / webglcontextlost 復原
```

### `vercel.json` 安全標頭基線
* 必須設定 `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: strict-origin-when-cross-origin` 與相容 Three.js / Supabase Realtime (`wss://*.supabase.co`, `https://*.supabase.co`) 的 `Content-Security-Policy`。

---

## 3. 核心戰鬥、操作與手感規格

### 3.1 跨裝置輸入映射

| 功能 | 手機橫屏觸控 | 電腦鍵鼠 | 行為細節 |
| :--- | :--- | :--- | :--- |
| **移動** | 左下角**跟隨式浮動搖桿**（指尖滑出圓周時底座平滑跟隨，限制於左半螢幕） | `W / A / S / D` | 360° 向量移動，模型朝向平滑插值 `80~120ms` |
| **普攻連段** | 普攻鍵「點按」 | `滑鼠左鍵` 點按 | 自動鎖敵（Boss／菁英＞最近小怪）；近戰附帶微小位移吸附防揮空 |
| **蓄力攻擊** | 普攻鍵「長按 `>= 0.25s` ＋ 微幅拖曳手動瞄準」 | `滑鼠左鍵` 長按拖曳 | 蓄力期間移速降為 **0.2 倍**；鬆手或滿蓄釋放高傷高削韌重擊 |
| **閃避翻滾** | 閃避鍵 | `空白鍵 (Space)` | 具無敵幀；**可強制取消蓄力與普攻收招動作** |
| **核心職業技** | 技能 1 鍵（輕點自動鎖敵／拖曳指定方向） | `Q` | 隨 6 大武器分支切換為專屬技能 |
| **戰術大招** | 技能 2 鍵（輕點／拖曳） | `E` | 隨 6 大武器分支切換為專屬大招 |
| **補血藥水** | 藥水鍵（環形 POE 擊殺充能條） | `R` | 擊殺怪物累積充能，**上限 2 次**，充能跨關卡保留、營地補滿 |
| **訊號 / AI 切換** | 右側可收合快捷按鈕 | `F` | 雙人：集合／救我／集火／給你裝備（帶座標提示）；單人：自由作戰／跟隨集火 |
| **構築一覽** | 左上角頭像旁精簡鈕 | `Tab` | 半透明抽屜顯示武器覺醒、升級卡、通關卡與 6 格遺物；單人自動暫停、雙人不暫停不遮腳下 |

### 3.2 關鍵戰鬥機制數值與規則
* **本地微頓幀（Local Hitstop）：** 重擊、滿蓄與破韌觸發 **0.04 秒**微頓幀。多人連線時**僅定格攻擊者自身動作與受擊目標抖動**，不凍結全域時間軸或隊友操作。
* **菁英／Boss 韌性條（Poise）：** 顯示於血條下方；蓄力攻擊與近戰重擊具高削韌倍率。韌性歸零時目標進入 **3.0 秒暈眩 ＋ 易傷狀態（全隊對其傷害 `+35%`）**。
* **仇恨與碰撞：** 怪物依「距離 ＋ 累積傷害仇恨」選目標，並受主動嘲諷或重擊削韌強制轉移。隊友之間**完全穿透、無友軍傷害**。
* **鏡頭與隊友提示：** 雙方採獨立指數阻尼跟隨鏡頭；隊友移出畫面時，於螢幕邊緣繪製方向箭頭、血條與倒地警示。
* **倒地與救援：**
  * 血量歸零進入 **20 秒流血倒數**（可緩慢爬行），隊友靠近長按 **2.5 秒**拉起。
  * 超時進入觀戰模式；若隊友成功清完該房，下一關殘血（30% HP）自動復活。
  * 單人模式下怪物與 Boss 血量補償為 **85%**；玩家倒地時 AI 立即切至最高優先級衝刺救援。
* **團滅與主動撤退：**
  * 兩人同時倒地或主動終止關卡，**100% 全額帶回**當局已累積的所有局外貨幣，並顯示**雙人數據對比戰報**（總輸出傷害、承傷與格擋量、破防削韌次數、救援次數、最終武器與 6 件遺物一覽）。
  * 雙人局中若單方點擊撤退，離場者帶走獎勵回大廳；留下的一方（即使原房主離開）立刻無縫接管最新快照，轉為「單人＋AI 接管原隊友配置」繼續攻略。
* **戰鬥房間節奏：** 普通房採 **2～3 波小怪清光即開啟傳送門**（目標約 40～60 秒）。第一章第 1 關開局顯示精簡操作提示。

---

## 4. 6 大武器分支、專屬技能與轉職／覺醒規格（`data-weapons.js`）

### 4.1 單局等級與節點
* 單局三章通關預期等級 **Lv.16～22**，雙人共享相同經驗值；戰鬥中升等即刻提升基礎屬性並播放特效，累積「待選升級卡次數」，於**清完該房間後統一抽取**。
* **Lv.4（約第一章中段）：** 難度 I 觸發**武器轉職三選一**（保留初始專精或轉職兩大分支），選完即時替換 3D 手持模型與預綁定 Skin＋光效；難度 II／III 因可於大廳直帶轉職武器進場，Lv.4 改為觸發**額外一次武器專屬覺醒三選一**。
* **Lv.10（約第二章中段）：** 觸發**一階武器覺醒三選一**。
* **Lv.16（約第三章中段）：** 觸發**終極武器覺醒三選一**。

### 4.2 6 大武器分支規格表

| `weaponId` | 職業 | 名稱與流派 | 普攻與蓄力型態 | 技能 1（核心技） | 技能 2（戰術大招） | 覺醒質變方向 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `melee_shield` | 近戰（初始） | **劍盾專精**（鐵壁反擊） | 3 段劍盾斬；蓄力：舉盾蓄能衝鋒（減傷＋高削韌） | **聖盾震擊：** 扇形重拍暈眩＋強制嘲諷 | **壁壘領域：** 護盾光環吸傷＋受擊反震衝擊波 | 格擋重置技 1 冷卻；破盾引爆全場削韌波 |
| `melee_greatsword` | 近戰（轉職） | **大劍**（重擊蓄力） | 慢速廣域 2 段斬；蓄力：2 段蓄能裂地重斬 | **破甲劈斬：** 前跳重劈附加破甲與高額削韌 | **熔岩天墜：** 霸體蓄勢超大範圍地面爆發 | 滿蓄殘留燃燒裂痕；擊殺縮短下次蓄力 50% |
| `melee_dualblade` | 近戰（轉職） | **雙劍**（高速收割） | 5 段極速連斬；蓄力：高速穿透突刺亂舞 | **影襲交叉：** 短距瞬移背後必暴雙斬 | **血刃風暴：** 狂暴攻速＋吸血＋閃避快速充能 | 連擊 5 次流血引爆；閃避留分身殘影追擊 |
| `ranged_longbow` | 遠程（初始） | **長弓專精**（蓄力狙擊） | 單發精準箭；蓄力：增程、多穿透與弱點暴傷 | **後撤貫穿箭：** 後翻躍同時射出高削韌穿透箭 | **星落箭雨：** 指定區域持續箭雨＋易傷 | 穿透越多增傷越高；滿蓄擊殺觸發範圍爆破 |
| `ranged_crossbow` | 遠程（轉職） | **機關連弩**（彈幕傾瀉） | 高射速 3 連點射；蓄力：廣角扇形齊射 | **自動弩砲台：** 部署持續 12 秒自動追蹤砲台 | **超載傾瀉：** 5 秒射速倍增＋箭矢牆面彈射 | 每 10 發追加追蹤爆裂箭；砲台繼承彈道強化 |
| `ranged_magicbow` | 遠程（轉職） | **元素魔弓**（秘術連鎖） | 冰／火／雷輪換魔力箭；蓄力：元素法陣引爆 | **秘術印記箭：** 範圍冰火減速與燃燒區域 | **元素風暴：** 追蹤閃電＋冰火漩渦引爆全場印記 | 冰火共存觸發「融化」真傷；雷箭彈跳 3 敵 |

---

## 5. 雙卡池、6 格遺物、大地圖與非戰鬥流程（`data-cards.js`）

### 5.1 局內四層構築系統
1. **升級卡（Upgrade Cards，來源：經驗升等，清房統一抽）：**
   * 定位：基礎屬性與操作手感微調（如蓄力時間 `-20%`、蓄力移速 `0.2→0.35`、閃避後必暴、藥水充能加速、救援加速）。
   * 規則：單卡上限 **Lv.5**，滿級自動移出卡池。
2. **通關卡（Stage Cards，來源：每打通 1 個戰鬥／菁英房固定三選一）：**
   * 定位：流派質變核心、武器專屬強化、元素連鎖、召喚協同、雙人連攜祝福。
   * 品質權重：Ch1 以稀有為主 → Ch2 提升史詩 → Ch3 保底史詩／傳說。
3. **局內金幣與 6 格遺物（Relics）：**
   * 怪物掉落固定金幣，**雙人各自拾取相同金額並獨立花費**。
   * 通用遺物上限固定 **6 格**。
   * 滿格替換、丟到地上轉交隊友、分解換取金幣，**嚴格限定於非戰鬥空檔**執行。
4. **重骰機制：** 局外共通樹提供的免費重骰次數 ＋ 局內金幣遞增重骰（兩者並存）。

### 5.2 節點類型與轉場防呆規則
* **計入 5～7 關數的節點：** 普通戰鬥房、菁英挑戰房、**隨機事件／神祕祭壇**（雙人共同表決選項 ＋ 高機率觸發短時伏擊戰補經驗）、關底 Boss 房。
* **不計入 5～7 關數的節點：** 商店節點、休整營地（固定於 Boss 前配置，採**二選一抉擇**：`回復 60% 血量＋補滿藥水` vs. `強化 1 張既有升級卡或取得 1 件隨機遺物`）。
* **雙人轉場同步規則：**
  * 非戰鬥整備期間（抽卡、商店、營地、整理遺物），須**雙方皆點擊「準備完成」**才進入大地圖。
  * 大地圖選路須**雙方點擊同一節點**才正式出發。

---

## 6. 三章連戰、三階難度與合作事件規格（`data-chapters.js`）

### 6.1 三章結構與跨章犒賞
* **推進順序：** 線性連戰 `Ch1 迷霧遺跡` → `Ch2 熔岩工坊` → `Ch3 虛空聖殿`。全通解鎖下一難度。
* **跨章犒賞（擊敗 Ch1 / Ch2 Boss 後）：** 全隊回滿血 ＋ 補滿藥水充能 ＋ 必掉 1 件 Boss 專屬傳說遺物 ＋ 開放「暫存進度回大廳」。
* **章節暫存規則：**
  * 存檔分離為 `solo_suspend`（1 格）與 `duo_suspend`（1 格），互不覆蓋；點擊續打即消耗該槽，過下一章 Boss 後可再存。
  * 若雙人暫存續打時原隊友缺席，**僅允許房主**將該雙人暫存轉為「單人＋AI 接管原隊友配置」繼續推進。

| 章節 ID | 名稱 | 環境特色與色調 | Boss 設計 | MVP 狀態 |
| :--- | :--- | :--- | :--- | :--- |
| `ch1_mist` | **迷霧遺跡** | 明亮苔石遺跡＋幽綠微光迷霧、少量減速毒潭 | **遠古樹靈守衛**（揮擊、直線衝鋒、召喚藤蔓與小怪） | **V1 完整實裝** |
| `ch2_forge` | **熔岩工坊** | 暖橘熔流高光＋黑曜鍛造台、噴火地板、輸送帶 | **鍛造重裝領主**（重盾削韌、追蹤飛彈、交錯火網） | 預留註冊介面 |
| `ch3_void` | **虛空聖殿** | 紫金星輝法陣＋深邃磚面、回血石碑、傳送陣 | **雙契虛空主宰**（空間切割、高密彈幕、多階段機制） | 預留註冊介面 |

### 6.2 三階難度與 4 種標準合作事件接口
* 雙排房間可選難度上限鎖定為**兩名玩家中進度較低者**。
* `engine-combat.js` 在 V1 即須預留以下標準事件狀態機接口（Diff I 不觸發，Diff II/III 啟用）：
  1. `COOP_CRYSTAL_CAGE`（Diff II 軟性）：Boss 點名定身 1 人並生成護盾水晶，另一人打碎水晶解救。
  2. `COOP_SHIELD_BREAK`（Diff II 軟性）：菁英／Boss 開啟正面絕對防禦，須近戰削韌或遠程繞背破能量核。
  3. `COOP_SOAK_CIRCLE`（Diff III 硬性）：Boss 生成雙契分攤圈，兩人須於倒數結束前站進同圈平分傷害。
  4. `COOP_POLARITY_TETHER`（Diff III 硬性）：雙人之間產生極性光束，依色碼指示「靠近貼合」或「拉開距離」扯斷。

| 難度 ID | 顯示名稱 | 血量倍率 | 傷害倍率 | 解鎖獎勵 |
| :--- | :--- | :--- | :--- | :--- |
| `diff_1` | 難度 I：探索 | `1.0` | `1.0` | 預設開放；全通解鎖難度 II ＋ 大廳直帶轉職武器進場 |
| `diff_2` | 難度 II：菁英 | `1.5` | `1.3` | 全通解鎖難度 III ＋ 各分支 Skin 3 |
| `diff_3` | 難度 III：夢魘 | `2.2` | `1.7` | 全通解鎖全武器通用「虛空輝光武器光環」 |

---

## 7. 局外三樹三幣與 18+ 專精 Skin（`data-meta.js`）

### 7.1 三樹三幣與互斥洗點
* **三種獨立貨幣：**
  * `currency_common`（**契印結晶**）：任何模式與職業皆掉落 → 投資**共通樹**（基礎血量、免費重骰、救援速度、開局金幣、藥水充能）。
  * `currency_melee`（**戰鋒徽印**）：僅玩家本人操控近戰時掉落 → 投資**近戰樹**。
  * `currency_ranged`（**弦羽秘紋**）：僅玩家本人操控遠程時掉落 → 投資**遠程樹**。
* **單人模式貨幣規則：** 僅掉落 `currency_common` ＋ 玩家本人操控職業之專屬貨幣（AI 不代打另一職貨幣）。
* **獨立免費洗點與互斥專精槽：**
  * 每棵樹僅限於**該樹內部免費一鍵重置**，貨幣不互通。
  * 近戰樹與遠程樹中後段配置 **同層三選一互斥專精槽**（例如近戰：`劍盾反傷強化` vs `大劍蓄力破韌強化` vs `雙劍暴擊吸血強化`），讓玩家依目標武器與難度善用免費洗點切換流派。

### 7.2 3D 骨架外觀與 18 套成就 Skin 契約（`engine-rig.js`）
* 男女雙底模程式化低模骨架，支援免費基礎配色微調（髮色 `hairColor`、服裝主色 `outfitColor`）。
* 大廳外觀頁可為 6 個武器分支各自預先綁定 `selectedSkinId`；局內 Lv.4 轉職當下即時切換模型、配色與特效。
* **解鎖階梯：**
  * `default`：基礎免費外觀。
  * `skin_1`（**V1 實裝**）：使用該武器分支通關難度 I 第一章。
  * `skin_2`（預留）：使用該武器分支通關難度 I 全三章。
  * `skin_3`（預留）：使用該武器分支通關難度 II 全三章。
* **6 分支 Skin 1（V1 必實裝清單）：**
  * `melee_shield`：晨曦聖騎士（金白披風＋聖光盾紋）
  * `melee_greatsword`：緋紅處刑者（赤紅肩甲＋烈焰刀痕）
  * `melee_dualblade`：夜影雙刃客（兜帽面罩＋幽藍殘影）
  * `ranged_longbow`：月桂遊俠長（精靈長袍＋銀月箭矢）
  * `ranged_crossbow`：蒸氣機巧師（護目鏡背箱＋銅黃彈幕）
  * `ranged_magicbow`：星界秘術師（浮空魔冠＋奧術光矢）

### 7.3 `engine-rig.js` 外部 `.glb` 熱替換介面契約
```javascript
// CombatLogic 與 RigVisual 完全解耦，Skin 與 .glb 絕不改變碰撞箱與無敵幀
NS.engine.createCharacterRig = function({ gender, weaponId, skinId, colors, glbUrl }) {
  // 標準階層節點：root -> pelvis -> torso -> [head, armL, armR, legL, legR, backSlot]
  // 標準武器掛載點：weaponRightSlot / weaponLeftSlot / shieldSlot / trailVfxEmitter
  // 若 glbUrl 存在且 GLTFLoader 可用則非同步替換模型，否則回退至程式化低模骨架
  return {
    group,                              // THREE.Group
    applyWeaponAndSkin(weaponId, skinId, colors),
    updatePose(state, normalizedTime, dt), // IDLE/MOVE/ATK_1..3/CHARGE/DODGE/SKILL1/SKILL2/DOWNED/REVIVE
    triggerHitFlash(durationSec),
    dispose()
  };
};
```

---

## 8. 連線同步、存檔與 Supabase SQL（`engine-storage.js`, `engine-net.js`）

### 8.1 存檔與離線試玩策略（方案 D：Local-First ＋ 選配雲端綁定）
* `NS.config.SUPABASE_URL` 或 `SUPABASE_ANON_KEY` 為空時，自動進入**免金鑰本機離線試玩模式**（單人＋AI＋`localStorage` 自動存檔）。
* 填入 Supabase 金鑰後，訪客仍可 1 秒免註冊開打；大廳提供「一鍵設定簡易帳號密碼（免信箱驗證）」將本機既有進度無損上傳並啟用跨裝置雲端同步。
* 前端登入／註冊先以 Web Crypto 計算 `SHA-256(username.toLowerCase() + ':' + password + ':duocrypt_v1')`，再呼叫 Supabase RPC。

### 8.2 Supabase Realtime 3 層混合同步協議
* **房間入口：** 僅親友私密開房（4～6 碼房號 ＋ `?room=XXXX` 邀請連結）；房間顯示雙方 3D 營火舞台與試招木樁。
* **同步分層：**
  1. **本地零延遲預演：** 移動、連段、蓄力、閃避與 0.04s 本地微頓幀即時在本地執行。
  2. **房主權威狀態廣播（5Hz 整數量化快照）：** 同步怪物座標／HP／韌性、彈幕、倒地計時與合作事件狀態；隊友端小偏差平滑插值、大偏差校正。
  3. **關鍵事件 ACK 重試：** 開局 `matchSeed`、轉職／選卡結果、遺物丟地／拾取、營地／事件表決、準備完成、地圖同點確認、撤退離場，每 `400ms` 重試最多 5 次直至收到 `{ type: 'ACK', eventId }`。
* **切背景與撤退保護：**
  * 任一方觸發 `visibilitychange` 離線超過 3 秒，對端自動以 `engine-ai.js` 暫代；回前景後發送 `REQ_FULL_SYNC` 恢復控制。
  * 單方主動撤退時發送 `PLAYER_RETREAT` 並等待 ACK，留下的一方直接將最後狀態鎖定為本機單人模式＋AI 接管，絕不中斷戰局。

### 8.3 Supabase 建表與安全 RPC SQL（交付使用者貼入 SQL Editor）
```sql
create extension if not exists pgcrypto;

create table if not exists public.duocrypt_accounts (
  id uuid primary key default gen_random_uuid(),
  username text unique not null check (char_length(username) between 3 and 24),
  pass_hash text not null,
  save_version integer not null default 1,
  meta_data jsonb not null default '{}'::jsonb,
  solo_suspend jsonb default null,
  duo_suspend jsonb default null,
  updated_at timestamptz not null default now()
);

-- 表層全封鎖，嚴禁匿名直接 SELECT/INSERT/UPDATE/DELETE
alter table public.duocrypt_accounts enable row level security;

create or replace function public.duocrypt_register(
  p_username text,
  p_client_hash text,
  p_initial_meta jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer as $$
declare
  v_uname text := lower(trim(p_username));
  v_row public.duocrypt_accounts;
begin
  if v_uname !~ '^[a-z0-9_]{3,24}$' then
    return jsonb_build_object('ok', false, 'error', 'INVALID_USERNAME');
  end if;
  if exists (select 1 from public.duocrypt_accounts where username = v_uname) then
    return jsonb_build_object('ok', false, 'error', 'USERNAME_TAKEN');
  end if;

  insert into public.duocrypt_accounts (username, pass_hash, meta_data)
  values (v_uname, crypt(p_client_hash, gen_salt('bf')), coalesce(p_initial_meta, '{}'::jsonb))
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'username', v_row.username,
    'save_version', v_row.save_version,
    'meta_data', v_row.meta_data,
    'solo_suspend', v_row.solo_suspend,
    'duo_suspend', v_row.duo_suspend
  );
end;
$$;

create or replace function public.duocrypt_login(
  p_username text,
  p_client_hash text
) returns jsonb
language plpgsql security definer as $$
declare
  v_row public.duocrypt_accounts;
begin
  select * into v_row
  from public.duocrypt_accounts
  where username = lower(trim(p_username));

  if not found or v_row.pass_hash <> crypt(p_client_hash, v_row.pass_hash) then
    return jsonb_build_object('ok', false, 'error', 'INVALID_CREDENTIALS');
  end if;

  return jsonb_build_object(
    'ok', true,
    'username', v_row.username,
    'save_version', v_row.save_version,
    'meta_data', v_row.meta_data,
    'solo_suspend', v_row.solo_suspend,
    'duo_suspend', v_row.duo_suspend
  );
end;
$$;

create or replace function public.duocrypt_save(
  p_username text,
  p_client_hash text,
  p_meta_data jsonb,
  p_solo_suspend jsonb,
  p_duo_suspend jsonb
) returns jsonb
language plpgsql security definer as $$
declare
  v_row public.duocrypt_accounts;
begin
  select * into v_row
  from public.duocrypt_accounts
  where username = lower(trim(p_username));

  if not found or v_row.pass_hash <> crypt(p_client_hash, v_row.pass_hash) then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  update public.duocrypt_accounts
  set meta_data = coalesce(p_meta_data, meta_data),
      solo_suspend = p_solo_suspend,
      duo_suspend = p_duo_suspend,
      updated_at = now()
  where id = v_row.id;

  return jsonb_build_object('ok', true, 'updated_at', now());
end;
$$;
```

---

## 9. 核心資料結構契約（JSON / JS Schema）

Antigravity 實作資料檔與存檔時，請維持以下欄位命名以利跨 Phase 銜接：

```javascript
// 1. 局外存檔結構（meta_data）
const MetaSaveSchema = {
  saveVersion: 1,
  currencies: { common: 0, melee: 0, ranged: 0 },
  unlockedDifficulty: 1, // 1 | 2 | 3
  clearedChapters: { diff_1: [], diff_2: [], diff_3: [] }, // e.g. ['ch1_mist']
  trees: {
    common: {}, // { nodeId: level }
    melee: { nodes: {}, exclusiveTierSlot: null },  // exclusiveTierSlot: 'melee_shield' | 'melee_greatsword' | 'melee_dualblade'
    ranged: { nodes: {}, exclusiveTierSlot: null }  // exclusiveTierSlot: 'ranged_longbow' | 'ranged_crossbow' | 'ranged_magicbow'
  },
  cosmetics: {
    gender: 'male', // 'male' | 'female'
    hairColor: '#3b2f2f',
    outfitColor: '#2d5a88',
    unlockedSkins: ['default'], // e.g. 'melee_shield_skin1'
    voidGlowUnlocked: false,
    equippedByBranch: {
      melee_shield: 'default',
      melee_greatsword: 'default',
      melee_dualblade: 'default',
      ranged_longbow: 'default',
      ranged_crossbow: 'default',
      ranged_magicbow: 'default'
    }
  }
};

// 2. 章節暫存結構（solo_suspend / duo_suspend）
const SuspendRunSchema = {
  mode: 'solo', // 'solo' | 'duo'
  matchSeed: 123456789,
  prngStep: 420,
  difficulty: 1,
  nextChapterIndex: 1, // 1=Ch2, 2=Ch3
  sharedXp: 1450,
  sharedLevel: 7,
  players: [
    {
      role: 'melee', // 'melee' | 'ranged'
      isHost: true,
      weaponId: 'melee_greatsword',
      awakenings: [],
      hp: 240, maxHp: 240,
      potionCharges: 2, potionProgress: 0,
      gold: 180, freeRerollsLeft: 1,
      upgradeCards: { atk_up: 2 }, // { cardId: level(1..5) }
      stageCards: ['gs_lava_crack'],
      relics: ['boss_mist_heart'], // max length 6
      stats: { dmgDealt: 0, dmgTakenBlocked: 0, poiseBreaks: 0, revives: 0 }
    }
  ]
};
```

---

## 10. 分階段開發與驗收任務清單（Phase 1～4）

請 Antigravity 依序完成並驗收每個 Phase，切勿跳躍實作：

### Phase 1：基礎骨架、3D 營火大廳與核心動作手感
* **目標檔案：** `index.html`, `manifest.json`, `vercel.json`, `vendor/three.min.js`, `js/config.js`, `js/prng-utils.js`, `js/data-weapons.js`, `js/engine-rig.js`, `js/engine-audio.js`, `js/engine-camera.js`, `js/engine-combat.js`（基礎迴圈）, `js/engine-ui.js`（大廳＋HUD）, `js/engine-boot.js`。
* **功能項目：**
  1. 建置 3D 營火雙人舞台大廳＋**可攻擊的試招木樁（含韌性條與破韌暈眩）**。
  2. 實作男女雙底模低模骨架、髮色／主色微調、6 種武器切換與外部 `.glb` 預留接口。
  3. 實作橫屏跟隨式浮動搖桿、右手點按連段／長按 `0.25s` 拖曳蓄力（0.2 倍移速）、空白鍵／閃避鍵取消動作、技能 1/2、POE 藥水鍵與電腦鍵鼠映射。
  4. 實作 0.04s 本地微頓幀、Web Audio API 合成打擊／蓄力／破韌／技能音效與外部 BGM 預留接口。
* **驗收標準：** 手機橫屏與電腦鍵鼠皆可在大廳切換男女／配色／6 武器，流暢對木樁驗證連段、蓄力瞄準、閃避取消、技能與破韌；`?debug=1` 正常顯示資訊。

### Phase 2：第一章（難度 I）完整 Roguelite 循環與單人 AI
* **目標檔案：** 補齊 `js/data-cards.js`, `js/data-chapters.js`, `js/engine-combat.js`, `js/engine-ai.js`, `js/engine-ui.js`。
* **功能項目：**
  1. 實作第一章「迷霧遺跡」5～7 關分支大地圖（商店／營地不計數、隨機事件計數且帶高機率伏擊戰）、普通房 2～3 波出怪與「遠古樹靈守衛」Boss；同步在 `data-chapters.js` 預留 Ch2/Ch3、Diff II/III 與 4 種合作事件結構。
  2. 實作共享經驗升等、清房統一抽升級卡（Lv.1～5）、通關三選一通關卡、Lv.4 武器轉職即時變身換裝、雙軌重骰（免費＋金幣遞增）、6 格遺物非戰鬥整理（替換／丟出／分解）、營地二選一抉擇。
  3. 實作 POE 擊殺充能藥水、20 秒倒地流血與 2.5 秒救援、距離＋傷害仇恨與嘲諷、第一章第 1 關操作提示、左上角半透明構築抽屜與結算雙人數據對比戰報。
  4. 實作 `engine-ai.js`：85% 單人血量補償、自由作戰／跟隨集火切換鈕、倒地最高優先救援、自動躲紅圈與自動轉職配卡。
* **驗收標準：** 離線單人＋AI 可完整通關第一章難度 I，撤退與團滅皆 100% 領獎並顯示戰報，`?smoketest=1` 通過 300 幀零報錯測試。

### Phase 3：局外三樹三幣、Skin 成就、雙人 Supabase 連線與雲端存檔（V1 MVP）
* **目標檔案：** 補齊 `js/data-meta.js`, `js/engine-storage.js`, `js/engine-net.js`, `js/engine-ui.js`（大廳強化樹／外觀頁／開房與雲端綁定 UI）。
* **功能項目：**
  1. 實作三樹三幣（共通／近戰／遠程）、中後段三選一互斥武器專精槽、各樹獨立免費洗點、單人僅掉共通＋自身職業貨幣規則。
  2. 實作 6 分支基礎＋Skin 1 成就解鎖（通關難度 I 第一章）、大廳分專精預綁定換裝、單／雙人各 1 格章節暫存槽。
  3. 實作訪客 Local-First 自動存檔 ＋ 一鍵設定簡易帳密綁定 Supabase RPC 同步。
  4. 實作親友私密開房（4～6 碼房號＋`?room=XXXX`）、最低進度難度鎖、3 層混合同步＋ACK、雙方就緒轉場、雙方同點節點選路、雙人事件表決、右側 4 快捷訊號鈕、切背景 AI 暫代與單方主動撤退無縫轉單人＋AI 接管。
* **驗收標準：** 填入 Supabase 金鑰部署至 Vercel 後，兩支手機可透過連結完成雙排通關第一章、解鎖 Skin 1、雲端帳號同步，以及斷線重連／單方離場無縫接管。

### Phase 4：三章連戰完全體、高難度合作機制與進階外觀（後續迭代）
* **功能項目：**
  1. 實裝第二章「熔岩工坊」與第三章「虛空聖殿」環境機關、新怪物、章節 Boss、跨章犒賞與跨章暫存續打（含房主將雙人暫存轉單人＋AI）。
  2. 啟用 Lv.10 一階覺醒、Lv.16 終極覺醒，以及難度 II／III 大廳直帶轉職武器進場（Lv.4 改發額外覺醒）。
  3. 啟用 4 種標準合作事件（`COOP_CRYSTAL_CAGE`, `COOP_SHIELD_BREAK`, `COOP_SOAK_CIRCLE`, `COOP_POLARITY_TETHER`）與 AI 對應配合腳本。
  4. 補齊全 6 分支 Skin 2／Skin 3、難度 III 全通「虛空輝光武器光環」，並可透過預留接口掛載奇幻地城 BGM 與外部 `.glb` 模型。