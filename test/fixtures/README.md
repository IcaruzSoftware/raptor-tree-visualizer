# Fixtures

## Pickle fixtures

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

## LlamaIndex persist directories

| Directory | What it is |
|---|---|
| `llamaindex-persist/` | 32 nodes written by the real `RaptorRetriever.persist()`: 25 leaves, 6 summaries with `metadata.level == 0`, one root with `metadata.level == 1` and no `parent_id`. The adapter's whole job is on display here — a summary's `level` is the level it summarised *from*, so these become our levels 0, 1 and 2. |
| `llamaindex-plain/` | The same five files from a plain `VectorStoreIndex`, with no `level` and no `parent_id` anywhere. Must be refused by name: it is the mistake a user will actually make, since the two directories are indistinguishable from the outside. |

Both are built by `make_llamaindex.py`, which drives the pack's own `insert()` — its
clustering, its summarisation call, its storage context — with a deterministic embedding
model and a deterministic LLM so it needs no network and no API key:

```bash
python3 -m venv .li
.li/bin/pip install 'llama-index-core==0.12.52' llama-index-packs-raptor
.li/bin/python test/fixtures/make_llamaindex.py test/fixtures
```

The pinned core is not optional: `llama-index-packs-raptor` 0.4.2 imports
`llama_index.core.llama_pack`, which llama-index-core 0.13 removed, so the pack does not
import at all against a current core.

Node ids are fresh UUIDs on every run, so rebuilding replaces the fixture wholesale. The
tests therefore assert structure — level distribution, inverted edges, which nodes are
roots — and never an id. The vector store files are kept as written: the embeddings are 32
dimensions of a stand-in model, so they cost a few KB rather than dominating. Nothing here
is read by the adapter except `docstore.json`.
