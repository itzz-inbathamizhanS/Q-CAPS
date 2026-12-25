import React, { useRef } from 'react';

interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  onRun: () => void;
  label: string;
}

const INDENT = '    ';

/** A plain textarea with line numbers and Python indentation. Escape then Tab leaves the editor. */
export const CodeEditor: React.FC<CodeEditorProps> = ({ value, onChange, onRun, label }) => {
  const gutter = useRef<HTMLDivElement>(null);
  const leaving = useRef(false);
  const lineCount = value.split('\n').length;

  const insert = (el: HTMLTextAreaElement, text: string) => {
    el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end');
    onChange(el.value);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      onRun();
    } else if (e.key === 'Tab' && !e.shiftKey && !leaving.current) {
      e.preventDefault();
      insert(el, INDENT);
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      const line = el.value.slice(el.value.lastIndexOf('\n', el.selectionStart - 1) + 1, el.selectionStart);
      const indent = /^\s*/.exec(line)![0];
      insert(el, `\n${indent}${/:\s*$/.test(line) ? INDENT : ''}`);
    }
    leaving.current = e.key === 'Escape';
  };

  return (
    <div className="cr-editor">
      <div ref={gutter} className="cr-gutter" aria-hidden="true">
        {Array.from({ length: lineCount }, (_, i) => `${i + 1}\n`).join('')}
      </div>
      <textarea
        aria-label={label}
        value={value}
        rows={Math.min(Math.max(lineCount, 6), 26)}
        wrap="off"
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => (leaving.current = false)}
        onScroll={(e) => {
          if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop;
        }}
      />
    </div>
  );
};
