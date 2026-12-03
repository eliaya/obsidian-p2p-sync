# Peer Vault Sync

**日本語** | [繁體中文](README.zh-TW.md) | [简体中文](README.zh-CN.md) | [English](README.en.md)

自分のデバイス間で Obsidian の Vault 全体（ノート、添付ファイル、`.obsidian` 内のテーマ・プラグイン・設定）を同期します。デバイス同士が同時にオンラインなら WebRTC で直接通信し、そうでなければ Cloudflare Workers 上の自己ホスト型リレーに置いた、エンドツーエンド暗号化済みの「メールボックス」バンドルで受け渡します。

- `plugin/`: Obsidian プラグイン（`peer-vault-sync`）。
- `relay/`: Worker（Durable Object、D1、R2）、管理ダッシュボード（`relay/web/`）、UI 文字列（`relay/locales/`）。

## 機能

- デスクトップとモバイルで、隠しフォルダーを含む Vault 全体を同期。
- エンドツーエンド暗号化。リレーはノートの内容、ファイルパス、鍵を見られません。唯一の例外は共有の名前です（セキュリティモデルを参照）。
- Markdown の同時編集は 3-way マージ。重なる編集やテキスト以外のファイルは最新版が優先され、もう一方は履歴に残ります。
- ファイルごとの履歴（比較、復元、削除したファイルの復元）。
- gitignore 形式の無視ルール（`.syncignore`）。
- 共有フォルダー: 1 つのフォルダーまたは Vault 全体を他の人と同期。共有ごとに別の鍵を使います。
- ダッシュボードでデバイスの承認・失効、設定変更、監査ログの閲覧、UI 言語の追加。

## プラグインのインストール

- **コミュニティプラグインから**: 設定 > コミュニティプラグイン > 閲覧 で「Peer Vault Sync」を検索。
- **手動:** [最新リリース](https://github.com/eliaya/obsidian-p2p-sync/releases/latest)の `main.js`、`manifest.json`、`styles.css` を `<vault>/.obsidian/plugins/peer-vault-sync/` に置き、有効にします。

Obsidian 1.8.7 以降が必要です。初回同期の前に Vault をバックアップしてください。

## リレーのデプロイ

### オプション A: ワンクリック

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/eliaya/obsidian-p2p-sync/tree/main/relay)

1. シークレットを生成します（Node.js が必要）:
   ```sh
   node -e "console.log('DB_ENC_KEY:',require('crypto').randomBytes(32).toString('base64'))"
   ```
   `DB_ENC_KEY` はパスワードマネージャーに保存してください。紛失すると、暗号化されたデータベースのカラムは二度と読めません。
2. ボタンをクリックし、Cloudflare にサインインして GitHub を連携します。
3. `DB_ENC_KEY` を貼り付けてデプロイします。
4. [ダッシュボードのサインイン](#ダッシュボードのサインインcloudflare-access)を設定します。

以降、新しいリポジトリへのプッシュで自動再デプロイされます。ビルドログで D1 マイグレーションの権限エラーが出たら、Workers Builds の API トークンに「D1 Edit」を付与するか、`npx wrangler d1 migrations apply DB --remote` を一度実行して再試行してください。

### オプション B: ローカルから

Node.js 22.12 以降とこのリポジトリのクローンが必要です。

1. Cloudflare で API トークンを作成します（Workers Scripts、D1、Workers R2 Storage の Edit 権限）。
2. `cp relay/.env.example relay/.env` で `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` を設定します（git 管理外）。
3. セットアップとデプロイ:
   ```sh
   cd relay
   npm install
   npm run setup          # D1・R2・シークレットを作成。--dry-run で確認のみ
   npm run deploy:local   # build, typecheck, test, migrate, deploy, check /health
   ```
   続けてダッシュボードのサインインを設定します（下記）。

## ダッシュボードのサインイン（Cloudflare Access）

ダッシュボード自体にはパスワードがありません。Cloudflare Access がメールでワンタイム PIN を送り、Worker はすべての管理 API 呼び出しで Access のトークンを検証します。デバイスには影響しません。

1. Cloudflare ダッシュボードで Zero Trust を開き、組織を作成します（チーム名を決める）。Free プランで足りますが、オンボーディングでは支払い情報の入力が求められます。
2. Zero Trust > Integrations > Identity providers > Add > **One-time PIN**。
3. Zero Trust > Access controls > Applications > Add > **Self-hosted**。宛先は Worker のホスト名とパス `api/admin/*`（例: `peer-vault-relay.<account>.workers.dev/api/admin/*`）。ポリシーは **Allow**、Include の **Emails** に自分のアドレス。
4. アプリケーションの **AUD tag**（Additional settings）をコピーし、Worker に 2 つのシークレットを設定します（Settings > Variables and Secrets で種類を Secret にしても可）:
   ```sh
   cd relay
   npx wrangler secret put ACCESS_TEAM_DOMAIN   # <team>.cloudflareaccess.com
   npx wrangler secret put ACCESS_AUD           # AUD tag
   ```
5. Worker の URL を開き、「Cloudflare Access でサインイン」を選びます。

- 保護するのは `/api/admin/*` だけです。Worker 自体の Access スイッチは**オンにしない**でください。全パスが対象になり、デバイスの WebSocket 接続が拒否されます。
- Include ルールに `Login Methods: One-time PIN` を使わないでください。メールアドレスを持つ誰もが入れてしまいます。
- 2 つのシークレットが揃うまで、管理 API はすべて拒否されます（`access_not_configured`）。アプリケーションに `workers.dev` のホスト名を指定できない場合は、Worker にカスタムドメインを追加してそちらを使います。
- **admin token からの移行:** 手順 1〜4 が終わるまでダッシュボードは使えませんが、デバイスの同期は続きます。旧シークレット `ADMIN_TOKEN_HASH` は使われないため削除して構いません。

## 初回の利用

1. ダッシュボードにサインインします。厳しいネットワーク向けに TURN 認証情報（Cloudflare Realtime）を Settings で追加できます（任意）。
2. 最初のデバイスで、プラグイン設定にリレーの URL を入力し、"Create vault key" を選択します。
3. ダッシュボードで `pending` のデバイスを `active` にします。
4. 最初のデバイスで "Show setup code" を選び、もう一方のデバイスの "Join an existing vault" に貼り付け（またはリンク・QR コード）、ダッシュボードで承認します。

iPhone などの新しいデバイスは、空の Vault にコミュニティプラグインからこのプラグインを入れるだけで構いません。`.obsidian`（テーマ・プラグイン・設定）は初回同期で届くため、手作業でのコピーは不要です。新しいデバイスの初期設定より、既存の Vault の設定が優先されます。届いたプラグインを読み込むには、同期後に Obsidian を再起動してください。

コマンド: "Sync now"、"Show sync status"、"View file history"、"Restore a deleted file"。

## 共有フォルダー

自分のリレーを通じて、1 つのフォルダーまたは Vault 全体を他の人と共有します。共有ごとに鍵とルームが別なので、招待した相手があなたの Vault キーや設定フォルダー、共有の外のファイルを手にすることはありません。

1. 先に、関係するすべてのデバイスのプラグインをこのバージョン以降に更新してください。古いバージョンはプラグイン設定から共有の一覧を落とし、その欠落があなたの他のデバイスにも同期されます。
2. プラグイン設定の "Shared folders"（共有フォルダー）にフォルダーのパス（例: `Projects/Team`。Vault 全体なら `/`）を入力し、"Share" を選択します。あなたの他のデバイスは自動で参加します。
3. "Invite" を選び、招待を相手に送ります。相手はそれを "Join a shared folder" に貼り付け、自分の Vault のフォルダーを選びます。名前はあなたと同じでなくて構いません。
4. ダッシュボードで新しいデバイスを、自分のものも含めてそれぞれ承認します。各デバイスは共有ごとに 1 回承認が必要で、共有ごとに別の指紋を持ちます。承認待ちの間、その共有の行に表示されます。ダッシュボードの Rooms ページには Vault と各共有が名前つきで並び、承認待ちのデバイスにはどれに参加しようとしているかが表示されます。

- メンバー全員が共有内のすべてを読み取り、変更、削除できます。リビジョンには署名がないため、メンバー同士の信頼が前提です。削除や上書きされたファイルは履歴から復元できます。
- 隠しフォルダー（`.obsidian` などドットで始まる名前）は共有では決して同期されません。共有の `.syncignore` は共有フォルダーの最上位に置きます。Vault 全体を共有すると、Vault キーは自分のデバイス間で設定フォルダーだけを同期します。
- 誰かを外すには、ダッシュボードでその人のデバイスを失効させ、共有の鍵を交換し（鍵アイコン）、残るメンバー全員に新しい招待を送ります。メンバーは同じフォルダーに参加し直します。外された人がすでに持っているファイルは手元に残ります。
- Obsidian 内で共有フォルダーの名前を変えると、あなたの全デバイスが追従します。Obsidian の外でフォルダーを移動・削除した場合、共有は "folder not found" で停止し、削除は送りません。フォルダーを元に戻すか、共有から抜けてください。
- 共有はそれぞれ独立したルームです。全メンバーのデバイスが `max_peers_per_room`（デフォルト 8）と信箱の容量に数えられます。新しいデバイスの最初の追いつきには既存の全デバイスが応答するため、人数が多い場合はダッシュボードで両方を引き上げてください。
- 2 人が同じ Markdown 以外のファイルを同時に変更すると、更新時刻が新しい方が優先されます。そのため、どれかのデバイスの時計のずれが結果を左右することがあります。

## セキュリティモデル

- **暗号化されるもの:** ノートの内容、ファイルパス、WebRTC シグナリング。Vault キーはデバイスから出ません。
- **リレーが見られるもの:** ルームのハッシュ、デバイスの公開鍵と IP、接続時刻、バンドルのサイズと時刻、各ルームが Vault か共有か、ダッシュボードで入力したラベルと設定。共有の名前も見えます。プラグインは接続時にそれをリレーへ伝え、既定では共有を作成したときのフォルダーパス（Vault 全体の共有では Vault の名前）です。リレーは自身の鍵で暗号化して保存し、ダッシュボードに表示します。知られたくない場合は、意味のない名前のフォルダーを共有してください。
- **Vault キーがアクセスキーです。** セットアップコード・QR・リンクはパスワードと同様に扱ってください。デバイスを `revoked` にしてもキーは失効しないため、紛失時は新しい Vault キーで全デバイスを再ペアリングしてください。
- メールボックスバンドルは、全デバイスが取得するか有効期限（デフォルト 30 日）まで R2 に保管されます。ダッシュボードは Cloudflare Access で保護され、リレーは管理者パスワードを保存しません。

## ネットワーク使用に関する開示

プラグインは同期を設定した後、次の接続先にのみ通信します。

1. 設定したリレー（お使いの Cloudflare Worker）: シグナリング、メールボックス、UI 言語、接続テスト。
2. お使いのほかのデバイス: WebRTC による直接接続。
3. Cloudflare STUN（`stun.cloudflare.com`）: 直接経路の探索。
4. Cloudflare TURN: ダッシュボードで有効にした場合のみ。

テレメトリーやアナリティクスはありません。プラグインにアカウントや支払いは不要ですが、リレーにはご自身の Cloudflare アカウントが必要です。

## ローカル開発

`relay/`、`relay/web/`、`plugin/` でそれぞれ `npm install`（Node.js 22.12 以降）。

```sh
# relay
cd relay
printf 'DB_ENC_KEY=%s\n' "$(openssl rand -base64 32)" > .dev.vars
npm run db:migrate:local
npm run dev            # http://localhost:8787（ダッシュボードのサインインは Cloudflare Access が必要なため、デプロイ後のみ）
npm test && npm run typecheck

# dashboard
cd relay/web && npm run build   # writes ../public

# plugin
cd plugin
npm run build          # produces main.js
npm test && npm run e2e
```

**リリース:** `manifest.json`、`versions.json`、`plugin/package.json` のバージョンを更新し、同じタグ（例: `0.2.1`、`v` なし）をプッシュすると GitHub Actions が公開します。

## 既知の制限

- iOS ではバックグラウンド同期不可。`RTCPeerConnection` の対応は実機未確認で、非対応ならメールボックス経由のみになります。
- 非対応: `.git` リポジトリ、ヘッドレスデバイス、文字単位のリアルタイム共同編集（共有フォルダーは保存時にファイル単位で同期）、読み取り専用メンバー、複数の管理者、Vault キーの自動ローテーション。

## ライセンス

GPL-3.0-only（[LICENSE](LICENSE)）。ダッシュボードは [satnaing/shadcn-admin](https://github.com/satnaing/shadcn-admin)（MIT）がベースです。`relay/web/NOTICE.md` を参照。
