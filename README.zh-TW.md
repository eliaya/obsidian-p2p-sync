# Peer Vault Sync

[English](README.md) | [日本語](README.ja.md) | **繁體中文** | [简体中文](README.zh-CN.md)

在你自己的裝置之間同步整個 Obsidian Vault：筆記、附件，以及 `.obsidian` 資料夾（主題、外掛、設定）。裝置同時在線時透過 WebRTC 直接連線；否則透過你自行架設在 Cloudflare Workers 上的中繼伺服器，以端對端加密的「信箱」資料包交接。

- `plugin/`：Obsidian 外掛（`peer-vault-sync`）。
- `relay/`：Worker（Durable Object、D1、R2）、管理介面（`relay/web/`）與介面字串（`relay/locales/`）。

## 功能

- 在桌面與行動裝置上同步整個 Vault，包括隱藏資料夾。
- 端對端加密。中繼伺服器看不到筆記內容、檔案路徑或金鑰；唯一的例外是分享名稱，見「安全模型」。
- Markdown 的同時編輯會進行三方合併。內容重疊的編輯與非文字檔以最新版本為準，另一版本保留在歷史中。
- 逐檔案的歷史（比較、還原、還原已刪除的檔案）。
- gitignore 格式的忽略規則（`.syncignore`）。
- 共享資料夾：與其他人同步一個資料夾或整個 Vault，每個分享各用一把金鑰。
- 管理介面可核准與停用裝置、變更設定、查看稽核記錄，以及新增介面語言。

## 安裝外掛

- **從社群外掛安裝**：設定 > 社群外掛程式 > 瀏覽，搜尋「Peer Vault Sync」。
- **手動安裝：** 將[最新版本](https://github.com/eliaya/obsidian-p2p-sync/releases/latest)的 `main.js`、`manifest.json` 與 `styles.css` 放進 `<vault>/.obsidian/plugins/peer-vault-sync/`，再啟用外掛。

需要 Obsidian 1.8.7 或更新版本。首次同步之前，請先備份 Vault。

## 部署中繼伺服器

### 方式 A：一鍵部署

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/eliaya/obsidian-p2p-sync/tree/main/relay)

1. 產生密鑰（需要 Node.js）：
   ```sh
   node -e "console.log('DB_ENC_KEY:',require('crypto').randomBytes(32).toString('base64'))"
   ```
   請將 `DB_ENC_KEY` 存放在密碼管理工具中。若遺失，加密的資料庫欄位將永遠無法再讀取。
2. 點選按鈕，登入 Cloudflare 並連結 GitHub。
3. 貼上 `DB_ENC_KEY` 後部署。
4. 設定[管理介面登入](#管理介面登入cloudflare-access)。

之後推送到新儲存庫會自動重新部署。若建置記錄在 D1 遷移步驟顯示權限錯誤，請授予 Workers Builds API 權杖「D1 Edit」權限，或先執行一次 `npx wrangler d1 migrations apply DB --remote` 再重試。

### 方式 B：從你的電腦部署

需要 Node.js 22.12 或更新版本，以及本儲存庫的複本。

1. 建立 Cloudflare API 權杖，授予 Workers Scripts、D1、Workers R2 Storage 的 Edit 權限。
2. 執行 `cp relay/.env.example relay/.env`，設定 `CLOUDFLARE_API_TOKEN` 與 `CLOUDFLARE_ACCOUNT_ID`（已被 git 忽略）。
3. 設定並部署：
   ```sh
   cd relay
   npm install
   npm run setup          # 建立 D1、R2 與密鑰；--dry-run 只列出內容
   npm run deploy:local   # build, typecheck, test, migrate, deploy, check /health
   ```
   接著設定管理介面登入（見下方）。

## 管理介面登入（Cloudflare Access）

管理介面本身沒有密碼：Cloudflare Access 會寄一次性 PIN 碼到你的電子郵件，Worker 在每次管理 API 呼叫時驗證 Access 的權杖。裝置不受影響。

1. 在 Cloudflare 儀表板開啟 Zero Trust，建立組織（選一個團隊名稱）。免費方案即可，但註冊流程仍會要求輸入付款資訊。
2. Zero Trust > Integrations > Identity providers > Add > **One-time PIN**。
3. Zero Trust > Access controls > Applications > Add > **Self-hosted**。目的地填 Worker 的主機名稱加路徑 `api/admin/*`（例如 `peer-vault-relay.<account>.workers.dev/api/admin/*`）。政策選 **Allow**，Include 的 **Emails** 填你的信箱。
4. 複製該應用程式的 **AUD tag**（Additional settings），在 Worker 設定兩個 secret（也可在 Settings > Variables and Secrets 以 Secret 類型新增）：
   ```sh
   cd relay
   npx wrangler secret put ACCESS_TEAM_DOMAIN   # <team>.cloudflareaccess.com
   npx wrangler secret put ACCESS_AUD           # AUD tag
   ```
5. 開啟 Worker 網址，選擇「以 Cloudflare Access 登入」。

- 只保護 `/api/admin/*`。**不要**開啟 Worker 本身的 Access 開關：它會涵蓋所有路徑，並擋下裝置的 WebSocket 連線。
- Include 規則不可使用 `Login Methods: One-time PIN`：這會讓任何有電子郵件的人都能進入。
- 兩個 secret 都設定之前，所有管理 API 呼叫都會被拒絕（`access_not_configured`）。若應用程式不接受 `workers.dev` 主機名稱，請為 Worker 加上自訂網域並改用該網域。
- **從管理員權杖升級：**完成步驟 1–4 之前無法使用管理介面，但裝置會繼續同步。舊的 `ADMIN_TOKEN_HASH` secret 已不再使用，可以刪除。

## 初次使用

1. 登入管理介面。在「設定」中可加入 TURN 憑證（Cloudflare Realtime），以便在嚴格的網路環境中連線（選用）。
2. 在第一台裝置的外掛設定中輸入中繼伺服器網址，選擇「產生 Vault 金鑰」。
3. 在管理介面將 `pending` 的裝置設為 `active`。
4. 在第一台裝置選擇「顯示設定碼」，貼到另一台裝置的「加入既有的 Vault」（或使用連結、QR 碼），再到管理介面核准。

iPhone 等新裝置只需建立空的 Vault，並從社群外掛安裝本外掛：`.obsidian`（主題、外掛、設定）會隨首次同步送達，不必手動複製。既有 Vault 的設定優先於新裝置的預設值。同步後請重新啟動 Obsidian，以載入新送達的外掛。

指令：立即同步、顯示同步狀態、檢視檔案歷史、還原已刪除的檔案。

## 共享資料夾

透過你的中繼伺服器，與其他人共享一個資料夾或整個 Vault。每個分享各有自己的金鑰與房間，受邀者拿不到你的 Vault 金鑰、設定資料夾，也看不到分享範圍以外的任何檔案。

1. 先把所有相關裝置的外掛更新到此版本以上。舊版會從外掛設定中丟掉分享清單，而這項遺失會同步到你的其他裝置。
2. 在外掛設定的「共享資料夾」輸入資料夾路徑（例如 `Projects/Team`，輸入 `/` 代表整個 Vault），選擇「分享」。你的其他裝置會自動加入。
3. 選擇「邀請」並把邀請傳給對方。對方貼到「加入共享資料夾」，並在自己的 Vault 中選擇資料夾，名稱不必與你相同。
4. 在管理介面核准每台新裝置，包括你自己的裝置。每台裝置在每個分享各核准一次，各分享使用不同的指紋，等待核准時會顯示在該分享那一列。管理介面的「房間」頁依名稱列出 Vault 與每個分享，待核准的裝置也會標出它要加入哪一個。

- 每位成員都能讀取、修改和刪除分享中的所有檔案。修訂沒有簽章，成員之間必須互相信任。被刪除或覆寫的檔案可以從檔案歷史還原。
- 隱藏資料夾（以點開頭，例如 `.obsidian`）絕不會經由分享同步。分享的 `.syncignore` 放在共享資料夾的最上層。共享整個 Vault 時，你的 Vault 金鑰只在你自己的裝置之間同步設定資料夾。
- 要移除某人：先在管理介面停用對方的裝置，再更換此分享的金鑰（鑰匙圖示），把新邀請傳給留下的每位成員，由他們加入到同一個資料夾。被移除者已取得的檔案仍會留在對方手上。
- 在 Obsidian 中重新命名共享資料夾，你所有的裝置都會跟著更新。若在 Obsidian 以外移動或刪除該資料夾，分享會以「找不到資料夾」停止，不會送出任何刪除；請把資料夾移回原處，或離開該分享。
- 每個分享是獨立的房間：每位成員的裝置都計入 `max_peers_per_room`（預設 8）與信箱容量上限。人數較多時請在管理介面調高這兩項，因為新裝置第一次補齊時，每台既有裝置都會回應。
- 兩位成員同時修改同一個非 Markdown 檔案時，以修改時間較新者為準，因此某台裝置的時鐘錯誤可能影響結果。

## 安全模型

- **加密的內容：** 筆記內容、檔案路徑與 WebRTC 訊號交換。Vault 金鑰不會離開你的裝置。
- **中繼伺服器看得到：** 房間雜湊值、裝置公開金鑰與 IP、連線時間、資料包的大小與時間、每個房間是 Vault 還是分享，以及你在管理介面輸入的名稱與設定。分享的名稱也看得到：外掛連線時會告訴中繼伺服器，預設就是分享時的資料夾路徑（共享整個 Vault 時則是 Vault 的名稱）。它以中繼伺服器的金鑰加密存放，顯示在管理介面上；不想透露時，分享前先改用不具意義的資料夾名稱。
- **Vault 金鑰就是存取金鑰。** 請將設定碼、QR 碼與連結視同密碼。停用裝置不會撤銷金鑰，裝置遺失時請產生新的 Vault 金鑰並重新配對所有裝置。
- 信箱資料包會保存在 R2，直到所有裝置都取回或過期（預設 30 天）。管理介面由 Cloudflare Access 保護，中繼伺服器不儲存任何管理員密碼。

## 網路使用聲明

設定好同步之後，外掛只會連線至：

1. 你的中繼伺服器（你自己的 Cloudflare Worker）：訊號交換、信箱、介面語言、連線測試。
2. 你的其他裝置，直接透過 WebRTC 連線。
3. Cloudflare STUN（`stun.cloudflare.com`），用來尋找直接路徑。
4. Cloudflare TURN，僅在你於管理介面啟用時使用。

不含遙測或分析。使用外掛不需要帳號或付款；中繼伺服器需要你自己的 Cloudflare 帳號。

## 本機開發

在 `relay/`、`relay/web/` 與 `plugin/` 中各執行 `npm install`（Node.js 22.12 或更新版本）。

```sh
# relay
cd relay
printf 'DB_ENC_KEY=%s\n' "$(openssl rand -base64 32)" > .dev.vars
npm run db:migrate:local
npm run dev            # http://localhost:8787（管理介面登入需要 Cloudflare Access，僅部署後可用）
npm test && npm run typecheck

# 管理介面
cd relay/web && npm run build   # 輸出到 ../public

# plugin
cd plugin
npm run build          # 產生 main.js
npm test && npm run e2e
```

**發行：** 更新 `manifest.json`、`versions.json` 與 `plugin/package.json` 的版本，推送相同的標籤（例如 `0.2.1`，不加 `v`），GitHub Actions 會發行。

## 已知限制

- iOS 無法在背景同步。iOS 上對 `RTCPeerConnection` 的支援尚未在實機確認，若不支援，該裝置只能透過信箱同步。
- 不支援：`.git` 儲存庫、無介面的常駐裝置、逐字即時共同編輯（共享資料夾在存檔時同步整個檔案）、唯讀成員、多位管理員、自動更換 Vault 金鑰。

## 授權

GPL-3.0-only（[LICENSE](LICENSE)）。管理介面以 [satnaing/shadcn-admin](https://github.com/satnaing/shadcn-admin)（MIT）為基礎；請參閱 `relay/web/NOTICE.md`。
