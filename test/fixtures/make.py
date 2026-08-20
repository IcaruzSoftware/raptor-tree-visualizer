"""Build pickle fixtures that match the real raptor.tree_structures layout.

Classes are registered under the module name the original uses, so the pickles carry
exactly the GLOBAL/STACK_GLOBAL opcodes a real RAPTOR save produces.
"""
import pickle, sys, types, pathlib

out = pathlib.Path(sys.argv[1])

# Fake the module so pickle records "raptor.tree_structures" as the class path.
mod = types.ModuleType("raptor.tree_structures")
pkg = types.ModuleType("raptor")
pkg.tree_structures = mod
sys.modules["raptor"] = pkg
sys.modules["raptor.tree_structures"] = mod

class Node:
    def __init__(self, text, index, children, embeddings):
        self.text = text
        self.index = index
        self.children = children
        self.embeddings = embeddings

class Tree:
    def __init__(self, all_nodes, root_nodes, leaf_nodes, num_layers, layer_to_nodes):
        self.all_nodes = all_nodes
        self.root_nodes = root_nodes
        self.leaf_nodes = leaf_nodes
        self.num_layers = num_layers
        self.layer_to_nodes = layer_to_nodes

Node.__module__ = "raptor.tree_structures"
Tree.__module__ = "raptor.tree_structures"
mod.Node = Node
mod.Tree = Tree

def build():
    """A two-layer tree: 4 leaves -> 2 summaries -> 1 root. Mirrors the real shape."""
    texts = {
        0: "Leaf zero: the quick brown fox jumps over the lazy dog.",
        1: "Leaf one: sphinx of black quartz, judge my vow.",
        2: "Leaf two: how vexingly quick daft zebras jump.",
        3: "Leaf three: pack my box with five dozen liquor jugs.",
        4: "Summary of leaves 0 and 1, covering foxes and sphinxes.",
        5: "Summary of leaves 2 and 3, covering zebras and jugs.",
        6: "Root summary spanning every leaf in the collection.",
    }
    children = {0: set(), 1: set(), 2: set(), 3: set(), 4: {0, 1}, 5: {2, 3}, 6: {4, 5}}
    # embeddings as the real thing stores them: a dict of model name -> vector
    nodes = {
        i: Node(texts[i], i, children[i], {"EMB": [round(0.1 * i + 0.01 * j, 4) for j in range(4)]})
        for i in texts
    }
    layer_to_nodes = {
        0: [nodes[0], nodes[1], nodes[2], nodes[3]],
        1: [nodes[4], nodes[5]],
        2: [nodes[6]],
    }
    return Tree(nodes, layer_to_nodes[2], layer_to_nodes[0], 3, layer_to_nodes)

for proto in (2, 4, 5):
    (out / f"tree-proto{proto}.pkl").write_bytes(pickle.dumps(build(), protocol=proto))

# A tree whose embeddings look like numpy arrays, to prove they can be skipped without numpy.
class FakeNdarray:
    def __init__(self, values): self.values = values
    def __reduce__(self):
        return (_reconstruct, (list(self.values),))
def _reconstruct(values): return FakeNdarray(values)
npmod = types.ModuleType("numpy.core.multiarray")
nppkg = types.ModuleType("numpy"); npcore = types.ModuleType("numpy.core")
nppkg.core = npcore; npcore.multiarray = npmod
sys.modules.update({"numpy": nppkg, "numpy.core": npcore, "numpy.core.multiarray": npmod})
_reconstruct.__module__ = "numpy.core.multiarray"
_reconstruct.__qualname__ = "_reconstruct"
npmod._reconstruct = _reconstruct

t = build()
for n in t.all_nodes.values():
    n.embeddings = FakeNdarray([0.5, 0.25, 0.125, 0.0625])
(out / "tree-numpy-embeddings.pkl").write_bytes(pickle.dumps(t, protocol=4))

# THE SECURITY FIXTURE: a pickle that would run a command if unpickled by Python.
class Evil:
    def __reduce__(self):
        import os
        return (os.system, ("echo PWNED > /tmp/raptor-pwned",))
(out / "malicious.pkl").write_bytes(pickle.dumps(Evil(), protocol=4))

# A pickle of something that is simply not a Tree.
(out / "not-a-tree.pkl").write_bytes(pickle.dumps({"hello": "world"}, protocol=4))

print("written:")
for f in sorted(out.glob("*.pkl")):
    print(f"  {f.name}: {f.stat().st_size} bytes")
