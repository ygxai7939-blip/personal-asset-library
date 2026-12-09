import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Maximize2,
  Pin,
  Copy,
  FolderSearch,
  TextCursorInput,
  FolderInput,
  FolderPlus,
  Folders,
  Tag,
  Star,
  FolderMinus,
  Trash2,
  RotateCcw,
} from 'lucide-react';

export default function AssetContextMenu({ menu, onClose, onAction }) {
  const ref = useRef(null);
  const [position, setPosition] = useState({ left: menu.x, top: menu.y });
  const single = menu.ids.length === 1;
  const groups = menu.trash
    ? [
        [
          { key: 'restore', name: '恢复素材', Icon: RotateCcw },
          ...(menu.admin ? [{ key: 'purge', name: '彻底删除', Icon: Trash2, danger: true }] : []),
        ],
      ]
    : [
        [
          { key: 'preview', name: '预览', Icon: Maximize2, shortcut: 'Space', disabled: !single },
          { key: 'pin', name: '独立参考窗口', Icon: Pin, disabled: !single },
          {
            key: 'copy',
            name: '复制图片',
            Icon: Copy,
            shortcut: 'Ctrl C',
            disabled: !single || menu.asset.kind !== 'image',
          },
          { key: 'reveal', name: '在资源管理器中显示', Icon: FolderSearch, disabled: !single },
          {
            key: 'rename',
            name: '重命名…',
            Icon: TextCursorInput,
            shortcut: 'F2',
            disabled: !single,
          },
        ],
        [
          { key: 'move', name: '移动到文件夹…', Icon: FolderInput },
          { key: 'add', name: '添加到文件夹…', Icon: FolderPlus },
          { key: 'categories', name: '整理分类…', Icon: Folders },
          { key: 'tags', name: '添加标签…', Icon: Tag },
          { key: 'rating', name: '设置评分…', Icon: Star },
        ],
        [
          ...(menu.source ? [{ key: 'remove', name: '从当前文件夹移出', Icon: FolderMinus }] : []),
          { key: 'trash', name: '移入回收站', Icon: Trash2, shortcut: 'Delete', danger: true },
        ],
      ];

  useLayoutEffect(() => {
    const rect = ref.current.getBoundingClientRect();
    setPosition({
      left: Math.max(8, Math.min(menu.x, innerWidth - rect.width - 8)),
      top: Math.max(8, Math.min(menu.y, innerHeight - rect.height - 8)),
    });
    ref.current.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  }, [menu]);
  useEffect(() => {
    const outside = (e) => {
      if (!ref.current?.contains(e.target)) onClose();
    };
    const dismiss = () => onClose();
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', outside, true);
    window.addEventListener('resize', dismiss);
    window.addEventListener('blur', dismiss);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', outside, true);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('blur', dismiss);
    };
  }, [onClose]);
  const dismiss = () => {
    onClose();
    menu.origin?.focus({ preventScroll: true });
  };
  const key = (e) => {
    e.stopPropagation();
    if (
      (e.ctrlKey || e.metaKey) &&
      e.key.toLowerCase() === 'c' &&
      !menu.trash &&
      single &&
      menu.asset.kind === 'image'
    ) {
      e.preventDefault();
      onAction('copy', menu);
      return;
    }
    if (e.key === 'F2' && !menu.trash && single) {
      e.preventDefault();
      onAction('rename', menu);
      return;
    }
    if (e.key === 'Delete' && !menu.trash) {
      e.preventDefault();
      onAction('trash', menu);
      return;
    }
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      dismiss();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const buttons = [...ref.current.querySelectorAll('button:not(:disabled)')];
    const current = buttons.indexOf(document.activeElement);
    const index =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? buttons.length - 1
          : (current + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[index]?.focus();
  };
  return createPortal(
    <div
      ref={ref}
      className="asset-context-menu"
      role="menu"
      aria-label="素材操作"
      style={position}
      onKeyDown={key}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="asset-menu-caption">
        {single ? menu.asset.name : `已选 ${menu.ids.length} 项`}
      </div>
      {groups.map((group, index) => (
        <div role="group" className="asset-menu-group" key={index}>
          {group.map(({ key, name, Icon, shortcut, disabled, danger }) => (
            <button
              type="button"
              role="menuitem"
              key={key}
              className={danger ? 'destructive' : ''}
              disabled={disabled}
              onClick={() => onAction(key, menu)}
            >
              <Icon size={15} strokeWidth={1.5} aria-hidden="true" />
              <span>{name}</span>
              {shortcut && <kbd aria-hidden="true">{shortcut}</kbd>}
            </button>
          ))}
        </div>
      ))}
    </div>,
    document.body,
  );
}
