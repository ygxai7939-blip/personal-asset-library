import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Grid2X2,
  Folder,
  FolderOpen,
  Tag,
  Trash2,
  Clock,
  Search,
  Plus,
  ChevronRight,
  Upload,
  Settings,
  X,
  Check,
  Image,
  CheckSquare,
  RefreshCw,
  HardDrive,
  Copy,
  FolderPlus,
  Star,
  Clipboard,
} from 'lucide-react';
import { EAGLE_FILTER_FIELDS } from '../vendor/eagle-filter-core.ts';
import {
  LoadingStatus,
  Mark,
  WindowChrome,
  IconButton,
  Thumbnail,
} from './components/LibraryUI.jsx';
import Detail from './components/AssetDetails.jsx';
import ImportProgress from './components/ImportProgress.jsx';
import DialogContent from './components/LibraryDialogs.jsx';
import FolderSidebar from './components/FolderSidebar.jsx';
import MagnetContent from './components/MagnetContent.jsx';
import Preview from './components/Preview.jsx';
import Masonry from './components/Masonry.jsx';
import AppBackdrop from './components/AppBackdrop.jsx';
import AssetContextMenu from './components/AssetContextMenu.jsx';
import SelectionExport from './components/SelectionExport.jsx';
import { basename } from './lib/format.js';
import { version as APP_VERSION } from '../package.json';
const bridge = window.library;
const rateOptions = EAGLE_FILTER_FIELDS.find((x) => x.field === 'RATING').options;
const views = [
  ['all', '全部素材', Grid2X2, 'total'],
  ['unfiled', '未分类', Folder, 'unfiled'],
  ['untagged', '未标签', Tag, 'untagged'],
  ['recent', '最近添加', Clock, null],
  ['trash', '回收站', Trash2, 'trash'],
];
function App() {
  const [initial, setInitial] = useState(null),
    [session, setSession] = useState(null),
    [toast, setToast] = useState(''),
    [loading, setLoading] = useState(false),
    [summary, setSummary] = useState({ stats: {}, categories: [], tags: [] }),
    [assets, setAssets] = useState([]),
    [total, setTotal] = useState(0),
    [view, setView] = useState('all'),
    [category, setCategory] = useState(''),
    [search, setSearch] = useState(''),
    [query, setQuery] = useState(''),
    [kind, setKind] = useState(''),
    [rating, setRating] = useState(''),
    [sort, setSort] = useState('newest'),
    [tag, setTag] = useState(''),
    [selected, setSelected] = useState(new Set()),
    [selectingAll, setSelectingAll] = useState(false),
    [batchBusy, setBatchBusy] = useState(false),
    [exportProgress, setExportProgress] = useState(null),
    [activeId, setActiveId] = useState(''),
    [size, setSize] = useState(220),
    [collapsed, setCollapsed] = useState(new Set()),
    [modal, setModal] = useState(null),
    [assetMenu, setAssetMenu] = useState(null),
    [previewId, setPreviewId] = useState(''),
    [queue, setQueue] = useState([]),
    [importing, setImporting] = useState(false),
    [scanning, setScanning] = useState(false),
    [dropping, setDropping] = useState(false),
    [standaloneAsset, setStandaloneAsset] = useState(null);
  const lastIndex = useRef(0),
    searchRef = useRef(null),
    workspaceRef = useRef(null),
    loadingRef = useRef(false),
    loadedScope = useRef(''),
    refreshRef = useRef(null),
    draggingOut = useRef(false),
    suppressClickUntil = useRef(0),
    requestId = useRef(0),
    selectionId = useRef(0);
  const exportJob = useRef(null);
  const standaloneId = new URLSearchParams(location.search).get('preview');
  const notify = useCallback((message) => {
    setToast(message);
  }, []);
  useEffect(
    () =>
      bridge.onSelectionExportProgress((progress) => {
        if (progress.requestId === exportJob.current)
          setExportProgress({ ...progress, started: true });
      }),
    [],
  );
  useEffect(
    () =>
      bridge.onImageDragStatus(({ active, error }) => {
        draggingOut.current = active;
        if (!active) suppressClickUntil.current = Date.now() + 250;
        if (error) notify(error);
      }),
    [notify],
  );
  const prepareImageDrag = (event, asset) => {
    if (event.button === 0 && asset.kind === 'image' && view !== 'trash')
      bridge.prepareImageDrag(asset.id).catch(() => {});
  };
  const startImageDrag = (event, asset) => {
    event.preventDefault();
    event.stopPropagation();
    if (asset.kind !== 'image' || view === 'trash') return;
    draggingOut.current = true;
    suppressClickUntil.current = Date.now() + 250;
    setDropping(false);
    setActiveId(asset.id);
    if (!selected.has(asset.id)) {
      selectionId.current++;
      setSelectingAll(false);
      setSelected(new Set([asset.id]));
    }
    bridge.startImageDrag(asset.id);
  };
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    bridge
      .init()
      .then((data) => {
        setInitial(data);
        if (data.user) setSession(data);
      })
      .catch((error) => setInitial({ error: error.message }));
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const api = useCallback((route, method, body) => bridge.request(route, method, body), []);
  const refresh = useCallback(
    async (append = false) => {
      if (!session || standaloneId) return;
      const scope = JSON.stringify([view, category, query, kind, rating, sort, tag]);
      const sameScope = scope === loadedScope.current;
      if (append && !sameScope) return;
      const id = ++requestId.current;
      loadingRef.current = true;
      setLoading(true);
      if (!sameScope) setAssets([]);
      const params = new URLSearchParams({
        view: view === 'recent' ? 'all' : view,
        category,
        q: query,
        kind,
        rating,
        sort,
        tag,
        limit: '120',
        offset: String(append ? assets.length : 0),
      });
      try {
        let [result, meta] = await Promise.all([api(`/api/assets?${params}`), api('/api/summary')]);
        if (id !== requestId.current) return;
        if (!append) {
          const target = sameScope ? Math.min(assets.length, result.total) : 0;
          while (result.items.length < target) {
            params.set('offset', String(result.items.length));
            const page = await api(`/api/assets?${params}`);
            if (id !== requestId.current) return;
            if (!page.items.length) break;
            result.items.push(...page.items);
          }
        }
        if (id !== requestId.current) return;
        loadedScope.current = scope;
        setAssets((old) => (append ? [...old, ...result.items] : result.items));
        setTotal(result.total);
        setSummary(meta);
        if (category && !meta.categories.some((c) => c.id === category)) setCategory('');
      } catch (error) {
        if (id === requestId.current) notify(error.message);
      } finally {
        if (id === requestId.current) {
          setLoading(false);
          loadingRef.current = false;
        }
      }
    },
    [session, view, category, query, kind, rating, sort, tag, assets.length],
  );
  refreshRef.current = refresh;
  useEffect(() => {
    selectionId.current++;
    setSelectingAll(false);
    refresh();
    setSelected(new Set());
    setActiveId('');
  }, [session, view, category, query, kind, rating, sort, tag]);
  useEffect(() => {
    if (!session || !standaloneId) return;
    api(`/api/assets/${standaloneId}`)
      .then(setStandaloneAsset)
      .catch((e) => notify(e.message));
  }, [session, standaloneId]);
  const pendingThumbnails = assets.some((asset) => asset.thumb_status === 'pending');
  useEffect(() => {
    if (!session || standaloneId) return;
    const timer = setInterval(
      () => {
        if (document.visibilityState === 'visible' && !loadingRef.current && !importing) refresh();
      },
      pendingThumbnails ? 1500 : 30000,
    );
    return () => clearInterval(timer);
  }, [refresh, session, importing, pendingThumbnails]);
  const active = assets.find((a) => a.id === activeId),
    preview = assets.find((a) => a.id === previewId),
    selectedIds = [...selected];
  const cancelAllSelection = () => {
    selectionId.current++;
    setSelectingAll(false);
    setSelected(new Set());
    setActiveId('');
  };
  const selectAllAssets = async () => {
    const generation = ++selectionId.current;
    setSelectingAll(true);
    const ids = [];
    const params = new URLSearchParams({
      view: view === 'recent' ? 'all' : view,
      category,
      q: query,
      kind,
      rating,
      sort,
      tag,
      limit: '120',
      offset: '0',
    });
    try {
      let more = true;
      while (more) {
        const page = await api(`/api/assets?${params}`);
        if (generation !== selectionId.current) return;
        ids.push(...page.items.map((a) => a.id));
        more = page.items.length > 0 && ids.length < page.total;
        params.set('offset', String(ids.length));
      }
      if (generation === selectionId.current) setSelected(new Set(ids));
    } catch (error) {
      if (generation === selectionId.current) notify(error.message);
    } finally {
      if (generation === selectionId.current) setSelectingAll(false);
    }
  };
  const processSelectedBatches = async (route, ids) => {
    setBatchBusy(true);
    try {
      for (let offset = 0; offset < ids.length; offset += 200)
        await api(route, 'POST', { ids: ids.slice(offset, offset + 200) });
    } catch (error) {
      setSelected(new Set());
      setActiveId('');
      setModal(null);
      await refreshRef.current();
      throw new Error(`操作未全部完成，列表已刷新。${error.message}`);
    } finally {
      setBatchBusy(false);
    }
  };
  const chooseView = (value) => {
    setAssetMenu(null);
    setView(value);
    setCategory('');
    setTag('');
    if (value === 'recent') setSort('newest');
  };
  const chooseCategory = (id) => {
    setAssetMenu(null);
    setCategory(id);
    setView('all');
    setTag('');
  };
  const perform = async (fn) => {
    try {
      await fn();
      await refreshRef.current();
    } catch (e) {
      notify(e.message);
    }
  };
  const update = (id, body, suffix = '') =>
    perform(() =>
      api(`/api/assets/${id}${suffix}`, suffix ? 'DELETE' : 'PATCH', suffix ? undefined : body),
    );
  const exportSelected = async () => {
    if (
      !category ||
      view === 'trash' ||
      !selected.size ||
      selectingAll ||
      batchBusy ||
      exportJob.current
    )
      return;
    const job = crypto.randomUUID();
    const ids = [...selected];
    exportJob.current = job;
    setExportProgress({ requestId: job, completed: 0, total: ids.length, started: false });
    setBatchBusy(true);
    try {
      const result = await bridge.exportSelection({ ids, category, requestId: job });
      if (result?.failed.length) setModal({ type: 'export-result', report: result });
      else if (result) notify(`已导出 ${result.exported} 项`);
    } catch (error) {
      notify(error.message);
    } finally {
      exportJob.current = null;
      setExportProgress(null);
      setBatchBusy(false);
    }
  };
  const openAssetMenu = (event, asset, index) => {
    event.preventDefault();
    event.stopPropagation();
    if (batchBusy || selectingAll || modal || draggingOut.current) return;
    selectionId.current++;
    const ids = selected.has(asset.id) ? [...selected] : [asset.id];
    if (!selected.has(asset.id)) setSelected(new Set(ids));
    setActiveId(asset.id);
    lastIndex.current = index;
    const rect = event.currentTarget.getBoundingClientRect();
    setAssetMenu({
      asset,
      ids,
      source: category || null,
      sourceName: summary.categories.find((c) => c.id === category)?.name,
      trash: view === 'trash',
      admin: session.user.role === 'admin',
      x: event.clientX || Math.min(rect.right, rect.left + 50),
      y: event.clientY || Math.min(rect.bottom, rect.top + 50),
      origin: event.currentTarget,
    });
  };
  const assetMenuAction = async (action, context) => {
    setAssetMenu(null);
    const { ids, asset, source, sourceName } = context;
    try {
      if (action === 'preview') setPreviewId(asset.id);
      else if (action === 'pin') await bridge.previewWindow(asset.id);
      else if (action === 'copy') {
        await bridge.copyImage(asset.id);
        notify('图片已复制');
      } else if (action === 'reveal') await bridge.revealAsset(asset.id);
      else if (action === 'rename') setModal({ type: 'rename', asset, ids });
      else if (['move', 'add', 'categories'].includes(action))
        setModal({
          type: 'categories',
          mode: action === 'categories' ? 'edit' : action,
          source,
          ids,
        });
      else if (['tags', 'rating'].includes(action)) setModal({ type: action, ids });
      else if (action === 'trash') trashSelected(ids);
      else if (action === 'restore') await restore(ids);
      else if (action === 'purge') purge(ids);
      else if (action === 'remove')
        setModal({
          type: 'confirm',
          title: '从当前文件夹移出？',
          text: `将 ${ids.length} 份素材从「${sourceName}」及其子文件夹移出。其他分类和原文件保留。`,
          action: async () => {
            let committed = false;
            try {
              for (let offset = 0; offset < ids.length; offset += 200) {
                await api('/api/assets/relocate', 'POST', {
                  ids: ids.slice(offset, offset + 200),
                  mode: 'remove',
                  source,
                });
                committed = true;
              }
            } catch (error) {
              await refreshRef.current();
              throw new Error(`${committed ? '部分素材已移出，可重试完成。' : ''}${error.message}`);
            }
            cancelAllSelection();
            await refreshRef.current();
            setModal(null);
            notify('已从当前文件夹移出');
          },
        });
    } catch (error) {
      notify(error.message);
    }
  };
  const trashSelected = (ids) =>
    setModal({
      type: 'confirm',
      title: '移入回收站？',
      text: `将 ${ids.length} 个素材移出我的列表。原文件暂时保留，可在回收站恢复。`,
      action: () =>
        perform(async () => {
          await processSelectedBatches('/api/assets/trash', ids);
          setSelected(new Set());
          setActiveId('');
          setModal(null);
          notify('已移入回收站');
        }),
    });
  const restore = (ids) =>
    perform(async () => {
      await processSelectedBatches('/api/assets/restore', ids);
      setSelected(new Set());
      setActiveId('');
      notify('素材已恢复');
    });
  const purge = (ids) =>
    setModal({
      type: 'confirm',
      danger: true,
      title: '彻底删除素材？',
      text: `永久删除 ${ids.length} 个原文件及其分类、标签记录，无法通过回收站恢复。`,
      action: () =>
        perform(async () => {
          await processSelectedBatches('/api/assets/purge', ids);
          setSelected(new Set());
          setActiveId('');
          setModal(null);
          notify('已彻底删除');
        }),
    });
  const addFiles = async (files) => {
    if (!files.length) return;
    if (importing) return notify('请等待当前导入完成');
    setImporting(true);
    setScanning(true);
    setQueue([]);
    const currentCategory = category;
    let prepared;
    try {
      const paths = files.filter((file) => typeof file === 'string');
      prepared = paths.length
        ? await bridge.prepareImport(paths, currentCategory)
        : { files: [], skipped: 0, warnings: [] };
      files = [...prepared.files, ...files.filter((file) => typeof file !== 'string')];
      setScanning(false);
      if (!files.length) {
        notify(
          prepared.warnings[0] ||
            (prepared.skipped
              ? '未找到支持的图片或视频，其他文件已跳过；压缩包请先解压。'
              : '文件夹内没有可导入的图片或视频'),
        );
        return;
      }
      setQueue(files.map((file) => ({ file, name: file.name, status: 'waiting' })));
      for (const file of files) {
        setQueue((old) =>
          old.map((item) => (item.file === file ? { ...item, status: 'uploading' } : item)),
        );
        try {
          let result;
          if (file.path)
            result = await bridge.uploadFile(
              file.path,
              file.categories || (currentCategory ? [currentCategory] : []),
            );
          else {
            if (file.blob.size > 64 * 1024 * 1024)
              throw new Error('此拖拽文件没有本地路径且超过 64 MB，请先另存为文件后导入');
            const bytes = new Uint8Array(await file.blob.arrayBuffer());
            result = await bridge.uploadBytes(
              { name: file.name, bytes },
              currentCategory ? [currentCategory] : [],
            );
          }
          setQueue((old) =>
            old.map((item) =>
              item.file === file
                ? { ...item, status: result.duplicate ? 'duplicate' : 'success' }
                : item,
            ),
          );
        } catch (error) {
          setQueue((old) =>
            old.map((item) =>
              item.file === file ? { ...item, status: 'failed', error: error.message } : item,
            ),
          );
        }
      }
      if (prepared.skipped || prepared.warnings.length)
        notify(
          `已跳过 ${prepared.skipped} 个非素材或链接项目，${prepared.warnings.length} 个项目无法读取`,
        );
    } catch (error) {
      notify(error.message);
    } finally {
      setScanning(false);
      setImporting(false);
      await refreshRef.current();
    }
  };
  const paste = async () => {
    if (importing) return;
    setImporting(true);
    try {
      const result = await bridge.pasteImage(category ? [category] : []);
      notify(result.duplicate ? '剪贴板图片已存在，已复用' : '剪贴板图片已入库');
      await refreshRef.current();
    } catch (e) {
      notify(e.message);
    } finally {
      setImporting(false);
    }
  };
  useEffect(() => {
    const key = (e) => {
      if (
        e.defaultPrevented ||
        document.querySelector('.folder-menu-layer,.folder-action-dialog,.asset-context-menu') ||
        batchBusy ||
        !session ||
        standaloneId ||
        e.target.closest('input,textarea,select,[contenteditable="true"]') ||
        e.isComposing
      )
        return;
      if (e.code === 'Space' && e.target.closest('.branched-menu')) return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'v') {
        e.preventDefault();
        paste();
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
        e.preventDefault();
        searchRef.current?.focus();
      }
      if (e.key === 'Escape') {
        if (modal) {
          if (!document.querySelector('[role="dialog"][aria-busy="true"]')) setModal(null);
        } else if (previewId) setPreviewId('');
        else {
          setSelected(new Set());
          setActiveId('');
        }
      }
      if (modal || previewId) return;
      if (e.key === 'F2' && selected.size === 1 && active && view !== 'trash') {
        e.preventDefault();
        setModal({ type: 'rename', asset: active, ids: [active.id] });
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        if (!selected.size) return;
        e.preventDefault();
        if (e.repeat) return;
        if (selected.size !== 1) return notify('一次请只选择一张图片复制');
        bridge
          .copyImage([...selected][0])
          .then(() => notify('图片已复制'))
          .catch((error) => notify(error.message));
        return;
      }
      if (e.code === 'Space' && active && view !== 'trash') {
        e.preventDefault();
        setPreviewId(active.id);
      }
      if (e.key === 'Delete' && selected.size && view !== 'trash') trashSelected([...selected]);
      if ((e.ctrlKey || e.metaKey) && e.key === 'a') {
        e.preventDefault();
        selectAllAssets();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [
    session,
    active,
    selected,
    batchBusy,
    modal,
    previewId,
    category,
    importing,
    assets,
    view,
    query,
    kind,
    rating,
    sort,
    tag,
  ]);
  const select = (event, asset, index) => {
    if (batchBusy) return;
    selectionId.current++;
    setSelectingAll(false);
    if (event.shiftKey) {
      const start = Math.min(lastIndex.current, index),
        end = Math.max(lastIndex.current, index);
      setSelected((old) => new Set([...old, ...assets.slice(start, end + 1).map((a) => a.id)]));
    } else if (event.ctrlKey || event.metaKey) {
      setSelected((old) => {
        const next = new Set(old);
        next.has(asset.id) ? next.delete(asset.id) : next.add(asset.id);
        return next;
      });
      lastIndex.current = index;
    } else {
      setSelected(new Set([asset.id]));
      lastIndex.current = index;
    }
    setActiveId(asset.id);
  };
  useEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace || modal || previewId) return;
    let remainder = 0;
    const wheel = (event) => {
      if (!event.ctrlKey || event.deltaY === 0) return;
      if (event.target.closest('textarea,select,input:not([type="range"])')) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? workspace.clientHeight : 1;
      remainder += Math.max(-30, Math.min(30, -event.deltaY * unit * 0.2));
      const change = Math.trunc(remainder);
      if (change) {
        remainder -= change;
        setSize((previous) => Math.max(150, Math.min(330, previous + change)));
      }
    };
    workspace.addEventListener('wheel', wheel, { passive: false });
    return () => workspace.removeEventListener('wheel', wheel);
  }, [session, standaloneId, modal, previewId]);
  const categoryName = category ? summary.categories.find((c) => c.id === category)?.name : '',
    title = categoryName || views.find((v) => v[0] === view)?.[1] || '全部素材';
  const selectionExport =
    exportProgress || (category && view !== 'trash' && selected.size > 0) ? (
      <SelectionExport
        count={exportProgress?.total ?? selected.size}
        progress={exportProgress}
        disabled={selectingAll || batchBusy}
        onExport={exportSelected}
      />
    ) : null;
  if (!initial)
    return (
      <div className="boot">
        <LoadingStatus label="正在启动 素材库" />
      </div>
    );
  if (!session)
    return (
      <div className="boot">
        <div className="storage-block">
          <Mark />
          <h2>素材库暂时无法打开</h2>
          <p>{initial?.error || '请重新打开应用重试'}</p>
          <p>原有素材不会被覆盖。请检查磁盘连接和读写权限后重新启动。</p>
        </div>
      </div>
    );
  if (standaloneId)
    return (
      <>
        {standaloneAsset ? (
          <Preview
            asset={standaloneAsset}
            standalone
            notify={notify}
            onClose={() => bridge.closePreview()}
          />
        ) : (
          <div className="boot">{toast || <LoadingStatus label="读取素材中" />}</div>
        )}
      </>
    );
  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <span className="workspace-mark">
            <img className="product-logo" src="assets/logo.png" alt="素材库" />
          </span>
          <span>
            个人素材库<small>只在这台电脑 · 离线使用</small>
          </span>
        </div>
        <nav>
          {views.map(([id, label, Icon, count]) => (
            <button
              key={id}
              className={view === id && !category && !tag ? 'active' : ''}
              onClick={() => chooseView(id)}
            >
              <Icon size={16} />
              <span>{label}</span>
              {count && <small>{summary.stats[count] ?? 0}</small>}
            </button>
          ))}
        </nav>
        <FolderSidebar
          categories={summary.categories}
          active={category}
          onSelect={chooseCategory}
          collapsed={collapsed}
          setCollapsed={setCollapsed}
          api={api}
          refresh={refresh}
          notify={notify}
        />
        <button
          className={`tag-management ${tag ? 'active' : ''}`}
          onClick={() => setModal({ type: 'tag-filter' })}
        >
          <Tag size={16} />
          <span>标签检索</span>
          <small>{summary.tags.filter((t) => t.count > 0).length}</small>
        </button>
        <footer>
          <span className="avatar">
            <img className="product-logo" src="assets/logo.png" alt="" />
          </span>
          <div>
            {session.user.display_name}
            <small>本地存储</small>
          </div>
          <IconButton title="本地设置" onClick={() => setModal({ type: 'settings' })}>
            <Settings size={17} />
          </IconButton>
        </footer>
      </aside>
      <main
        ref={workspaceRef}
        className={`workspace ${dropping ? 'dragging' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          if (draggingOut.current) return;
          e.dataTransfer.dropEffect = 'copy';
          setDropping(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setDropping(false);
        }}
        onDrop={async (e) => {
          e.preventDefault();
          setDropping(false);
          if (draggingOut.current) return;
          if (importing) return notify('请等待当前导入完成');
          try {
            // Capture native File objects synchronously, before the drag event is released.
            const dropped = Array.from(e.dataTransfer.files);
            if (!dropped.length) {
              for (const item of Array.from(e.dataTransfer.items || [])) {
                if (item.kind === 'file') {
                  const file = item.getAsFile();
                  if (file) dropped.push(file);
                }
              }
            }
            if (!dropped.length)
              return notify(
                '没有读取到拖入的文件。微信图片请先打开原图后复制，再按 Ctrl+V；也可另存为后拖入。',
              );
            const paths = await bridge.dropped(dropped);
            if (paths === null) return;
            await addFiles(
              dropped.map(
                (file, index) => paths[index] || { name: file.name || '拖入图片.png', blob: file },
              ),
            );
          } catch (error) {
            notify(error.message);
          }
        }}
      >
        <AppBackdrop />
        <header className="toolbar">
          <div className="breadcrumb">
            <span>我的素材库</span>
            <ChevronRight size={13} />
            <strong>{title}</strong>
          </div>
          <div className="toolbar-actions">
            <div className="search-field">
              <Search size={15} />
              <input
                ref={searchRef}
                placeholder="搜索名称、标签、备注"
                aria-label="搜索素材"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button onClick={() => setSearch('')}>
                  <X size={12} />
                </button>
              )}
              <kbd>Ctrl F</kbd>
            </div>
            <IconButton magnetic title="刷新素材" onClick={() => refresh()}>
              <RefreshCw size={16} />
            </IconButton>
            <IconButton
              title="导入文件夹"
              disabled={importing || view === 'trash'}
              onClick={async () => {
                try {
                  await addFiles(await bridge.chooseImportDirectory());
                } catch (error) {
                  notify(error.message);
                }
              }}
            >
              <FolderPlus size={17} />
            </IconButton>
            <button
              className="primary"
              disabled={importing || view === 'trash'}
              onClick={async () => {
                try {
                  await addFiles(await bridge.chooseFiles());
                } catch (error) {
                  notify(error.message);
                }
              }}
            >
              <MagnetContent disabled={importing || view === 'trash'}>
                <Plus size={16} />
                导入素材
              </MagnetContent>
            </button>
          </div>
        </header>
        <div className="filterbar">
          <div className="type-tabs">
            {[
              ['', '全部'],
              ['image', '图片'],
              ['video', '视频'],
            ].map(([value, label]) => (
              <button
                key={value}
                className={kind === value ? 'active' : ''}
                onClick={() => setKind(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="filter-tools">
            <select
              aria-label="评分筛选"
              value={rating}
              onChange={(e) => setRating(e.target.value)}
            >
              <option value="">全部评分</option>
              {rateOptions
                .filter((option) => option.value !== '0')
                .slice()
                .reverse()
                .map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}及以上
                  </option>
                ))}
            </select>
            <select aria-label="排序" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="newest">最近添加</option>
              <option value="oldest">最早添加</option>
              <option value="name">名称排序</option>
              <option value="rating">评分最高</option>
            </select>
            <div className="size-slider" title="缩略图大小 · Ctrl + 滚轮">
              <Image size={13} />
              <input
                aria-label="缩略图大小"
                type="range"
                min="150"
                max="330"
                value={size}
                onChange={(e) => setSize(Number(e.target.value))}
              />
            </div>
          </div>
        </div>
        {
          <div
            className="trash-selection-bar"
            role="toolbar"
            aria-label={view === 'trash' ? '回收站选择操作' : '素材选择操作'}
          >
            <button
              type="button"
              aria-label="全部选择"
              disabled={!total || selectingAll || batchBusy || loading}
              onClick={selectAllAssets}
            >
              <CheckSquare size={14} />
              全部选择
            </button>
            <button
              type="button"
              disabled={(!selected.size && !selectingAll) || batchBusy}
              onClick={cancelAllSelection}
            >
              <X size={14} />
              全部取消
            </button>
            <span>
              {selectingAll ? (
                <LoadingStatus label="正在选择全部素材" compact delay={0} />
              ) : batchBusy ? (
                <LoadingStatus label="正在处理所选素材" compact delay={0} />
              ) : (
                `已选 ${selected.size} / ${total} 项`
              )}
            </span>
            {view !== 'trash' && selected.size === 1 && active?.kind === 'image' && (
              <button
                title="复制图片 · Ctrl+C"
                onClick={() =>
                  bridge
                    .copyImage([...selected][0])
                    .then(() => notify('图片已复制'))
                    .catch((error) => notify(error.message))
                }
              >
                <Copy size={14} />
                复制图片
              </button>
            )}
          </div>
        }
        {tag && (
          <div className="active-filter">
            <Tag size={13} />
            标签：{summary.tags.find((t) => t.id === tag)?.name}
            <button onClick={() => setTag('')}>
              <X size={13} />
            </button>
          </div>
        )}
        <div
          className="asset-scroll"
          onClick={(e) => {
            if (e.target === e.currentTarget || e.target.classList.contains('masonry')) {
              if (!batchBusy) cancelAllSelection();
            }
          }}
          aria-busy={loading}
        >
          {loading && !assets.length ? (
            <div className="loading-placeholder">
              <LoadingStatus label="正在读取素材" />
            </div>
          ) : assets.length ? (
            <>
              <Masonry
                items={assets}
                columnWidth={size}
                gap={12}
                renderItem={(asset, index, onMeasure) => (
                  <article
                    key={asset.id}
                    className={`asset-card ${selected.has(asset.id) ? 'selected' : ''}`}
                    data-selected={selected.has(asset.id)}
                    data-asset-id={asset.id}
                    tabIndex={-1}
                    onContextMenu={(e) => openAssetMenu(e, asset, index)}
                    draggable={asset.kind === 'image' && view !== 'trash'}
                    onPointerDown={(e) => prepareImageDrag(e, asset)}
                    onDragStart={(e) => startImageDrag(e, asset)}
                    onClick={(e) => {
                      if (Date.now() >= suppressClickUntil.current) select(e, asset, index);
                    }}
                    onDoubleClick={() => {
                      if (view !== 'trash') setPreviewId(asset.id);
                    }}
                    title={asset.name}
                  >
                    <div className="card-caption">
                      <span>{asset.name}</span>
                      {asset.rating > 0 && (
                        <small>
                          <Star size={10} fill="currentColor" />
                          {asset.rating}
                        </small>
                      )}
                    </div>
                    <Thumbnail asset={asset} onMeasure={onMeasure} />
                    <span className="card-check">
                      {selected.has(asset.id) && <Check size={12} />}
                    </span>
                  </article>
                )}
              />
              {assets.length < total && (
                <button className="load-more" disabled={loading} onClick={() => refresh(true)}>
                  加载更多（{assets.length} / {total}）
                </button>
              )}
            </>
          ) : (
            <div className="empty">
              <div className="empty-symbol">
                {view === 'trash' ? (
                  <Trash2 size={43} strokeWidth={1} />
                ) : query || kind || tag || rating ? (
                  <Search size={43} strokeWidth={1} />
                ) : (
                  <FolderOpen size={43} strokeWidth={1} />
                )}
              </div>
              <h2>
                {loading
                  ? '正在读取素材…'
                  : view === 'trash'
                    ? '回收站是空的'
                    : query || kind || tag || rating
                      ? '没有找到匹配的素材'
                      : '从第一份参考开始'}
              </h2>
              <p>
                {view === 'trash'
                  ? '删除的素材会暂存在这里，可随时恢复。'
                  : query || kind || tag || rating
                    ? '换一个关键词，或调整筛选条件。'
                    : '拖入图片、视频，或直接粘贴截图。\n素材统一存放，随时浏览和整理。'}
              </p>
              {view !== 'trash' && !query && !kind && !tag && !rating && (
                <div className="empty-actions">
                  <button
                    className="primary"
                    onClick={async () => addFiles(await bridge.chooseFiles())}
                  >
                    <MagnetContent>
                      <Upload size={16} />
                      选择文件
                    </MagnetContent>
                  </button>
                  <button onClick={paste}>
                    <MagnetContent disabled={importing}>
                      <Clipboard size={16} />
                      粘贴图片
                    </MagnetContent>
                  </button>
                </div>
              )}
              <small>{view !== 'trash' ? '支持 JPG、PNG、WEBP、GIF、MP4 等常用格式' : ''}</small>
            </div>
          )}
        </div>
        {dropping && (
          <div className="drop-overlay">
            <Upload size={37} />
            <h2>松开以导入素材</h2>
            <p>
              {categoryName ? `添加到「${categoryName}」` : '统一存入我的素材库'} · 来源文件保留
            </p>
          </div>
        )}
        <footer className="statusbar">
          <span>
            {loading && assets.length > 0 ? (
              <LoadingStatus label="正在读取素材" compact />
            ) : (
              <>
                <span className="online-dot" />
                本地素材库已就绪
              </>
            )}
          </span>
          <span>
            {total} 项{selected.size ? ` · 已选 ${selected.size} 项` : ''}
          </span>
          <span>Space 预览 · Ctrl V 粘贴</span>
        </footer>
        {scanning && (
          <div className="upload-panel">
            <header>
              <LoadingStatus label="正在扫描文件夹与子文件" delay={0} />
            </header>
          </div>
        )}
        {queue.length > 0 && (
          <ImportProgress
            queue={queue}
            importing={importing}
            onClose={() => setQueue([])}
            onRetry={addFiles}
          />
        )}
      </main>
      {active ? (
        <Detail
          key={active.id}
          asset={active}
          trash={view === 'trash'}
          onUpdate={update}
          onPreview={setPreviewId}
          onPrepareDrag={(e) => prepareImageDrag(e, active)}
          onDragOut={(e) => startImageDrag(e, active)}
          onContextMenu={(e) =>
            openAssetMenu(
              e,
              active,
              assets.findIndex((a) => a.id === active.id),
            )
          }
          onCopy={() =>
            bridge
              .copyImage(active.id)
              .then(() => notify('图片已复制'))
              .catch((error) => notify(error.message))
          }
          onAssign={(type) => {
            if (batchBusy) return;
            setSelected(new Set([active.id]));
            setModal({ type });
          }}
          onTrash={() => trashSelected([active.id])}
          onRestore={() => restore([active.id])}
          onPurge={session.user.role === 'admin' ? () => purge([active.id]) : null}
          selectionExport={selectionExport}
        />
      ) : (
        <aside className="details empty-details">
          <div className="details-top">素材详情</div>
          <div>
            <Image size={30} strokeWidth={1} />
            <p>
              {selectionExport
                ? `已选择 ${exportProgress?.total ?? selected.size} 项`
                : '选择一份素材'}
            </p>
            <small>{selectionExport ? '可将所选内容集中导出' : '查看信息、分类与标签'}</small>
          </div>
          <footer className={selectionExport ? 'selection-export-footer' : ''}>
            {selectionExport || (
              <>
                <HardDrive size={14} />
                <span>统一托管 · 本地存储</span>
              </>
            )}
          </footer>
        </aside>
      )}
      {modal && (
        <DialogContent
          modal={modal}
          close={() => setModal(null)}
          summary={summary}
          selected={modal.ids || selectedIds}
          folderCollapsed={collapsed}
          onRelocated={cancelAllSelection}
          api={api}
          refresh={refresh}
          notify={notify}
          onFilterTag={(id) => {
            setTag(id);
            setCategory('');
            setView('all');
            setModal(null);
          }}
        />
      )}
      {preview && (
        <Preview
          asset={preview}
          nextAsset={assets[assets.findIndex((item) => item.id === preview.id) + 1]}
          notify={notify}
          onClose={() => setPreviewId('')}
          onPrevious={() => {
            const i = assets.findIndex((x) => x.id === preview.id);
            if (i > 0) setPreviewId(assets[i - 1].id);
          }}
          onNext={() => {
            const i = assets.findIndex((x) => x.id === preview.id);
            if (i < assets.length - 1) setPreviewId(assets[i + 1].id);
          }}
        />
      )}
      {assetMenu && (
        <AssetContextMenu
          menu={assetMenu}
          onClose={() => setAssetMenu(null)}
          onAction={assetMenuAction}
        />
      )}
      {toast && (
        <div role="status" className={`toast ${toast === '图片已复制' ? 'copy-toast' : ''}`}>
          {toast}
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById('root')).render(
  <>
    <WindowChrome />
    <App />
  </>,
);
