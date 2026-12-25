import React, { useEffect, useState } from 'react';
import { Play, Square } from 'lucide-react';
import { CodeEditor } from '@/features/code/CodeEditor';
import { ProgramInput } from '@/features/code/ProgramInput';
import { RunOutput } from '@/features/code/RunOutput';
import { localOnlyReason, readsInput } from '@/features/code/browserSupport';
import { EXAMPLES } from '@/features/code/examples';
import { isBusy, usePythonRunner } from '@/features/code/usePythonRunner';
import '@/styles/lesson.css';
import '@/styles/code.css';

const DRAFT_KEY = 'qcaps.codeLab.draft';

function savedDraft(): string | null {
  try {
    return localStorage.getItem(DRAFT_KEY);
  } catch {
    return null; // storage blocked: the lab still works, the draft is just not kept
  }
}

export const CodeLab: React.FC = () => {
  const [code, setCode] = useState(() => savedDraft() ?? EXAMPLES[0].code);
  const [stdin, setStdin] = useState('');
  const runner = usePythonRunner();
  const busy = isBusy(runner.status);
  const blocked = localOnlyReason(code);
  const isExample = code.trim() === '' || EXAMPLES.some((e) => e.code === code);

  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, code);
    } catch {
      // storage blocked or full; see savedDraft
    }
  }, [code]);

  const start = () => {
    if (!busy && !blocked) runner.run({ code, stdin });
  };
  const open = (title: string) => {
    const example = EXAMPLES.find((e) => e.title === title);
    if (!example) return;
    if (!isExample && !window.confirm('Replace your code with this example?')) return;
    setCode(example.code);
  };

  return (
    <div className="cr-page">
      <section className="dashboard-header">
        <h1 className="dashboard-title">Code lab</h1>
        <p className="dashboard-subtitle">
          Write Python and run it in your browser. NumPy, SciPy, cryptography, kyber_py and dilithium_py are available. Your code is kept
          on this device and is not graded.
        </p>
      </section>

      <div className="ls-code">
        <div className="ls-code-lang cr-bar">
          <select
            aria-label="Open an example"
            className="cr-select"
            value={EXAMPLES.find((e) => e.code === code)?.title ?? ''}
            onChange={(e) => open(e.target.value)}
          >
            <option value="" disabled>
              Open an example
            </option>
            {EXAMPLES.map((e) => (
              <option key={e.title}>{e.title}</option>
            ))}
          </select>
          <div className="cr-actions">
            <span className="cr-hint">Ctrl+Enter runs. Escape, then Tab leaves the editor.</span>
            {busy ? (
              <button type="button" className="cr-btn" onClick={runner.stop}>
                <Square size={14} aria-hidden="true" /> Stop
              </button>
            ) : (
              <button type="button" className="cr-btn cr-btn--run" onClick={start} disabled={blocked !== null || code.trim() === ''}>
                <Play size={14} aria-hidden="true" /> Run
              </button>
            )}
          </div>
        </div>
        <CodeEditor value={code} onChange={setCode} onRun={start} label="Python code" />
        {blocked && <p className="cr-note">Run this one with Python on your own computer. {blocked}</p>}
        {readsInput(code) && !blocked && <ProgramInput value={stdin} onChange={setStdin} />}
        {runner.status !== 'idle' && <RunOutput run={runner} />}
      </div>
    </div>
  );
};
