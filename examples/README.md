# Examples

| File | What it shows |
|---|---|
| `strawberry.raptor-tree.json` | 43 nodes, four levels, on one subject. Loaded by default when the page is opened with no file. Prose written for this repository, so the example carries no third-party licence. |
| `small.raptor-tree.json` | Eight nodes explaining RAPTOR itself — the smallest thing that still has structure. |
| `flawed.raptor-tree.json` | Deliberately broken: a dangling edge, a shared child, an empty summary, an orphan. Every flaw is a warning, so the file still opens. That is the point. |

## About the strawberry example

The shape mirrors what RAPTOR produces — leaves are source passages, every level above
summarises the cluster below it — but it was assembled by hand rather than by running the
algorithm. The summaries are written, not stitched together from the first sentence of each
child, because a summary that does not summarise is precisely the flaw this tool exists to
reveal, and an example demonstrating it would be a poor advertisement.

To edit it, edit the JSON directly: it is 19 KB of readable text with one entry per node.
