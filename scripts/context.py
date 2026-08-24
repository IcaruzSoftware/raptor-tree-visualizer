"""Builds the project handoff as a RAPTOR tree and as Markdown from one source.

The tree is the project's own format, which makes the documentation a working example of
it. The Markdown is for readers who want to grep rather than pan and zoom.
"""
import json, sys, pathlib

# (branch title, branch summary, [(cluster title, cluster summary, [(leaf title, leaf text)])])
TREE = [
("Purpose and the gap it fills",
 "The project exists because there is no RAPTOR file format and, until now, nothing to look at a tree with. Both halves matter: the intermediate format is what makes a format-agnostic viewer possible at all.",
 [
  ("Why a viewer is needed at all",
   "A RAPTOR tree cannot be judged by testing retrieval, only by looking at it. The flaws that matter are inside the summaries, and they are invisible from the outside.",
   [
    ("The trigger", "Clicking through a 3,908-node tree over the DATEV knowledge platform surfaced 92 summaries in which the model reviewed its own output instead of summarising, one of them at the top level where it stands in for an entire subtree. No retrieval benchmark surfaces that; seeing the tree does."),
    ("Orphans as a second example", "The same tree had 17 leaves with no parent, drawn from only 7 documents — whole documents skipped during clustering, unreachable through the hierarchy. That class of structural defect is what the validator now reports by name."),
   ]),
  ("There is no RAPTOR file format",
   "Each implementation persists something different, and two of three do not persist the tree at all. That is why an intermediate format had to come first.",
   [
    ("The official implementation", "RetrievalAugmentation.save() is a bare pickle.dump(self.tree, file): the Tree object, no wrapper and no explicit protocol, so whatever pickle.DEFAULT_PROTOCOL is — 5 on any current Python. A Tree carries all_nodes, root_nodes, leaf_nodes, num_layers and layer_to_nodes; TreeBuilder assigns Dict[int, Node] to root_nodes and leaf_nodes, though a list occurs too, so a reader must take either. A Node carries index, text, children as Set[int], and embeddings as a dict keyed by model name. No extension is enforced anywhere: the README and the demo notebook save to 'demo/cinderella'."),
    ("LlamaIndex and LangChain", "LlamaIndex's RaptorPack keeps no tree. RaptorRetriever.persist() hands off to StorageContext.persist, which writes docstore.json, index_store.json, graph_store.json and default__vector_store.json; the default store is the in-memory SimpleVectorStore. The nodes are under docstore/data in docstore.json, each under its own __data__ key, and the hierarchy survives only as metadata: {'level': level} on each summary and parent_id on each child, pointing at the summary's id_ — there is no child list. Checked against the llama-index-packs-raptor 0.4.2 source and against a directory that pack actually wrote, not the documentation, which describes none of it. The LangChain cookbook is Chroma.from_texts without a persist_directory: nothing reaches disk at all."),
    ("The state of the art in August 2026", "viplismism/raptor ships a React dashboard wired to its own implementation; it is a rewrite of the official code with the same field names, and its dashboard writes .raptor_cache/tree.pkl, so the official adapter reads it unchanged. raggy (arXiv 2504.13587) supports RAPTOR as a backend but shows retrieval results, never the tree. No VS Code extension for RAPTOR existed."),
   ]),
 ]),

("How the code is laid out",
 "One npm package, TypeScript only, no runtime dependencies. Core is pure and knows nothing about the DOM; the view knows nothing about VS Code; adapters know nothing about either.",
 [
  ("src/core — the format and everything derived from it",
   "Pure functions over the format, usable from the CLI, the page and the extension alike. No DOM, no filesystem.",
   [
    ("types.ts and validate.ts", "types.ts is the format itself. validate.ts checks a parsed file and returns issues with two severities; it is the only place that decides what makes a file unusable. Cycle detection is iterative on purpose — recursion would blow the stack on exactly the input it looks for."),
    ("graph.ts", "TreeIndex computes the child/parent relations, reachability, orphans and leaf counts once. It exists because that logic previously lived three times over in validate, stats and layout, where the rule for a real edge could drift three ways. nodeLabel also lives here: 'meta.title is the display name' is a convention of the format, not of the renderer."),
    ("stats.ts, search.ts, redact.ts", "stats.ts counts nodes, leaves, depth, level distribution, orphans and unreachable nodes. search.ts finds every occurrence with a cached lower-cased haystack. redact.ts replaces content while preserving structure."),
   ]),
  ("src/view — the renderer, with no VS Code in it",
   "Deliberately independent of the host, which is why the same bundle runs as a local page and inside a webview.",
   [
    ("layout.ts", "Radial layout: level is radius, each subtree gets an arc proportional to its leaf count. Returns Placed nodes, edges, the parent map, the ring gap and the real leaf gap. Computed once per tree and cached, never per frame."),
    ("camera.ts and canvas.ts", "Camera is scale-and-translate with scalar projection methods; returning tuples cost 37,000 short-lived arrays per frame. canvas.ts draws edges and nodes batched into one path per style, places labels against a collision list, and reports the drawn label boxes so they can be clicked."),
    ("app.ts", "The only file that touches the DOM: events, the detail panel, the search results column, resizable panels, and the two ways a file arrives — fetch or drag on a page, postMessage inside a webview."),
   ]),
  ("src/adapters and src/extension",
   "Adapters turn foreign formats into the intermediate one. The extension is a thin host around the same renderer.",
   [
    ("jsonl.ts", "Reads one JSON node per line with configurable field names, so the same adapter serves any pipeline that dumps nodes per line. Unmapped fields become meta; empty values are dropped because on tens of thousands of nodes they are measurable bytes."),
    ("llamaindex.ts", "Reads docstore.json out of a RaptorRetriever.persist() directory. The reader is a callback so the caller brings its own filesystem — the CLI reads paths, the extension reads Uris — and neither path flavour belongs in the adapter. Two corrections the pack's own field names invite: its level on a summary is the level it summarised from, so ours is theirs plus one and a leaf with no level key is level 0; and every edge has to be inverted out of parent_id because no child list exists. A directory carrying neither key is refused by name, since a plain LlamaIndex index writes the same five files."),
    ("pickle.ts and official.ts", "pickle.ts is an opcode interpreter for protocols 2 to 5 that cannot execute anything. official.ts rebuilds a Tree from what it returned, deriving each node's level by inverting layer_to_nodes, since a pickled Node does not know its own layer."),
    ("extension/index.ts", "Registers two custom editors and three commands. Both editors are CustomReadonlyEditorProvider over one TreeDocument: for *.raptor-tree.json openCustomDocument only keeps the Uri and the bytes are read per send, so the extension host never holds a second copy; for *.pkl/*.pickle it reads the bytes and converts them with readOfficialTree, and the document carries either the tree as JSON or the refusal message. Neither is text-backed, because VS Code will not load a TextDocument over 50 MB. The JSON editor keeps live reload with a FileSystemWatcher on the file, disposed with the panel, since there is no TextDocument left to listen to. The LlamaIndex command has no document to be backed by — a persist directory is a folder — so it creates its own panel with window.createWebviewPanel. All three mount the same webview through mount(), which gets a strict CSP and receives the file as JSON text by message after the page announces itself with {type:'ready'} — posting earlier is dropped."),
   ]),
 ]),

("Decisions that carry the design",
 "Most of these were made against a real tree rather than in the abstract, and several were reversed once measured. They are the part worth reading before changing anything.",
 [
  ("Validation reports rather than refuses",
   "Two severities: an error means the tree cannot be drawn, everything else is a warning that blocks nothing.",
   [
    ("Why warnings and not errors", "The tool exists to make flaws visible, so refusing to render at the first inconsistency defeats it. The real tree with 17 orphans would not open under a stricter rule, and the reader would never learn which 17. Only a cycle is a true error, because the radial layout would loop forever."),
    ("What is deliberately not validated", "Level jumps, shared children, orphans, empty text and dangling edges are all warnings. A dangling edge is skipped when drawing and reported; it never silently disappears."),
   ]),
  ("The format carries no embeddings",
   "They are most of the bytes and none of the picture.",
   [
    ("The size argument", "In the test corpus the embeddings are 74 MB of a 123 MB source. Dropping them also means the adapters need no numerical libraries, which is why the whole project has no runtime dependencies."),
    ("roots is a list", "RAPTOR clusters the top level and regularly leaves several nodes there: the three real trees have 2, 2 and 8 roots. Strictly it is a forest, and code that assumes a single root will break on real data."),
   ]),
  ("Pickle is read, never executed",
   "A viewer's job is opening files you did not make, which makes pickle.load unusable as a foundation.",
   [
    ("Why not a restricted Unpickler", "find_class with an allow-list is a filter inside machinery built to execute code: one gap is remote code execution. The opcode interpreter has nothing to gap, because it never looks anything up or invokes anything — GLOBAL, REDUCE, NEWOBJ, INST and BUILD all produce inert placeholders."),
    ("How the claim stays honest", "test/fixtures/malicious.pkl reduces to os.system('echo PWNED > /tmp/raptor-pwned'). The test loads it and asserts the file was never created. Ten hardening cases — lengths claiming 2^62 bytes, truncated input, unknown opcodes, unfilled memo slots — each fail in under half a millisecond with a message naming the opcode and offset."),
    ("What it does not protect against", "The reader cannot execute anything, but that is not a licence to trust a file's contents. A hostile pickle can still describe a tree designed to mislead."),
   ]),
  ("Layout numbers follow from the data",
   "Two constants that look arbitrary are derived, and both were wrong as fixed values first.",
   [
    ("The ring gap", "The outer circumference has to seat every leaf, so the gap follows from the leaf count. With a fixed gap, 11,346 leaves land 0.3 units apart and merge into a solid line that no amount of zooming separates. This was the first version and it was unusable."),
    ("The opening zoom", "If the whole tree fits with its leaves still a few pixels apart it is shown whole; otherwise the view starts about two rings deep on the root. A large tree fitted to its extent is an unreadable ring; a small tree zoomed to two rings is cropped for nothing — the 43-node example showed 32 of its nodes before this was fixed."),
    ("Edge opacity", "Falls as the edge count rises. Thousands of half-transparent lines converging on one ring accumulate into a sheet brighter than the nodes on top of it, so at a fixed alpha the structure disappears exactly when there is most of it to see."),
   ]),
  ("Structural choices about the project itself",
   "Kept deliberately small: one package, one language, no bundler where none is needed.",
   [
    ("One package, TypeScript only", "The original plan had a monorepo with npm workspaces and Python adapters. Workspaces earn their keep when packages are published separately; this publishes one extension. Python would only have been needed for pickle, and reading it in TypeScript turned out to be both safer and one ecosystem fewer."),
    ("The webview is bundled", "esbuild produces one IIFE. Loading an ES module graph over vscode-resource URIs under a strict CSP is fragile. A side effect is that the standalone page needs no server for its own code, and extension and page now share the same media/viewer.js and media/viewer.css instead of duplicating markup and CSS."),
    ("Labels are click targets", "A leaf is a two-pixel dot and its label is two hundred pixels wide. Hit-testing checks the drawn label rectangles before the dots, because clicking a name you can plainly read must do something. Label first, dot second: the reverse picked a neighbouring node about a third of the time when zoomed out."),
   ]),
 ]),

("What has been measured",
 "Numbers taken on the development machine, an AMD Ryzen AI 7 PRO 350 with integrated graphics. Quoted so a later change can be compared rather than guessed about.",
 [
  ("Rendering",
   "Canvas 2D with view culling, no WebGL and no spatial index. 12,000 visibility checks cost less than the structure that would avoid them.",
   [
    ("Frame times", "On 12,485 nodes and 12,477 edges at 1600x900, 60 frames per zoom level: 0.8 ms median zoomed in on the root (p95 1.3 ms), 3.2 ms with the whole tree on screen (p95 5.0 ms). The budget for 60 fps is 16.7 ms. On 27,999 nodes the same measurement gives 0.5 ms median on the root and 12.4 ms median with the whole tree on screen (p95 25.9 ms) — culling still carries the zoomed-in case entirely, and the fully open view is the one that occasionally misses the budget."),
    ("Layout and hit-testing", "Layout is 30 ms once for 12,485 nodes and 106 ms for 27,999. Hit-testing a pointer move over all of them costs 0.18 ms, by converting the cursor to world space once instead of projecting every node."),
   ]),
  ("Opening a large tree",
   "The whole file goes to the webview as one string. That was the suspected next wall after the 50 MB one and it turned out not to be a wall at all.",
   [
    ("The 50 MB wall was the provider type", "A CustomTextEditorProvider is backed by a TextDocument and VS Code will not load one over 50 MB: getDocument returns undefined and the tab dies on an assertion before any extension code runs. Reading the bytes with workspace.fs.readFile from a CustomReadonlyEditorProvider removes the limit outright. The ceiling after that is V8's maximum string length, roughly 512 MB, since the webview still calls JSON.parse on one string."),
    ("What postMessage actually costs", "On the 51.6 MB tree: 62 ms to read and decode the bytes, 187 ms for the extension-host side of the RPC serialisation, 54 ms to deserialise in the renderer, 38 ms for the structured clone into the iframe, 72 ms for the webview's own JSON.parse — under 0.42 s in total, about 190 ms of it blocking the extension host. A 40 MB, 27,999-node tree is validated and laid out 0.36 s after the handshake. asWebviewUri plus fetch in the webview would save a few hundred milliseconds once per open and was not built."),
   ]),
  ("Data fidelity and search",
   "The viewer must not change what it shows, and the search must stay responsive on a large tree.",
   [
    ("Losslessness", "Verified against 18,965 real nodes: 42,661,810 characters in, 42,661,810 out, zero differences in text, child lists, levels or non-empty metadata. Only empty metadata values and edges to non-existent nodes are dropped, the latter reported as a warning."),
    ("Search cost", "One pass over a 12,485-node tree costs about 25 ms with the lower-cased haystacks cached, 53 ms without. The input is debounced by 120 ms because 25 ms per keystroke makes a field feel like it lags behind the typing."),
   ]),
  ("Packaging",
   "The extension ships the bundles, not what built them.",
   [
    ("Package contents", "16 files, 83 KB, of which the extension host bundle is 29 KB — it carries the pickle reader, the official adapter and the LlamaIndex adapter, so both foreign formats are converted in memory. The persist-directory fixtures are test data and .vscodeignore keeps test/** out of the vsix; the npm tarball has always carried test/ and still does. The first attempt was 62 files and 120 KB because .vscodeignore did not exclude dist/core, dist/view, dist/adapters, the CLI, or .claude/launch.json."),
   ]),
 ]),

("Constraints and conventions",
 "Things that are not derivable from the code and will be got wrong by anyone who does not know them.",
 [
  ("Language and style",
   "English everywhere in the repository, German only in conversation with the maintainer.",
   [
    ("Why English", "This is open source. The format keys especially: German keys like 'ebene' or 'kinder' would bind every future adapter to them, and the format is the public contract. An early version had exactly that and it was rewritten."),
    ("YAGNI", "No abstraction without a second caller, no options nobody passes, no second ecosystem without a compelling reason. Comments explain why, never what; a paragraph-long doc block on an obvious function is a defect, not thoroughness."),
   ]),
  ("Confidentiality and identity",
   "The project was built against a confidential corpus that must never reach the repository.",
   [
    ("No DATEV content, including screenshots", "Development used three real trees over the DATEV knowledge platform. Nothing from them is committed: not text, not document ids, not source URLs, and not screenshots showing any of it. Screenshots in docs/ are either the strawberry example or a redacted tree."),
    ("Where the real trees live", "Exported trees sit in ~/raptor-trees, outside both repositories, because the DATEV repository does not ignore *.raptor-tree.json and .gitignore is thin protection against cp -r. scripts/serve.js takes several roots so the page can still reach them."),
    ("Commit identity", "The repository lives under ~/git/privat/ so an includeIf rule in ~/.gitconfig commits as IcaruzSoftware with the GitHub noreply address, keeping the work address out of public history. Any further private repository must go under that path or the rule will not apply."),
    ("Never commit or push unasked", "The maintainer wants to approve every git operation explicitly."),
   ]),
 ]),

("Pitfalls found the hard way",
 "Each of these was a real defect that measurement or a screenshot exposed. They are recorded because the reasoning is not obvious from the fix.",
 [
  ("Wrong by a plausible-looking rule",
   "Four cases where the obvious implementation was subtly wrong on real data.",
   [
    ("Roots are not 'nodes without a parent'", "On the real classic tree that rule returns 19: the 2 actual roots plus 17 orphaned leaves. Declaring those as roots silences the orphan warning and drops 17 lone leaves into the centre of the layout — the most interesting finding, quietly destroyed. Where levels are reliable, roots are the nodes at the highest level."),
    ("Labels were looking for the wrong key", "nodeLabel read meta.title while the source data used 'titel', so every label fell back to the first line of the node's text. The fix was to make title a mappable field in the adapter, normalised into meta.title whatever it is called at the source."),
    ("A LlamaIndex level is not the node's own level", "The pack writes TextNode(metadata={'level': level}) where level is the level of the nodes it summarised, so a summary of leaves says level 0 — the same number its children would have. Taking it at face value puts every summary in the ring with its own children and leaves the leaves, which carry no level key at all, indistinguishable from them. Ours is theirs plus one, and no key means 0. This is also the one place where roots are the nodes without a parent rather than the nodes at the top level, because here a missing parent is the top of the tree by construction."),
    ("Highlighting must not depend on the results cap", "Marking occurrences in the open node originally filtered the capped results list, so a node with fifty hits got only the first few marked. It re-searches its own text instead; both paths share the occurrences() primitive so they cannot disagree."),
   ]),
  ("Wrong because of CSS or platform behaviour",
   "Failures that no unit test would have caught and that only a screenshot or a real screen revealed.",
   [
    ("The drop hint stayed on top of the graph", "#drop had display:grid, which beats the hidden attribute because an id selector outranks it. The hint overlaid the graph after a tree was loaded, and in scripted tests it looked hidden because the attribute was set."),
    ("window.resize misses element resizes", "The canvas stayed zero pixels wide when the layout around it changed without the window changing. A ResizeObserver on the canvas is the right instrument."),
    ("Panels were fixed-width", "330 px and 380 px left only 500 px of canvas on a 1080p screen and could not be adjusted. They are now viewport-relative with clamp() and draggable, with double-click restoring the default."),
    ("requestAnimationFrame does not run in a hidden pane", "Zero frames per second, so anything measured through the frame loop in a headless or hidden browser measures nothing. Draw directly and measure that instead."),
   ]),
  ("Wrong in the extension manifest",
   "Two defects that would have shipped.",
   [
    ("@types/vscode must be pinned to the minimum engine", "npm resolved ^1.85.0 to 1.134.0, which means compiling against API that users of the declared minimum do not have. A test now asserts the types version equals the engine version, and another asserts the registered view types and commands match what the manifest announces."),
    ("Relative README images break in the marketplace", "The marketplace renders README.md but cannot resolve relative image paths, and shipping docs/ would not help. npm run package rewrites them with --baseImagesUrl so they stay relative on GitHub and absolute in the marketplace."),
   ]),
 ]),

("State, and what is worth doing next",
 "Version 1.0.0 covered the standalone viewer. 1.1.0 adds the extension and the LlamaIndex adapter, packaged as a .vsix but not yet on the marketplace.",
 [
  ("Where things stand",
   "The viewer, format, validator, adapters and CLI are complete and verified. The extension works in the Extension Development Host.",
   [
    ("Released", "v1.0.0 on GitHub: the format and validator, the official and jsonl adapters, the radial renderer, search with a results column, redaction, and the CLI. 143 tests, CI on Node 20 and 22."),
    ("Packaged as 1.1.0, not yet published", "The custom editors for *.raptor-tree.json and for the official implementation's *.pkl, the latter offered through Reopen with, the LlamaIndex adapter with its folder picker, and the palette command that opens a tree under any filename. package.json is at 1.1.0 and deliberately not marked preview: 175 tests, a character-exact losslessness check over 18,965 real nodes and measured frame times are a better argument than a badge, and what is actually unfinished is written down instead. The description claims LlamaIndex again now that a persist directory opens, and still does not claim LangChain, which persists no tree at all. Publishing itself needs a Microsoft account and an Azure DevOps organisation behind the reserved IcaruzSoftware publisher, which is a manual step; npm run publish carries the README rewriting flags for when it happens."),
   ]),
  ("The next real improvement",
   "The extension now opens the two formats that exist on disk; what is left is publishing it. ROADMAP.md carries the full plan with acceptance criteria; this is the summary.",
   [
    ("The native pickle opens directly (done)", "RAPTOR users have tree.pkl, not *.raptor-tree.json, and converting with the CLI first halved the point of shipping an extension. A second provider now reads the bytes and converts them in memory, registered with priority 'option' so it is offered through 'Reopen with' rather than claiming every pickle on the machine. A refused pickle is reported rather than thrown: the editor opens on a page carrying the reader's own message and the way back out, because anyone who points workbench.editorAssociations at this editor sends every pickle here, models included. Priority stays 'option' in the manifest and the association is documented instead, so claiming .pkl is the reader's decision and not ours. The palette command 'RAPTOR: Open tree...' covers what a pattern cannot: the official README saves to an extension-less path ('demo/cinderella'), and passing the view type to vscode.openWith explicitly opens a file with any name at all. Being offered rather than default is deliberate and stays that way — .pkl belongs to every pickle Python ever wrote, and an extension that makes itself the default way to open one is a bad guest; the reader claims it with workbench.editorAssociations if they want to."),
    ("Why that needed a different provider type", "A pickle is binary, and CustomTextEditorProvider cannot be used for it: it is backed by a TextDocument, which decodes the file as text and destroys the content. Binary formats need CustomReadonlyEditorProvider with an openCustomDocument that reads the bytes itself. Our own JSON has since joined it for a second reason — a TextDocument will not load past 50 MB — so both providers are now the same shape over one TreeDocument, registered side by side from the same activate."),
    ("A LlamaIndex adapter (done)", "The hierarchy is rebuilt from metadata.level and metadata.parent_id in docstore.json, checked against a persist directory the pack actually wrote rather than against its documentation — which is how the level off-by-one and the absence of any child list were found. A persist directory is a folder and a custom editor cannot open one, so this is a command, RAPTOR: Open LlamaIndex index..., with a folder picker, an in-memory conversion and a panel of its own from window.createWebviewPanel. Its failure is a message and no panel, unlike the pickle editor's refusal page, because nothing has been opened yet at that point. The caveat that remains: only the default SimpleVectorStore layout is verified, and another vector store may put the nodes somewhere else entirely."),
   ]),
  ("Known risks",
   "Two things that are suspected rather than measured.",
   [
    ("The ceiling above 512 MB", "The webview parses the tree as one JSON string, so the limit is now V8's maximum string length rather than anything VS Code imposes. A million-node tree would be some 2.2 GB and cannot be opened this way at all. Getting there means an incremental parser, and only then is it worth splitting structure from text — see ROADMAP.md, which records why that split is deferred and why search is the expensive half of it."),
    ("The fully open tree at 12,485 nodes", "Zoomed out, 1,035 mid-level nodes and 11,346 leaves are solid rings. That is honest and unavoidable on a circle, and zooming in works — but if it proves too empty, the fallback is bundling leaves into a collar with a count, expandable on click. Both use the same layout, so the change would be small."),
   ]),
 ]),

("How to work on it",
 "Environment, commands and the two ways to run the thing.",
 [
  ("Commands",
   "Everything goes through npm scripts; there is no hidden build step.",
   [
    ("Build and test", "npm install runs prepare, which builds both bundles, so a fresh clone has a working raptor-tree command. npm test runs 175 vitest tests, npm run typecheck is tsc --noEmit, npm run build is tsc plus both esbuild bundles."),
    ("Running the viewer", "npm run dev builds and serves the repository on port 5173, loading the strawberry example when no ?file= is given. scripts/serve.js takes several roots, so 'node scripts/serve.js . ~/raptor-trees' also serves trees kept outside the repository."),
    ("Running the extension", "Press F5 in VS Code: that opens an Extension Development Host with the extension loaded, no install and no packaging. npm run package produces an installable .vsix. Webview errors appear under Help, Toggle Developer Tools in the development host; extension errors appear in the main window's debug console."),
   ]),
  ("Environment notes",
   "Measured on the development machine and relevant to what can be assumed.",
   [
    ("What is and is not installed", "Node 22.22.1 with npm 9.2.0, no pnpm and no yarn. Python 3.14 but no pip, which is why the pickle fixtures are built with the standard library only; uv 0.12 is there, so a throwaway venv is how the LlamaIndex fixtures get built. VS Code 1.133 with the code CLI. vsce via npx."),
    ("Test fixtures", "test/fixtures/*.pkl are built by test/fixtures/make.py, which registers stand-in classes under the module name the real implementation uses so the pickles carry genuine opcodes. Rebuild with 'python3 test/fixtures/make.py test/fixtures'. Never load malicious.pkl with Python. The two llamaindex-* directories are real persist directories, built by make_llamaindex.py in a venv pinned to llama-index-core 0.12.52 — the pack imports llama_index.core.llama_pack, which 0.13 removed — with a deterministic embedding model and LLM so it needs no network and no API key. Their node ids are fresh UUIDs on every run, so the tests assert structure and never an id."),
   ]),
 ]),
]

ROOT_TITLE = "RAPTOR Tree Visualizer — project handoff"
ROOT_TEXT = ("A format-agnostic viewer for RAPTOR retrieval trees: an intermediate format with a validator that "
             "reports flaws rather than refusing to render, adapters that read the official pickle without executing "
             "it, a LlamaIndex persist directory and JSONL node dumps, a radial Canvas renderer that holds 60 fps on 12,485 nodes, and a VS Code "
             "extension around the same renderer. It exists because no RAPTOR file format and no format-agnostic "
             "viewer existed, and because a tree can only be judged by looking at it — the corpus that prompted it "
             "had 92 summaries in which the model reviewed its own output instead of summarising. This document is "
             "itself a tree in the project's format, so it doubles as a working example. Read the decisions and the "
             "pitfalls before changing anything: several obvious implementations are wrong on real data in ways that "
             "quietly destroy the findings the tool exists to surface. ROADMAP.md lists what has not been done yet, "
             "in the order that widens who can use the tool.")

def slug(text, used):
    base = "".join(c if c.isalnum() else "-" for c in text.lower()).strip("-")
    while "--" in base: base = base.replace("--", "-")
    base = base[:48].strip("-")
    candidate, n = base, 2
    while candidate in used:
        candidate, n = f"{base}-{n}", n + 1
    used.add(candidate)
    return candidate

def build(jsonl_path, md_path):
    used, rows = set(), []
    branch_ids = []
    for btitle, btext, clusters in TREE:
        cluster_ids = []
        for ctitle, ctext, leaves in clusters:
            leaf_ids = []
            for ltitle, ltext in leaves:
                lid = slug(ltitle, used)
                rows.append({"id": lid, "level": 0, "title": ltitle, "text": ltext, "children": []})
                leaf_ids.append(lid)
            cid = slug(ctitle, used)
            rows.append({"id": cid, "level": 1, "title": ctitle, "text": ctext, "children": leaf_ids})
            cluster_ids.append(cid)
        bid = slug(btitle, used)
        rows.append({"id": bid, "level": 2, "title": btitle, "text": btext, "children": cluster_ids})
        branch_ids.append(bid)
    rows.append({"id": "handoff", "level": 3, "title": ROOT_TITLE, "text": ROOT_TEXT, "children": branch_ids})

    with open(jsonl_path, "w", encoding="utf-8") as f:
        for row in rows:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")

    md = ["# Project context", "",
          "> Generated together with [`docs/context.raptor-tree.json`](docs/context.raptor-tree.json) from one",
          "> source, so the two cannot drift. The tree is the same content in this project's own format — open it",
          "> with the viewer to read it as a graph.", "",
          "This is a handoff document: what the project is, how it is put together, which decisions carry the",
          "design, what has been measured, and which mistakes were made and why they were mistakes. The README is",
          "the introduction for a reader who wants to use the tool; this is for someone who has to change it.", "",
          "---", "", f"## {ROOT_TITLE}", "", ROOT_TEXT, ""]
    for btitle, btext, clusters in TREE:
        md += [f"## {btitle}", "", btext, ""]
        for ctitle, ctext, leaves in clusters:
            md += [f"### {ctitle}", "", ctext, ""]
            for ltitle, ltext in leaves:
                md += [f"**{ltitle}.** {ltext}", ""]
    pathlib.Path(md_path).write_text("\n".join(md))

    leaves = sum(len(l) for _, _, cs in TREE for _, _, l in cs)
    clusters = sum(len(cs) for _, _, cs in TREE)
    print(f"{len(rows)} nodes: 1 root, {len(TREE)} branches, {clusters} clusters, {leaves} leaves")

build(sys.argv[1], sys.argv[2])
