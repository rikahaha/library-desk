# Library Desk

[中文](#中文) · [日本語](#日本語) · [English](#english)

## 中文

研究室成员打开同一个 GitHub Pages 入口，输入图书馆编号（例如 `chinese-lab`），然后在该团队的 Cloudflare Worker 登录页输入共用密码，即可操作同一份书架。成员无需 GitHub 或 ChatGPT 账号。书目、借阅记录和封面由后台按图书馆隔离；每个图书馆可以绑定一份独立的 Google Sheet。应用界面为英文。

### 首次部署

使用 Node.js 22 或更高版本，在解压目录或仓库根目录运行命令。需要能管理 GitHub 仓库的账号及启用了 Workers 和 R2 的 Cloudflare 账号。新后台使用空书架；原 ChatGPT Site 的记录没有自动迁移。

1. 在终端运行下面三行，登录 Cloudflare，建立专用存储桶，并部署后台。记下输出的实际 HTTPS Worker 网址。如果已有同名存储桶，请确认它专用于这个应用，或同时修改桶名和 wrangler.jsonc。
   ```sh
   npx wrangler@4 login
   npx wrangler@4 r2 bucket create library-desk-data
   npm run deploy
   ```
2. 启用 Google Sheets API，在 Google Cloud 中创建 Web application 类型的 OAuth 客户端，把 `https://你的-Worker-域名/oauth/google/callback` 加入 Authorized redirect URIs。在 Worker 私密设置中保存 `GOOGLE_CLIENT_ID` 和 `GOOGLE_CLIENT_SECRET`。若 Google 应用处于 Testing，请将负责连接表格的 Google 账号列为测试用户。测试模式下授权可能需要定期重做。
3. 在注册页选择 **Create a library**，填写编号、共用密码和可选的 **Google Sheets URL**。选择 **Connect with Google**，使用对这份表有编辑权限的账号授权。网站会检查写入权限、准备工作表，然后显示连接状态。可先创建书架，之后从 **Google Sheets connection** 补连。已有成员登录同一书架时无需重复授权。
4. 在 docs/config.js 中把空字符串替换为第一步生成的 Worker 网址。把项目文件提交到 GitHub。进入仓库 Settings → Pages → Build and deployment，选 Deploy from a branch → main → /docs → Save。发布后使用 GitHub 显示的网址。在手机上输入图书馆编号，再输入密码。密码只在后台域名的登录页填写。
5. 用两台手机登录同一编号，一台添加一本测试书，另一台点 Refresh 并登记借还。用第二个图书馆编号登录应得到独立书架。Sign out 使当前会话失效；轮换密码会使该图书馆所有旧会话失效。共用密码只能识别图书馆，不能识别实际操作的成员。

### Google Sheets 同步

网站可独立保存数据。每个图书馆绑定一份专用表格；应用会创建缺少的 Catalog 和 Loans 标签页。初次连接可使用空表，或只含下列表头的标签页。有其他内容的同名标签页需要先改名或另外选表。其他名称的标签页不参与同步。注册后取消 Google 授权也可继续使用网站。Google OAuth 刷新凭据只以加密形式存放在后台，更换 Worker 的 OAuth 客户端密钥后需要重新连接。管理员仍可使用 `npm run configure`、`LIBRARIES_JSON` 和 `GOOGLE_SERVICE_ACCOUNT_JSON` 维护旧版预设账号。

| 标签页 | 从 A1 开始的列名 |
| --- | --- |
| Catalog | Copy ID, ISBN, Title, Author, Shelf location, Ownership, Date added, Cover |
| Loans | Loan ID, Copy ID, Loan type, Borrower or lender, Loan date, Due date, Returned at |

一个图书馆对应一份表格。两个标签页的行顺序由网站管理，筛选时使用筛选视图。每次借还或录入后，同步最多 200 条待写数据；Google 无法写入时记录留在书架，恢复后点 Retry sync 继续。表格的人工修改不会回写网站。封面链接要求先登录对应图书馆。

## 日本語

GitHub Pages の入口で図書館 ID を入力し、Cloudflare Worker のログイン画面で共通パスワードを入力します。同じ ID の利用者で蔵書と貸借履歴を共有できます。別の ID には独立した蔵書・履歴・表紙画像が割り当てられます。利用者は GitHub・ChatGPT のアカウントを作る必要がありません。画面は英語です。

管理者は Worker と R2 を用意し、Sheets API を有効化します。Google OAuth のウェブクライアントに Worker の `/oauth/google/callback` を登録し、`GOOGLE_CLIENT_ID` と `GOOGLE_CLIENT_SECRET` を Worker に設定します。docs/config.js に Worker の URL を記入し、GitHub Pages で main の /docs を公開してください。

**Create a library** で図書館 ID、共通パスワード、任意の Google スプレッドシート URL を入力します。**Connect with Google** で編集権限のあるアカウントを選ぶと、Catalog と Loans を準備します。後から **Google Sheets connection** で設定することもできます。空のシート、または規定ヘッダーのみのタブを使用してください。既存データを含む同名タブは別の名前に変更してから接続します。記録・写真・貸出履歴は図書館ごとに独立しています。

## English

Volunteers enter the same library ID on the public GitHub Pages site and enter the shared password on the Worker’s sign-in page. On success the Worker serves the English catalog, cover scanner, and lending desk. Library membership is shared; actions are not attributed to individual staff accounts. Each library has a separate namespace for records and covers and can mirror to its own spreadsheet.

Deploy the Worker with Wrangler 4 and create the private R2 bucket named in wrangler.jsonc. Enable the Google Sheets API and configure a Google OAuth Web application client. Register the exact Worker URL followed by `/oauth/google/callback` as an authorized redirect URI. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in Worker secrets. While the Google project is in Testing, add the connecting account as a test user. Set docs/config.js to the deployed Worker origin and publish main → /docs under Settings → Pages.

Choose **Create a library** and enter a library ID, shared password, and optional **Google Sheets URL**. The creator authorizes Google with an account that can edit that spreadsheet. The app verifies edit access and initializes missing Catalog and Loans tabs. Existing catalog or loan data is never imported during setup. A library can be created without Sheets, and the connection can be completed or renewed from **Google Sheets connection**. Canceling consent leaves the shelf usable. Share the library ID and password with your team. Sessions expire after eight hours. Google refresh tokens are stored encrypted on the server. If you rotate the Google client secret, reconnect the spreadsheet.

The app saves first to its shared backend, then writes to Sheets. Pending changes are retained if Sheets is unavailable. Previously provisioned service-account libraries continue to use the administrator-managed connection.

Run `npm test` for local authentication and library-isolation checks.
