import React, { useState, useEffect, useRef } from 'react';
import { X, Image, Film, Copy, Star, Minus, Square } from 'lucide-react';
import LatticeLoader from './LatticeLoader.jsx';
import MagnetContent from './MagnetContent.jsx';
import { media, duration } from '../lib/format.js';
const bridge = window.library;
export function LoadingStatus({ label = '处理中', compact = false, delay = 180 }) {
  const [visible, setVisible] = useState(delay === 0);
  useEffect(() => {
    if (delay === 0) {
      setVisible(true);
      return;
    }
    const timer = setTimeout(() => setVisible(true), delay);
    return () => clearTimeout(timer);
  }, [delay]);
  return visible ? (
    <LatticeLoader
      label={label}
      pattern="orbit"
      grid={3}
      shape="round"
      color="currentColor"
      fontSize={compact ? 12 : 13}
      cellSize={compact ? 4 : 6}
      gap={2}
      step={90}
      showTimer={!compact}
    />
  ) : null;
}
export function IconButton({ title, children, onClick, magnetic = false, ...rest }) {
  return (
    <button className="icon-button" title={title} aria-label={title} onClick={onClick} {...rest}>
      {magnetic ? (
        <MagnetContent compact disabled={rest.disabled}>
          {children}
        </MagnetContent>
      ) : (
        children
      )}
    </button>
  );
}
export function Mark() {
  return (
    <span className="brand-mark">
      <img className="product-logo" src="assets/logo.png" alt="素材库" />
    </span>
  );
}
export function WindowChrome() {
  const [state, setState] = useState({ maximized: false, focused: true }),
    [error, setError] = useState('');
  const reference = new URLSearchParams(location.search).has('preview');
  useEffect(() => {
    bridge
      .windowState()
      .then(setState)
      .catch(() => {});
    return bridge.onWindowState(setState);
  }, []);
  const control = async (action) => {
    try {
      setState(await bridge.windowControl(action));
      setError('');
    } catch (error) {
      setError(error.message);
    }
  };
  return (
    <header
      className={`window-chrome ${reference ? 'reference-window' : ''} ${state.focused ? '' : 'unfocused'}`}
      aria-label="应用标题栏"
    >
      <div className="window-identity">
        <img className="product-logo title-logo" src="assets/logo.png" alt="" />
        <span>{reference ? '参考预览' : '素材库'}</span>
        {error && <small role="alert">{error}</small>}
      </div>
      <div className="window-drag-area" aria-hidden="true" />
      <div className="window-controls">
        {reference && <div id="reference-window-tools" className="window-reference-tools" />}
        <button aria-label="最小化窗口" title="最小化" onClick={() => control('minimize')}>
          <Minus size={15} strokeWidth={1.3} />
        </button>
        <button
          aria-label={state.maximized ? '还原窗口' : '最大化窗口'}
          title={state.maximized ? '还原' : '最大化'}
          onClick={() => control('maximize')}
        >
          {state.maximized ? (
            <Copy size={12} strokeWidth={1.3} />
          ) : (
            <Square size={12} strokeWidth={1.3} />
          )}
        </button>
        <button
          className="window-close"
          aria-label="关闭窗口"
          title="关闭"
          onClick={() => control('close')}
        >
          <X size={16} strokeWidth={1.4} />
        </button>
      </div>
    </header>
  );
}
export function Modal({
  title,
  subtitle,
  children,
  onClose,
  wide = false,
  busy = false,
  className = '',
}) {
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className={`modal ${wide ? 'wide' : ''} ${className}`}
        role="dialog"
        aria-modal="true"
        aria-busy={busy || undefined}
        aria-label={title}
      >
        <header>
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <IconButton title="关闭" onClick={onClose}>
            <X size={19} />
          </IconButton>
        </header>
        {children}
      </section>
    </div>
  );
}
export function Stars({ value, onChange }) {
  return (
    <div className="stars" aria-label={`评分 ${value} 星`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          title={`${n} 星${n === value ? '，再次点击清除' : ''}`}
          aria-label={`${n} 星`}
          key={n}
          onClick={() => onChange(n === value ? 0 : n)}
        >
          <Star
            size={17}
            fill={n <= value ? 'currentColor' : 'none'}
            className={n <= value ? 'lit' : ''}
          />
        </button>
      ))}
    </div>
  );
}
export function Thumbnail({ asset, onMeasure }) {
  const imageRef = useRef(null);
  const source = media(asset);
  const [imageState, setImageState] = useState({ source: '', status: 'loading' });
  const failed = imageState.source === source && imageState.status === 'error';
  const loaded = imageState.source === source && imageState.status === 'ready';
  const available = asset.thumb_status === 'ready' && !failed;
  useEffect(() => {
    if (asset.thumb_status === 'pending') setImageState({ source, status: 'loading' });
    const image = imageRef.current;
    if (image?.complete && image.naturalWidth) {
      setImageState({ source, status: 'ready' });
      onMeasure?.(image.naturalHeight / image.naturalWidth);
    }
  }, [source, asset.thumb_status]);
  const pending = asset.thumb_status === 'pending';
  return (
    <div className="thumbnail" aria-busy={pending || (available && !loaded)}>
      {available && (
        <img
          ref={imageRef}
          loading="lazy"
          src={source}
          draggable={false}
          onLoad={(e) => {
            setImageState({ source, status: 'ready' });
            onMeasure?.(e.currentTarget.naturalHeight / e.currentTarget.naturalWidth);
          }}
          onError={() => setImageState({ source, status: 'error' })}
        />
      )}
      {pending || (available && !loaded) ? (
        <div className="thumb-placeholder thumb-loading">
          <LoadingStatus label={pending ? '生成预览中' : '读取预览中'} compact delay={0} />
        </div>
      ) : !available ? (
        <div className="thumb-placeholder">
          {asset.kind === 'video' ? (
            <Film size={35} strokeWidth={1} />
          ) : (
            <Image size={35} strokeWidth={1} />
          )}
          <span>
            {failed ? '预览加载失败' : asset.kind === 'video' ? '视频封面不可用' : '预览不可用'}
          </span>
        </div>
      ) : null}
      <span className="format-badge">{asset.extension.toUpperCase()}</span>
      {asset.kind === 'video' && (
        <span className="duration-badge">
          <Film size={11} />
          {duration(asset.duration)}
        </span>
      )}
    </div>
  );
}
