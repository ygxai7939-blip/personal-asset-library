import React, { useEffect, useState } from 'react';
import {
  Folder,
  Trash2,
  Plus,
  X,
  Copy,
  Link,
  Pin,
  Maximize2,
  RotateCcw,
  ExternalLink,
} from 'lucide-react';
import { IconButton, Stars, Thumbnail } from './LibraryUI.jsx';
import MagnetContent from './MagnetContent.jsx';
import { bytes, date, duration } from '../lib/format.js';
const bridge = window.library;
export default function Detail({
  asset,
  onUpdate,
  onCopy,
  onPreview,
  onPrepareDrag,
  onDragOut,
  onContextMenu,
  onAssign,
  onTrash,
  onRestore,
  onPurge,
  trash,
  selectionExport,
}) {
  const [name, setName] = useState(asset.name),
    [description, setDescription] = useState(asset.description),
    [source, setSource] = useState(asset.source_url);
  useEffect(() => setName(asset.name), [asset.name]);
  useEffect(() => setDescription(asset.description), [asset.description]);
  useEffect(() => setSource(asset.source_url), [asset.source_url]);
  const save = (field, value, original) => {
    if (value !== original) onUpdate(asset.id, { [field]: value });
  };
  return (
    <aside className="details">
      <div className="details-top">
        <span>素材详情</span>
        <IconButton
          magnetic
          title="独立置顶参考窗口"
          onClick={() => bridge.previewWindow(asset.id)}
          disabled={trash}
        >
          <Pin size={15} />
        </IconButton>
      </div>
      <div className="detail-scroll">
        <button
          className="detail-preview"
          onClick={() => onPreview(asset.id)}
          disabled={trash}
          draggable={asset.kind === 'image' && !trash}
          onPointerDown={onPrepareDrag}
          onDragStart={onDragOut}
          onContextMenu={onContextMenu}
        >
          <Thumbnail asset={asset} />
          <span className="preview-hint">
            <Maximize2 size={13} />
            空格预览
          </span>
        </button>
        <input
          className="asset-title"
          aria-label="素材名称"
          value={name}
          disabled={trash}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => save('name', name, asset.name)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
        <textarea
          aria-label="素材备注"
          placeholder="记录值得参考的设计细节…"
          value={description}
          disabled={trash}
          onChange={(e) => setDescription(e.target.value)}
          onBlur={() => save('description', description, asset.description)}
        />
        <div className="source-input">
          <Link size={14} />
          <input
            aria-label="来源网址"
            placeholder="添加来源网址"
            value={source}
            disabled={trash}
            onChange={(e) => setSource(e.target.value)}
            onBlur={() => save('source_url', source, asset.source_url)}
          />
          {asset.source_url && (
            <IconButton
              magnetic
              title="打开来源网页"
              onClick={() => bridge.openSource(asset.source_url)}
            >
              <ExternalLink size={13} />
            </IconButton>
          )}
        </div>
        <section>
          <div className="section-label">
            标签
            {!trash && (
              <IconButton title="添加标签" onClick={() => onAssign('tags')}>
                <Plus size={15} />
              </IconButton>
            )}
          </div>
          <div className="chips">
            {asset.tags.map((tag) => (
              <span className="chip" key={tag.id}>
                {tag.name}
                {!trash && (
                  <button
                    title="从此图片移除标签"
                    aria-label={`移除标签：${tag.name}`}
                    onClick={() => onUpdate(asset.id, null, `/tags/${tag.id}`)}
                  >
                    <X size={11} />
                  </button>
                )}
              </span>
            ))}
            {!asset.tags.length && <span className="muted">尚未添加标签</span>}
          </div>
        </section>
        <section>
          <div className="section-label">
            分类
            {!trash && (
              <IconButton title="整理分类" onClick={() => onAssign('categories')}>
                <Plus size={15} />
              </IconButton>
            )}
          </div>
          <div className="chips">
            {asset.categories.map((category) => (
              <span className="chip category-chip" key={category.id}>
                <Folder size={12} />
                {category.name}
                {!trash && (
                  <button
                    title="从此图片移出分类"
                    aria-label={`移出分类：${category.name}`}
                    onClick={() => onUpdate(asset.id, null, `/categories/${category.id}`)}
                  >
                    <X size={11} />
                  </button>
                )}
              </span>
            ))}
            {!asset.categories.length && <span className="muted">未分类</span>}
          </div>
        </section>
        <section>
          <div className="section-label">基本信息</div>
          <dl>
            <dt>我的评分</dt>
            <dd>
              {trash ? (
                <span>{asset.rating || '未评分'}</span>
              ) : (
                <Stars value={asset.rating} onChange={(rating) => onUpdate(asset.id, { rating })} />
              )}
            </dd>
            <dt>尺寸</dt>
            <dd>{asset.width ? `${asset.width} × ${asset.height}` : '—'}</dd>
            {asset.kind === 'video' && (
              <>
                <dt>时长</dt>
                <dd>{asset.duration ? duration(asset.duration) : '待读取'}</dd>
              </>
            )}
            <dt>文件大小</dt>
            <dd>{bytes(asset.size)}</dd>
            <dt>格式</dt>
            <dd>{asset.extension.toUpperCase()}</dd>
            <dt>添加者</dt>
            <dd>{asset.uploaded_by}</dd>
            <dt>入库时间</dt>
            <dd>{date(asset.created_at)}</dd>
            <dt>保存方式</dt>
            <dd>本地素材库 · 统一存放</dd>
            {trash && (
              <>
                <dt>删除时间</dt>
                <dd>{date(asset.deleted_at)}</dd>
              </>
            )}
          </dl>
        </section>
      </div>
      <footer className={selectionExport ? 'selection-export-footer' : ''}>
        {selectionExport ||
          (trash ? (
            <>
              <button className="primary" onClick={onRestore}>
                <RotateCcw size={16} />
                恢复素材
              </button>
              {onPurge && (
                <button className="danger-text" onClick={onPurge}>
                  彻底删除
                </button>
              )}
            </>
          ) : (
            <>
              {asset.kind === 'image' && (
                <button className="primary" onClick={onCopy}>
                  <MagnetContent>
                    <Copy size={16} />
                    复制图片
                  </MagnetContent>
                </button>
              )}
              <IconButton title="移入回收站" onClick={onTrash}>
                <Trash2 size={16} />
              </IconButton>
            </>
          ))}
      </footer>
    </aside>
  );
}
