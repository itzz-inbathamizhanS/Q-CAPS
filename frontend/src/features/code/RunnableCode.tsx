import React, { useState } from 'react';
import { Pencil, Play, RotateCcw, Square } from 'lucide-react';
import { CodeEditor } from './CodeEditor';
import { ProgramInput } from './ProgramInput';
import { RunOutput } from './RunOutput';
import { localOnlyReason, readsInput } from './browserSupport';
import { isBusy, usePythonRunner } from './usePythonRunner';
import '@/styles/code.css';

/** A Python example in a lesson: read it, run it, or change it and run it again. Nothing is saved or graded. */
export const RunnableCode: React.FC<{ code: string; language: string; caption?: string | null }> = ({
  code: original,
  language,
  caption,
}) => {
  const [code, setCode] = useState(original);
  const [editing, setEditing] = useState(false);
  const [stdin, setStdin] = useState('');
  const runner = usePythonRunner();
  const busy = isBusy(runner.status);
  const blocked = localOnlyReason(code);
  const start = () => {
    if (!busy && !blocked) runner.run({ code, stdin });
  };

  return (
    <figure className="ls-code">
      <div className="ls-code-lang cr-bar">
        <span>{language}</span>
        <div className="cr-actions">
          {code !== original && (
            <button type="button" className="cr-btn" onClick={() => setCode(original)}>
              <RotateCcw size={14} aria-hidden="true" /> Reset
            </button>
          )}
          {!editing && (
            <button type="button" className="cr-btn" onClick={() => setEditing(true)}>
              <Pencil size={14} aria-hidden="true" /> Edit
            </button>
          )}
          {busy ? (
            <button type="button" className="cr-btn" onClick={runner.stop}>
              <Square size={14} aria-hidden="true" /> Stop
            </button>
          ) : (
            <button type="button" className="cr-btn cr-btn--run" onClick={start} disabled={blocked !== null}>
              <Play size={14} aria-hidden="true" /> Run
            </button>
          )}
        </div>
      </div>
      {editing ? (
        <CodeEditor value={code} onChange={setCode} onRun={start} label="Python code" />
      ) : (
        <pre tabIndex={0}>
          <code>{code}</code>
        </pre>
      )}
      {caption && <figcaption className="ls-fineprint">{caption}</figcaption>}
      {blocked && <p className="cr-note">Run this one with Python on your own computer. {blocked}</p>}
      {readsInput(code) && !blocked && <ProgramInput value={stdin} onChange={setStdin} />}
      {runner.status !== 'idle' && <RunOutput run={runner} />}
    </figure>
  );
};
