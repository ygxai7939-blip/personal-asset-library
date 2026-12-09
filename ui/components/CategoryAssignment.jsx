import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Search, X } from 'lucide-react';
import BranchedMenu from './BranchedMenu.jsx';
import { LoadingStatus, Modal } from './LibraryUI.jsx';

export default function CategoryAssignment({
  categories,
  selected,
  initialCollapsed,
  api,
  refresh,
  notify,
  close,
  mode = 'edit',
  source = null,
  onRelocated,
}) {
  // Freeze the targets when opening, including selections outside the loaded page.
  const [ids] = useState(() => [...selected]);
  const [counts, setCounts] = useState(null);
  const [changes, setChanges] = useState(new Map());
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState(() => new Set(initialCollapsed));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const parents = useMemo(() => new Map(categories.map((c) => [c.id, c.parent_id])), [categories]);

  useEffect(() => {
    let cancelled = false;
    setCounts(null);
    const load = async () => {
      if (!ids.length) throw new Error('请先选择素材');
      const next = new Map();
      if (mode === 'move') {
        setCounts(next);
        return;
      }
      for (let offset = 0; offset < ids.length; offset += 200) {
        const result = await api('/api/assets/categories/summary', 'POST', {
          ids: ids.slice(offset, offset + 200),
        });
        if (cancelled) return;
        for (const item of result.counts) next.set(item.id, (next.get(item.id) || 0) + item.count);
      }
      if (!cancelled) setCounts(next);
    };
    load().catch((e) => {
      if (!cancelled) setError(e.message);
    });
    return () => {
      cancelled = true;
    };
  }, [ids, api, reload, mode]);

  const visible = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    if (!search) return categories;
    const keep = new Set();
    for (const category of categories) {
      if (!category.name.toLocaleLowerCase().includes(search)) continue;
      let id = category.id;
      while (id && !keep.has(id)) {
        keep.add(id);
        id = parents.get(id);
      }
    }
    return categories.filter((c) => keep.has(c.id));
  }, [categories, query, parents]);

  useEffect(() => {
    // Reveal existing memberships and search results without changing the sidebar.
    const reveal = query.trim() ? visible.map((c) => c.id) : [...(counts?.keys() || [])];
    setCollapsed((old) => {
      const next = new Set(old);
      for (const item of reveal) {
        const seen = new Set();
        let id = parents.get(item);
        while (id && !seen.has(id)) {
          seen.add(id);
          next.delete(id);
          id = parents.get(id);
        }
      }
      return next;
    });
  }, [counts, parents, query, visible]);

  useEffect(() => {
    const key = (e) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      if (!busy) close();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [busy, close]);

  const baseline = (id) => {
    const count = counts?.get(id) || 0;
    return count === ids.length ? true : count > 0 ? 'mixed' : false;
  };
  const states = new Map(
    categories.map((c) => [c.id, changes.has(c.id) ? changes.get(c.id) : baseline(c.id)]),
  );
  const toggle = (id) => {
    if (mode === 'move') {
      setChanges(new Map([[id, true]]));
      return;
    }
    if (mode === 'add' && baseline(id) === true) return;
    if (mode === 'add') {
      setChanges((old) => {
        const next = new Map(old);
        next.has(id) ? next.delete(id) : next.set(id, true);
        return next;
      });
      return;
    }
    const nextValue = states.get(id) !== true;
    setChanges((old) => {
      const next = new Map(old);
      if (nextValue === baseline(id)) next.delete(id);
      else next.set(id, nextValue);
      return next;
    });
  };
  const save = async () => {
    if (busy || !counts || !changes.size) return;
    setBusy(true);
    setError('');
    let committed = false;
    try {
      const added = [...changes].filter(([, value]) => value).map(([id]) => id);
      const removed = [...changes].filter(([, value]) => !value).map(([id]) => id);
      // Keep each request within the existing 200-image / 50-relation limits.
      for (let offset = 0; offset < ids.length; offset += 200) {
        if (mode === 'move') {
          await api('/api/assets/relocate', 'POST', {
            ids: ids.slice(offset, offset + 200),
            mode: 'move',
            source,
            target: added[0],
          });
          committed = true;
          continue;
        }
        for (let relation = 0; relation < Math.max(added.length, removed.length); relation += 50) {
          await api('/api/assets/batch', 'POST', {
            ids: ids.slice(offset, offset + 200),
            categories: added.slice(relation, relation + 50),
            remove_categories: mode === 'add' ? [] : removed.slice(relation, relation + 50),
          });
          committed = true;
        }
      }
      await refresh();
      if (mode === 'move') onRelocated?.();
      notify(mode === 'move' ? '素材已移动' : mode === 'add' ? '已添加到文件夹' : '分类已保存');
      close();
    } catch (e) {
      if (committed) {
        setChanges(new Map());
        setReload((value) => value + 1);
        await refresh().catch(() => {});
      }
      setError(
        `${committed ? (mode === 'move' ? '部分素材已移动，请重新选择目标后重试。' : '部分修改已保存，已重新读取归属，请确认后再试。') : ''}${e.message}`,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={mode === 'move' ? '移动到文件夹' : mode === 'add' ? '添加到文件夹' : '整理分类'}
      subtitle={
        mode === 'move'
          ? source
            ? `移出「${categories.find((c) => c.id === source)?.name || '当前文件夹'}」及其子级的归属，保留其他分类。`
            : `将 ${ids.length} 份素材归入目标文件夹，并替换全部原有分类。`
          : mode === 'add'
            ? '保留已有分类，可添加到多个文件夹。'
            : ids.length === 1
              ? '勾选加入，取消勾选移出。'
              : `调整 ${ids.length} 份素材的分类，未修改的归属会保留。`
      }
      className="category-assignment"
      busy={busy}
      onClose={busy ? () => {} : close}
    >
      <div className="category-search">
        <Search size={15} aria-hidden="true" />
        <input
          autoFocus
          aria-label="搜索分类"
          placeholder="搜索文件夹…"
          value={query}
          disabled={busy}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button
            className="icon-button"
            aria-label="清除分类搜索"
            disabled={busy}
            onClick={() => setQuery('')}
          >
            <X size={14} />
          </button>
        )}
      </div>
      <div className="category-tree-picker">
        {!counts ? (
          <div className="category-picker-empty">
            {error ? (
              <button
                onClick={() => {
                  setError('');
                  setReload((value) => value + 1);
                }}
              >
                重新读取分类
              </button>
            ) : (
              <LoadingStatus label="读取分类" compact />
            )}
          </div>
        ) : visible.length ? (
          <BranchedMenu
            categories={visible}
            collapsed={collapsed}
            onToggle={(id) =>
              setCollapsed((old) => {
                const next = new Set(old);
                next.has(id) ? next.delete(id) : next.add(id);
                return next;
              })
            }
            selection={{
              states,
              onChange: toggle,
              disabled: busy,
              kind: mode === 'move' ? 'radio' : 'checkbox',
              isDisabled: (id) => mode === 'add' && baseline(id) === true,
            }}
          />
        ) : (
          <p className="category-picker-empty">
            {query.trim() ? '没有找到文件夹' : '还没有文件夹，可在左侧新建'}
          </p>
        )}
      </div>
      {mode !== 'move' && ids.length > 1 && (
        <p className="category-selection-hint">“−” 表示部分素材已加入</p>
      )}
      {error && (
        <div className="error" role="alert">
          <AlertCircle size={15} />
          {error}
        </div>
      )}
      <div className="modal-actions">
        <span className="category-change-count">
          {changes.size
            ? mode === 'move'
              ? `已选：${categories.find((c) => changes.has(c.id))?.name || ''}`
              : `已调整 ${changes.size} 个分类`
            : ''}
        </span>
        <button disabled={busy} onClick={close}>
          取消
        </button>
        <button className="primary" disabled={busy || !counts || !changes.size} onClick={save}>
          {busy ? (
            <LoadingStatus label="保存中" compact delay={0} />
          ) : mode === 'move' ? (
            '移动'
          ) : mode === 'add' ? (
            '添加'
          ) : (
            '保存'
          )}
        </button>
      </div>
    </Modal>
  );
}
