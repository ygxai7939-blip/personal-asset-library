import React, { useState, useEffect } from 'react';
import { HardDrive, AlertCircle } from 'lucide-react';
import { LoadingStatus, Modal, Stars } from './LibraryUI.jsx';
import CategoryAssignment from './CategoryAssignment.jsx';
import TagAssignment from './TagAssignment.jsx';
const bridge = window.library;
export default function DialogContent({
  modal,
  close,
  summary,
  selected,
  folderCollapsed,
  onRelocated,
  api,
  refresh,
  notify,
  onFilterTag,
}) {
  const [text, setText] = useState(modal.type === 'rename' ? modal.asset.name : ''),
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
  if (modal.type === 'tags')
    return (
      <TagAssignment
        tags={summary.tags}
        selected={selected}
        api={api}
        refresh={refresh}
        notify={notify}
        close={close}
      />
    );
  if (modal.type === 'export-result')
    return (
      <Modal title="导出结果" className="export-result" onClose={close}>
        <p className="export-result-summary">
          {modal.report.saved
            ? `已导出 ${modal.report.exported} 项，${modal.report.failed.length} 项未完成`
            : `未生成压缩包，${modal.report.failed.length} 项未完成`}
        </p>
        <div className="export-result-directory">{modal.report.filePath}</div>
        <div className="export-result-failures" aria-label="导出失败项">
          {modal.report.failed.map((item) => (
            <div key={item.id}>
              <span>{item.name}</span>
              <small>{item.message}</small>
            </div>
          ))}
        </div>
        <div className="modal-actions">
          <button className="primary" onClick={close}>
            完成
          </button>
        </div>
      </Modal>
    );
  if (modal.type === 'categories')
    return (
      <CategoryAssignment
        categories={summary.categories}
        selected={selected}
        initialCollapsed={folderCollapsed}
        api={api}
        refresh={refresh}
        notify={notify}
        close={close}
        mode={modal.mode}
        source={modal.source ?? null}
        onRelocated={onRelocated}
      />
    );
  const rename = async () => {
    await api(`/api/assets/${modal.asset.id}`, 'PATCH', { name: text.trim() });
    await refresh();
    notify('名称已修改');
    close();
  };
  const titles = {
    rating: '设置我的评分',
    'tag-filter': '按标签检索',
    settings: '设置',
    confirm: modal.title,
    rename: '重命名',
  };
  const submit = async () => {
    const body = { ids: selected, rating };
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
        modal.type === 'rating' ? `为 ${selected.length} 个素材添加信息，保留其他已有内容。` : null
      }
      onClose={busy ? () => {} : close}
      wide={modal.type === 'settings'}
      busy={busy}
    >
      {modal.type === 'rename' ? (
        <>
          <label>
            素材名称
            <input
              autoFocus
              aria-label="新的素材名称"
              maxLength={240}
              value={text}
              disabled={busy}
              onChange={(e) => setText(e.target.value)}
              onFocus={(e) => e.target.select()}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !busy) {
                  e.stopPropagation();
                  close();
                }
                if (e.key === 'Enter' && !e.isComposing && text.trim() && !busy) {
                  e.preventDefault();
                  run(rename);
                }
              }}
            />
          </label>
          <div className="modal-actions">
            <button disabled={busy} onClick={close}>
              取消
            </button>
            <button
              disabled={busy || !text.trim() || text.trim() === modal.asset.name}
              className="primary"
              onClick={() => run(rename)}
            >
              {busy ? <LoadingStatus label="保存中" compact delay={0} /> : '保存'}
            </button>
          </div>
        </>
      ) : modal.type === 'confirm' ? (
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
