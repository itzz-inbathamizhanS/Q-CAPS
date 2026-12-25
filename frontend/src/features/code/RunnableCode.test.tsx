import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BlockRenderer } from '@/features/lesson/blocks/BlockRenderer';
import type { RunRequest, WorkerMessage } from './protocol';
import { localOnlyReason } from './browserSupport';
import { RunnableCode } from './RunnableCode';
import { RUN_LIMIT_SECONDS } from './usePythonRunner';

// jsdom has no Worker. This one records what the page sends and lets the test answer as Python would;
// e2e/code-runner.spec.ts covers the real one.
class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((e: { data: WorkerMessage }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  requests: RunRequest[] = [];
  terminated = false;
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(request: RunRequest) {
    this.requests.push(request);
  }
  terminate() {
    this.terminated = true;
  }
  say(...messages: WorkerMessage[]) {
    act(() => messages.forEach((data) => this.onmessage?.({ data })));
  }
}
const python = () => FakeWorker.all.filter((w) => !w.terminated).at(-1)!;
const runButton = () => screen.getByRole('button', { name: 'Run' });

beforeEach(() => vi.stubGlobal('Worker', FakeWorker));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('RunnableCode', () => {
  it('runs the example and shows its output', async () => {
    render(<RunnableCode language="python" code="print(6 * 7)" />);
    await userEvent.click(runButton());
    expect(python().requests.at(-1)).toEqual({ code: 'print(6 * 7)', stdin: '' });
    python().say({ type: 'started' }, { type: 'output', stream: 'stdout', text: '42\n' }, { type: 'done', ok: true, ms: 120 });
    expect(screen.getByLabelText('Program output')).toHaveTextContent('42');
    expect(screen.getByRole('status')).toHaveTextContent('Finished in 0.12 s');
  });

  it('runs the edited code and can go back to the original', async () => {
    render(<RunnableCode language="python" code="print(1)" />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const editor = screen.getByLabelText('Python code');
    await userEvent.clear(editor);
    await userEvent.type(editor, 'if 1:{Enter}print(2)');
    await userEvent.click(runButton());
    expect(python().requests.at(-1)!.code).toBe('if 1:\n    print(2)');
    python().say({ type: 'done', ok: true, ms: 1 });
    await userEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(editor).toHaveValue('print(1)');
  });

  it('passes the entered lines to input()', async () => {
    render(<RunnableCode language="python" code="print(input())" />);
    await userEvent.type(screen.getByLabelText(/input for the program/i), 'alice{Enter}bob');
    await userEvent.click(runButton());
    expect(python().requests.at(-1)!.stdin).toBe('alice\nbob');
    python().say({ type: 'done', ok: true, ms: 1 });
  });

  it('stops a running program by discarding its worker', async () => {
    render(<RunnableCode language="python" code="while True: pass" />);
    await userEvent.click(runButton());
    const running = python();
    running.say({ type: 'started' });
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(running.terminated).toBe(true);
    expect(screen.getByRole('status')).toHaveTextContent('Stopped');
    expect(runButton()).toBeEnabled();
  });

  it('ends a program at the time limit', async () => {
    render(<RunnableCode language="python" code="while True: pass" />);
    await userEvent.click(runButton());
    const running = python();
    vi.useFakeTimers();
    running.say({ type: 'started' });
    act(() => void vi.advanceTimersByTime(RUN_LIMIT_SECONDS * 1000));
    expect(running.terminated).toBe(true);
    expect(screen.getByRole('status')).toHaveTextContent(`Stopped after ${RUN_LIMIT_SECONDS} s`);
  });

  it('says the program did not run when Python cannot be downloaded', async () => {
    render(<RunnableCode language="python" code="print(1)" />);
    await userEvent.click(runButton());
    python().say({ type: 'load-failed', detail: 'Failed to fetch' });
    expect(screen.getByRole('status')).toHaveTextContent(/did not run.*Failed to fetch/);
    expect(screen.queryByLabelText('Program output')).not.toBeInTheDocument();
  });

  it('ends a program when another one starts or its page is left', async () => {
    render(<RunnableCode language="python" code="a = 1" />);
    const second = render(<RunnableCode language="python" code="b = 2" />);
    const [first, other] = screen.getAllByRole('button', { name: 'Run' });
    await userEvent.click(first);
    const firstWorker = python();
    await userEvent.click(other);
    expect(firstWorker.terminated).toBe(true);
    expect(screen.getByText(/another program was started/i)).toBeInTheDocument();
    const secondWorker = python();
    second.unmount();
    expect(secondWorker.terminated).toBe(true);
  });

  it('does not offer to run a program browser Python cannot run', () => {
    render(<RunnableCode language="python" code="from qiskit import QuantumCircuit" />);
    expect(runButton()).toBeDisabled();
    expect(screen.getByText(/on your own computer/i)).toBeInTheDocument();
  });
});

describe('lesson code blocks', () => {
  it('offers Run for Python and not for shell commands or expected output', () => {
    const { rerender } = render(<BlockRenderer sectionId={1} block={{ type: 'code', id: 'a', language: 'python', code: 'print(1)' }} />);
    expect(runButton()).toBeInTheDocument();
    for (const language of ['bash', 'text']) {
      rerender(<BlockRenderer sectionId={1} block={{ type: 'code', id: 'a', language, code: 'ls' }} />);
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    }
  });
});

describe('localOnlyReason', () => {
  it.each([
    'import qiskit',
    'import datetime, os, socket, ssl',
    'import urllib.request',
    'from cryptography.hazmat.primitives.asymmetric import mlkem',
    'hashlib.scrypt(b"x", salt=b"y", n=2, r=1, p=1)',
  ])('blocks %s', (code) => expect(localOnlyReason(code)).not.toBeNull());

  it.each(['import hashlib, hmac', 'import numpy as np  # not qiskit', 'from kyber_py.ml_kem import ML_KEM_768', 'print("import socket")'])(
    'allows %s',
    (code) => expect(localOnlyReason(code)).toBeNull(),
  );
});
