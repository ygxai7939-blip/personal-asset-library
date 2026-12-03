import React, { useState, useEffect } from 'react';
import { Check, HardDrive, AlertCircle } from 'lucide-react';
import { LoadingStatus, Modal, Stars } from './LibraryUI.jsx';
const bridge = window.library;
export default function DialogContent({
  modal,
  close,
  summary,
  selected,
  api,
  refresh,
  notify,
  onFilterTag,
}) {
  const [text, setText] = useState(''),
    [chosen, setChosen] = useState(new Set()),
    [rating, setRating] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [storage, setStorage] = useState(null);
  const run = async (fn) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (modal.type === 'settings') {
      bridge
        .storageInfo()
        .then(setStorage)
        .catch((e) => setError(e.message));
    }
  }, []);
  const paths = summary.categories.map((c) => {
    let names = [c.name],
      p = c.parent_id;
    while (p) {
      const item = summary.categories.find((x) => x.id === p);
      if (!item) break;
      names.unshift(item.name);
      p = item.parent_id;
    }
    return { ...c, path: names.join(' / ') };
  });
  const titles = {
    tags: '添加标签',
    categories: '添加到分类',
    rating: '设置我的评分',
    'tag-filter': '按标签检索',
    settings: '设置',
    confirm: modal.title,
  };
  const submit = async () => {
    const body = {
      ids: selected,
      ...(modal.type === 'tags'
        ? {
            tags: [
              ...new Set([
                ...chosen,
                ...text
                  .split(/[,，\n]/)
                  .map((x) => x.trim())
                  .filter(Boolean),
              ]),
            ],
          }
        : modal.type === 'categories'
          ? { categories: [...chosen] }
          : { rating }),
    };
    try {
      for (let offset = 0; offset < selected.length; offset += 200)
        await api('/api/assets/batch', 'POST', {
          ...body,
          ids: selected.slice(offset, offset + 200),
        });
    } catch (error) {
      await refresh();
      throw error;
    }
    await refresh();
    notify('整理已保存');
    close();
  };
  return (
    <Modal
      title={titles[modal.type]}
      subtitle={
        ['tags', 'categories', 'rating'].includes(modal.type)
          ? `为 ${selected.length} 个素材添加信息，保留其他已有内容。`
          : null
      }
      onClose={busy ? () => {} : close}
      wide={modal.type === 'settings'}
    >
      {modal.type === 'confirm' ? (
        <>
          <p className="confirm-text">{modal.text}</p>
          <div className="modal-actions">
            <button onClick={close}>取消</button>
            <button
              disabled={busy}
              className={modal.danger ? 'danger' : 'primary'}
              onClick={() => run(modal.action)}
            >
              {busy ? <LoadingStatus label="处理中" compact delay={0} /> : '确认'}
            </button>
          </div>
        </>
      ) : modal.type === 'tags' ? (
        <>
          <label>
            输入标签，用逗号分隔
            <input
              autoFocus
              placeholder="例如：现代、木饰面、暖色"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <p className="section-label">已有标签</p>
          <div className="tag-picker">
            {summary.tags.map((tag) => (
              <button
                key={tag.id}
                className={chosen.has(tag.name) ? 'selected' : ''}
                onClick={() => {
                  const next = new Set(chosen);
                  next.has(tag.name) ? next.delete(tag.name) : next.add(tag.name);
                  setChosen(next);
                }}
              >
                {chosen.has(tag.name) && <Check size={12} />} {tag.name}
              </button>
            ))}
            {!summary.tags.length && <span className="muted">尚无我的标签，输入即可创建。</span>}
          </div>
          <div className="modal-actions">
            <button onClick={close}>取消</button>
            <button disabled={busy} className="primary" onClick={() => run(submit)}>
              添加标签
            </button>
          </div>
        </>
      ) : modal.type === 'categories' ? (
        <>
          <input
            aria-label="搜索分类"
            placeholder="搜索分类…"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="category-picker">
            {paths
              .filter((c) => c.path.includes(text))
              .map((c) => (
                <label key={c.id} className="checkbox">
                  <input
                    type="checkbox"
                    checked={chosen.has(c.id)}
                    onChange={() => {
                      const next = new Set(chosen);
                      next.has(c.id) ? next.delete(c.id) : next.add(c.id);
                      setChosen(next);
                    }}
                  />
                  {c.path}
                </label>
              ))}
          </div>
          <div className="modal-actions">
            <button onClick={close}>取消</button>
            <button disabled={busy || !chosen.size} className="primary" onClick={() => run(submit)}>
              添加分类
            </button>
          </div>
        </>
      ) : modal.type === 'rating' ? (
        <>
          <div className="rating-picker">
            <Stars value={rating} onChange={setRating} />
            <p>{rating ? `${rating} 星` : '未评分（清除评分）'}</p>
          </div>
          <div className="modal-actions">
            <button onClick={close}>取消</button>
            <button disabled={busy} className="primary" onClick={() => run(submit)}>
              保存评分
            </button>
          </div>
        </>
      ) : modal.type === 'tag-filter' ? (
        <>
          <input
            placeholder="搜索我的标签…"
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="tag-picker">
            {summary.tags
              .filter((t) => t.count > 0 && t.name.includes(text))
              .map((t) => (
                <button key={t.id} onClick={() => onFilterTag(t.id)}>
                  {t.name}
                  <small>{t.count}</small>
                </button>
              ))}
            {!summary.tags.some((t) => t.count > 0) && (
              <span className="muted">给素材添加标签后，即可在这里检索。</span>
            )}
          </div>
        </>
      ) : modal.type === 'settings' ? (
        <>
          <div className="storage-block">
            <h3>
              <HardDrive size={16} />
              素材库位置
            </h3>
            <code>{storage?.root || '读取中…'}</code>
            <p>原文件、缩略图、标签和分类均存放在此目录。</p>
          </div>
          <p className="hint-text">
            选择一个空的本地文件夹。迁移完成后自动切换；旧库保留，确认新库正常后可自行清理。迁移期间请勿关闭程序，并预留足够磁盘空间。
          </p>
          <button
            className="primary"
            disabled={busy || !storage}
            onClick={() =>
              run(async () => {
                const target = await bridge.chooseDirectory();
                if (!target) return;
                setStorage((s) => ({ ...s, target }));
              })
            }
          >
            选择新的存储位置
          </button>
          {storage?.target && (
            <div className="storage-block">
              <h3>准备迁移至</h3>
              <code>{storage.target}</code>
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const result = await bridge.migrateStorage(storage.target);
                    setStorage(await bridge.storageInfo());
                    await refresh();
                    notify('迁移完成，已切换到新位置；旧库保留');
                  })
                }
              >
                {busy ? (
                  <LoadingStatus label="正在复制与校验，请勿关闭" compact delay={0} />
                ) : (
                  '确认迁移整个素材库'
                )}
              </button>
            </div>
          )}
          <p className="hint-text">删除分类及其子分类会保留素材；回收站内永久删除由你直接操作。</p>
        </>
      ) : null}
      {error && (
        <div className="error">
          <AlertCircle size={15} />
          {error}
        </div>
      )}
    </Modal>
  );
}
