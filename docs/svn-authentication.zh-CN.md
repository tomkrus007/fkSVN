# 带认证 SVN 服务端支持设计

[English](svn-authentication.md) | 简体中文

状态：已实现  
适用版本：fkSVN 1.10.0 之后的版本

## 1. 现状核查与差距

### 1.1 已实现的部分

自 v1.3.1 起，fkSVN 对 HTTP(S) 仓库已有部分被动式认证支持：

- `src/api/connection.ts` 会识别 `E170001` 和 `E215004`，从 SVN 错误文本中提取 `http://` 或 `https://` URL，弹出账号密码输入框，调用 `configure_svn_credentials`，然后重试失败的命令一次。
- `src-tauri/src/svn/executor.rs` 在进程内存中保存凭据，以 `Url::origin()` 为作用域，并在匹配的命令中注入 `--username`、`--password-from-stdin` 和 `--no-auth-cache`。
- 用户手册说明 HTTP(S) 认证失败会弹出凭据输入框，且凭据仅在当前会话内存中保留。

这只是一个被动补救逻辑，还称不上可发现、完整的通用认证功能。以下局限描述的是 v1.3.1 设计前的状态；已实现的行为见第 2–8 节。

### 1.2 已确认的局限

1. **`svn://` 认证完全不可用。** 前端的 `parseAuthFailure` 只接受 `http:` 和 `https:`，后端的 `configure_credentials` 同样只允许 `http` 和 `https` 两种协议。因此，带认证的 `svnserve` 仓库永远不会弹出输入框，应用也无法访问。

   使用 SVN 1.15.0 和 `svnserve`（`anon-access = none`，启用密码数据库）的复现结果：

   ```text
   $ svn --non-interactive info svn://127.0.0.1:39691/repo
   svn: E170013: Unable to connect to a repository at URL 'svn://127.0.0.1:39691/repo'
   svn: E170001: Can't get username or password
   ```

   改用 `--username` 和 `--password-from-stdin` 提供凭据后，同一命令可以成功，说明 SVN CLI 本身支持该机制；只是 fkSVN 的协议过滤与凭据存储拒绝接受。此外，用 `Url::origin()` 作为凭据键时，`svn://` 等非特殊协议会得到不透明的 `"null"` origin，必须改用能区分协议的规范服务器键。

2. **界面上没有可见的凭据输入或管理入口。** 设置中只有 TLS/证书例外列表（“已记住的服务器”），检出页和仓库页都没有账号输入区，也没有凭据列表或显式的“添加账号”操作。只有命令因特定错误格式失败后才会弹窗，因此用户很自然地认为不支持认证。

3. **错误分类依赖脆弱的文本匹配。** `parseAuthFailure` 要求错误同时包含特定错误码、英文 `URL`/`for` 字样以及引号内的 HTTP(S) URL。遇到认证域格式（`<https://host> realm`）、本地化的 Windows 提示、转义冒号、没有引号 URL 的错误或未来 SVN 版本的措辞变化时，就会跳过弹窗，只显示原始错误。仅出现 `E170013` 只表示连接上下文错误，不能作为认证失败的依据。

4. **凭据生命周期不可见。** 凭据只保存在内存中，用户无法在界面中查看、修正或删除。输错密码后，或想在离线环境中预先输入凭据时，都没有管理入口。

5. **目前只覆盖 HTTP(S) 和基于密码的认证。** `svn+ssh://` 依赖 SSH agent/密钥配置，不能通过 SVN 密码弹窗解决；`file://` 无需认证。HTTP 代理认证、TLS 客户端证书、NTLM/Kerberos 集成认证以及令牌/OAuth 流程不在账号密码表单的覆盖范围内。应用应明确说明这些边界，而不是静默失败。

### 1.3 结论

用户反馈在常见部署场景下基本属实：fkSVN 确实没有可见的用户名密码入口，带认证的 `svn://` 服务端则完全无法使用。HTTP(S) 虽有 v1.3.1 引入的隐藏弹窗，但入口不可发现、状态不可管理、错误匹配也不够健壮。本设计为 `http://`、`https://` 和 `svn://` 服务端补齐通用的用户名密码认证，并增加显式凭据入口，同时保持现有安全模型。

## 2. 目标与非目标

### 2.1 目标

1. 为 `http://`、`https://`、`svn://` 仓库提供用户名密码认证，覆盖检出、远程仓库浏览/导出、时间线、更新、提交、对比/Blame/预览等交互式远程命令。
2. 提供可发现、非弹窗式的凭据入口：检出页和仓库页上的可选用户名/密码内联输入框、设置凭据区中的内联添加/编辑表单，以及页面级的需要认证/认证失败提示；不使用认证失败弹窗。
3. 手动输入的凭据仅保存在本次运行的内存中，按规范化后的服务器键和显式用户名严格隔离，绝不写入设置，也不写入 SVN 凭据缓存。成功浏览或检出过的远程连接会以连接列表形式保存到应用私有配置文件（`svn-remembered-connections.json`，Unix 下仅当前用户可读写）；启动时加载列表，仓库页显示“已保存连接”下拉列表供用户选择连接并复用已保存凭据。点击“删除连接”或在设置中删除账号会删除对应记录。
4. 让认证失败分类在 SVN 版本、平台和两类传输协议下都足够健壮。
5. 保持安全的重试语义：内联凭据在请求前配置；认证失败只在页面显示提示，绝不自动重试；修改类操作仍先执行只读连接预检，实际修改失败后绝不自动重复执行。
6. 保持 TLS/证书例外处理与认证相互独立，并保留组合重试预算和服务器作用域隔离。

### 2.2 非目标

- 将密码以明文保存到 `localStorage`、设置文件、日志或项目文件中。成功连接仅由后端保存到带用户权限的应用私有配置文件（系统钥匙串持久化属于后续独立增强）。
- 为 `svn+ssh://` 提供密码认证。它依赖系统 SSH 客户端、SSH agent、密钥和用户 SSH 配置，fkSVN 不会把 SVN 密码传给 SSH。
- TLS 客户端证书、代理凭据、OAuth/SAML 设备流程、NTLM/Kerberos SSO 或硬件令牌。外部已配置的现有 SVN/操作系统行为保持可用；不支持的错误应清楚提示。
- 在单个 SVN 进程内按 realm 自动选择多个账号。一个命令最多接收一份由服务器作用域和 URL 用户名选出的凭据。
- Git 凭据（由 Git 后端单独处理）。

## 3. 协议与凭据模型

### 3.1 支持的协议

| URL 协议 | 是否支持账号密码表单 | 行为 |
| --- | --- | --- |
| `http://` | 是 | 保持现有行为，扩展错误解析和可见管理入口 |
| `https://` | 是 | 同 HTTP；认证前仍先完成 TLS 校验 |
| `svn://` | 是 | 新增一等支持，覆盖 `svnserve` 密码数据库和 SASL 用户名密码认证 |
| `svn+ssh://` | 否 | 依赖 SSH agent/密钥/配置；认证失败时在页面显示明确的 SSH 提示，不显示密码表单 |
| `file://` | 否 | 无需认证，永不显示需要认证的错误 |

### 3.2 服务器作用域规范化

为凭据创建独立的规范服务器键；不要复用仅支持 HTTPS 的 `ssl_compat::normalize_server`，也不要对非特殊协议依赖 `Url::origin()`。

- 格式：`scheme://host[:port]`，协议名小写，主机名小写（IPv6 保留方括号），省略默认端口，去掉路径、查询、片段和用户信息。
- 默认端口：`http` 80，`https` 443，`svn` 3690。
- `http` 与 `https` 保持不同作用域，`svn` 也与二者隔离。
- 拒绝包含密码的服务器作用域。前端在任何远程操作前拒绝或移除带密码的仓库 URL，并提示用户把密码填到内联凭据输入框中。
- 前后端一致地解析百分号编码的 URL 用户名（比较前先解码用户信息）。URL 用户名为空表示“使用该服务器当前/默认凭据”。
- 一条 SVN 命令中的所有显式远程 URL 必须具有相同的规范服务器键，才会注入凭据；纯本地命令永不接收凭据。
- 主机名必须精确相等，不使用后缀或前缀匹配。

### 3.3 凭据存储

凭据保存在 Rust 后端中，由 `RwLock`/`Mutex` 保护；手动输入的凭据仅存于进程内存，成功连接的凭据标记为“已记住”并加载/保存到应用私有配置文件：

```text
Credential {
  server: String       // 规范化服务器键
  username: String
  password: String     // 永不返回给前端
  remembered: bool     // 成功连接后持久化，下次启动自动加载
}
```

选择规则：

1. 目标 URL 带有用户名时，精确选择 `(server, 解码后的用户名)`。没有匹配项就不注入凭据；命令失败后页面显示需要认证提示。
2. URL 不带用户名时，使用该服务器最近配置或最近成功使用的凭据。同一 `(server, username)` 只保留最新一条；更新密码即替换该条目。
3. 同一服务器允许存在多个账号，但必须在 URL 中指明账号；界面标注当前默认账号。要切换默认账号，可添加或更新该账号。
4. 删除凭据会同时从后端内存、界面、已保存连接列表和持久化文件中移除；替换凭据不影响已启动的 SVN 命令，这些命令在启动子进程前各自保存一份存储快照。
5. 手动输入的凭据仅本次运行有效。成功浏览远程仓库或完成检出后，向已保存连接列表加入 `(url, server, username)` 记录（URL 包含显式用户名），将凭据标记为已记住，并一起原子写入应用私有配置文件；应用启动时加载列表与已记住凭据。仓库页提供“已保存连接”下拉列表，用户显式选择后自动填入 URL，用户名/密码留空即可复用已保存凭据而无需重新输入。`SavedConnectionInfo` 为 `{ url, server, username }`；`CredentialInfo` 仍带 `remembered` 标志。

## 4. 后端设计

### 4.1 模块职责

新增 `src-tauri/src/svn/credentials.rs`，避免继续膨胀 `executor.rs`：

- `credentials.rs`：规范化服务器键解析、内存存储、选择/匹配逻辑、元数据列表/删除及单元测试。
- `executor.rs`：继续判断本地命令与远程命令，提取目标 URL（显式 URL 参数或本地 `svn info --show-item url -- .`），并把选中的凭据注入子进程参数/标准输入。URL 提取与匹配必须支持 `svn://`。
- `ssl_compat.rs`：仍只处理 HTTPS。不要把 TLS 服务器规范化放宽到 `svn://`；带认证的请求路径仍会在认证 URL 匹配现有 HTTPS 兼容配置时继续应用该配置。
- `main.rs`：注册带校验和错误转换的凭据命令；不得记录任何密码值。
- `operations.rs` 与 `parser.rs`：不感知凭据；认证仍属于传输/执行层职责。

### 4.2 Tauri 命令

将当前单一的配置命令扩展为返回元数据的会话命令：

```text
configure_svn_credentials(server, username, password) -> CredentialInfo { server, username, remembered }
list_svn_credentials() -> Vec<CredentialInfo>
remove_svn_credential(server, username) -> ()
remember_svn_connection(url) -> Option<SavedConnectionInfo { url, server, username }>
list_saved_svn_connections() -> Vec<SavedConnectionInfo>
remove_saved_svn_connection(url, username) -> ()
```

`remember_svn_connection(url)` 找到成功仓库 URL 对应的凭据，标记为已记住，将连接记录写入已保存连接列表，并把列表原子写入应用配置文件；`list_saved_svn_connections` 返回可选连接列表；`remove_saved_svn_connection` 删除条目（若没有其他已保存连接引用该服务器/账号，同时删除对应凭据）。`initialize_remembered_credentials(config_dir)` 在 Tauri setup 启动阶段加载该文件，并兼容旧版仅含凭据的文件（派生连接 URL）。

约定：

- `server` 必须规范化为支持密码认证的协议（`http`、`https`、`svn`）且包含主机名。`svn+ssh`、`file`、任意其他协议、服务器 URL 中内嵌密码以及格式错误的 URL 都要以清晰的校验错误拒绝。
- `username` 去除首尾空白后必须非空；拒绝控制字符（`\r`、`\n`、`\0`）。`password` 必须非空（内联表单要求填写），且不能包含 `\r`/`\n`/`\0`，因为 SVN 从标准输入读取一行；任何命令都不得返回密码。
- `configure_svn_credentials` 返回规范化后的服务器键；未知协议不能被静默保存成永远无法匹配的条目。
- 现有前端代码/测试若期望 `configure_svn_credentials` 返回 `()`，可忽略返回的元数据；测试应更新为断言规范化结果。

### 4.3 命令执行与密钥处理

为命令选中凭据时：

```text
svn --non-interactive \
    --username <username> \
    --password-from-stdin \
    --no-auth-cache \
    <原始操作及参数>
```

实现要求：

- 密码只能通过子进程标准输入传入，并在末尾写入换行。禁止使用 `--password`（进程列表可见）、环境变量、shell 拼接或临时文件。
- 从选定的 SVN 可执行文件检测一次是否支持 `--password-from-stdin`（例如读取 `svn help` 输出）并缓存结果。不支持时应给出可操作错误，绝不能回退到命令行密码参数。内置 SVN 和当前受支持的 CLI 版本均支持该选项。
- 处理子进程提前退出 / 写入标准输入时的 `BrokenPipe`：停止写入，但仍收集 stdout/stderr 并返回 SVN 的真实诊断，而不是操作系统管道错误。写完标准输入后关闭它，避免 SVN 等待更多输入。
- 保持 stdout/stderr 并发收集和现有超时规则；检出仍不受缩短的超时限制。取消/kill-on-drop 行为不变。
- 密码绝不进入 `SvnError`、界面消息、日志、崩溃报告或 shell 命令构造。避免记录带用户信息的完整 URL；界面消息只显示规范化服务器键。
- 和现在一样，纯本地操作（`add`、本地 `status`、本地 `info`、`auth`、本地工作副本 `diff` 等）不接收凭据；并确保 `status -u`、`info -r`、`list`、`log`、`checkout`、`update`、`commit`、针对 URL 的 `diff`、`blame`、`export`、仓库浏览及其他网络命令在 `http(s)` 和 `svn` 下都能解析目标。
- 没有显式 URL 的工作副本命令，仍先通过本地 `svn info --show-item url -- .` 解析工作副本 URL 再调用网络命令；该路径需支持 `svn://` 工作副本。
- 一条命令包含多个显式 URL 时（例如 switch/merge/导出 URL 操作），仅当所有目标 URL 共享选中的规范服务器键时才注入凭据。
- 如果 URL 中的用户名与已保存账号不同，不注入任何凭据；不要把其他账号的密码试探性地发给 URL 指定的账号。

### 4.4 命令超时与能力边界

- `SVN_TIMEOUT` 和检出超时行为保持不变。
- SVN 子进程语言环境行为保持不变（Unix 上 `LC_ALL` 使用 UTF-8），确保错误解析获得一致的 UTF-8 输出。
- 保留已配置可执行文件校验以及 Windows `CREATE_NO_WINDOW` 行为。

## 5. 前端设计

### 5.1 错误分类

将 `parseAuthFailure` 重构为可测试的归一化函数，接收 `unknown` 错误和可选调用上下文：

```text
AuthFailure {
  server: string          // 规范化 scheme://host[:port]
  protocol: 'http' | 'https' | 'svn'
  username: string        // 解码后的 URL 用户信息，没有则为 ''
  realm?: string          // 仅显示；绝不作为密钥作用域
  kind: 'missing' | 'rejected'
  targetHint?: string     // 显式 URL 或已解析的工作副本 URL
}
```

规则：

1. 按行扫描 SVN stderr 诊断信息，提取所有 `E<数字>` 错误码。只有错误链包含 `E170001` 或 `E215004`（仅 `E170013` 不算），或包含 SVN 输出的明确 HTTP 401/403 认证诊断时，才归类为认证失败。没有认证码的 TLS/证书错误保持优先；纯 TLS 失败不得归类为认证错误。
2. 支持从以下形式提取 URL：
   - `Unable to connect to a repository at URL '...'`（包括 Windows 转义的 `https\://` / `svn\://`）；
   - `Authentication required for '<https://host:443> Realm'` 或 `for 'svn://host:3690'`；
   - 任何以 `http://`、`https://`、`svn://` 开头的引号内片段；
   - 错误带有认证码但没有可解析 URL 时，回退到调用点的 `targetHint`。
3. 只接受 `http`、`https`、`svn`。不要把 `svn+ssh://` 或 `file://` 当作密码认证目标；`svn+ssh` 认证错误在页面显示 SSH 配置提示。
4. 使用与后端相同的规范服务器规则归一化（默认端口、主机名大小写、去掉用户信息），并解码 URL 用户名用于显示/预填。绝不包含 URL 密码。
5. 如果错误被分类为认证失败但无法推导服务器，不要将其归因于未知服务器或打开任何对话框；显示原始错误并引导用户使用内联凭据输入框或设置。
6. 未提交凭据而服务器要求认证时为 `kind = missing`，页面显示 `svnAuth.authRequired`；提交的凭据被拒时为 `kind = rejected`，页面显示 `svnAuth.rejected`。提示在页面内显示，不打开对话框，也不会自动重试操作。

### 5.2 内联认证处理与重试策略

在 `src/api/connection.ts` 和 `src/api/svnAuth.ts` 中保留共享辅助逻辑：

1. 调用点已知目标 URL 时（检出 URL、仓库 URL、switch/merge URL、远程 info URL）传入目标提示；工作副本操作通过后端本地 URL 元数据或错误中的 URL 解析目标。
2. 检出页/仓库页内联字段（或设置）中填写的凭据在发起远程请求前保存：`saveInlineSvnCredentials` 先调用 `configure_svn_credentials`。两个字段都为空表示不提供凭据；只填一项、控制字符、不支持的服务器或 `svn+ssh://` 都以行内校验错误拒绝，且不发送远程请求。
3. 遇到认证失败时不打开对话框，也不自动重试原命令。未提交凭据时映射为 `svnAuth.authRequired`，提交的凭据被拒时映射为 `svnAuth.rejected`，并在页面显示该消息；用户修正输入框（或设置）后手动重试。
4. 保留修改类操作安全规则：
   - 检出、提交、切换、合并、迁移（Relocate）、导出 URL 及带进度操作的更新，先调用只读 `checkConnection` 预检；会话内存中已保存的凭据在预检前可用，之后修改操作仅执行一次。
   - 修改操作一旦开始尝试后失败，即使错误是认证失败（例如预检后凭据过期），也绝不自动重试；用户看到错误后需手动再次操作。
   - 只读命令（log、list、远程 info、浏览、diff、blame、预览、导出）在认证失败后同样不自动重试；页面显示需要认证或认证失败提示，用户手动重试。
5. 后台轮询（`useIncomingUpdates`）保持静默。认证失败时暂停或保留上一状态，不打开对话框，也不等待输入凭据；下一次手动刷新或交互操作显示页面级认证提示。
6. 认证失败绝不占用或延长 TLS/证书对话框队列。只有 TLS 和证书失败通过连接层对话框处理（沿用既有队列和有界组合重试预算）；认证失败绝不循环或自动重试。
7. 后端校验拒绝已配置凭据时，不发送远程命令，并以内联方式显示校验错误。

### 5.3 内联凭据输入组件

新增 `src/components/SvnCredentialFields.vue`，在检出页和仓库页内联渲染可选的用户名、密码输入框。

字段与行为：

- 组件在仓库 URL 旁或下方内联渲染两个输入框（用户名、密码），附带可选/仅本次运行的标签与提示（`svnAuth.inlineLabel`、`svnAuth.inlineHint`）；不涉及模态框或遮罩。
- 账号：`autocomplete="username"`。仓库 URL 已带用户名且输入框为空时，使用该 URL 账号。密码：始终掩码 `type="password"`，`autocomplete="current-password"`，不从任何已保存值回填。
- 请求前由 `saveInlineSvnCredentials` 校验：两框都空表示不提供凭据；只缺账号或密码时显示 `svnAuth.required`；换行/控制字符显示 `svnAuth.invalidCharacters`；不支持的服务器显示 `svnAuth.invalidServer`；`svn+ssh://` 显示 `svnAuth.sshHint`。错误在页面内联显示。
- 绝不显示或回显已保存的密码；提交成功或取消后按需清空密码输入状态。
- 无障碍：所有字段都有标签/aria-label；在 `en-US`、`zh-CN`、`zh-TW`、`ja-JP`、`ko-KR` 中同步补齐新键。
- 认证失败时，页面显示 `svnAuth.authRequired`（未提交凭据）或 `svnAuth.rejected`（提交的凭据被拒）。不存在认证失败对话框，也不会自动重新打开或自动重试。

### 5.4 内联凭据入口与管理

1. **设置 → SVN 区域**：在 SVN 运行路径/版本控件下方保留“SVN 账号（仅本次运行）”分组：
   - 列出条目（`server`、`username`），提供添加、编辑、删除操作。
   - 空状态说明也可以在检出页/仓库页需要连接时直接填写凭据。
   - 添加/编辑使用页面内联表单（不使用对话框），包含校验为 `http`、`https` 或 `svn` 的服务器 URL 输入框以及用户名和密码；编辑时服务器/账号固定，必须重新输入密码，因为前端永远拿不到旧密码。取消会关闭内联表单且不保存。
   - 删除调用 `remove_svn_credential`；初始化时通过 `list_svn_credentials` 同步列表，并在配置/删除/重启时保持一致。
   - 与现有 TLS/证书“已记住的服务器”列表在视觉上明确区分（必要时调整 TLS 标签文案以免混淆）。
2. **检出页和仓库页**：在仓库 URL 输入框旁或下方放置内联 `SvnCredentialFields`。输入可选，仅在服务器需要认证时填写；用户可在首次网络请求前预先输入凭据，也适用于离线/隔离网络环境。`svn+ssh://` 或非法 URL 的校验结果以内联提示显示。
3. **页面级反馈替代认证对话框**：交互式操作缺少凭据或凭据被拒时，页面内联显示需要认证或认证失败提示。取消操作或请求失败始终保留原始错误，便于问题反馈保留诊断信息。只有 TLS/证书失败使用连接层对话框。

### 5.5 文案与国际化

- 五套语言文件同步更新，不遗漏任何键。
- 界面文案需说明凭据仅本次运行有效、支持 `svn://`、`svn+ssh` 使用系统 SSH 配置，以及凭据为内联输入并通过页面提示反馈失败而非弹窗。
- 更新 `docs/user-guide.md` 和 `docs/user-guide.zh-CN.md` 的认证章节，补充 `svn://`、内联入口、页面级需要认证/认证失败提示、作用域、仅内存保存及修改操作重试规则。

## 6. 安全、隐私与兼容性

- **持久化边界**：手动输入的凭据只存在于 Rust 进程内存和内联凭据组件/表单的短暂状态中。成功浏览或检出后，向已保存连接列表添加记录并将凭据标记为已记住，原子写入应用配置文件 `svn-remembered-connections.json`（Unix 下权限 0600），启动时自动加载。仓库页提供“已保存连接”下拉列表和“删除连接”操作，由用户显式选择连接，而不是仅凭 URL 隐式套用凭据。密码绝不写入 `localStorage`、Tauri 设置、SVN 认证缓存、日志或错误文本；在列表删除连接或在设置中删除账号会删除持久化条目。不会主动读取或删除用户已有的 `~/.subversion/auth` 文件；未注入会话/已记住凭据时 SVN 仍可能使用用户配置的缓存凭据，这是现有 CLI 行为。
- **作用域隔离**：协议、主机名和有效端口必须完全匹配。`http`、`https`、`svn` 永不共享条目。URL 带用户信息时必须匹配。不得把凭据发给显式用户名不同的 URL。
- **传输安全**：密码只经标准输入传输，绝不出现在进程参数/环境中。`--no-auth-cache` 防止把新接受的凭据写入 SVN 缓存。认证永远不会关闭 TLS/证书校验；除非用户另行批准已记住的服务器例外，HTTPS 仍保持校验。
- **URL 卫生**：拒绝或移除仓库 URL 中内嵌的密码；错误信息和界面消息只显示不含凭据的规范服务器键。日志和界面要脱敏。
- **内存卫生**：提交/取消后清空密码输入状态；如果可接受新增依赖，可在 Rust 中替换/删除凭据时对缓冲区做零化处理。至少应避免不必要的密钥复制和记录。
- **跨平台兼容**：使用同一套标准输入/参数机制；保留 Windows 无窗口标志和 UTF-8 语言环境处理。测试 `http(s)` 与 `svn://` 作用域时不要假设存在 POSIX shell。
- **已知限制**：SVN CLI 凭据作用于整个子进程，因此包含 externals 且跨越多个服务器的工作副本操作，只有在显式目标共享同一作用域时才自动注入；集成测试需验证 externals 行为并在文档中说明。`svn+ssh`、客户端证书、代理认证和 SSO 明确不在本表单范围内。

## 7. 测试与验收

### 7.1 Rust 单元与集成测试

- 服务器键规范化：`http`/`https`/`svn`、默认端口、显式非默认端口、IPv6、大写主机、带路径/用户信息、百分号编码用户名解码、拒绝 `svn+ssh`/`file`/非法/带密码的作用域、跨协议/跨端口不冲突。
- 凭据存储：添加/替换/删除/列出元数据、返回元数据不含密码、URL 指定账号与默认最新账号选择、多 URL 作用域检查、本地命令跳过。
- 执行器参数构造：`https` 与 `svn` 下注入 `--username`、`--password-from-stdin`、`--no-auth-cache`；密码不出现在参数/环境/输出中；`BrokenPipe` 处理；`svn://` 工作副本本地 URL 解析；TLS 配置仍只匹配 HTTPS。
- 依赖本地 `svn`、`svnadmin`、`svnserve` 的真实集成测试：创建临时仓库，配置 `anon-access = none`、密码数据库和非默认本地端口；验证未认证 `info` 失败，使用 `svn://host:port` 调用 `configure_credentials` 后成功，通过执行器执行 `info`/`list`/`checkout` 成功；验证错误密码失败时不会挂起或泄露密码；同时用固定样例测试 HTTP URL 解析。

### 7.2 前端测试

- 使用真实 SVN 输出构造解析样例：
  - `svn://` 的 `E170013 ... URL 'svn://...'` + `E170001: Can't get username or password`；
  - `http(s)` 的 `E170013 ...` + `E215004`/`E170001`；
  - realm 形式 `Authentication required for '<https://host:443> Realm'`；
  - Windows 转义的 `https\://` / `svn\://`；
  - 本地化消息但错误码稳定；无 URL 错误回退到目标上下文；仅有 `E170013` 不归类为认证失败；`svn+ssh` 显示 SSH 提示，而不是密码输入框或认证错误。
- 内联认证流程：`saveInlineSvnCredentials` 在请求前配置凭据，空字段为可选，部分填写/非法输入显示校验错误且不发送请求，认证失败在页面显示 `svnAuth.authRequired` 或 `svnAuth.rejected`，不存在也不会打开凭据对话框，被拒凭据不循环，保留 TLS + 证书组合预算，修改类操作预检不重复执行修改，后台轮询静默且不阻塞。
- 凭据管理界面/状态：设置内联添加/编辑/删除表单调用 configure/list/remove，检出页/仓库页内联字段及页面级认证错误状态，密码不出现在 localStorage 和设置中，已保存连接可持久化/重载，仓库页“已保存连接”下拉列表选择后填入 URL 并复用凭据无需重新输入，点击“删除连接”可移除条目，五套语言键齐全。
- 扩展 `scripts/check-authentication-ui.cjs`（或新增同类脚本），使用虚构 IPC 在生产构建中验证所有语言的检出页/仓库页内联字段、页面级需要认证/认证失败提示，以及设置内联添加/编辑/删除流程，包含 `svn://`，并确认不会打开认证对话框。

### 7.3 命令与验收清单

运行 `npm run check`、针对性的 Rust 测试（`cargo test --manifest-path src-tauri/Cargo.toml svn::` / 新增凭据测试）；Playwright 可用时运行浏览器认证检查。在 CI 覆盖的 macOS、Windows、Linux 打包环境中验证。

验收标准：

1. 带认证的 `svn://` 仓库可在内联字段输入账号密码后完成检出和浏览，凭据只作用于该服务器。
2. 带认证的 HTTP(S) 仓库通过同样的内联字段工作，解析覆盖真实 SVN 1.14/1.15 输出、转义 URL 和 realm 形式消息，并在页面显示需要认证或认证失败提示。
3. 设置中有可见的“SVN 账号”区域和内联添加/编辑表单；检出页/仓库页提供内联用户名/密码字段；不存在认证失败对话框或账号按钮；成功浏览/检出过的连接在应用重启后仍出现在仓库页的“已保存连接”下拉列表中，选择后自动填入 URL 并使用已保存凭据打开而无需重新输入，点击“删除连接”可移除。
4. 缺少或错误凭据显示页面级提示，不循环，不把密码泄露到设置/日志/命令行参数，也不会导致修改操作自动重试。
5. `svn+ssh` 给出可操作的 SSH 提示，而不是密码字段或无限认证错误。
6. 所有语言键及中英文用户文档均已更新；针对性测试和 `npm run check` 通过。

## 8. 实施计划

1. **后端基础**：新增 `svn/credentials.rs`，迁移内存凭据存储与命令，扩展服务器键/作用域和执行器注入以支持 `svn://`，增加能力检测和标准输入健壮性，补充单元/集成测试。
2. **前端认证处理**：重构 `parseAuthFailure`，请求前保存内联凭据，将失败映射为页面级需要认证/认证失败提示，支持 `svn://` 与上下文提示，移除被动凭据对话框，保留重试/修改安全语义，扩展测试和浏览器检查。
3. **可见性与管理界面**：在检出页/仓库页加入内联凭据字段，在设置凭据区加入内联添加/编辑表单，更新五套语言。
4. **验证与文档**：更新中英文用户手册，运行 `npm run check` 和 SVN 集成测试，并用真实 `svnserve` 端到端验证认证流程。
