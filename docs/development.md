# 开发文档

本文档面向继续维护 `hexo-blog-admin` 的开发者，说明项目结构、运行链路、主要数据模型、API、前后端协作方式和常见开发注意事项。

## 项目定位

`hexo-blog-admin` 是一个部署在 Cloudflare Workers 上的 Hexo 博客管理后台。前端使用 Vite、React 19、TypeScript、React Router 和 Fluent UI；后端是同仓库内的 Cloudflare Worker API。

核心职责：

- 从博客公开站点读取 `admin-index.json` v3 轻索引，展示正式文章列表、站点摘要、Hexo 设置和主题设置能力摘要，并按需读取单篇文章图片索引 shard。
- 通过 GitHub REST API 读取、移动、删除和提交正式 Markdown / 图片资源。
- 使用 Cloudflare D1 保存草稿正文和草稿图片 metadata。
- 使用 Cloudflare R2 临时保存草稿图片 blob。
- 使用 Cloudflare KV 保存登录用户和 UI 配置。

## 技术栈

- 前端：React 19、React Router、Fluent UI v9、CodeMirror、markdown-it、i18next。
- 后端：Cloudflare Workers、Workers Assets、KV、D1、R2。
- 构建：Vite + `@cloudflare/vite-plugin`。
- 包管理：pnpm 12.26.0。
- 代码质量：TypeScript strict、ESLint。

## 目录结构

```txt
src/
  app/                 应用外壳、导航、主题、语言、认证和设置检查 Gate
  components/          可复用 UI，尤其是 Markdown 编辑/预览/图片仓/冲突合并
  features/posts/      前后端共用的 Hexo 文章路径规则
  i18n/                中英文翻译资源
  lib/                 前端 API、缓存、图片压缩、编辑快照、Markdown 资源解析
  pages/               Dashboard、文章、草稿、设置、初始化等页面
  shared/              前后端共享的 API 和领域类型
  worker/              Cloudflare Worker 入口、路由、服务层和工具函数
scripts/               仓库自身辅助脚本
tools/                 给博客仓库复制使用的 admin-index 生成脚本
migrations/            D1 表结构迁移 SQL
```

## 本地开发

安装依赖：

```bash
pnpm install
```

启动开发服务器：

```bash
pnpm dev
```

常用检查：

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

`pnpm build` 实际执行 `scripts/safe-build.mjs`。该脚本会临时把 `.dev.vars` 改名为 `.dev.vars.local`，避免生产构建时把本地开发变量带进 Cloudflare Vite 插件读取流程，构建后再恢复文件名。

## 部署与运行时配置

Worker 入口是 `src/worker/index.ts`，Wrangler 配置在 `wrangler.jsonc`。

必须配置的普通变量：

```txt
GITHUB_OWNER
GITHUB_REPO
GITHUB_BRANCH
POSTS_DIR
BLOG_PUBLIC_URL
ADMIN_INDEX_PATH
```

必须配置的 Secret：

```txt
GITHUB_TOKEN
ADMIN_USERNAME
ADMIN_PASSWORD
```

必须绑定的 Cloudflare 资源：

```txt
BLOG_ADMIN_KV
BLOG_ADMIN_DB
BLOG_ASSET_CACHE
```

可选普通变量：

```txt
BLOG_ASSET_PUBLIC_URL=https://blog-admin-cache.plfjy.top
```

`BLOG_ASSET_PUBLIC_URL` 用于从 R2 key 动态生成草稿暂存图片公开 URL。配置后 `/api/assets`、`/api/assets/cache`、上传和改名响应中的 `DraftAsset.publicUrl` 会指向该公开域名；不配置时前端继续使用 `/api/assets/blob` fallback。对应的 R2 bucket/custom domain 需要能公开访问 `draft-assets/*` 对象，该值不要写死在源码里。

`wrangler.jsonc` 设置了 `keep_vars: true`，避免部署覆盖 Dashboard 中维护的变量和 Secret。D1 schema 会在请求 `/api/setup/status` 或进入已配置 API 后由 Worker 自动执行 `CREATE TABLE IF NOT EXISTS` 初始化。

## 数据模型

正式文章数据存在博客 GitHub 仓库：

- Markdown：`POSTS_DIR/<folder>/<slug>.md`
- 正式图片：`POSTS_DIR/<folder>/<slug>/<filename>`
- 后台公开索引摘要：博客构建产物 `BLOG_PUBLIC_URL + ADMIN_INDEX_PATH`

草稿数据存在 Cloudflare：

- `drafts` 表：草稿 ID、`relative_id`、标题、Markdown、创建/更新时间。
- `draft_assets` 表：草稿图片 metadata，包括 R2 key、Markdown 引用路径和最终 GitHub repo path。
- `source_revision`：从正式文章派生的草稿打开时所见的 GitHub Markdown Blob SHA。
- `generation_id`：草稿文档实例 ID；删除后同路径新建的草稿会得到新的实例 ID。
- `publish_operations`：幂等发布记录，保存文档绑定、资源指纹、提交 SHA 和已发布 Markdown Blob SHA；Source Post 暂存发布还记录发布开始时锁定的草稿 `generation_id`、`revision` 和资源快照。
- R2：保存草稿图片 blob。

KV 保存：

- `auth:user:<username>`：后台普通用户密码哈希。
- `config:adminBackgroundUrl`：后台背景图 URL。

`admin-index.json` 不再写入 Worker KV；`/api/index` 和 `/api/posts/tree` 每次直接读取博客公开站点。

`migrations/0005_add_draft_source_revision_and_generation.sql` 为现有草稿添加源版本和文档实例字段，并为已有记录回填 generation ID；`0006_add_publish_operations.sql` 增加发布恢复记录。Worker 的 `ensureD1Schema` 使用增量建列和 `CREATE TABLE IF NOT EXISTS` 兼容旧数据库，不重建草稿或资源表。

GitHub 写操作使用文件 Blob SHA 作为 `expectedFiles` 条件，新增目标路径也会明确检查仍不存在。文章路径、图片移动和删除会同时校验受影响的源文件；文章直接发布及草稿发布会校验 Markdown 源 SHA 和暂存图片目标路径。Commit SHA 只表示提交对象，不作为后续 Markdown 写入基准。

发布记录把 operation ID 绑定到 GitHub 仓库、分支、文章身份、文档 generation、revision、源文章 SHA、资源清单指纹和 Markdown。Commit message 的 operation / binding marker 按完整行匹配。D1 记录提交 SHA 和 Markdown Blob SHA；重试可恢复已提交结果。Source Post 恢复只有在 D1 记录仍能证明当前草稿属于原 generation / revision，且资源快照和指纹匹配时才会清理；旧记录没有该证明时保留现有草稿并报告待清理，不会用同名草稿授权删除。GitHub 未返回 Markdown Blob SHA 时客户端会读取并验证实际文件内容；仍无法确认时保留未知版本，不会拿 commit SHA 代替。

Customize 原始文件和结构化面板保存都使用 GitHub 文件 Blob SHA 做条件写入。GET 返回各文件当前 SHA，PUT 必须携带读取时的 SHA（新文件使用 `null`）；缺少版本信息或版本已变化时返回客户端升级提示或 `CONFIG_FILE_CHANGED`，避免覆盖其他客户端的配置提交。

## 前端入口与路由

`src/main.tsx` 挂载 React 应用，`src/routes.tsx` 定义路由：

- `/login`：登录页；如果 setup 未完成，会嵌入初始化向导。
- `/`：Dashboard。
- `/posts`：正式文章列表。
- `/posts/edit?relativeId=...`：正式文章编辑页。
- `/drafts`：草稿列表。
- `/drafts/edit?draftId=...`：草稿编辑页；没有 `draftId` 时创建新草稿。
- `/cache`：R2 暂存图片缓存管理。
- `/settings`：配置状态、GitHub 状态、背景图、用户管理。

Posts、Drafts 和 Cache 列表的搜索、筛选、排序与批量选择以当前可见结果为范围；云端刷新保留当前内容，破坏性批量操作使用 Fluent Dialog。草稿删除携带 `expectedRevision` 和 `expectedGenerationId`，冲突时保留最新草稿。Dashboard 只展示真实文章 / 草稿数量和可确认的连接状态，不生成流量或趋势数据。

路由进入主应用后先经过 `SetupGate`，缺少变量、Secret 或绑定时显示初始化向导；配置完整后再经过 `AuthGate`，未登录时跳转 `/login`。

## 前端关键模块

### API 客户端

`src/lib/apiClient.ts` 提供：

- `buildApiUrl(path)`：统一把路径归一化到 `/api/*`。
- `getJson<T>()`：自动带 `credentials: include`，解析 JSON 或文本错误。
- `sendJson<T>()`：封装 POST/PUT/DELETE JSON 请求。

401 响应会先同步写出编辑器快照，再通知 `AuthGate` 跳转登录页。若浏览器拒绝写入快照，`AuthGate` 保留当前页面内存中的文档并提供下载恢复文件的入口，用户确认后才能继续登录。Vite 动态 chunk 加载失败时也会先保存快照，并由错误页提供用户主动恢复入口；应用不会自动刷新带有未保存内容的页面。

### Markdown 编辑工作区

文章与草稿使用 `ArticleMarkdownWorkspace`，由 Fluent `TabList` 选择四种模式。工作区默认 Live Preview，窄屏下 Split 临时降为 Live，宽屏模式偏好仍保留。编辑器路由按需加载；完整预览也只在 Split / Preview 挂载。

- `MarkdownEditor` 保留一个 CodeMirror `EditorView` / `EditorState`，用 `Compartment` 更新模式、主题和发布期间的只读状态。只有 `documentKey` 变化或真正重置文档时才重建实例。
- 编辑器格式命令使用 Fluent `Toolbar` 与 priority overflow；窄屏时保留常用命令，其他操作可从“更多格式命令”菜单访问。
- 格式工具栏位于工作区正文上方；Workspace 通过稳定 Portal 容器复用 MarkdownEditor 的同一份工具栏。编辑器工作区使用普通 Grid/Flex 与 `100dvh`，不依赖全局 VisualViewport 或软键盘状态监听。
- 同一文档的整篇替换必须通过 `MarkdownEditRequest` 传递 `documentKey`、预期 Markdown 版本、更新来源和 `replace-document` 语义。版本不匹配会保留当前编辑内容并进入冲突处理；裸 `value` 回流不会覆盖当前文档。
- 标题、链接、表格和代码块提供结构化插入对话框，最终仍由 CodeMirror Transaction 编辑 Markdown 原文；链接插入只接受安全协议或相对地址。对话框打开期间的文档变更会映射原位置；目标范围冲突时保留表单并提示。
- 命令栏保存状态根据当前文档与云端基线、本地恢复快照和冲突状态计算；历史操作消息单独展示。手机菜单触发的删除确认使用不依赖隐藏 Trigger 的 Fluent Dialog。
- Live 模式通过 `src/editor/markdownModes.ts` 把 Draftly 3.0.1 作为扩展接入。插件由编辑器会话工厂创建；`StableTablePlugin` 保留解析和显式命令，将改变行布局的装饰交给 StateField 直接提供，并禁用自动规范化文档的视图回调。
- Source / Split 源码模式使用 GFM、Draftly 行内扩展语法及 Front Matter / Hexo Note 解析器，仍显示完整 Markdown 原文。
- 多行 HTMLBlock 由 `htmlBlockDecorationField` StateField 直接向 CodeMirror 提供完整范围的 block replacement；内置 HTMLPlugin 只处理安全的 inline HTML，避免 viewport-scoped inline Widget 加 `display:none` 隐藏源码行造成高度映射失步。HTML、图片、数学、Mermaid 和 Note Widget 用 `estimatedHeight` 与合并后的 `requestMeasure()` / `ResizeObserver` 管理异步尺寸。
- `markdownParseRefreshExtension` 通过 CodeMirror `forceParsing()` 在短任务中推进当前视口的语法树，解析推进后才派发不进入历史的 `refreshMarkdownBlockDecorations` effect。块级 StateField 据此刷新已解析范围；普通选区移动不遍历整篇文档，也不会为阅读滚动 reveal 光标。该边界同时保证 CodeMirror 的已解析上下文与 StateField 使用的树快照同步。
- CodeMirror basic setup 独占 history 和默认按键；应用快捷键使用最高优先级。Draftly 的 Markdown keymap、HTML 补全和粘贴 URL 转链接仍由其 Markdown 支持提供。
- Live 图片与链接使用 Lezer 节点和应用资源解析器；不安全或无法解析的地址保留为可编辑源码。Front Matter 只在文档开头且 YAML 有效时折叠为摘要，显示 `title`、`date`、`updated`、`tags`、`categories` 和 `published`，点击可回到原文；Redefine 的 `{% notel ... %}` 通过受限解析器渲染，未知 Tag 保留源码。
- 数学和 Mermaid 插件按文档内容动态加载，不重建 EditorView。编辑器 Mermaid、完整预览和发布检查共用 `src/lib/mermaidService.ts` 的串行初始化、严格安全配置和缓存。文档发布校验独立于可见预览，并与实际提交版本对应；预览渲染错误单独报告。
- `src/lib/markdownRenderer.ts` 集中配置 markdown-it、KaTeX、脚注、缩写、定义列表、上/下标、高亮和 Hexo Tag 插件。完整预览和自定义 Tag 最终都经过 `src/lib/markdownSanitizer.ts` 的 DOMPurify 清理；本地 Blob URL 只有在应用资源解析器明确标记后才允许通过。Mermaid SVG 也经过 SVG sanitizer。尚未实现 Draftly 原位渲染的扩展语法仍由源码和完整预览保留。
- Live 内的 Hexo Note 正文延迟加载同一 Markdown-it renderer，禁用原始 HTML 并经 sanitizer 处理；异步更新后重新测量 Widget。
- 编辑文档按原行分隔符序列化，模式 / 主题切换不产生文档 transaction；Split 滚动同步只在 Split 模式运行，离开时取消定时器、动画帧和观察器。

`src/lib/editorRecovery.ts` 管理同步快照写出回调。编辑页在离开、认证过期和动态模块加载失败时使用相同快照格式；不改变现有 localStorage 快照结构或 Worker API。

### 图片仓

`MarkdownAssetPanel` 统一管理源站图片与草稿暂存图片：

- 源站图片来自 `/api/posts/assets?relativeId=...`，Worker 会读取 v3 的 `post.assetIndexPath` 对应 shard；旧 v2 `post.assets` 仅作短期兼容。
- 暂存图片来自 `/api/assets`，blob 在 R2，metadata 在 D1。
- 异步上传、压缩、改名和删除都绑定到当前 `documentKey` 会话；切换文章后，旧请求不会更新新文章的资源或插入 Markdown。
- 如果 Worker 配置了 `BLOG_ASSET_PUBLIC_URL`，暂存图片会带 `publicUrl`，预览和缩略图优先使用公开 R2 URL；未配置时回退到 `/api/assets/blob`。
- 上传大图时，浏览器端可先转 WebP 并压缩。
- 上传、粘贴、剪贴板读取共用同一套 incoming image flow。
- 图片列表支持按文件名、Markdown 路径和来源本地过滤。上传响应先更新已知 manifest，后续刷新失败不会撤销已成功上传或 Markdown 插入。
- 重命名暂存图片会同步 D1 metadata，并回调编辑器替换 Markdown 路径。
- 源站图片重命名/删除会调用 Worker 提交 GitHub commit，并验证源图片与 Markdown 的 Blob SHA。
- 两类文章编辑页共用辅助 Drawer 的“图片资源”和“文章属性”Tab；切换 Tab 会保留两个面板的业务状态。
- 文章属性编辑支持 `title`、`date`、`updated`、`tags`、`categories`、`published` 和草稿 / 派生草稿的 `relativeId`。属性变更作为版本化 CodeMirror edit request 应用，Undo/Redo、恢复快照和云端自动保存继续使用 Markdown 原文。
- Front Matter 更新仅改动目标 YAML 字段并保留其他字段、注释、换行和常见引号风格。日期未修改时保留原始时区与精度；无效 YAML、嵌套分类或无法安全编辑的值需要回到源码处理，不会自动 flatten 或规范化。

### 编辑快照与冲突处理

`src/lib/editorSnapshot.ts` 在 localStorage 保存编辑快照。V2 快照包含：

- 当前本地 Markdown。
- 打开页面时的云端 Markdown。
- base hash、revision 或 updatedAt。

新建草稿会生成独立的临时文档 ID；显式新建不会迁移旧版 `draft:new` 快照。未完成草稿可在原标签页、关闭后新开的标签页恢复；复制标签页优先通过 BroadcastChannel 认领检查隔离临时 ID，不支持 BroadcastChannel 时用独立 localStorage 租约键检测并发标签页。临时快照只在同一草稿成功取得云端 ID 后迁移；切换文档前会先保护旧 scope 的待保存快照。

`decideEditorConflict` 根据“本地、base、云端”三者关系判断：

- 本地与云端一致：使用云端并清理快照。
- 本地未改、云端已改：使用云端。
- 云端未改、本地已改：恢复本地。
- 双方都改：弹出 `EditorConflictResolverDialog`，支持逐 hunk 合并。

### 文档会话与云端保存

- D1 草稿使用服务端单调递增 `revision`。新客户端更新、重命名和删除会携带 `expectedRevision`，通过条件写入拒绝过期版本；旧客户端请求仍可用，但没有完整的陈旧写入保护。
- `migrations/0003_add_draft_revision.sql` 为已有 D1 增量增加 revision 与操作租约列；`0004_add_draft_placeholder_marker.sql` 标记图片上传创建的占位行；`0005` 增加 `source_revision` / `generation_id`；`0006` 增加 `publish_operations`。`ensureD1Schema` 按列检查并创建缺失表，不重建或清空旧草稿。
- 创建请求对相同内容重试保持幂等；不同内容占用同一 ID / 路径时返回冲突。图片上传建立的空占位草稿由 `is_placeholder` 标记，只允许在仍为空且版本未变化时被新文章接管；已有空草稿不会仅因含有图片而被当作占位行。
- 同一标签页的编辑恢复快照按 `draftId + sessionId` 隔离，记录本地内容和云端基线 revision。恢复快照一直保留到云端明确确认同一版本，冲突期间继续跟踪用户当前的本地内容。
- 草稿云端自动保存默认开启，仅适用于已存在且具有服务端 revision 的草稿；新草稿仍通过明确的手动保存建立。自动保存使用 2 秒静默等待和 12 秒最长等待，离线时保留本地快照，联网后重试；服务器 `Retry-After` 优先于有上限的指数退避。手动保存与自动保存共用 `DraftSaveCoordinator`。
- 自动保存偏好位于设置页并保存在当前浏览器，通过 storage 事件同步到其他标签页。关闭自动保存不会关闭本地恢复快照。
- 保存响应不确定时，客户端会读取云端确认结果：首建草稿按文章 ID 回查，内容一致才认定成功；已存在草稿按 revision 回查。若云端返回内容与提交版本不同且用户期间已有新编辑，会进入冲突处理，不覆盖较新的本地文档。
- 首次创建时 Worker 会补充 Front Matter 日期；丢失创建响应后的回查只接受与提交正文相同、且差异仅为服务端补入日期的版本。
- 自动保存遇到 404 会暂停云端写入并保留编辑会话。页面提示用户云端草稿已不存在；只有用户明确选择“另存为新草稿”后，才会为保留的 Markdown 分配一个未占用的新文章 ID。
- 草稿改名在取得 revision 租约后移动草稿和图片 manifest；数据库条件失败时不会清理旧记录。图片上传、改名和删除也受发布租约约束。
- 发布请求绑定 `expectedRevision` 和 `generation_id`，Worker 取得 D1 发布租约后只发布该实例版本。operation ID 还会校验仓库、分支、源版本、Markdown 和图片 manifest 指纹；GitHub marker 仅用于辅助恢复，持久化结果记录不依赖最近提交数量。已提交但 D1 / R2 清理失败会保留可重试状态，清理仅删除已确认发布版本的资源。缺少任一待发布暂存图片时发布会失败，不会静默忽略。
- 正式文章直接发布也会对暂存图片 manifest 使用 D1 租约；GitHub ref 更新前再次验证资源指纹。发布恢复会保存真实 Markdown Blob SHA，连续直接发布使用该 SHA 做下一次条件写入。正式文章不会因输入、页面切换或联网而自动提交。
- 缺少 `source_revision` 的旧派生草稿发布时会读取当前源文章并显示差异；用户明确确认后才会保存新的源基准，草稿正文保持原样，仍需再次点击确认发布。
- StableTable 使用 Lezer 表格节点定位合法 GFM 表格，局部按行解析单元格时会忽略转义竖线和行内代码中的竖线。

## Worker 请求链路

`src/worker/index.ts` 是唯一 Worker 入口：

1. `/api/health`、`/api/setup/status` 和少数认证接口可绕过完整 setup/auth 检查。
2. 其他 API 先调用 `getSetupStatus` 检查变量、Secret 和绑定。
3. 绑定了 D1 后调用 `ensureD1Schema`，保证表结构存在。
4. 未登录请求返回 401 并清理 session cookie。
5. 已登录请求分发到 route handler。
6. 非 `/api/*` 路径交给 Workers Assets；SPA 路由会重写到 `/index.html`。

## API 概览

认证与初始化：

- `GET /api/health`
- `GET /api/setup/status`
- `GET /api/auth/status`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/users`
- `POST /api/users`
- `DELETE /api/users/:username`

配置与状态：

- `GET /api/config/public`
- `GET /api/github/repo`
- `GET /api/settings/ui`
- `PUT /api/settings/ui`

文章索引与正式文章：

- `GET /api/index`
- `GET /api/posts/tree`
- `GET /api/posts/content?relativeId=...`
- `GET /api/posts/assets?relativeId=...`
- `GET /api/posts/asset/blob?repoPath=...`
- `POST /api/posts/asset/rename`
- `POST /api/posts/asset/delete`
- `POST /api/posts/rename`
- `POST /api/posts/published`
- `POST /api/posts/delete`

草稿与图片缓存：

- `GET /api/drafts`
- `POST /api/drafts`
- `GET /api/drafts/:id`
- `PUT /api/drafts/:id`
- `DELETE /api/drafts/:id`
- `POST /api/drafts/publish`
- `GET /api/assets`
- `POST /api/assets`
- `DELETE /api/assets?key=...`
- `GET /api/assets/blob?key=...`
- `POST /api/assets/rename`
- `GET /api/assets/cache`
- `DELETE /api/assets/cache`

## GitHub 集成

GitHub API 封装在 `src/worker/services/github/`：

- `githubClient.ts`：统一设置 GitHub headers、API version、User-Agent 和 Bearer token。
- `githubContent.ts`：读取 Markdown 或图片文件内容。
- `githubGitCommit.ts`：使用 Git Data API 批量创建 blob、tree、commit，并 fast-forward 更新分支。
- `githubRepo.ts`：检查仓库连接状态。

批量提交不会使用 contents API 的单文件更新，而是直接创建 tree，方便一次提交 Markdown、多个图片和删除项。

## admin-index 读取策略

`src/worker/services/indexer/adminIndex.ts` 从博客站点读取 `admin-index.json`，不再读写 Worker KV。

读取逻辑：

1. 组合 `BLOG_PUBLIC_URL + ADMIN_INDEX_PATH`。
2. 使用 `Cache-Control: no-cache` 和 `cf.cacheTtl = 0` 直接 fetch 线上 `admin-index.json`。
3. `/api/index` 和 `/api/posts/tree` 都返回这份线上结果。
4. `sourceCommitSha` 以 `admin-index.json` 自身字段为准。

前端通过 `src/lib/indexCache.ts` 把最近一次成功读取的 admin-index 保存在浏览器 localStorage。页面进入时先渲染浏览器缓存，再懒刷新线上索引；刷新失败时继续显示本地缓存并提示错误。

## post asset shard 读取策略

`admin-index.json` v3 不再包含全站图片清单或每篇文章完整 `assets` 数组。每篇文章只保留：

- `assetIndexPath`
- `assetCount`
- `assetTotalSize`

单篇源站图片索引由博客构建脚本输出到：

```txt
public/admin-index/post-assets/<relativeId>.json
```

Worker 的 `/api/posts/assets?relativeId=...` 会：

1. 读取最新 `admin-index.json`。
2. 找到对应 post。
3. 优先读取 `post.assetIndexPath` 指向的 shard。
4. shard 读取失败时返回空 `assets`，不让文章编辑页整体崩溃。
5. 旧 v2 索引没有 `assetIndexPath` 时，短期 fallback 到 `post.assets`。

## 草稿发布流程

草稿编辑页点击发布后：

1. 前端调用 `POST /api/drafts/publish`。
2. Worker 从 D1 读取草稿，从 R2 读取该草稿所有暂存图片。
3. Worker 计算 Hexo 目标路径：
   - Markdown：`POSTS_DIR/<relativeId>.md`
   - 图片：`POSTS_DIR/<folder>/<slug>/<filename>`
   - Markdown 引用：`<slug>/<filename>`
4. Worker 用 Git Data API 创建一个 batch commit。
5. 发布成功后删除 D1 草稿和对应 R2 暂存图片。

## 路径安全规则

正式文章和图片路径会经过 `src/worker/utils/pathSafety.ts`：

- `relativeId` 会去掉首尾斜杠、合并重复斜杠、替换反斜杠。
- 禁止空路径、绝对路径、`..`、`.` 和 `.git` 片段。
- 图片文件名只允许受支持扩展名：png、jpg、jpeg、gif、webp、svg、avif。
- GitHub repo path 必须位于 `POSTS_DIR` 下。

草稿 ID 由 `relativeId` 派生，逻辑在 `src/worker/services/d1/draftIds.ts`。

## 文章路径规则

`src/features/posts/postPathUtils.ts` 是前后端共享路径规则：

输入：

```ts
{
  postsDir: 'source/_posts',
  relativeId: 'ap-csa/00-about-ap-csa',
}
```

输出：

```ts
{
  folderPath: 'ap-csa',
  postSlug: '00-about-ap-csa',
  postPath: 'source/_posts/ap-csa/00-about-ap-csa.md',
  assetDir: 'source/_posts/ap-csa/00-about-ap-csa/',
  markdownAssetPrefix: '00-about-ap-csa',
}
```

图片 `example.png` 会变成：

```ts
{
  finalRepoPath: 'source/_posts/ap-csa/00-about-ap-csa/example.png',
  markdownPath: '00-about-ap-csa/example.png',
}
```

## 博客仓库脚本

`tools/generate-admin-index.mjs` 需要复制到博客仓库运行。它会：

- 扫描 `source/_posts/**/*.md`。
- 简单解析 front matter 的 title、date、updated、tags、categories、published。
- 扫描每篇文章同名资源目录里的图片。
- 读取 `_config.yml` 和 `package.json` 生成 `site` 摘要。
- 写入 `customize` adapter、panel 和 editable file 存在状态摘要，不写入配置正文。
- 输出 `public/admin-index.json` v3 轻索引。
- 输出 `public/admin-index/post-assets/<relativeId>.json` 单篇图片索引 shard。
- 尝试写入 Git commit SHA 和每篇文章最近 Git 提交日期。

后台依赖 `admin-index.json` 展示文章树、站点摘要、Hexo 设置和主题设置能力摘要；编辑某篇文章时再读取对应 post asset shard 展示源站图片。

## 开发约定

- 共享 API 类型优先放在 `src/shared/`，避免前后端类型漂移。
- 涉及文章路径时优先使用 `buildPostPaths` / `buildPostAssetPaths`。
- Worker 中任何来自请求的路径都要先经过 `pathSafety` 校验。
- 新增主题设置 adapter 时参考 [主题设置 Adapter 开发指南](customize-adapter-development.md)。
- D1 schema 修改时更新 `src/worker/services/d1/d1Schema.ts` 并新增递增 migration；不要改写已应用的历史 migration。
- 新增可见文案时同步更新 `src/i18n/resources.ts` 的中英文翻译。
- 新增 API 时同时更新本文档的 API 概览。
- 前端页面按 `loading / ready / error` 状态建模，复杂页面可继续使用 discriminated union。

## 常见调试路径

- 登录失败：检查 `ADMIN_USERNAME`、`ADMIN_PASSWORD`，以及浏览器是否带上 `hba_session` cookie。
- Setup 页面缺项：访问 `/api/setup/status` 看 `missing` 数组。
- 文章列表为空：确认博客站点能访问 `BLOG_PUBLIC_URL + ADMIN_INDEX_PATH`。
- 源站图片预览失败：确认 `post.assetIndexPath` 指向的 shard 已发布，shard 内 `assets[].repoPath` 在 `POSTS_DIR` 下，且 GitHub token 有 contents read 权限。
- 草稿图片上传失败：检查 D1/R2 binding，确认 `BLOG_ASSET_CACHE` 可写。
- 发布失败：检查 GitHub token 是否有 contents write 权限，目标分支是否允许 fast-forward 更新。

## Phase 8.1–8.2：用户路径与操作优先级

本轮使用本地 Vite 与 Playwright API Mock 操作完整页面，没有对生产 GitHub、D1、R2 执行测试写入。已完整阅读 UI Humanizer 及 UI、文案、其他框架参考文件。执行期间按维护者后续要求停止截图检查，最终变更以静态审查和非截图回归验证；不要把前期截图当作最终版本的完整视觉验收。

### 审计与实施记录

| 优先级 / 位置 | 用户任务与原路径 | 问题与修改 | 验证依据 |
| --- | --- | --- | --- |
| P1 / Dashboard | 新建、继续最近草稿，需要越过统计和系统状态 | 新建草稿移到页首，最近草稿前移；移除与导航、统计链接重复的快捷入口 | 登录、语言、主题、最近草稿直接打开回归；最终布局仅静态审查 |
| P1 / Posts、Drafts | 搜索 → 打开 → 返回 → 重新搜索 | 在当前标签页保留查询、筛选、排序、目录展开和列表滚动位置；不恢复批量选择或执行中操作 | 键盘打开长标题、多层目录、刷新、返回上下文回归 |
| P1 / Posts | 标题不可操作，必须找到每行 Primary 编辑按钮 | 标题成为语义 Button，移除重复编辑按钮；发布状态使用 Secondary；保留风险确认 | Enter 打开、长标题、筛选回归 |
| P1 / Posts | 多层目录只能全部展开；空列表无法刷新 | 目录名称可展开/折叠；刷新与反馈移到列表之外，空列表仍可恢复 | Space/Enter 折叠、刷新保持目录状态、空列表和失败回归 |
| P2 / Posts | 批量发布与隐藏共用同一个 busy 值 | 在既有 batchAction 中区分 publish / unpublish，只有实际执行的命令显示进度 | 延迟批量请求回归 |
| P1 / 编辑器辅助面板 | 同一个按钮反复点击只会打开 | 同 Tab 再次点击关闭，其他 Tab 点击切换；aria-expanded、aria-pressed 与当前 Tab 一致；格式栏图片入口明确打开图片 Tab；从遮罩图片仓直接插入成功后关闭遮罩并返回正文，宽屏内联图片仓保持打开 | 面板切换、关闭重开、属性未完成输入及 EditorView 回归 |
| P1 / ArticlePropertiesPanel | Apply 后可能仍显示未应用，或出现假冲突 | 先确认 Markdown 中的结果，再清理 pending 请求并保存新基线；保留等待期间新输入；Apply 放在面板上方并保持滚动可达 | 三项组件回归覆盖确认顺序、Undo、较新输入与真实冲突；完整页回归 |
| P1 / 发布反馈 | 草稿错误藏在图片 Tab，正式文章部分消息不可见 | 复用现有 state.message，在 DocumentCommandBar 下方显示可关闭的 Fluent MessageBar | 新草稿、派生草稿发布失败后重试；正式文章连续发布、失败后正文与 Blob SHA 保留 |
| P2 / 图片仓 | 源站改名 Dialog → 改名 → Popover → 确认 | 风险说明直接保留在 Dialog，一次明确提交；新增有名称的文件名字段、取消入口；不改 GitHub/SHA/路径替换逻辑 | 单次请求、Markdown SHA 与图片 SHA 绑定回归；确认次数 2 → 1 |
| P2 / 图片仓 | 上传和插入使用相同无文字图标，剪贴板与复制也相似 | 上传显示文字，剪贴板改用粘贴图标；插入、缩略图预览及低频 More Menu 保留；复制等待真正成功，拒绝权限时提示重试 | 上传失败重试、插入后继续写作、剪贴板拒绝回归 |
| P0 / 配置表单及原始文件 | 修改后直接返回、导航或关闭页面 | 添加未保存离开保护；保存中阻止丢弃，成功且无新修改时继续原导航；保留保存期间新输入 | 两类配置编辑页保存竞争与离开取消/放弃回归 |

保留 Fluent UI v9、四种编辑模式、顶部格式栏、Split 对齐、紧凑图片列表、自定义背景及手动正式发布。属性仍明确 Apply，以保护复杂 YAML、未知字段、注释、版本检查和 Undo；不改成逐字符写文档。Dashboard 统计、仓库连接及系统配置状态有真实数据来源，继续保留。删除与发布对 GitHub 有实际影响，继续保留一次必要确认。

### 验收范围与后续待办

- 最终检查：`pnpm typecheck`、`pnpm lint`、`pnpm build` 通过；lint 保留 15 条既有 Hook 警告，构建保留现有大分包提示。`pnpm test` 默认 5 秒下出现一项 Mermaid 冷启动超时；`pnpm test --maxWorkers=2 --testTimeout=20000` 最终 27 文件、143 测试全部通过，未修改该测试的断言或默认配置。
- 两个新增流程文件共 13 项，在 Chromium、Firefox、WebKit 合计 39 项通过；图片插入的焦点/光标增强断言另在三浏览器通过。输出使用独立的 `node_modules/.cache/phase81-*` 目录。原全量浏览器执行按停止截图要求中断，未宣称全套 e2e 最终通过。
- 既有自动保存、离线恢复、多设备冲突、认证恢复、Markdown 原文、Mermaid、HTML Block、长文档、布局和发布安全测试继续使用。新增测试见 `e2e/workflow-hierarchy.playwright.ts`、`e2e/workflow-publishing.playwright.ts` 和 `ArticlePropertiesPanel.test.tsx`。本项目的浏览器脚本是 `pnpm test:browser`，没有 `test:e2e`。
- 前期实际页面覆盖桌面、窄桌面、320/390/430px、中英文、明暗主题；维护者停止截图要求之后，后续修改未重新做视觉验收。真实手机 IME、软键盘、触屏选区、系统剪贴板权限交互及生产发布未验收。
- 8.5：统一加载、保存、重试反馈；本轮仅修复已有消息不可达，不建立新的异步控件框架。
- 8.6：沿用已有 Fluent 行为，后续审查 Motion 和减少动态效果支持。
- 8.7–8.8：真实设备输入、粘贴/压缩/重命名/删除全链路，复杂 Front Matter 各字段、路径迁移、权限拒绝、配置认证过期和真实发布冲突的完整人工验收。

## Phase 8.3–8.4：布局与文案 Humanization

按维护者要求仅静态审查代码，不做截图检查或浏览器矩阵。

| 位置 | 修改 | 依据 |
| --- | --- | --- |
| `pageStyles.ts`、`AppShell.tsx` | 页面允许内容收缩，不再用 `overflowX: hidden` 裁切溢出；静态 Card 移除悬停边框、阴影和 `transition: all`；窄屏 Row 保留自然换行，不一律纵向堆叠 | 共享样式会影响多数管理页面；普通分组不是可点击控件，布局应由内容自然换行 |
| `PostsPage.tsx` | 目录层级改由缩进和展开按钮表达，移除每层目录的边框卡片与悬停效果 | 多层目录嵌套完整 Card 会挤占正文空间；保留文章行、状态操作和目录行为 |
| `DashboardPage.tsx`、`DraftsPage.tsx` | 移除重复页面标题/无操作价值的 Dashboard、草稿和文章说明；新建草稿移至草稿页标题行 | 页面标题和功能已表达对象；D1/R2/GitHub 存储实现信息不帮助日常管理 |
| `CustomizePanelPage.tsx`、`CustomizeFileEditorPage.tsx` | 长表单及原始文件编辑的保存操作和未保存状态在滚动时保持可见；移除文件编辑器重复的“Raw Editor”小标题 | 长表单应可随时找到保存入口，文件名已在页面标题说明当前对象 |
| `ArticleMarkdownWorkspace.tsx`、编辑器页面、配置面板及 `resources.ts` | Mermaid 语法错误与行号按中英文语言资源显示；未知错误（包括服务端通用 Unknown error）统一显示当前语言的重试提示；修正 Redefine 设置区的硬编码英文标题及循环字段标签；文章索引空状态改为可执行的刷新说明 | 错误位置和操作名称要符合当前语言，并给空状态明确恢复动作 |

保留 Dashboard 的真实文章/草稿数、GitHub 状态和系统配置；保留缓存删除影响、草稿自动保存范围、复杂 YAML 提示及必要的发布风险说明。深层目录的静态布局和长配置表单保存入口已调整，最终视觉表现未用截图验收。Phase 8.5 的异步等待反馈与 8.6 的动效/减少动态效果仍待实施。

工程验证：`pnpm typecheck`、`pnpm lint`、`pnpm build` 均通过；lint 有 15 条既有 Hook 依赖警告，build 保留现有大分包提示。按本轮验证要求未执行截图、Playwright 或浏览器矩阵。
