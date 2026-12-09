# 图片拖出验证（1.3.0）

本专项最初在 1.2.4 开发阶段执行，正式版本统一为 1.3.0。最终程序检查另见 ../VALIDATION.md。

日期：2026-12-09。使用生成的图片和隔离素材库。

## 本次实际执行

- drag-export.test.cjs：独立副本、同图并行准备去重、当前名称、外部修改和移动后的副本重建、原图保护、过期缓存清理边界、非法文件名、失败暂存文件清理。
- drag-out-desktop.cjs：实际页面通过预加载与 IPC 到达原生拖放调用边界；核对文件与图标、卡片/详情入口、非法路径与回收站拦截、拖回本窗口不导入。此脚本拦截原生调用以检查参数。
- native-drag-receiver.cjs：另做真实系统拖放，原生 startDrag 实际执行，本地独立 Chromium 接收面得到 trusted=true 的原生 File。图片名称、PNG 类型、1440×960 尺寸、30133 字节及 SHA-256 均匹配，库内原图完整。
- quick-selection.cjs：普通单选、Ctrl 多选、全选/取消仍通过。
- input-desktop.cjs：本地路径拖入、无路径文件字节拖入、系统剪贴板 PNG 粘贴仍通过。
- 对第二点另做隔离页面操作检查：添加目标分类后保留原分类，再点击原分类 ×；图片进入目标视图，原图哈希不变。

以上均通过。原始记录在本地 .qa/drag-out、.qa/native-drag、.qa/folder-move-review 等目录，不随源码分发。未重新运行未涉及的旧检查，未在微信真实会话或各家在线以图搜图网站逐一提交图片。

## 实现入口

- desktop/drag-export.cjs：生成经哈希核对的原图临时副本，缓存与过期清理。
- desktop/main.cjs：仅接收库内图片 ID，校验来源页面与素材状态，用 webContents.startDrag 交给系统。
- desktop/preload.cjs：准备、启动及状态回调；不向页面暴露本地原图路径。
- ui/app.jsx 与 AssetDetails.jsx：拖出入口与本窗口自拖回过滤。Thumbnail 的默认浏览器图片 URL 拖放停用。

Electron 原生拖放依据：[官方 Native File Drag & Drop](https://www.electronjs.org/docs/latest/tutorial/native-file-drag-drop)。
