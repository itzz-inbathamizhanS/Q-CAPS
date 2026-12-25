// Which lesson programs cannot run in browser Python. Checked against every Python example in content/packs with
// Pyodide 314.0.8: each program matched here fails, and no program that runs is matched.

export const isPython = (language: string) => /^(python3?|py)$/.test(language);

const LIMITS: Array<[RegExp, string]> = [
  [/^\s*(?:from|import)\s+(?:qiskit|jwt)/m, 'It uses a package that is not available in browser Python.'],
  [/^\s*(?:from|import)\s+[^\n#]*\b(?:socket|ssl|urllib|requests|http)\b/m, 'It opens network connections, which browser Python cannot do.'],
  [/\b(?:mlkem|mldsa)\b/, "It uses OpenSSL's ML-KEM or ML-DSA, which browser Python does not include."],
  [/hashlib\.(?:scrypt|pbkdf2_hmac)/, "It uses an OpenSSL password hash, which browser Python does not include."],
];

/** Why this program needs Python on the learner's own computer, or null when it can run here. */
export function localOnlyReason(code: string): string | null {
  return LIMITS.find(([pattern]) => pattern.test(code))?.[1] ?? null;
}

export const readsInput = (code: string) => /\binput\s*\(/.test(code);
