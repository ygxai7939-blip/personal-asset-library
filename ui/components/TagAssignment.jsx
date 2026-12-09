import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, Minus, Plus, Search, X } from 'lucide-react';
import { LoadingStatus, Modal } from './LibraryUI.jsx';

const separator = /[,，、;；\n\r]/;
const splitNames = (value) => [
  ...new Set(
    value
      .split(/[,，、;；\n\r]+/)
      .map((name) => name.trim().normalize('NFC'))
      .filter(Boolean),
  ),
];

export default function TagAssignment({ tags, selected, api, refresh, notify, close }) {
  const [ids] = useState(() => [...selected]);
  const [text, setText] = useState('');
  const [draft, setDraft] = useState(new Set());
  const [counts, setCounts] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);
  const input = useRef(null),
    composing = useRef(false);
  const byName = useMemo(() => new Map(tags.map((tag) => [tag.name, tag])), [tags]);
  const applied = (name) => counts && (counts.get(byName.get(name)?.id) || 0) === ids.length;
  const staged = [...draft].filter((name) => !applied(name));
  const stagedSet = new Set(staged);
  const typed = splitNames(text);
  const pending = [...new Set([...staged, ...typed])].filter((name) => !applied(name));
  const invalid = typed.some((name) => name.length > 50) ? '每个标签最多 50 个字符' : '';
  const query = text.trim().toLocaleLowerCase();
  const visible = tags.filter(
    (tag) => !stagedSet.has(tag.name) && tag.name.toLocaleLowerCase().includes(query),
  );
  const canCreate =
    typed.length === 1 && !invalid && !byName.has(typed[0]) && !stagedSet.has(typed[0]);

  useEffect(() => {
    let cancelled = false;
    setCounts(null);
    setLoadError('');
    const load = async () => {
      if (!ids.length) throw new Error('请先选择素材');
      const next = new Map();
      for (let offset = 0; offset < ids.length; offset += 200) {
        const result = await api('/api/assets/tags/summary', 'POST', {
          ids: ids.slice(offset, offset + 200),
        });
        if (cancelled) return;
        for (const tag of result.counts) next.set(tag.id, (next.get(tag.id) || 0) + tag.count);
      }
      if (!cancelled) setCounts(next);
    };
    load().catch((e) => {
      if (!cancelled) setLoadError(e.message);
    });
    return () => {
      cancelled = true;
    };
  }, [ids, api, revision]);

  useEffect(() => {
    const key = (e) => {
      if (e.key !== 'Escape' || e.isComposing || composing.current) return;
      e.preventDefault();
      e.stopPropagation();
      if (!busy) close();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [busy, close]);

  const stage = (names) => {
    if (names.some((name) => name.length > 50)) {
      setError('每个标签最多 50 个字符');
      return false;
    }
    setDraft((old) => new Set([...old, ...names.filter((name) => !applied(name))]));
    setError('');
    return true;
  };
  const commitText = () => {
    if (stage(splitNames(text))) setText('');
    input.current?.focus();
  };
  const changeText = (value) => {
    setError('');
    if (!composing.current && separator.test(value)) {
      const parts = value.split(/[,，、;；\n\r]/);
      const last = parts.pop();
      if (stage(splitNames(parts.join(',')))) {
        setText(last);
        return;
      }
    }
    setText(value);
  };
  const remove = (name) =>
    setDraft((old) => {
      const next = new Set(old);
      next.delete(name);
      return next;
    });
  const save = async () => {
    if (busy || !counts || !pending.length || invalid) return;
    setBusy(true);
    setError('');
    let committed = false;
    try {
      for (let offset = 0; offset < ids.length; offset += 200) {
        for (let tag = 0; tag < pending.length; tag += 50) {
          await api('/api/assets/batch', 'POST', {
            ids: ids.slice(offset, offset + 200),
            tags: pending.slice(tag, tag + 50),
          });
          committed = true;
        }
      }
      await refresh();
      notify('标签已添加');
      close();
    } catch (e) {
      if (committed) {
        await refresh().catch(() => {});
        setRevision((value) => value + 1);
      }
      setError(`${committed ? '部分标签已保存，请确认后重试。' : ''}${e.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="添加标签"
      subtitle={
        ids.length === 1
          ? '选用已有标签，或输入名称创建。'
          : `为 ${ids.length} 份素材添加，保留原有标签。`
      }
      className="tag-assignment"
      busy={busy}
      onClose={busy ? () => {} : close}
    >
      <div className="tag-input-group">
        <div className="tag-search-field">
          <Search size={16} aria-hidden="true" />
          <input
            ref={input}
            autoFocus
            aria-label="搜索或输入标签"
            placeholder="搜索或输入新标签"
            value={text}
            disabled={busy}
            onChange={(e) => changeText(e.target.value)}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={(e) => {
              composing.current = false;
              changeText(e.currentTarget.value);
            }}
            onPaste={(e) => {
              const value = e.clipboardData.getData('text');
              if (!separator.test(value)) return;
              e.preventDefault();
              const field = e.currentTarget;
              changeText(
                text.slice(0, field.selectionStart) + value + text.slice(field.selectionEnd),
              );
            }}
            onKeyDown={(e) => {
              if (composing.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                commitText();
              }
              if (e.key === 'Backspace' && !text && staged.length) remove(staged.at(-1));
            }}
          />
          {text && (
            <button
              type="button"
              className="icon-button"
              aria-label="清除标签输入"
              disabled={busy}
              onClick={() => {
                setText('');
                setError('');
                input.current?.focus();
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>
        <p className="tag-input-help">回车加入待添加，支持逗号分隔</p>
        {canCreate && (
          <button
            type="button"
            className="tag-create-option"
            disabled={busy || !counts}
            onClick={commitText}
          >
            <Plus size={15} aria-hidden="true" />
            <span>创建「{typed[0]}」</span>
          </button>
        )}
        {(loadError || invalid || error) && (
          <div className="error" role="alert">
            <AlertCircle size={15} />
            {loadError || invalid || error}
          </div>
        )}
      </div>
      <div className="tag-assignment-body">
        {staged.length > 0 && (
          <section className="tag-draft-section" aria-label="待添加标签">
            <div className="tag-section-heading">
              <h3>
                待添加 <small>{staged.length}</small>
              </h3>
              <button
                type="button"
                className="tag-clear-draft"
                aria-label="清空待添加标签"
                disabled={busy}
                onClick={() => {
                  setDraft(new Set());
                  setText('');
                  setError('');
                  input.current?.focus();
                }}
              >
                清空
              </button>
            </div>
            <div className="tag-draft-list" role="list">
              {staged.map((name) => (
                <span className="tag-draft-chip" role="listitem" key={name}>
                  <span>{name}</span>
                  <button
                    type="button"
                    aria-label={`移除待添加标签：${name}`}
                    disabled={busy}
                    onClick={() => remove(name)}
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          </section>
        )}
        <section className="tag-library-section" aria-label="标签库">
          <div className="tag-section-heading">
            <h3>标签库</h3>
          </div>
          {!counts ? (
            <div className="tag-library-empty">
              {loadError ? (
                <button onClick={() => setRevision((value) => value + 1)}>重新读取标签</button>
              ) : (
                <LoadingStatus label="读取标签" compact />
              )}
            </div>
          ) : visible.length ? (
            <div className="tag-options">
              {visible.map((tag) => {
                const full = applied(tag.name),
                  partial = (counts.get(tag.id) || 0) > 0 && !full;
                return (
                  <button
                    type="button"
                    role="checkbox"
                    aria-label={tag.name}
                    aria-checked={full ? true : partial ? 'mixed' : false}
                    className="tag-option"
                    data-applied={full ? '' : undefined}
                    disabled={busy || full}
                    key={tag.id}
                    onClick={() => {
                      if (stage([tag.name])) setText('');
                      input.current?.focus();
                    }}
                  >
                    {full ? (
                      <Check size={12} aria-hidden="true" />
                    ) : partial ? (
                      <Minus size={12} aria-hidden="true" />
                    ) : null}
                    <span>{tag.name}</span>
                    {(full || partial) && <small>{full ? '已添加' : '部分已有'}</small>}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="tag-library-empty">
              {query && stagedSet.has(typed[0])
                ? '该标签已在待添加中'
                : query
                  ? '没有匹配的标签'
                  : tags.length
                    ? '已选标签在上方待添加区'
                    : '还没有标签，输入名称即可创建'}
            </p>
          )}
        </section>
      </div>
      <div className="modal-actions">
        <button disabled={busy} onClick={close}>
          取消
        </button>
        <button
          className="primary"
          disabled={busy || !counts || !pending.length || !!invalid}
          onClick={save}
        >
          {busy ? <LoadingStatus label="添加中" compact delay={0} /> : '添加'}
        </button>
      </div>
    </Modal>
  );
}
