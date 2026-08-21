"""
Builds the LlamaIndex persist-directory fixtures by running the real
`RaptorRetriever.insert()` offline — no network, no API key.

    python3 -m venv .li && .li/bin/pip install \
        'llama-index-core==0.12.52' llama-index-packs-raptor
    .li/bin/python test/fixtures/make_llamaindex.py test/fixtures

The pinned core matters: `llama-index-packs-raptor` 0.4.2 imports
`llama_index.core.llama_pack`, which llama-index-core 0.13+ removed, so the pack
does not import at all against a current core.

The embedding model and the LLM are deterministic stand-ins. They are not mocks of
the pack — the pack's own clustering (umap + a Gaussian mixture) and its own
`insert()` do the work, which is the point: the fixture has to be a file
llama_index actually wrote. Node ids are fresh UUIDs on every run, so the
committed fixture changes wholesale when rebuilt and the tests assert structure
rather than ids.
"""

import hashlib
import shutil
import sys
from pathlib import Path
from typing import Any, List

from llama_index.core import StorageContext, VectorStoreIndex
from llama_index.core.embeddings import BaseEmbedding
from llama_index.core.llms import CompletionResponse, CompletionResponseGen, CustomLLM, LLMMetadata
from llama_index.core.schema import Document
from llama_index.packs.raptor import RaptorRetriever
from llama_index.packs.raptor.base import SummaryModule

# Written for this fixture. Five unrelated subjects so the clustering has something to
# separate, and short enough that the whole docstore stays under 40 KB.
DOCS = [
    "The kitchen garden was planted in March with peas, radishes and three rows of onions.",
    "Rain held off for a fortnight, so the beds were watered by hand every evening.",
    "By May the peas had climbed the netting and the radishes were long since eaten.",
    "A blackbird nested in the hedge beside the compost heap and was left undisturbed.",
    "The onions were lifted in July and dried on racks in the open shed.",
    "Autumn brought leaf mould, which was turned into the empty beds a barrow at a time.",
    "The lighthouse keeper trimmed the wick at dusk and again a little after midnight.",
    "Supply came by boat on the first calm Tuesday of every month, weather permitting.",
    "In a gale the lantern room hummed, and the glass had to be wiped clear of salt.",
    "A logbook recorded the weather in six words a day, kept for thirty-one years.",
    "The last keeper left when the light was automated, taking the logbook with him.",
    "Bread wants flour, water, salt and time, and the last of those is the one people skip.",
    "A cold overnight rise gives the crumb its holes and the crust its blistered look.",
    "The oven is heated with a covered pot inside so the first minutes carry steam.",
    "A loaf is done when it sounds hollow, not when the timer says so.",
    "Sourdough starter is flour and water kept alive by being fed and mostly ignored.",
    "The branch line closed in 1963 and the rails were lifted the following spring.",
    "Its embankment is now a footpath, and the platform edge is still visible under moss.",
    "Two signal posts were left standing because nobody was paid to take them down.",
    "The station house was sold and is a private cottage with the name board indoors.",
    "Timetables from the last year of service show four trains each way on weekdays.",
    "Beekeeping in a cold spring means feeding sugar syrup and opening the hive rarely.",
    "A queen laying well fills frame after frame in a spiral out from the centre.",
    "Smoke calms the colony because the bees take it for a fire and fill up on honey.",
    "The first extraction came to nine kilograms, most of it from two strong hives.",
]


class DeterministicLLM(CustomLLM):
    """Echoes the first words of what it was asked to summarise, so the fixture is readable."""

    @property
    def metadata(self) -> LLMMetadata:
        return LLMMetadata(context_window=8192, num_output=256, model_name="deterministic")

    def complete(self, prompt: str, formatted: bool = False, **kwargs: Any) -> CompletionResponse:
        skip = ("Context information", "---------------------", "Given the context", "Query:", "Answer:", "Summarize")
        words: List[str] = []
        for line in prompt.splitlines():
            line = line.strip()
            if line and not line.startswith(skip):
                words.extend(line.split()[:4])
        digest = hashlib.sha1(prompt.encode()).hexdigest()[:6]
        parts = [" ".join(words[i : i + 4]) for i in range(0, min(len(words), 16), 4)]
        return CompletionResponse(text=f"Summary {digest}: " + " / ".join(parts))

    def stream_complete(self, prompt: str, formatted: bool = False, **kwargs: Any) -> CompletionResponseGen:
        yield self.complete(prompt, formatted, **kwargs)


class HashEmbedding(BaseEmbedding):
    """Deterministic pseudo-random vectors. `MockEmbedding` returns the same vector for
    every text, which leaves the clustering nothing to separate."""

    @classmethod
    def class_name(cls) -> str:
        return "HashEmbedding"

    def _vector(self, text: str) -> List[float]:
        digest = hashlib.sha256(text.encode()).digest()
        return [(b - 127.5) / 127.5 for b in digest[:32]]

    def _get_query_embedding(self, query: str) -> List[float]:
        return self._vector(query)

    async def _aget_query_embedding(self, query: str) -> List[float]:
        return self._vector(query)

    def _get_text_embedding(self, text: str) -> List[float]:
        return self._vector(text)


def documents(count: int) -> List[Document]:
    return [Document(text=text, metadata={"source": f"doc-{i:02d}"}) for i, text in enumerate(DOCS[:count])]


def fresh(target: Path) -> Path:
    if target.exists():
        shutil.rmtree(target)
    return target


def raptor(out: Path, depth: int = 2) -> None:
    retriever = RaptorRetriever(
        documents=documents(len(DOCS)),
        tree_depth=depth,
        embed_model=HashEmbedding(),
        summary_module=SummaryModule(llm=DeterministicLLM(), num_workers=1),
    )
    retriever.persist(str(fresh(out)))


def plain(out: Path) -> None:
    """A persist directory with the same file layout and no RAPTOR metadata at all."""
    index = VectorStoreIndex.from_documents(
        documents(6), embed_model=HashEmbedding(), storage_context=StorageContext.from_defaults()
    )
    index.storage_context.persist(persist_dir=str(fresh(out)))


if __name__ == "__main__":
    into = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    raptor(into / "llamaindex-persist")
    plain(into / "llamaindex-plain")
    for name in ("llamaindex-persist", "llamaindex-plain"):
        print(name, sorted(p.name for p in (into / name).iterdir()))
