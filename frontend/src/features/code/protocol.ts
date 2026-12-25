// Messages between the page and the Python worker.

export interface RunRequest {
  code: string;
  /** Lines handed to input(), in order. */
  stdin: string;
}

export type WorkerMessage =
  | { type: 'loading'; what: 'python' | 'packages' }
  | { type: 'started' }
  | { type: 'output'; stream: 'stdout' | 'stderr'; text: string }
  | { type: 'truncated' }
  | { type: 'done'; ok: boolean; ms: number }
  /** Python itself (or a package) could not be downloaded; the program did not run. */
  | { type: 'load-failed'; detail: string };
