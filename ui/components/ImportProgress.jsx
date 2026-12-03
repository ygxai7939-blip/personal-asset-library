import React, { useState } from 'react';
import { Check, X } from 'lucide-react';
import { IconButton, LoadingStatus } from './LibraryUI.jsx';

// Keep the live import panel small even when a folder contains thousands of files.
// The full result and retry list remain available; only visible rows are paged.
export default function ImportProgress({ queue, importing, onClose, onRetry }) {
  const [limit, setLimit] = useState(100);
  const current = importing ? queue.findIndex((item) => item.status === 'uploading') : -1;
  const start = Math.max(0, current - 5);
  const visible = queue.slice(start, start + limit);
  const completed = queue.filter((item) => ['success', 'duplicate'].includes(item.status)).length;
  const failed = queue.filter((item) => item.status === 'failed');
  return (
    <div className="upload-panel">
      <header>
        {importing ? <LoadingStatus label="正在导入素材" delay={0} /> : <strong>导入结果</strong>}
        <span className="upload-count">
          {completed} / {queue.length}
        </span>
        {!importing && (
          <IconButton title="关闭导入结果" onClick={onClose}>
            <X size={15} />
          </IconButton>
        )}
      </header>
      <div>
        {visible.map((item, index) => (
          <div className={`upload-item ${item.status}`} key={start + index}>
            <span title={item.file.path || item.name}>{item.name}</span>
            {item.status === 'uploading' ? (
              <span>导入中</span>
            ) : item.status === 'failed' ? (
              <span title={item.error}>失败</span>
            ) : item.status === 'duplicate' ? (
              '已存在'
            ) : item.status === 'success' ? (
              <Check size={14} />
            ) : (
              <span>等待</span>
            )}
            {item.status === 'failed' && <small>{item.error}</small>}
          </div>
        ))}
        {!importing && visible.length < queue.length && (
          <button onClick={() => setLimit((value) => value + 100)}>继续显示导入结果</button>
        )}
      </div>
      {!importing && failed.length > 0 && (
        <button onClick={() => onRetry(failed.map((item) => item.file))}>重试失败项</button>
      )}
    </div>
  );
}
