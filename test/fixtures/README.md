# Pickle fixtures

Built by `make.py`, which registers stand-in classes under the module name the real
implementation uses, so the pickles carry exactly the opcodes a genuine
`RetrievalAugmentation.save()` produces:

```bash
python3 test/fixtures/make.py test/fixtures
```

| File | What it is |
|---|---|
| `tree-proto2.pkl`, `tree-proto4.pkl`, `tree-proto5.pkl` | The same 7-node tree at three protocol versions. All three must parse to an identical result. |
| `tree-numpy-embeddings.pkl` | Embeddings pickled through `numpy.core.multiarray._reconstruct`, to prove they parse and are discarded without numpy installed. |
| `not-a-tree.pkl` | A plain dict. Must be rejected with a message saying what was found instead. |
| `malicious.pkl` | **Do not load this with Python.** It reduces to `os.system("echo PWNED > /tmp/raptor-pwned")`. Our reader turns it into inert data and the adapter rejects it; the test asserts the file was never created. The payload is a harmless `echo` on purpose — it proves the mechanism without doing damage. |

`malicious.pkl` is what makes the security claim testable rather than asserted. The reader
is an opcode interpreter that never calls anything, so a pickle asking for `os.system`
becomes a placeholder recording that it asked — and goes no further.
