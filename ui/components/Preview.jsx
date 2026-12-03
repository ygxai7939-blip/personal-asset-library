import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, ArrowLeft, ArrowRight, Copy, Pin, X } from 'lucide-react';
import MagnetContent from './MagnetContent.jsx';
import usePreviewZoom from './usePreviewZoom.js';

export default function Preview({
  asset,
  nextAsset,
  onClose,
  onPrevious,
  onNext,
  standalone = false,
  notify,
}) {
  const [pinned, setPinned] = useState(false);
  const [error, setError] = useState(false);
  const imageZoom = usePreviewZoom(asset.id, asset.kind === 'image' && !error);
  const [copyMessage, setCopyMessage] = useState('');
  const copyImage = async () => {
    try {
      await window.library.copyImage(asset.id);
      setCopyMessage('图片已复制');
    } catch (error) {
      setCopyMessage(error.message);
    }
  };
  useEffect(() => {
    if (!copyMessage) return;
    const timer = setTimeout(() => setCopyMessage(''), 3500);
    return () => clearTimeout(timer);
  }, [copyMessage]);
  useEffect(() => {
    setError(false);
    setCopyMessage('');
  }, [asset.id]);
  useEffect(() => {
    const key = (event) => {
      if (event.defaultPrevented || event.target.closest('input,textarea,[contenteditable="true"]'))
        return;
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 'c' &&
        asset.kind === 'image'
      ) {
        event.preventDefault();
        if (!event.repeat) copyImage();
        return;
      }
      if (event.target.closest('video')) return;
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        onPrevious?.();
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        onNext?.();
      }
      if (event.code === 'Space') {
        event.preventDefault();
        if (asset.kind === 'video') {
          const video = document.querySelector('.preview-stage video');
          video && (video.paused ? video.play().catch(() => {}) : video.pause());
        } else onClose();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [asset, onClose, onPrevious, onNext]);
  const source = `asset-media://library/${asset.id}/file`;
  const nextSource =
    nextAsset && (nextAsset.thumb_status === 'ready' || nextAsset.kind === 'image')
      ? `asset-media://library/${nextAsset.id}/${nextAsset.thumb_status === 'ready' ? 'thumb' : 'file'}`
      : null;
  const referenceTools = standalone ? document.getElementById('reference-window-tools') : null;
  const zoomButton = asset.kind === 'image' && (
    <button
      className="preview-zoom"
      aria-label="切换原始尺寸与适应窗口"
      title={imageZoom.zoomTitle}
      onClick={imageZoom.toggleOriginal}
    >
      {imageZoom.percentage ? `${imageZoom.percentage}%` : '适应'}
    </button>
  );
  return (
    <>
      {referenceTools &&
        createPortal(
          <>
            {zoomButton}
            <button
              className={pinned ? 'pinned' : ''}
              title={pinned ? '取消置顶' : '置顶'}
              aria-label={pinned ? '取消置顶' : '置顶'}
              aria-pressed={pinned}
              onClick={async () => {
                try {
                  setPinned(await window.library.pinPreview(!pinned));
                } catch (error) {
                  setCopyMessage(error.message);
                }
              }}
            >
              <Pin size={15} />
            </button>
          </>,
          referenceTools,
        )}
      <div
        className={`preview-overlay ${standalone ? 'standalone' : ''}`}
        role="dialog"
        aria-label="素材预览"
        aria-modal={!standalone}
      >
        <div className="preview-stage">
          <div className="preview-content">
            <div
              ref={imageZoom.viewportRef}
              className={`preview-media-viewport ${asset.kind === 'image' && !error ? 'zoomable' : ''} ${imageZoom.zoomed ? 'zoomed' : ''} ${imageZoom.canPan ? 'can-pan' : ''} ${imageZoom.dragging ? 'panning' : ''}`}
              {...(asset.kind === 'image' && !error ? imageZoom.viewportEvents : {})}
            >
              {error ? (
                <div className="preview-error">
                  <AlertCircle size={28} />
                  <h3>暂时无法预览原文件</h3>
                  <p>请检查素材格式、磁盘连接，或导出后使用本地软件打开。</p>
                </div>
              ) : asset.kind === 'image' ? (
                <div className="preview-image-frame" style={imageZoom.frameStyle}>
                  {nextSource && (
                    <img
                      key={nextAsset.id}
                      className="preview-image-glow"
                      data-next-id={nextAsset.id}
                      src={nextSource}
                      alt=""
                      aria-hidden="true"
                      onError={(event) => {
                        event.currentTarget.style.visibility = 'hidden';
                      }}
                    />
                  )}
                  <img
                    key={asset.id}
                    ref={imageZoom.imageRef}
                    className="preview-image-main"
                    src={source}
                    alt={asset.name}
                    draggable={false}
                    onLoad={imageZoom.measure}
                    onError={() => setError(true)}
                  />
                </div>
              ) : (
                <video src={source} controls preload="metadata" onError={() => setError(true)} />
              )}
            </div>
            {!standalone && (
              <div className="preview-dock">
                <div className="preview-meta">
                  <span className="format-badge inline">{asset.extension.toUpperCase()}</span>
                  <div>
                    <strong title={asset.name}>{asset.name}</strong>
                    <span>{asset.width ? `${asset.width} × ${asset.height}` : '视频素材'}</span>
                  </div>
                </div>
                <div className="preview-actions" role="toolbar" aria-label="预览操作">
                  {asset.kind === 'image' && (
                    <button title="复制图片 · Ctrl+C" aria-label="复制图片" onClick={copyImage}>
                      <Copy size={16} />
                    </button>
                  )}
                  <button
                    className="preview-nav"
                    title="上一项"
                    aria-label="上一项"
                    onClick={onPrevious}
                  >
                    <MagnetContent compact>
                      <ArrowLeft size={17} />
                    </MagnetContent>
                  </button>
                  <button
                    className="preview-nav"
                    title="下一项"
                    aria-label="下一项"
                    onClick={onNext}
                  >
                    <MagnetContent compact>
                      <ArrowRight size={17} />
                    </MagnetContent>
                  </button>
                  {zoomButton}
                  <button
                    title="独立参考窗口"
                    aria-label="独立参考窗口"
                    onClick={() =>
                      window.library.previewWindow(asset.id).catch((error) => notify(error.message))
                    }
                  >
                    <MagnetContent compact>
                      <Pin size={16} />
                    </MagnetContent>
                  </button>
                  <button title="关闭预览" aria-label="关闭预览" onClick={onClose}>
                    <X size={18} />
                  </button>
                </div>
              </div>
            )}
            {copyMessage && (
              <div className="preview-copy-status" role="status">
                {copyMessage}
              </div>
            )}
            {!standalone && (
              <p className="preview-shortcuts">
                {asset.kind === 'image' && <span>滚轮缩放 · 放大后拖动 · 双击还原</span>}
                <span>← → 切换素材</span>
                <span>Esc 关闭</span>
              </p>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
