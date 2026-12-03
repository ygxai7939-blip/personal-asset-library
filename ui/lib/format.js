export const media = (asset, type = 'thumb') => `asset-media://library/${asset.id}/${type}`;
export const bytes = (n) =>
  !n
    ? '0 B'
    : n < 1024
      ? `${n} B`
      : n < 1024 ** 2
        ? `${(n / 1024).toFixed(1)} KB`
        : n < 1024 ** 3
          ? `${(n / 1024 ** 2).toFixed(1)} MB`
          : `${(n / 1024 ** 3).toFixed(2)} GB`;
export const date = (s) => (s ? new Date(s).toLocaleString('zh-CN', { hour12: false }) : '—');
export const duration = (n) =>
  n ? `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}` : '视频';
export const basename = (p) => p.split(/[\\/]/).pop();
