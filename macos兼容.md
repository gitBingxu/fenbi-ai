# fenbi-ai（粉笔精读 Lite）macOS 兼容性分析

- 审查对象：`https://github.com/kk77631/fenbi-ai`，commit `c06ea63`（Release 1.47.42）
- 审查机器：macOS 27.2（26B123），arm64
- 测用浏览器：Chrome for Testing 159.0.8154.112（mac-arm64）；本机 Google Chrome 159.0.8154.113（`--load-extension` 在本机系统 Chrome 下未加载，改用同版本 Chrome for Testing 验证）
- 审查日期：2026-12-24

## 结论

**在 macOS 的 Chrome 上不能用于核心功能。**

- 扩展外壳（MV3 manifest、content script、service worker、设置页、笔记页、三个离线手动工具页）**可以加载、可以注入页面**。
- 但 AI 分析、追问、生成演示、批量分析、模型设置/测试、笔记读写、分析缓存 —— 全部依赖一个 Windows 专属的 C# 本机助手 `com.fenbi.study.lite`（`Study.cs`，778 行）。macOS 上该助手无法编译也无法运行，实测调用返回 `Specified native messaging host not found.`，页面统一报「本机助手未连接。请运行 Setup.cmd」。
- 这是**源码级 Windows 绑定**，不是重新打包或改配置能解决的。

## 实测：分功能可用性

| 功能 | macOS Chrome 是否可用 | 证据 |
|---|---|---|
| 扩展加载、service worker 启动 | ✅ | `/json/list` 出现 `service_worker … chrome-extension://ckhjnnlonaknkiopjfdpjegiihojlbcp/worker.js`；SW 内 `chrome.runtime.getManifest()` 返回 `粉笔精读 Lite v1.47.42` |
| 内容脚本注入粉笔页面 | ✅ | CDP `Runtime.executionContextCreated` 里有 isolated world `name="粉笔精读 Lite"`；`<html>` 上出现 `data-lite-reading`、`data-fs-lite-hide-card`、`--fs-size: 18px` |
| 设置页 `settings.html` | ⚠️ 能渲染，本机相关功能全不可用 | 页面正常渲染；模型区显示「本机助手未连接。请运行 Setup.cmd，再重试。」 |
| 立体拼合 `tools/blocks.html` | ✅ | 独立页正常渲染（零件/添加/删除/悬空/透视等 UI 齐全），纯本地逻辑、无需本机助手 |
| 六面体 `tools/cube.html` | ✅ | 同上 |
| 方块搭建（`blocks.html?shape=1`） | ✅ | 同上，纯本地逻辑 |
| 笔记页 `notes.html` | ❌ | 打开即显示「笔记助手未连接，请运行 Setup.cmd。请检查 Setup.cmd 是否已运行，然后刷新。」 |
| AI 分析 / 追问 / 演示 / 批量分析 | ❌ | 走 `connectNative('com.fenbi.study.lite')`；SW 内实测 `sendNativeMessage('com.fenbi.study.lite',{...})` → `ERR:Specified native messaging host not found.` |
| 模型设置 / 测试请求 / 切换模型 | ❌ | 同上，`worker.js:84` 的 `connectNative` 路径 |
| 分析缓存（读写/重命名/清空） | ❌ | 缓存全在 `Study.cs` 里用 DPAPI 加密，经本机助手读写 |
| 阅读排版 / 隐藏用时等纯页面选项 | ⚠️ 部分可生效 | `reading.js` 走 `chrome.storage.local`，不依赖本机助手；但设置页里凡涉及本机助手的按钮不可用 |

## 为什么 macOS 上跑不了（源码级绑定清单）

1. **编译链只认 Windows**：`Setup.cmd` 用
   `%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe /r:System.Security.dll /r:System.Web.Extensions.dll`
   编译 `Study.cs` → `Study.exe`，再用 PowerShell `ConvertTo-Json` 写 `host.json`。macOS 没有 csc.exe，没有 .NET Framework 4.x。
2. **注册方式只认 Windows 注册表**：`Setup.cmd` 执行
   `reg add "HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.fenbi.study.lite" /ve /t REG_SZ /d "<path>\host.json"`。
   macOS 上 Chrome 的 native messaging host 必须放在
   `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/<name>.json`，
   且 JSON 里的 `path` 必须指向**可执行二进制**（脚本不行）。
   Edge 的目录是 `~/Library/Application Support/Microsoft Edge/NativeMessagingHosts/`。
3. **Windows 专属 API（三个硬绑定，全部在 `Study.cs`）**：
   - `ProtectedData.Protect/Unprotect(..., DataProtectionScope.CurrentUser)`（第 276、292、466、502 行）—— Windows DPAPI，.NET on macOS 没有等价实现；API 密钥、分析缓存、profile 全部用它加密。
   - `[DllImport("kernel32.dll")] MoveFileEx(...)`（第 287-288 行）—— 原子替换文件。
   - `System.Web.Script.Serialization.JavaScriptSerializer`（第 6 行）—— .NET Framework 独有，.NET Core/.NET 5+ 已移除。
4. **作者明示**：README 第 9 行「Windows 版 Edge 扩展」，安装步骤全是 `Setup.cmd`、`edge://extensions/`、Windows 账户加密。项目 43 star / 10 fork，issues 里无人提过 macOS 支持。
5. **扩展 ID 硬编码**：`host.json` 的 `allowed_origins` 写死 `chrome-extension://ckhjnnlonaknkiopjfdpjegiihojlbcp/`。
   由 manifest `key` 计算出的 ID 正是此值（已核对一致），因此重打包换 ID 会同时断掉对本机助手的调用。

## 是「系统平台」绑定还是「浏览器平台」绑定？

| 层 | 绑定对象 | 换浏览器（Edge ↔ Chrome） | 换系统（Windows ↔ macOS） |
|---|---|---|---|
| 扩展本身（MV3、content script、worker、设置页、工具页） | **都不绑** | Edge/Chrome 都是 Chromium，均可用 | macOS 实测可加载、可注入、手动工具页可用 |
| nativeMessaging 协议（stdio + 4 字节长度前缀） | **都不绑** | 两边都支持 | Chrome/Edge macOS 都是同一套协议 |
| 注册方式（`Setup.cmd` 里 `reg add ...\Microsoft\Edge\NativeMessagingHosts`） | **绑 Windows + Edge** | Windows 下 Chrome 的键是 `HKCU\Software\Google\Chrome\NativeMessagingHosts`，装进 Chrome 会找不到 host | macOS 无注册表，改放上面的 JSON 目录即可 |
| 本机助手 `Study.cs`（csc.exe / DPAPI / kernel32 / JavaScriptSerializer） | **只绑 Windows** | 与浏览器无关：它是 stdio 二进制，Chrome、Edge 都能调 | **致命项**：macOS 上既不能编译也不能运行 |

**一句话**：核心功能跑不了，是**系统平台（Windows 专属）绑定**，不是浏览器平台（Edge 专属）绑定。扩展代码是标准 Chromium 扩展；作者写「Windows 版 Edge 扩展」是因为他在 Windows 上顺手把注册写到了 Edge。Windows 上把 `reg add` 的键换成 Chrome 的那条，Chrome 应该也能用；而 macOS 上即便把注册路径全换对，`nativeMessaging` 仍然只会报 `Specified native messaging host not found`，因为根本不存在能跑的 host 可执行文件。

## 能不能修？要改什么

不是打包问题，是把 `Study.cs` 重写成跨平台：

1. 运行时：.NET Framework 4.x csc.exe → .NET 8（或 Go/Rust 单文件），产出 macOS 可执行二进制（需 `chmod +x`、codesign 至少 ad-hoc）。
2. 加密：`ProtectedData`（DPAPI）→ Keychain（`security` CLI / Security framework）或 文件密钥加密；需维持旧数据兼容则要另写迁移。
3. 文件替换：`MoveFileEx` → `File.Move(tmp, path, overwrite:true)` 或 POSIX `rename()`。
4. 序列化：`JavaScriptSerializer` → `System.Text.Json`。
5. 注册：写 `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.fenbi.study.lite.json`，`path` 指向可执行文件，`allowed_origins` 保持 `chrome-extension://ckhjnnlonaknkiopjfdpjegiihojlbcp/`。
6. 数据目录：`Environment.SpecialFolder.LocalApplicationData` 在 macOS 映射到 `~/.local/share`，与 Windows 的 `%LOCALAPPDATA%\FenbiStudyLite` 语义一致，可沿用。
7. 扩展侧无需改动（`chrome.runtime.connectNative/sendNativeMessage` 名字不变、协议不变）。

工作量：属「重写本机助手 + 换加密/IO」的独立小项目，非改配置可解。

## 现实选项

1. 继续在 Windows 机器上用（其唯一设计平台）。
2. Mac 上开 Windows 虚拟机（Parallels/UTM），在 VM 内跑 Edge + 助手 —— 不划算。
3. 找 macOS 原生同类扩展，或按实际需求（解析页 AI 分析 + 笔记 + 缓存）重做一个 macOS 版扩展。
