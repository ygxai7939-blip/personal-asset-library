import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const fittedView = () => ({ zoom: 1, x: 0, y: 0, mode: 'fit' });
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// The image keeps its fitted layout size. Transforms affect only the image frame,
// so zooming never moves the dock, changes the window size, or zooms the web page.
export default function usePreviewZoom(assetId, enabled) {
  const viewportRef = useRef(null);
  const imageRef = useRef(null);
  const sizesRef = useRef({ width: 0, height: 0, naturalWidth: 0 });
  const viewRef = useRef(fittedView());
  const dragRef = useRef(null);
  const [view, setView] = useState(viewRef.current);
  const [fitScale, setFitScale] = useState(0);
  const [dragging, setDragging] = useState(false);

  const commit = (next) => {
    const viewport = viewportRef.current;
    const size = sizesRef.current;
    if (viewport && size.width) {
      // Keep smaller images inside the canvas, and larger ones covering it.
      const maxX = Math.abs(size.width * next.zoom - viewport.clientWidth) / 2;
      const maxY = Math.abs(size.height * next.zoom - viewport.clientHeight) / 2;
      next = { ...next, x: clamp(next.x, -maxX, maxX), y: clamp(next.y, -maxY, maxY) };
    }
    viewRef.current = next;
    setView(next);
  };
  const reset = () => {
    dragRef.current = null;
    setDragging(false);
    commit(fittedView());
  };
  const measure = () => {
    const image = imageRef.current;
    if (!image?.complete || !image.naturalWidth) return;
    const css = getComputedStyle(image);
    const size = {
      width: parseFloat(css.width),
      height: parseFloat(css.height),
      naturalWidth: image.naturalWidth,
    };
    if (!size.width || !size.height) return;
    const old = sizesRef.current;
    const scale = size.width / size.naturalWidth;
    sizesRef.current = size;
    setFitScale(scale);
    const current = viewRef.current;
    if (current.mode === 'fit') commit(fittedView());
    else if (current.mode === 'original') commit({ ...current, zoom: 1 / scale });
    else if (old.width && Math.abs(old.width - size.width) > 0.01) {
      commit({ ...current, zoom: clamp((current.zoom * old.width) / size.width, 0.1, 8 / scale) });
    } else commit(current);
  };

  useLayoutEffect(() => {
    sizesRef.current = { width: 0, height: 0, naturalWidth: 0 };
    setFitScale(0);
    reset();
  }, [assetId]);

  useLayoutEffect(() => {
    if (!enabled || !imageRef.current || !viewportRef.current) return;
    const observer = new ResizeObserver(measure);
    observer.observe(imageRef.current);
    observer.observe(viewportRef.current);
    measure();
    return () => observer.disconnect();
  }, [assetId, enabled]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!enabled || !viewport) return;
    const wheel = (event) => {
      if (!event.deltaY) return;
      event.preventDefault();
      event.stopPropagation();
      const size = sizesRef.current;
      if (!size.width) return;
      dragRef.current = null;
      setDragging(false);
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
      const current = viewRef.current;
      const maximum = Math.max(1, (8 * size.naturalWidth) / size.width);
      const zoom = clamp(
        current.zoom * Math.exp(-clamp(event.deltaY * unit, -120, 120) * 0.002),
        0.1,
        maximum,
      );
      const rect = viewport.getBoundingClientRect();
      const x = event.clientX - rect.left - viewport.clientWidth / 2;
      const y = event.clientY - rect.top - viewport.clientHeight / 2;
      const ratio = zoom / current.zoom;
      commit({
        zoom,
        x: x - (x - current.x) * ratio,
        y: y - (y - current.y) * ratio,
        mode: 'custom',
      });
    };
    // React's delegated wheel listener can be passive; use a scoped native listener
    // so Ctrl+wheel also changes only this image instead of Chromium's page zoom.
    viewport.addEventListener('wheel', wheel, { passive: false });
    return () => viewport.removeEventListener('wheel', wheel);
  }, [assetId, enabled]);

  const finishDrag = (event) => {
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const scale = fitScale * view.zoom;
  const percentage = Number((scale * 100).toFixed(scale < 0.1 ? 1 : 0));
  return {
    viewportRef,
    imageRef,
    measure,
    percentage,
    zoomed: Math.abs(view.zoom - 1) > 0.001,
    canPan: view.zoom > 1.001,
    dragging,
    frameStyle: { transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.zoom})` },
    zoomTitle: Math.abs(scale - 1) < 0.005 ? '适应窗口' : '查看原始尺寸（100%）',
    toggleOriginal: () => {
      if (!fitScale) return;
      if (Math.abs(scale - 1) < 0.005) reset();
      else commit({ zoom: 1 / fitScale, x: 0, y: 0, mode: 'original' });
    },
    viewportEvents: {
      onDoubleClick: reset,
      onPointerDown: (event) => {
        if (event.button !== 0 || viewRef.current.zoom <= 1.001) return;
        event.preventDefault();
        dragRef.current = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          view: viewRef.current,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
      },
      onPointerMove: (event) => {
        const drag = dragRef.current;
        if (!drag || drag.id !== event.pointerId) return;
        event.preventDefault();
        commit({
          ...drag.view,
          x: drag.view.x + event.clientX - drag.x,
          y: drag.view.y + event.clientY - drag.y,
        });
      },
      onPointerUp: finishDrag,
      onPointerCancel: finishDrag,
      onLostPointerCapture: () => {
        dragRef.current = null;
        setDragging(false);
      },
    },
  };
}
