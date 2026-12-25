import React from 'react';
import { RUN_LIMIT_SECONDS, type RunState } from './usePythonRunner';

function statusText({ status, ms, detail }: RunState): string {
  switch (status) {
    case 'idle':
      return '';
    case 'loading-python':
      return 'Loading Python. The first run downloads about 13 MB, later runs start faster.';
    case 'loading-packages':
      return 'Loading packages…';
    case 'running':
      return 'Running…';
    case 'finished':
      return `Finished in ${((ms ?? 0) / 1000).toFixed(2)} s`;
    case 'failed':
      return 'Stopped with an error';
    case 'stopped':
      return 'Stopped';
    case 'replaced':
      return 'Stopped because another program was started';
    case 'timed-out':
      return `Stopped after ${RUN_LIMIT_SECONDS} s. Run long programs with Python on your own computer.`;
    case 'load-failed':
      return `Python could not be loaded, so the program did not run. Check your connection and run it again.${detail ? ` (${detail})` : ''}`;
  }
}

export const RunOutput: React.FC<{ run: RunState }> = ({ run }) => {
  const bad = run.status === 'failed' || run.status === 'timed-out' || run.status === 'load-failed';
  const settled = run.status === 'finished' || run.status === 'failed';
  return (
    <div className="cr-output">
      <div className="cr-output-head">
        <span>Output</span>
        <span role="status" className={bad ? 'cr-status cr-status--bad' : 'cr-status'}>
          {statusText(run)}
        </span>
      </div>
      {run.output.length > 0 && (
        <pre tabIndex={0} aria-label="Program output">
          {run.output.map((chunk, i) => (
            <span key={i} className={chunk.stream === 'stderr' ? 'cr-stderr' : undefined}>
              {chunk.text}
            </span>
          ))}
        </pre>
      )}
      {settled && run.output.length === 0 && <p className="cr-note">The program printed nothing.</p>}
      {run.truncated && <p className="cr-note">The output was too long, so the rest is not shown.</p>}
    </div>
  );
};
