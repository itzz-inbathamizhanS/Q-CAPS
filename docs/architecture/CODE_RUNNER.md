# Code runner

Python examples in lessons have a **Run** button, and `/code-lab` is a free-form Python editor. Both use
`frontend/src/features/code/`.

## Where code runs

In the learner's browser, never on a Q-CAPS server. A dedicated Web Worker (`python.worker.ts`) loads
[Pyodide](https://pyodide.org), CPython compiled to WebAssembly, at a pinned version from the jsDelivr CDN on the
first run. Running arbitrary code on the API or scanner host would need an isolated execution service; the browser
sandbox gives that isolation without one.

| Concern | Handling |
|---|---|
| Endless loops, heavy programs | 60 s limit and a Stop button; both discard the worker |
| Endless output | Cut at 200,000 characters, sent to the page in batches |
| Session token | Kept in `localStorage`, which a worker cannot read; the worker also has no DOM |
| Requests to the API | Code can send requests as any web page can, but without the token |
| Python cannot be downloaded | Reported as "did not run"; no output is shown |

Runs are not graded, saved or sent to the backend, and they never change XP, progress or readiness.

`input()` reads from a box filled in before the run, because a worker cannot pause for typing without cross-origin
isolation headers.

## Packages

NumPy, SciPy, `cryptography` and others in the Pyodide distribution load when a program imports them. `kyber_py` and
`dilithium_py` (MIT, pure Python) are served from `frontend/public/python-wheels/`.

## What cannot run

All 391 Python examples in `content/packs` were run in Pyodide 314.0.8 under Node.js with a 40 s limit per program:

| Result | Examples |
|---|---|
| Ran | 282 (280 print exactly the lesson's expected output; the other two differ in a package version number and the last digit of a rounding error) |
| Needs a package with no browser build (Qiskit, PyJWT) | 53 |
| Uses ML-KEM or ML-DSA from `cryptography` (its browser build lacks them) | 25 |
| Opens network connections | 21 |
| Uses `hashlib.scrypt` or `pbkdf2_hmac` | 3 |
| Did not finish in 40 s | 7 |

`browserSupport.ts` recognises these groups, except the slow ones, and the lesson then says to run the program locally
instead of offering a Run button that fails. When the Pyodide version changes, check the examples again and update the
patterns and this table.

## Tests

`src/features/code/RunnableCode.test.tsx` covers the page side with a fake worker. `e2e/code-runner.spec.ts` runs real
Python; where the CDN is blocked, set `PYODIDE_DIR` to an unpacked Pyodide release.
