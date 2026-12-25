/// <reference lib="webworker" />
// Runs learner Python in the browser with Pyodide (CPython compiled to WebAssembly).
//
// Nothing is executed on a Q-CAPS server. The worker has no access to the page, the DOM or localStorage (where the
// session token lives), and the page can always end it with terminate(). See docs/architecture/CODE_RUNNER.md.
import type { RunRequest, WorkerMessage } from './protocol';

// Pinned: change the version only together with a re-check of the lesson examples.
const PYODIDE_URL = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/';
const MAX_OUTPUT_CHARS = 200_000;
const FLUSH_EVERY_MS = 60;

// Pure-Python packages the lessons use that the Pyodide distribution does not carry (public/python-wheels).
const LOCAL_WHEELS: Array<[RegExp, string]> = [
  [/\bkyber_py\b/, '/python-wheels/kyber_py-1.2.0-py3-none-any.whl'],
  [/\bdilithium_py\b/, '/python-wheels/dilithium_py-1.4.0-py3-none-any.whl'],
];

interface PyProxyLike {
  destroy(): void;
}
interface Pyodide {
  runPythonAsync(code: string, options?: { globals?: PyProxyLike; filename?: string }): Promise<unknown>;
  runPython(code: string): unknown;
  toPy(value: unknown): PyProxyLike;
  loadPackage(names: string, options?: object): Promise<unknown>;
  loadPackagesFromImports(code: string, options?: object): Promise<unknown>;
  setStdout(options: { write: (bytes: Uint8Array) => number }): void;
  setStderr(options: { write: (bytes: Uint8Array) => number }): void;
  setStdin(options: { stdin: () => string | null }): void;
}

const post = (message: WorkerMessage) => self.postMessage(message);

let pyodide: Promise<Pyodide> | null = null;

function loadPython(): Promise<Pyodide> {
  pyodide ??= (async () => {
    post({ type: 'loading', what: 'python' });
    const { loadPyodide } = await import(/* @vite-ignore */ `${PYODIDE_URL}pyodide.mjs`);
    return loadPyodide({ indexURL: PYODIDE_URL }) as Promise<Pyodide>;
  })();
  return pyodide;
}

/** Batches output: a tight print loop would otherwise send one message per line and freeze the page. */
function outputSink() {
  let pending: { stream: 'stdout' | 'stderr'; text: string } | null = null;
  let sent = 0;
  let truncated = false;
  let lastFlush = 0;
  const decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() };

  const flush = () => {
    if (pending?.text) post({ type: 'output', ...pending });
    pending = null;
    lastFlush = performance.now();
  };
  const write = (stream: 'stdout' | 'stderr') => (bytes: Uint8Array) => {
    if (truncated) return bytes.length;
    const text = decoders[stream].decode(bytes, { stream: true }).slice(0, MAX_OUTPUT_CHARS - sent);
    sent += text.length;
    if (pending && pending.stream !== stream) flush();
    pending = { stream, text: (pending?.text ?? '') + text };
    if (sent >= MAX_OUTPUT_CHARS) {
      truncated = true;
      flush();
      post({ type: 'truncated' });
    } else if (performance.now() - lastFlush > FLUSH_EVERY_MS) {
      flush();
    }
    return bytes.length;
  };
  return { flush, stdout: write('stdout'), stderr: write('stderr') };
}

/** Drop the Pyodide-internal frames so the learner sees only their own program in a traceback. */
function cleanTraceback(message: string): string {
  const firstOwnFrame = message.indexOf('  File "main.py"');
  if (!message.startsWith('Traceback') || firstOwnFrame === -1) return message;
  return `Traceback (most recent call last):\n${message.slice(firstOwnFrame)}`;
}

async function run({ code, stdin }: RunRequest) {
  let py: Pyodide;
  try {
    py = await loadPython();
    const quiet = { messageCallback: () => undefined, errorCallback: () => undefined };
    post({ type: 'loading', what: 'packages' });
    for (const [pattern, url] of LOCAL_WHEELS) {
      if (pattern.test(code)) await py.loadPackage(new URL(url, self.location.origin).href, { ...quiet, checkIntegrity: false });
    }
    await py.loadPackagesFromImports(code, quiet);
  } catch (error) {
    pyodide = null;
    post({ type: 'load-failed', detail: error instanceof Error ? error.message : String(error) });
    return;
  }

  const sink = outputSink();
  const lines = stdin === '' ? [] : stdin.replace(/\n$/, '').split('\n');
  py.setStdout({ write: sink.stdout });
  py.setStderr({ write: sink.stderr });
  py.setStdin({ stdin: () => lines.shift() ?? null }); // null is end of input: input() raises EOFError

  const globals = py.toPy({ __name__: '__main__' }); // fresh variables for every run
  post({ type: 'started' });
  const start = performance.now();
  let ok = true;
  let errorText = '';
  try {
    await py.runPythonAsync(code, { globals, filename: 'main.py' });
  } catch (error) {
    const { type, message } = error as { type?: string; message: string };
    if (type === 'SystemExit') {
      ok = /SystemExit(: (0|None))?\s*$/.test(message);
      if (!ok) errorText = message.trim().split('\n').pop() ?? '';
    } else {
      ok = false;
      errorText = cleanTraceback(message);
    }
  }
  const ms = performance.now() - start;
  py.runPython('import sys; sys.stdout.flush(); sys.stderr.flush()');
  sink.flush();
  if (errorText) post({ type: 'output', stream: 'stderr', text: errorText });
  globals.destroy();
  post({ type: 'done', ok, ms });
}

self.onmessage = (event: MessageEvent<RunRequest>) => void run(event.data);
