export interface CodeExample {
  title: string;
  code: string;
}

export const EXAMPLES: CodeExample[] = [
  {
    title: 'Hash avalanche',
    code: `import hashlib

def bits(data):
    return bin(int.from_bytes(hashlib.sha256(data).digest(), "big"))[2:].zfill(256)

a, b = bits(b"quantum"), bits(b"quantun")   # one letter changed
changed = sum(x != y for x, y in zip(a, b))
print(f"{changed} of 256 output bits changed ({changed / 256:.0%})")
`,
  },
  {
    title: 'ML-KEM-768 key exchange',
    code: `# kyber_py is a teaching implementation. Do not use it to protect real data.
from kyber_py.ml_kem import ML_KEM_768

public_key, secret_key = ML_KEM_768.keygen()
sender_key, ciphertext = ML_KEM_768.encaps(public_key)
receiver_key = ML_KEM_768.decaps(secret_key, ciphertext)

print("public key:", len(public_key), "bytes")
print("ciphertext:", len(ciphertext), "bytes")
print("both sides share the same key:", sender_key == receiver_key)
`,
  },
  {
    title: 'AES-256-GCM tamper check',
    code: `import os
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

key, nonce = AESGCM.generate_key(bit_length=256), os.urandom(12)
box = AESGCM(key).encrypt(nonce, b"transfer 100", None)
print("decrypted:", AESGCM(key).decrypt(nonce, box, None))

tampered = bytes([box[0] ^ 1]) + box[1:]
try:
    AESGCM(key).decrypt(nonce, tampered, None)
except InvalidTag:
    print("tampered ciphertext rejected")
`,
  },
  {
    title: 'Bell state with NumPy',
    code: `import numpy as np

H = np.array([[1, 1], [1, -1]]) / np.sqrt(2)
CNOT = np.array([[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 0, 1], [0, 0, 1, 0]])

state = CNOT @ np.kron(H, np.eye(2)) @ np.array([1, 0, 0, 0])
for index, amplitude in enumerate(state):
    print(f"|{index:02b}>  probability {abs(amplitude) ** 2:.2f}")
`,
  },
  {
    title: 'Reading input',
    code: `name = input("Your name: ")
key_bits = int(input("RSA key size: "))
print()
print(f"{name}, RSA-{key_bits} is broken by Shor's algorithm on a large enough quantum computer.")
`,
  },
];
