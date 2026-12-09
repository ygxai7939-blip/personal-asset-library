# 素材库 1.3.1 维护交接

发布日期：2026-12-09。仓库：[personal-asset-library](https://github.com/ygxai7939-blip/personal-asset-library)。本轮开发暂用 1.2.4，正式版本统一为 1.3.0；1.3.1 为安装升级补丁。

## 产品与数据约定

- Windows 个人离线应用；直接进入素材库，无登录、账号或共享服务界面。
- 保留灰色圆角风格、树形侧边栏、图片名称、瀑布流、加载动画、主区点阵及两种预览缩放。
- 普通单击为单选；只有 Ctrl+左键才追加或取消单项。全选覆盖当前筛选下未加载的素材。
- 导入仍复制原图到内容哈希分片目录，逻辑文件夹与物理路径分开；本轮没有改成外部引用或移动本地原文件。
- 修改或删除分类不删除原图；卸载只删除已知程序文件。禁止自动清理用户的素材库或迁移失败副本。
- 本轮只发布源码与构建产物，不自动替换用户日常程序。

## 代码入口

| 模块 | 职责 |
| --- | --- |
| desktop/main.cjs、preload.cjs | 本地窗口、受限 IPC、文件操作收尾与存储迁移互斥 |
| desktop/local-library.cjs | 库配置、初始化、迁移与失败回退 |
| desktop/export-name.cjs | 拖出和 ZIP 的文件名规则，Windows 非法字符、保留名及长度处理 |
| desktop/drag-export.cjs、drag-preview.cjs | 原图副本缓存、哈希校验、过期会话清理、圆角拖动预览 |
| desktop/selection-export.cjs | 来源分支校验、ZIP 流式写入、名称去重、失败报告、完整保存 |
| server/api.cjs、store.cjs | 本地接口、SQLite、分类与标签直接归属、批量整理 |
| ui/app.jsx | 页面状态、选择、操作路由、进度与列表刷新 |
| CategoryAssignment.jsx | 树形分类草稿；整理、追加和单目标移动三种模式 |
| TagAssignment.jsx | 搜索/新建、待添加草稿、已有状态和批量追加 |
| AssetContextMenu.jsx | 单张/多张菜单与键盘操作；打开时固定目标和来源 |
| SelectionExport.jsx | 文件夹内选中项的右侧导出入口与进度 |
| scripts/prepare-release.cjs | 程序/源码一致性核对、干净源码、压缩包与 SHA-256 |

## 整理与导出规则

分类窗口读取直接归属；父级汇总数量不代表直接勾选。多选仅提交明确修改的分类，保留未调整的差异。移动从当前文件夹分支移出并加入目标，保留其他分类；在全部素材视图移动时会明确替换全部分类。服务端每批事务执行，跨批失败提示并允许重试。

右键包含预览、参考窗、复制、资源管理器定位、重命名、移动/添加文件夹、分类、标签、评分、移出当前文件夹及回收站操作。重复批量栏和旧的全局导出接口已删除。图片/文件夹 F2 按焦点区分。

“导出为文件”仅在文件夹内有选中项时出现在右侧底部，全部素材和右键没有导出。使用原生另存为窗口选择 ZIP 名称和位置；导出当前选择及子级范围内的有效原图，包内平铺，重名加序号。不是整个素材库备份，不包含数据库或分片目录。只复制文件内容，不修改图片或归属。

ZIP 保存先校验并筛出有效原图，再写临时文件，写入时再次校验；完整结束后才替换用户选择的目标。取消或全部失败保留已有目标，部分失败显示明细。最大 10000 个所选 ID，查询按 200 个分批。导出、拖出受退出等待和迁移互斥保护。

## 开发、构建与验证

使用 Node.js 24 或更新版本：`npm ci`、`npm run build:ui`、`npm test`。格式检查为 `npm run format:check`。完整桌面验证按实际改动选择，已验证且未改动的旧功能不逐次重跑。

本轮桌面入口：`test:drag-out`、`test:categories`、`test:asset-menu`、`test:tags`、`test:export-selection`。设置 `ASSET_TEST_EXECUTABLE` 可用真实打包程序执行；测试仍使用独立的 `ASSET_CONFIG_DIR` 与 `ASSET_LIBRARY_DIR`。不要让测试复用日常库。

发布：`npm run package` → `npm run package:installer` → `npm run release:prepare -- <输出目录>`。安装包、便携包、源码包与校验值同版本；输出目录不能覆盖已有发布。最终检查见 [VALIDATION.md](VALIDATION.md)，代码整理见 [CODE_REVIEW.md](CODE_REVIEW.md)，交互细节与专项记录在 docs/。

运行时新增 yazl 3.3.1；ZIP 验证用 yauzl 3.4.0，仅为开发依赖。许可在 licenses/ 和 OPEN_SOURCE.md。不要把 node_modules、.qa、.versions、个人图片、运行配置或数据库提交到 GitHub。

未验证事项：真实 WPS 文档粘贴、所有第三方拖放目标/编码、其他 Windows 设备和异常断电/磁盘写满。视频封面依赖用户的 FFmpeg/FFprobe，安装包无商业代码签名。构建链 glob 的已知审计提示见 VALIDATION.md，不应把历史“0 漏洞”结果当成当前状态。


## 1.3.1 安装升级

NSIS 标识固定为 67b6d0b7-bc2a-5314-bcb5-c9ea1749d21c，沿用此前安装版。build/installer/custom.nsh 汇入 upgrade.nsh 与生成的卸载白名单；首次安装的位置页可编辑，发现旧安装后锁定原位置，静默安装同样沿用原目录。系统卸载项补写 InstallLocation。

免安装检测只读取本软件的桌面快捷方式、目标文件名、PE 产品名称及 app.asar 是否存在；detect-portable.ps1 仅在存在入口时调用，不扫描整盘、不删用户文件。没有快捷方式的免安装版由用户选择原目录。与正在使用的正规安装并列、没有快捷方式指向的其他副本不会由安装程序自动批量删除。

npm run test:installer-upgrade 将真实共享 NSIS 代码编译到小型夹具程序，以唯一的测试注册表标识验证首次安装、旧版覆盖、静默目录约束、免安装识别、无关应用拦截和用户文件保留。正式安装包另解包比对程序并隔离启动，不覆盖本机正在使用的安装。

项目清理可删除 node_modules、.qa 和 release 缓存；继续开发先 npm ci。历史包和旧免安装副本应归档到 D 盘，保留当前源码、Git、最新安装包和真实素材库。
