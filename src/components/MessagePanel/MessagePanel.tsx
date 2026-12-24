import React, { useEffect, useMemo, useState } from 'react';
import type { ParsedLogEntry } from '../../models/types';
import { computeFoldRegions, visibleLines } from '../../utils/foldRegions';

interface MessagePanelProps {
  entry: ParsedLogEntry | null;
}

// Above this, render plain text: per-line DOM would be too heavy and folding isn't worth it.
const MAX_FOLDABLE_LINES = 20000;

export const MessagePanel: React.FC<MessagePanelProps> = ({ entry }) => {
  const text = entry ? (entry.message || entry.raw) : '';
  const lines = useMemo(() => text.split('\n'), [text]);
  const regions = useMemo(
    () => (lines.length <= MAX_FOLDABLE_LINES ? computeFoldRegions(lines) : new Map<number, number>()),
    [lines]
  );
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());

  // Each entry starts fully expanded
  useEffect(() => { setCollapsed(new Set()); }, [entry?.rowId]);

  const toggle = (line: number) => {
    setCollapsed(prev => {
      const next = new Set(prev);
      if (next.has(line)) next.delete(line); else next.add(line);
      return next;
    });
  };

  if (!entry) {
    return (
      <div className="message-panel">
        <div className="message-panel-empty">
          Select a log entry to view its message
        </div>
      </div>
    );
  }

  const foldable = regions.size > 0;

  return (
    <div className="message-panel">
      <div className="message-panel-header">
        <div className="message-panel-info">
          {entry.timestamp && (
            <span className="message-info-item">
              <strong>Timestamp:</strong> {entry.timestamp}
            </span>
          )}
          {entry.level && (
            <span className={`level-badge level-${entry.level.toLowerCase()}`}>
              {entry.level}
            </span>
          )}
          {entry.source && (
            <span className="message-info-item">
              <strong>Source:</strong> {entry.source}
            </span>
          )}
          <span className="message-info-item">
            <strong>Line:</strong> {entry.lineNumber}
          </span>
          {foldable && (
            <span className="message-fold-actions">
              <button type="button" className="message-fold-btn" onClick={() => setCollapsed(new Set(regions.keys()))}>
                Collapse all
              </button>
              <button type="button" className="message-fold-btn" onClick={() => setCollapsed(new Set())}>
                Expand all
              </button>
            </span>
          )}
        </div>
      </div>
      <div className="message-panel-content">
        {!foldable ? (
          <pre className="message-text">{text}</pre>
        ) : (
          <div className="message-text message-fold" role="document">
            {visibleLines(lines.length, regions, collapsed).map(({ index, foldEnd, collapsed: isCollapsed }) => (
              <div key={index} className="fold-line">
                <span className="fold-gutter">
                  {foldEnd !== undefined && (
                    <button
                      type="button"
                      className="fold-toggle"
                      aria-expanded={!isCollapsed}
                      aria-label={isCollapsed ? 'Expand region' : 'Collapse region'}
                      onClick={() => toggle(index)}
                    >
                      {isCollapsed ? '▸' : '▾'}
                    </button>
                  )}
                </span>
                <span className="fold-code">
                  {lines[index]}
                  {isCollapsed && foldEnd !== undefined && (
                    <>
                      <span
                        className="fold-placeholder"
                        title={`${foldEnd - index - 1} hidden lines — click to expand`}
                        onClick={() => toggle(index)}
                      >
                        ⋯
                      </span>
                      {lines[foldEnd].trim()}
                      <span className="fold-count"> {foldEnd - index - 1} lines</span>
                    </>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
