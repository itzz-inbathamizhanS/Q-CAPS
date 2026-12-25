import { useCallback, useEffect, useRef, useState } from 'react';
import type { RunRequest, WorkerMessage } from './protocol';

export const RUN_LIMIT_SECONDS = 60;

export type RunStatus =
  | 'idle'
  | 'loading-python'
  | 'loading-packages'
  | 'running'
  | 'finished'
  | 'failed'
  | 'stopped'
  | 'replaced'
  | 'timed-out'
  | 'load-failed';

export interface OutputChunk {
  stream: 'stdout' | 'stderr';
  text: string;
}

export interface RunState {
  status: RunStatus;
  output: OutputChunk[];
  truncated: boolean;
  ms: number | null;
  detail: string | null;
}

const IDLE: RunState = { status: 'idle', output: [], truncated: false, ms: null, detail: null };

export const isBusy = (status: RunStatus) =>
  status === 'loading-python' || status === 'loading-packages' || status === 'running';

// One worker for the whole app: Python takes seconds and tens of megabytes to start, so runners share it and only
// one program runs at a time.
let worker: Worker | null = null;
let current: { owner: symbol; end: (status: RunStatus) => void } | null = null;

function killWorker() {
  worker?.terminate();
  worker = null;
}

export function usePythonRunner() {
  const owner = useRef(Symbol('runner')).current;
  const [state, setState] = useState<RunState>(IDLE);

  const stop = useCallback(() => {
    if (current?.owner === owner) current.end('stopped');
  }, [owner]);

  const run = useCallback(
    (request: RunRequest) => {
      current?.end('replaced');
      worker ??= new Worker(new URL('./python.worker.ts', import.meta.url), { type: 'module' });
      const active = worker;
      let limit: ReturnType<typeof setTimeout> | undefined;

      const settle = () => {
        clearTimeout(limit);
        active.onmessage = null;
        active.onerror = null;
        current = null;
      };
      // Python cannot be interrupted from outside, so ending a program early means discarding the worker.
      const end = (status: RunStatus, detail: string | null = null) => {
        settle();
        killWorker();
        setState((s) => ({ ...s, status, detail }));
      };
      current = { owner, end };
      setState({ ...IDLE, status: 'loading-python' });

      active.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
        switch (data.type) {
          case 'loading':
            setState((s) => ({ ...s, status: data.what === 'python' ? 'loading-python' : 'loading-packages' }));
            break;
          case 'started':
            limit = setTimeout(() => end('timed-out'), RUN_LIMIT_SECONDS * 1000);
            setState((s) => ({ ...s, status: 'running' }));
            break;
          case 'output':
            setState((s) => ({ ...s, output: [...s.output, { stream: data.stream, text: data.text }] }));
            break;
          case 'truncated':
            setState((s) => ({ ...s, truncated: true }));
            break;
          case 'done':
            settle();
            setState((s) => ({ ...s, status: data.ok ? 'finished' : 'failed', ms: data.ms }));
            break;
          case 'load-failed':
            end('load-failed', data.detail);
            break;
        }
      };
      active.onerror = (event) => end('load-failed', event.message || null);
      active.postMessage(request);
    },
    [owner],
  );

  useEffect(() => stop, [stop]); // leaving the page ends the program

  return { ...state, run, stop };
}
