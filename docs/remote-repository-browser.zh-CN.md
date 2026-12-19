# 远程仓库浏览与目录导出/检出设计

[English](remote-repository-browser.md) | 简体中文

状态：设计定稿，待实现  
适用版本：fkSVN 1.10.0 之后的版本

## 1. 背景与目标

当前 fkSVN 已能在「检出」页输入仓库 URL、通过一个简化的目录树选择子目录，并执行检出；也能对工作副本中的文件执行本地导出。但缺少一个独立的远程仓库浏览界面：用户无法像 TortoiseSVN / SmartSVN 的 Repository Browser 那样直接查看仓库目录结构、条目元数据，并在任意目录上右键执行「导出」或「检出」。

本设计新增一个独立的「仓库」页面，用于只读浏览远程 SVN 仓库，并在目录右键菜单中提供：

- **导出（Export）**：从仓库 URL 下载文件和目录到本地，不创建 `.svn` 元数据，得到一个干净的文件树。
- **检出（Checkout）**：从仓库 URL 检出一个工作副本，保留版本控制能力，目标目录可作为工作区打开。

### 1.1 目标

1. 输入任意仓库 URL（仓库根或子目录）即可打开浏览，支持 `HEAD` 或指定数字版本。
2. 左侧目录树按需加载子目录；右侧表格展示当前目录条目：名称、类型、大小、最后修改版本、作者、时间。
3. 支持面包屑、上一级、双击进入目录、刷新、复制 URL；仓库根之上不可继续向上。
4. 在目录上右键可「导出」「检出」「复制 URL」；文件上右键可「导出」「复制 URL」。
5. 导出与检出共用统一的进度、耗时、取消、错误展示；复用现有认证与 SSL 异常交互。
6. 不覆盖已有本地内容，所有危险目标在前后端双重校验。
7. 后端参数构造、XML 解析、前端 URL/路径工具均有自动化测试。

### 1.2 非目标（本阶段不做）

- 在仓库浏览器中直接提交、创建目录、删除、重命名、复制/移动、分支/标签。
- 文件内容预览、文件日志、Blame、属性编辑。
- `svn:externals` 展开为可浏览子节点（只提供「忽略 externals」选项）。
- 多个仓库书签管理、拖拽导出、批量多选检出。
- 单文件稀疏检出（文件仅支持导出；目录支持导出和检出）。
- Git 仓库浏览（本页面只针对 SVN）。

## 2. 调研摘要与参考

| 参考 | 关键做法 | 本设计取舍 |
| --- | --- | --- |
| TortoiseSVN Repository Browser | 左树右列表；顶部 URL 与版本；目录右键 Export / Checkout；F5 刷新；仓库根为最高层，不能向上越界；`svn list -v/-r URL` 与 `svn info` 获取信息 | 采用左树右表、URL + 版本栏、目录右键导出/检出、根目录越界保护 |
| SmartSVN Repository Browser | 独立浏览窗口；Check Out 向导可选版本、递归/稀疏、工作副本或仅导出 | 导出与检出拆成两个明确入口；提供 SVN `--depth` 与忽略 externals |
| JetBrains SVN Repository | 可浏览任意仓库位置，支持查看历史和检出 | 本阶段聚焦浏览 + 导出/检出，历史留待后续 |
| SVN CLI `svn list --xml` | XML 包含 `kind`、`name`、`size`、`commit@revision`、`author`、`date`；`--xml` 不与 `-v` 同用 | 改用 XML 输出获取完整元数据，替代当前纯文本解析 |
| SVN CLI `svn info --xml URL@` | 返回 `url`、`repository/root`、`revision`、`kind` | 解析仓库根，构建完整面包屑与目录树根 |
| SVN CLI `svn export [-r REV] [--depth ARG] [--ignore-externals] URL[@PEGREV] PATH` | 从仓库导出干净目录树，不创建 `.svn`；目标存在时默认拒绝覆盖 | 使用 `--` 参数边界与末尾 `@` 消除 peg revision 歧义；不传 `--force` |
| SVN CLI `svn checkout [-r REV] [--depth ARG] [--ignore-externals] URL[@PEGREV] [PATH]` | 创建或续传工作副本；支持稀疏深度 | 复用现有进度/取消通道，扩展 depth 与 ignore-externals |
| SVN 认证/SSL | 服务器可能返回 E170001/E215004 认证失败、E230001/E120171 证书/TLS 失败 | 复用现有 `invokeWithConnectionPrompt` 与 `checkConnection` |

参考资料：

- TortoiseSVN Repository Browser: <https://tortoisesvn.net/docs/release/TortoiseSVN_en/tsvn-dug-repobrowser.html>
- TortoiseSVN Checkout / Export: <https://tortoisesvn.net/docs/release/TortoiseSVN_en/tsvn-dug-checkout.html>、<https://tortoisesvn.net/docs/release/TortoiseSVN_en/tsvn-dug-export.html>
- SmartSVN Repository Browser: <https://docs.syntevo.com/SmartSVN/Latest/Manual/Repository-Browser>
- SmartSVN Check Out: <https://docs.syntevo.com/SmartSVN/Latest/Manual/Check-Out>
- SVN Book `svn list`: <https://svnbook.red-bean.com/en/1.8/svn.ref.svn.c.list.html>
- SVN Book `svn export`: <https://svnbook.red-bean.com/en/1.8/svn.ref.svn.c.export.html>
- SVN Book `svn checkout`: <https://svnbook.red-bean.com/en/1.8/svn.ref.svn.c.checkout.html>
- JetBrains SVN Repository: <https://www.jetbrains.com/help/mps/browsing-subversion-repository.html>

## 3. 产品与交互设计

### 3.1 入口

1. 顶部工具栏新增「仓库」按钮（位于「时间线」附近），路由 `/repository`，组件 `RepositoryView.vue`。
2. 左侧项目栏底部操作区新增「浏览远程仓库」按钮，点击进入同一路由。
3. 首次进入未保存 URL 时显示引导态：输入框 + 「打开」按钮；不自动发起网络请求。
4. 记住上次成功浏览的 URL（`localStorage`，键 `fksvn-remote-browser-url`），下次进入自动回填；是否自动重新加载由用户点击「打开」或按回车决定（避免无网络时卡住）。可同时记住上次使用的导出/检出父目录，用于预填目标路径。

### 3.2 页面布局

```text
┌──────────────────────────────────────────────────────────────────────┐
│ 仓库 URL [https://.../repo/trunk        ] 版本 [HEAD ] [打开] [刷新] │
│ 面包屑: repo / trunk / src            [复制当前 URL]                 │
├──────────────────────┬───────────────────────────────────────────────┤
│ 目录树（仅目录）      │ 当前目录条目表格                               │
│ ▾ repo               │ 名称        类型  大小  版本  作者  时间       │
│   ▾ trunk            │ 📁 src      目录   —    r42   alice  ...       │
│     ▸ src            │ 📄 README   文件  1.2KB r40  bob    ...       │
│     ▸ docs           │ ...                                           │
├──────────────────────┴───────────────────────────────────────────────┤
│ 当前浏览版本: r42 · 共 N 项 · 提示：右键目录可导出或检出              │
└──────────────────────────────────────────────────────────────────────┘
```

- 顶部栏：
  - URL 输入框：回车触发打开；支持粘贴带用户名或端口、`svn://`、`svn+ssh://`、`http(s)://`、`file://` 的 URL。
  - 版本输入框：留空表示 `HEAD`；填写必须是非负整数，否则阻止打开并提示。
  - 「打开」：解析 URL 与版本，获取仓库位置信息后加载目录树与当前目录。
  - 「刷新」：保持当前 URL 与版本重新加载目录树缓存与当前目录条目。
  - 面包屑：从仓库根到当前目录，每段可点击；当前段高亮。根目录不显示「上一级」或按钮禁用。
- 左侧目录树：
  - 根节点为 `repository_root`，只展示目录，不展示文件；展开时懒加载子目录。
  - 打开子目录 URL 时，自动加载并展开从仓库根到当前目录的祖先链，并高亮当前节点。
  - 点击节点切换当前目录；右键节点与右键表格行共用同一套目录菜单。
  - 加载失败在节点附近/页面错误区显示，允许重试。
- 右侧条目表格：
  - 列：名称（含目录/文件图标）、类型（目录/文件）、大小、最后修改版本、作者、时间。
  - 目录大小显示 `—`；时间按当前 locale 格式化；缺失作者/时间显示 `—`。
  - 默认排序：目录在前、文件在后，各自按名称不区分大小写升序；支持点击列头排序（Element Plus `sortable` 或自定义排序）。
  - 双击目录进入；单击选中；文件双击不执行任何破坏性操作（可选中）。
  - 空目录显示空状态；加载中显示骨架/loading；错误显示错误信息与「重试」。
  - 响应竞态：每次打开/切换/刷新递增 generation，过期响应必须丢弃，不得覆盖新目录内容。
- 状态栏/底部提示：显示解析后的实际版本（如 `r42`）与条目数，提示右键操作。

### 3.3 右键菜单

目录（表格行或树节点）右键：

| 菜单项 | 行为 |
| --- | --- |
| 导出… | 打开导出对话框，源为该目录 URL |
| 检出… | 打开检出对话框，源为该目录 URL |
| 复制 URL | 将完整 URL 写入剪贴板（复用 `writeClipboardText`） |

文件右键：

| 菜单项 | 行为 |
| --- | --- |
| 导出… | 打开导出对话框，源为该文件 URL |
| 复制 URL | 复制完整 URL |
| 检出… | 置灰并提示仅目录支持检出（本阶段不做单文件稀疏检出） |

交互细节：

- 右键不改变当前目录内容，但应选中被右键的条目，使视觉焦点清晰。
- 菜单使用固定定位浮层，点击空白、按 Esc、滚动或切换目录后关闭；支持键盘焦点样式。
- 操作进行中（`workspaceStore.operationBusy` 或传输中）禁用菜单项，避免并发 SVN 操作。
- 导出/检出入口同时可在顶部提供「导出所选」「检出所选」按钮（可选增强，不阻塞验收）。

### 3.4 导出对话框

标题：`导出 <目录名>` 或 `导出 <文件名>`。

字段：

1. 源 URL（只读，可省略号 + title 显示完整值）
2. 版本：默认当前浏览版本（若顶部版本留空则留空表示 `HEAD`）；非负整数校验。
3. 目标目录（必填）：
   - 文本框 + 「浏览…」按钮；「浏览…」选择父目录后自动追加 URL 末段目录/文件名（经过文件名清理）。
   - 默认预填：上次使用的父目录 + URL 名称；无记录时留空。
   - 导出目标必须是一个尚不存在的路径；已存在（包括空目录）直接提示更换，不自动覆盖。
4. 深度（`--depth`）：`全部（infinity，默认）`、`仅直接子项（immediates）`、`仅文件（files）`、`仅当前目录（empty）`。
5. 复选项：`忽略 externals（--ignore-externals）`，默认不勾选。
6. 操作按钮：`开始导出`、`取消`。

行为：

- 校验通过后进入传输态：显示 `SvnProgressPanel`（阶段 `exporting`、条目计数、耗时、取消按钮、目标路径），表单禁用，阻止重复提交与路由离开。
- 成功：展示成功状态与输出日志，提供「打开文件夹」按钮（调用 `openWorkspaceTarget(target, 'explorer')`）与「关闭」。
- 失败/取消：保留表单输入与目标路径，显示错误；取消后不清理已导出的部分文件（与现有 SVN 行为一致），提示用户检查目标目录。认证/SSL 错误由现有连接提示处理。
- 关闭对话框在传输中禁用；传输结束后可关闭。

### 3.5 检出对话框

标题：`检出 <目录名>`。

字段：

1. 源 URL（只读）
2. 版本：同导出，默认当前浏览版本/`HEAD`。
3. 目标目录（必填）：
   - 文本框 + 「浏览…」；预填规则同导出。
   - 目标路径必须不存在，或为已存在的空目录；存在且非空/非目录时阻止并提示更换。
4. 深度（`--depth`）：`全部（infinity，默认）`、`仅直接子项（immediates）`、`仅文件（files）`、`仅当前目录（empty）`。
5. 复选项：`忽略 externals（--ignore-externals）`，默认不勾选。
6. 操作按钮：`开始检出`、`取消`。

行为：

- 传输态同导出，阶段 `checkingOut`；复用现有 `svnCheckout` 进度与取消。
- 成功：展示成功状态与输出日志；提供「打开工作区」（`loadWorkspace(target)` 成功后 `router.push({ name: 'workspace' })`）与「继续浏览」/「关闭」。不自动跳转，保留当前浏览上下文。
- 失败/取消：保留表单与输入；若错误为工作副本锁定（`E155004` / `E155037`），显示与检出页一致的「清理并重试」入口，使用相同目标、版本、depth、ignore-externals 重试。
- 与检出页一致，成功后目标路径应被登记为最近工作区（通过 `loadWorkspace` 完成）。

### 3.6 状态与异常处理

| 场景 | 处理 |
| --- | --- |
| URL 为空/非法协议 | 前端阻止并提示；后端再次校验协议白名单 |
| 版本非法（负数、小数、非数字） | 前端阻止并提示；后端类型为 `Option<u64>` |
| 目录不存在/无权限/网络错误 | 显示 SVN 错误原文，提供重试；保留输入 |
| 认证失败 | 复用 `invokeWithConnectionPrompt` / `checkConnection` 弹出凭据框 |
| TLS/证书失败 | 复用现有安全例外确认与记忆机制 |
| 目标已存在 | 后端返回明确中文/本地化错误；前端在对话框内展示，不启动 SVN |
| 检出目标非空 | 后端拒绝；提示选择新目录或空目录 |
| 用户取消 | 错误映射为 `operation.cancelled`，保留输入，不标记成功 |
| 快速切换目录 | generation 丢弃过期响应，避免旧目录结果覆盖新目录 |
| 仓库根再向上 | 禁用「上一级」，不会请求父路径 |
| URL 含 `@`、空格、中文 | 请求目标追加末尾 `@` 防止 peg 解析；URL 路径段由 `Url` 编码；显示时解码名称 |
| Windows 路径/盘符/反斜杠 | 目标路径规范化交给后端 `normalize_svn_path`；前端按父目录风格拼接分隔符 |
| 传输中离开页面/切项目 | `onBeforeRouteLeave` 阻止，`operationBusy` 禁用导航与菜单 |

## 4. 技术设计

### 4.1 后端（Rust / Tauri）

保持 `executor`、`operations`、`parser` 职责边界：参数构造与校验在 `operations`，XML 解析在 `parser`，Tauri 命令薄封装在 `main.rs`。

#### 4.1.1 数据结构

```rust
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct RepositoryEntry {
    pub url: String,
    pub name: String,
    pub is_directory: bool,
    pub size: Option<u64>,
    pub revision: Option<u64>,
    pub author: Option<String>,
    pub date: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct RepositoryLocation {
    pub url: String,
    pub repository_root: String,
    pub revision: u64,
    pub node_kind: String,
}
```

- 保留 `url`、`name`、`is_directory` 兼容现有检出页目录选择器。
- 新增字段全部可选，前端缺失时显示 `—`。

#### 4.1.2 解析 `svn list --xml`

在 `parser.rs` 新增 `parse_list_xml(xml: &str, base_url: &str) -> Result<Vec<RepositoryEntry>, SvnError>`：

- 解析 `<entry kind="dir|file">`、`<name>`、`<size>`、`<commit revision="...">`、`<author>`、`<date>`。
- 名称 XML 反转义；`url` 通过 `operations::url_for_path(base_url, name)` 生成，确保空格/中文/特殊字符正确编码。
- `is_directory = kind == "dir"`；目录 `size` 可保留 `Some(0)` 或归一为 `None`（前端按类型显示 `—`）；缺失 `author`/`date` 为 `None`；缺失 `commit`/`revision` 为 `None`。
- 空 `<lists>` 返回空数组；非法 XML 返回 `SvnError::ParseError`。
- 单元测试覆盖目录/文件、缺失作者日期、XML 转义、中文/空格名称 URL 编码。

`browse_entries(url, revision)` 改为执行：

```text
svn list --xml [-r REV] -- <url>@
```

（无版本时省略 `-r`，默认 HEAD。）调用 `parse_list_xml`。保留现有参数顺序与 `--` 边界。

#### 4.1.3 仓库位置信息 `svn_repository_info`

- 新增 `operations::repository_info(url, revision) -> Result<RepositoryLocation, SvnError>`。
- 执行 `svn info --xml -r <REV 或 HEAD> -- <url>@`，复用 `parse_info_xml`，转换为 `RepositoryLocation`。
- `repository_root` 用于目录树根与面包屑；`revision` 为解析后的实际数字版本（便于页面显示 `rN`）。
- 新增 Tauri 命令 `svn_repository_info(url: String, revision: Option<u64>) -> Result<RepositoryLocation, String>`，前端通过 `invokeWithConnectionPrompt` 调用，复用认证/SSL 交互。

#### 4.1.4 远程导出 `svn_export_url`

- 新增 `operations::export_url(url, path, revision, depth, ignore_externals, progress) -> Result<String, SvnError>`。
- 参数构造：

```text
svn export [-r REV] [--depth DEPTH] [--ignore-externals] -- <url>@ <normalized_path>
```

- 校验：
  - URL 非空、无控制字符，协议白名单：`http`、`https`、`svn`、`svn+ssh`、`file`。
  - `depth` 仅允许 `infinity`、`immediates`、`files`、`empty`（缺省不传）。
  - 目标路径必须为绝对路径且包含文件名；父目录存在且为目录；目标本身不存在（`symlink_metadata` 返回 NotFound），拒绝覆盖，不传 `--force`。
- 使用 `execute_svn_with_progress` 执行，进度通道复用 `Progress`；命令内阶段为 `exporting`。
- Tauri 命令 `svn_export_url(url, path, revision, depth, ignore_externals, operation_id, progress, webview) -> Result<CommandResult, String>`，用 `operation::run` 包装以支持取消，失败时返回错误字符串，成功返回 `CommandResult { success: true, output, error: None }`。
- 前端调用前通过 `checkConnection(url, operation)` 完成只读连接检查与认证/SSL 提示，再单次执行导出。

#### 4.1.5 扩展检出 `svn_checkout`

- 为现有 `svn_checkout` 增加可选参数：
  - `depth: Option<String>`（同上白名单）
  - `ignore_externals: Option<bool>`（默认 false）
- 参数构造扩展为：

```text
svn checkout [-r REV] [--depth DEPTH] [--ignore-externals] -- <url>@ <path>
```

- 保留原有 `revision`、`operation_id`、`progress`、取消与 `checkingOut` 阶段；兼容现有调用方（CheckoutView、update_result 测试等）。
- 目标校验在 `operations` 中进行：绝对路径；父目录存在；目标不存在或为已存在空目录；拒绝非空目录/文件。
- 注意：现有 `checkout_with_progress` 被 `update_result.rs` 测试调用，调整签名时同步更新调用点，或保留旧函数委托新函数。

#### 4.1.6 安全与边界

- 所有目标参数放在 `--` 之后；URL 目标追加末尾 `@`。
- 不使用 `--force`，不覆盖已有导出/检出目标。
- 不通过 shell 拼接命令，全部以参数数组传给 `svn` 进程。
- 取消通过 `operation::run` 的 drop 机制终止子进程；保留已产生的部分结果并在 UI 提示。
- 认证/SSL 逻辑不重复实现，全部走现有连接提示与凭据配置。

### 4.2 前端 API 与纯逻辑

#### 4.2.1 `src/api/svn.ts`

```ts
export type RepositoryDepth = 'infinity' | 'immediates' | 'files' | 'empty'

export interface RepositoryEntry {
  url: string
  name: string
  is_directory: boolean
  size?: number | null
  revision?: Revision | null
  author?: string | null
  date?: string | null
}

export interface RepositoryLocation {
  url: string
  repository_root: string
  revision: Revision
  node_kind: string
}

export interface RepositoryTransferOptions {
  revision?: Revision
  depth?: RepositoryDepth
  ignoreExternals?: boolean
}

export function svnBrowseEntries(url: string, revision?: Revision): Promise<RepositoryEntry[]>
export function svnRepositoryInfo(url: string, revision?: Revision): Promise<RepositoryLocation>
export function svnExportUrl(
  url: string,
  path: string,
  options?: RepositoryTransferOptions,
  operation?: SvnOperationOptions,
): Promise<CommandResult>
export function svnCheckout(
  url: string,
  path: string,
  revision?: Revision,
  operation?: SvnOperationOptions,
  protocol?: 'svn' | 'git',
  options?: Pick<RepositoryTransferOptions, 'depth' | 'ignoreExternals'>,
): Promise<CommandResult>
```

- `svnRepositoryInfo`、`svnBrowseEntries` 使用 `invokeWithConnectionPrompt`。
- `svnExportUrl` 先 `await checkConnection(url, operation)`，再 `invoke('svn_export_url', { url, path, revision, depth, ignoreExternals, operationId, progress })`。
- `svnCheckout` 在现有参数基础上透传 `depth`、`ignoreExternals`；Git 分支忽略新增选项。
- 保持现有 `svnExport`（工作副本导出）不变。

#### 4.2.2 `src/utils/repositoryBrowser.ts`（纯函数，可单测）

| 函数 | 约定 |
| --- | --- |
| `normalizeRepositoryUrl(input: string): string` | 去首尾空白；拒绝空串、内部空白/控制字符；仅当路径部分非空时去除末尾 `/`；保留 `scheme://host` 结构 |
| `repositoryDisplayName(url: string): string` | 取 URL 路径最后一段并 `decodeURIComponent`（失败回退原串）；无路径段时返回 host 或 URL |
| `repositoryBreadcrumbs(rootUrl: string, currentUrl: string): Array<{ name: string; url: string }>` | 返回仓库根到当前 URL 的路径段（含根），每段名称解码；当前 URL 不在根下时至少返回根与当前项；根节点名称为 `repositoryDisplayName(rootUrl)` |
| `repositoryParentUrl(rootUrl: string, currentUrl: string): string | null` | 当前为根或不在根下返回 `null`，否则返回上一级 URL |
| `suggestLocalTarget(parentDirectory: string, url: string): string` | 按父目录分隔符风格拼接清理后的 URL 末段名称；替换 Windows 非法字符 `<>:"/\\|?*` 与控制字符为 `_`，去除首尾点和空格，空则回退 `repository` |
| `formatRepositorySize(size: number | null | undefined): string` | 非负整数格式化为 `B` / `KB` / `MB` / `GB`（1 位小数）；空/负数/非数字返回 `—` |

新增 `tests/repositoryBrowser.test.cjs`，沿用现有 `typescript` + `vm` 方式测试上述纯函数。

### 4.3 前端页面 `src/views/RepositoryView.vue`

- 使用 Composition API + 现有 Element Plus 组件与图标；不引入新依赖。
- 状态：
  - `urlInput`、`revisionInput`、`currentUrl`、`resolvedRevision`、`location`
  - `treeData` / 目录树加载缓存、`entries`、`loading`、`error`
  - `contextMenu`（visible、x、y、target）
  - `transfer` 对话框状态（mode: `'export' | 'checkout'`、source、name、isDirectory、form、phase、result、lockedRequest）
  - `operation = useSvnOperation()`、`progress = useSvnProgress()`、`workspaceStore`
- 并发与竞态：浏览请求使用递增 generation；过期响应丢弃。
- 目录树：
  - 根为 `location.repository_root`；打开子目录时逐级加载祖先目录并展开。
  - 可用 `el-tree`（懒加载/手动加载）或轻量递归组件实现；必须保证只加载目录、展开不重复请求、错误可重试。
- 表格与右键菜单：
  - 右键目录/文件显示菜单；目录可导出/检出/复制 URL，文件可导出/复制 URL，检出置灰。
  - 菜单固定定位并处理点击外部/Esc/滚动关闭。
- 传输：
  - 导出调用 `svnExportUrl`；检出调用 `svnCheckout`（携带 depth/ignoreExternals）。
  - 统一用 `operation.run`、`progress.start/clear/finish`、`workspaceStore.setOperationBusy`；`SvnProgressPanel` 展示进度与取消。
  - 检出锁定错误（`E155004` / `E155037`）提供清理并重试（调用 `svnCleanup(target)` 后重跑）。
  - 成功/失败结果区、打开文件夹/打开工作区按钮、取消/关闭保护。
  - `onBeforeRouteLeave` 在传输中返回 false。
- 样式：
  - 复用 `compact-workbench` / 现有卡片与设计变量，适配浅色/深色主题；窄屏时树与表格上下布局或隐藏/折叠树。
  - 菜单、对话框、进度面板在深色主题下可读。

### 4.4 路由、导航与国际化

- `src/router/index.ts` 新增路由：

```ts
{ path: 'repository', name: 'repository', component: () => import('@/views/RepositoryView.vue'), meta: { title: 'menu.repository' } }
```

- `src/layouts/MainLayout.vue`：
  - 顶部工具栏新增「仓库」按钮，激活态与禁用逻辑同其他按钮。
  - 左侧项目栏底部新增「浏览远程仓库」按钮，进入 `repository` 路由。
  - `workspaceStore.operationBusy` 时禁用导航（现有逻辑自动覆盖）。
- 五个 locale（`zh-CN`、`zh-TW`、`ja-JP`、`ko-KR`、`en-US`）同步新增：
  - `menu.repository`
  - `repository.*`：标题、URL/版本占位、打开、刷新、上一级、复制 URL、列名（名称/类型/大小/版本/作者/时间）、目录/文件、空状态、错误重试、右键菜单（导出/检出/复制 URL、仅目录支持检出提示）、对话框字段与按钮、depth 选项、忽略 externals、进度与结果文案、打开文件夹/打开工作区/清理并重试、目标路径预填与校验提示。
  - `svnProgress.exporting`（正在导出文件 / Exporting files 等）。
- 所有用户可见文案必须走 i18n，不硬编码中文。

## 5. 测试与验收

### 5.1 自动化测试

1. Rust 单元测试：
   - `parse_list_xml`：目录/文件、大小、版本/作者/时间、缺失字段、XML 转义、中文与空格名称 URL。
   - URL 校验、depth 校验、导出/检出参数构造、目标路径校验（存在/不存在/空目录/非空目录/父目录缺失）。
   - 本地 `svnadmin` 集成测试（工具缺失时跳过）：创建仓库并提交目录/文件后，验证 `browse_entries` 元数据与编码、`repository_info` 根与版本、`export_url` 指定版本与 depth、`checkout_with_progress` 新参数。
2. 前端单元测试：
   - `tests/repositoryBrowser.test.cjs` 覆盖 URL 规范化、显示名、面包屑、父级、目标路径建议（POSIX/Windows/非法字符）、大小格式化。
3. 构建与静态检查：
   - `npm run check`（`vue-tsc` 构建、全部 node 单测、`cargo fmt --check`、`cargo test`）。
4. 手工验收（至少一个本地 `file://` 仓库或真实测试仓库）：
   - 打开仓库根与子目录 URL、切换 HEAD/历史版本、刷新。
   - 展开/切换目录、双击进入、面包屑与上一级、根目录禁用上一级。
   - 目录右键导出（含 depth/ignore externals）、文件导出、目标已存在被拒绝。
   - 目录右键检出（含 depth/ignore externals）、取消、成功打开工作区、非空目标被拒绝、锁定清理重试。
   - 认证失败/SSL 失败提示路径（可 mock 或真实环境）。
   - 浅色/深色主题与窄窗口下布局无溢出、菜单/对话框可见。

### 5.2 完成定义（DoD）

- 设计中的所有 P0 交互可用：浏览、目录树/表格、面包屑、右键导出/检出/复制 URL、进度/取消/错误、结果操作。
- 五个 locale 完整且无缺失 key；`npm run check` 通过。
- 后端命令有单元/集成测试；前端纯函数有单测。
- 文档更新：用户手册中文/英文增加「浏览远程仓库」章节；设计文档与实现一致。
- 不破坏现有检出页目录选择器、Git 检出与工作区导出。

## 6. 开发计划与任务拆分

按文件边界拆成互不重叠的并行任务，主 Agent 负责集成、验收与最终 `npm run check`。

| 任务 | 负责范围（允许改动文件） | 依赖 | 验收 |
| --- | --- | --- | --- |
| T1 后端能力 | `src-tauri/src/svn/parser.rs`、`src-tauri/src/svn/operations.rs`、`src-tauri/src/main.rs`（及必要的 `src-tauri/src/svn/update_result.rs` 调用点） | 无 | `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`、`cargo test --manifest-path src-tauri/Cargo.toml`；命令注册完整 |
| T2 前端 API 与纯逻辑 | `src/api/svn.ts`、`src/utils/repositoryBrowser.ts`（新）、`tests/repositoryBrowser.test.cjs`（新） | 无（契约见 4.2） | `node --test tests/repositoryBrowser.test.cjs`；接口导出与 4.2 一致 |
| T3 仓库浏览页面与导航/文案 | `src/views/RepositoryView.vue`（新）、`src/router/index.ts`、`src/layouts/MainLayout.vue`、`src/i18n/locales/{zh-CN,zh-TW,ja-JP,ko-KR,en-US}.ts` | T2（接口契约可并行编码，集成后验证） | `npm run build`；五语言 key 对齐；交互符合第 3 节 |
| T4 文档更新 | `docs/user-guide.md`、`docs/user-guide.zh-CN.md` | 无（按设计编写） | 中英文手册均新增章节且互相链接 |
| T5 集成验收 | 主 Agent + 复核 Agent | T1–T4 | `npm run check` 通过；手工/本地仓库冒烟；diff 审查无越界改动 |

建议派发顺序：T1、T2、T4 并行先行；T2 完成后派 T3；全部完成后派 T5 复核并运行完整检查。同一子任务返工不超过 2 轮。

## 7. 后续演进

- 文件日志、Blame、属性查看与差异对比入口。
- 仓库书签/最近仓库列表、从工作区直接定位到仓库浏览器对应目录。
- 单文件稀疏检出、多选批量检出/导出、拖拽导出。
- 仓库写操作（新建目录、删除、重命名、分支/标签）与权限确认。
- `svn:externals` 节点展开与标记。
