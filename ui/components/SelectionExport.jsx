import React from 'react';
import { Download } from 'lucide-react';
import { LoadingStatus } from './LibraryUI.jsx';
import MagnetContent from './MagnetContent.jsx';

export default function SelectionExport({ count, progress, disabled, onExport }) {
  return (
    <div className="selection-export">
      <div className="selection-export-caption" role="status">
        <span>导出所选素材</span>
        <small>
          {progress?.started ? `${progress.completed} / ${progress.total}` : `${count} 项`}
        </small>
      </div>
      <button
        type="button"
        className="primary selection-export-button"
        aria-label="导出为文件"
        disabled={disabled || !!progress}
        onClick={onExport}
      >
        {progress ? (
          <LoadingStatus
            label={
              progress.started
                ? progress.phase === 'preparing'
                  ? '准备文件'
                  : '正在打包'
                : '选择保存位置'
            }
            compact
            delay={0}
          />
        ) : (
          <MagnetContent>
            <Download size={16} />
            导出为文件
          </MagnetContent>
        )}
      </button>
    </div>
  );
}
