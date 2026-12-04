from __future__ import annotations
import re

import os
import json
import random
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Tuple

# ACCD-TORCH-GUARD: training requires torch; module imports without it.
try:
    import torch
    import torch.nn as nn
    import torch.optim as optim
    TORCH_AVAILABLE = True
except ImportError:
    torch = None
    nn = None
    optim = None
    TORCH_AVAILABLE = False

try:
    from langdetect import detect, LangDetectException
except ImportError:
    def detect(_): return "en"
    class LangDetectException(Exception): pass

from model.ai_model import MiniCompanionAI
from tokenizer import tokenize, normalize_lang
from memory_grid import MemoryGrid


# ============================================================================
# LANGUAGE DETECTION
# ============================================================================

def detect_lang(text: str) -> str:
    """
    Dynamically detect language for training data.

    The detected language is normalized through tokenizer.py.
    """

    try:
        if not text or not text.strip():
            return "en"

        return normalize_lang(
            detect(text)
        )

    except LangDetectException:
        return "en"

    except Exception:
        return "en"


# ============================================================================
# MEMORYGRID TRAINING DATA
# ============================================================================

def iter_memorygrid_documents(
    memory_grid: MemoryGrid,
) -> Iterable[Dict[str, Any]]:
    """
    Iterate over documents already stored inside MemoryGrid.

    MemoryGrid is the authoritative knowledge source.

    Documents may have originated from:

        - user entries
        - WebCrawler
        - GridCrawler/indexed material
        - research material
        - dictionary/domain knowledge
        - AI-generated output
        - other indexed sources

    No crawler logic is performed here.

    train.py consumes what MemoryGrid already contains.
    """

    if memory_grid is None:
        return

    # MG-DOCS-FIX-TRAIN: MemoryGrid stores documents in .documents (a dict),
    # older branches used .doc_store. Try both, iterating dict values when
    # we have a mapping.
    _store = None
    for _attr in ("documents", "doc_store", "_documents"):
        _val = getattr(memory_grid, _attr, None)
        if _val is not None:
            _store = _val
            break

    if _store is None:
        return

    # ACCD-MG-ITER-SNAPSHOT
    # Freeze document list so concurrent grid writes cannot mutate during iteration.
    # Does not change MemoryGrid storage, GSP, crawl, or training math.
    _iterable = list(_store.values()) if hasattr(_store, "values") else list(_store)

    for document in _iterable:

        if not isinstance(
            document,
            dict,
        ):
            continue

        text = document.get(
            "text",
            "",
        )

        if not isinstance(
            text,
            str,
        ):
            continue

        text = text.strip()

        if not text:
            continue

        yield document


def load_texts_from_memorygrid(
    memory_grid: MemoryGrid,
) -> List[Dict[str, Any]]:
    """
    Collect training material from MemoryGrid.

    Each returned record preserves:

        text
        language
        source
        tokens

    The tokenizer output already stored in MemoryGrid is preferred.

    If an older MemoryGrid document does not contain tokenized output,
    tokenizer.py is called to reconstruct it.
    """

    training_records: List[
        Dict[str, Any]
    ] = []

    for document in iter_memorygrid_documents(
        memory_grid
    ):

        text = document.get(
            "text",
            "",
        ).strip()

        if not text:
            continue

        language = normalize_lang(
            document.get(
                "lang",
                detect_lang(text),
            )
        )

        stored_tokens = document.get(
            "tokens",
            [],
        )

        # --------------------------------------------------------------
        # MemoryGrid normally already contains tokenizer output.
        # --------------------------------------------------------------

        # ACCD-KEEP-CRAWLED-TEXT
        # Usable record == crawled text on the grid. Do not drop docs when
        # tokenizer returns empty; fall back to whitespace words so the full
        # document text still enters training (architecture unchanged).
        if isinstance(stored_tokens, list) and stored_tokens:
            tokens = stored_tokens
        else:
            try:
                tokens = tokenize(text, language)
            except Exception:
                tokens = []
            if not tokens:
                tokens = []
                for w in re.findall(r"\S+", text):
                    tokens.append({
                        "original": w,
                        "normalized": w,
                        "stem": w,
                    })

        if not tokens:
            # truly empty after fallback — only then skip
            continue

        training_records.append({
            "text": text,
            "lang": language,
            "source": document.get("source", ""),
            "tokens": tokens,
        })

    return training_records


# ============================================================================
# OPTIONAL LEGACY TEXT LOADER
# ============================================================================

def load_texts(
    data_dir: str = "data",
) -> List[Dict[str, Any]]:
    """
    Load legacy .txt material.

    MemoryGrid is the primary training source.

    This loader is retained so existing manual-training workflows do
    not break when standalone text files are intentionally supplied.
    """

    records: List[
        Dict[str, Any]
    ] = []

    if not os.path.isdir(
        data_dir
    ):
        return records

    for filename in os.listdir(
        data_dir
    ):

        if not filename.endswith(
            ".txt"
        ):
            continue

        path = os.path.join(
            data_dir,
            filename,
        )

        with open(
            path,
            "r",
            encoding="utf-8",
        ) as f:

            for line in f:

                text = line.strip()

                if not text:
                    continue

                lang = detect_lang(
                    text
                )

                tokens = tokenize(
                    text,
                    lang,
                )

                if not tokens:
                    continue

                records.append({
                    "text": text,
                    "lang": lang,
                    "source": f"file:{filename}",
                    "tokens": tokens,
                })

    return records


# ============================================================================
# TRAINING DATA MIXER
# ============================================================================

def collect_training_data(
    memory_grid: MemoryGrid,
    data_dir: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """
    Collect the complete manual-training corpus.

    Primary source:

        MemoryGrid

    Optional legacy source:

        data/*.txt

    MemoryGrid remains authoritative for the CoMpaNeoN architecture.

    The optional file source exists only for compatibility with older
    manual training workflows.
    """

    records = load_texts_from_memorygrid(
        memory_grid
    )

    # --------------------------------------------------------------
    # Optional legacy files.
    #
    # They are appended, not substituted for MemoryGrid.
    # --------------------------------------------------------------

    if data_dir is not None:

        records.extend(
            load_texts(
                data_dir
            )
        )

    return records


# ============================================================================
# VOCABULARY  (letter-chain v1 — tokenizer uid_sequence identity)
# ============================================================================

# Fixed embedding table size. Model rows are NOT sequential discovery ids.
# Content identity = int(serialize_uid(uid_sequence(...))) e.g. home -> 714124

# ---------------------------------------------------------------------------
# EMBED vs GSP start_row (do not conflate)
# ---------------------------------------------------------------------------
# ACCD_EMBED_ROWS (default 8192): fixed table size for MiniCompanionAI.
# Each vocab seat is the identity of a unit:
#   letter index | digit marker 000-009 | symbol uid | u{ord}
# via uid_chain → chain fingerprint → chain_to_row ∈ [4, embed_rows).
# Specials 0..3 stay <pad>/<unk>/<start>/<end>.
#
# GSP start_row = ((L + S - 1) % 64) + 1 from content_place_from_name.
# That is grid *placement* of a doc/path/name. It is NOT the embed row.
# Inside one placed start_row cell, every word/code/number still maps by its
# own chain identity into embed_rows — seq_len only sets how many tokens
# are shown in one train window (now default 300).
# ---------------------------------------------------------------------------
EMBED_ROWS = int(__import__("os").environ.get("ACCD_EMBED_ROWS", "0"))  # 0 = open-chain only; no fixed 8192


def letter_chain_id(token_str: str, lang: str = "en") -> int:
    """
    Training path only (not phone/placement uID).

    1) uid_sequence = ordered letter/digit-marker indexes (0 = letter a; zeros kept).
    2) embed fingerprint = stable hash(tuple(seq)) — NOT int(serialize_uid).
    3) chain_to_row maps fingerprint into rows [4, embed_rows) so specials 0..3 stay free.

    Placement / phone formatting must not be used here.
    """
    if not token_str or not str(token_str).strip():
        return -1
    try:
        from tokenizer import (
            uid_sequence,
            normalize_lexical_token,
            normalize_lang,
        )
    except ImportError:
        try:
            from tokenizer.tokenizer import (
                uid_sequence,
                normalize_lexical_token,
                normalize_lang,
            )
        except ImportError:
            return -1
    code = normalize_lang(lang)
    norm = normalize_lexical_token(str(token_str), code)
    if not norm:
        return -1
    # Prefer full identity chain (letters + digit markers + symbol uids).
    # Same units content_place / tokenizer use; embed row stays chain fingerprint.
    seq = None
    try:
        from tokenizer import uid_chain as _uid_chain  # type: ignore
    except Exception:
        try:
            from tokenizer.tokenizer import uid_chain as _uid_chain
        except Exception:
            _uid_chain = None
    if _uid_chain is not None:
        try:
            raw = _uid_chain(norm, code)
            # fingerprint must be hashable ints: markers "001"→1, "-147"→147, "u8364"→8364
            seq = []
            for u in raw or []:
                if isinstance(u, int):
                    seq.append(int(u))
                else:
                    s = str(u)
                    if s.startswith("u") and s[1:].isdigit():
                        seq.append(int(s[1:]))
                    elif s.lstrip("-").isdigit():
                        seq.append(abs(int(s)))
                    elif len(s) == 3 and s.isdigit():
                        seq.append(int(s))
                    else:
                        seq.append(hash(s) & 0x7FFFFFFF)
            seq = tuple(seq) if seq else None
        except Exception:
            seq = None
    if not seq:
        seq = uid_sequence(norm, code)
    if not seq:
        # symbol-only fallback: hash codepoints, still training-only
        seq = tuple(ord(ch) & 0xFFFF for ch in norm)
    else:
        seq = tuple(int(x) for x in seq)
    # stable hash independent of PYTHONHASHSEED
    h = 0
    for x in seq:
        h = (h * 131 + (int(x) + 1)) & 0x7FFFFFFFFFFFFFFF
    return h if h > 0 else 4


def chain_to_row(chain_id: int, embed_rows: int = EMBED_ROWS) -> int:
    """
    Training embed seat only (chain identity → row). Not GSP start_row.
    Rows 0..3 = named specials (<pad>, <unk>, <start>, <end>).
    Content spans 4 .. embed_rows-1  (addition of +4 at the front of the usable grid).
    """
    er = max(8, int(embed_rows))
    usable = er - 4  # cross content span
    if chain_id is None or int(chain_id) < 0:
        return 1  # unk seat when caller passed failure signal
    cid = int(chain_id)
    return 4 + (cid % usable)




def build_vocab(
    records: List[Dict[str, Any]],
    embed_rows: int = EMBED_ROWS,
) -> Tuple[
    Dict[str, int],
    Dict[int, str],
]:
    """
    Letter-chain vocabulary metadata.

    vocab maps:
      specials by name -> 0..3
      normalized word  -> embed row (from chain id)
      str(chain_id)    -> same row (debug / export)

    reverse maps embed row -> representative normalized word.
    Identity is always letter-chain, not corpus order.
    """
    vocab: Dict[str, int] = {
        "<pad>": 0,
        "<unk>": 1,
        "<start>": 2,
        "<end>": 3,
    }
    reverse: Dict[int, str] = {
        0: "<pad>",
        1: "<unk>",
        2: "<start>",
        3: "<end>",
    }
    chain_to_word: Dict[str, str] = {}

    for record in records:
        lang = record.get("lang") or "en"
        tokens = record.get("tokens") or []
        for token in tokens:
            if not isinstance(token, dict):
                continue
            word = (
                token.get("normalized")
                or token.get("stem")
                or token.get("original")
                or ""
            )
            word = str(word).strip()
            if not word:
                continue
            cid = letter_chain_id(word, lang)
            if cid == 1 and len(word) > 0:
                # still record surface for debugging
                pass
            row = chain_to_row(cid, embed_rows)
            vocab[word] = row
            vocab[str(cid)] = row
            if row not in reverse or reverse[row] in (
                "<pad>", "<unk>", "<start>", "<end>",
            ):
                reverse[row] = word
            chain_to_word[str(cid)] = word

    # stash for metadata writers (optional attribute on function)
    build_vocab._last_chain_to_word = chain_to_word  # type: ignore
    build_vocab._embed_rows = embed_rows  # type: ignore
    return vocab, reverse


# ============================================================================
# TOKEN ENCODING
# ============================================================================

def encode_records(
    records: List[Dict[str, Any]],
    vocab: Dict[str, int],
    embed_rows: int = EMBED_ROWS,
) -> List[List[int]]:
    """
    Encode via letter-chain ids -> embed rows (not sequential discovery).
    """
    encoded: List[List[int]] = []
    start_id = 2
    end_id = 3
    unk_id = 1

    for record in records:
        lang = record.get("lang") or "en"
        tokens = record.get("tokens") or []
        ids = [start_id]
        for token in tokens:
            if not isinstance(token, dict):
                continue
            word = (
                token.get("normalized")
                or token.get("stem")
                or token.get("original")
                or ""
            )
            word = str(word).strip()
            if not word:
                ids.append(unk_id)
                continue
            cid = letter_chain_id(word, lang)
            row = chain_to_row(cid, embed_rows)
            ids.append(row)
        ids.append(end_id)
        if len(ids) > 2:
            encoded.append(ids)

    return encoded


# ============================================================================
# BATCH GENERATOR
# ============================================================================

def get_batch(
    encoded_docs: List[List[int]],
    batch_size: int,
    seq_len: int,
    vocab: Dict[str, int],
):
    """
    Generate random sequential training windows.

    This operates on tokenized MemoryGrid knowledge after the
    tokenization/grid stage has already completed.
    """

    if not encoded_docs:
        raise RuntimeError(
            "No encoded training documents available."
        )

    pad_id = vocab[
        "<pad>"
    ]

    while True:

        inputs = []
        targets = []

        for _ in range(
            batch_size
        ):

            doc = random.choice(
                encoded_docs
            )

            if len(doc) < seq_len + 1:

                doc = (
                    doc
                    + [
                        pad_id
                    ]
                    * (
                        seq_len
                        + 1
                        - len(doc)
                    )
                )

            max_start = (
                len(doc)
                - seq_len
                - 1
            )

            if max_start <= 0:

                start = 0

            else:

                start = random.randint(
                    0,
                    max_start,
                )

            chunk = doc[
                start:
                start
                + seq_len
                + 1
            ]

            inputs.append(
                chunk[:-1]
            )

            targets.append(
                chunk[1:]
            )

        yield (
            torch.tensor(
                inputs,
                dtype=torch.long,
            ),
            torch.tensor(
                targets,
                dtype=torch.long,
            ),
        )


# ============================================================================
# TRAINING
# ============================================================================

def train(
    memory_grid: Optional[MemoryGrid] = None,
    owner_kind: Optional[str] = None,
    owner_id: Optional[str] = None,
    data_dir: Optional[str] = None,
    epochs: int = 7,
    batch_size: int = 8,
    seq_len: int = 300,
    lr: float = 1e-4,
    save_model: str = "companion_model.pth",
    save_vocab: str = "tokenizer_vocab.json",
    device=None,
    resume_checkpoint: Optional[str] = "companion_training_resume.pth",
):

    # ACCD-TRAIN-REQUIRE-BOUND-GRID
    # Platform train: no owner → platform snapshot/grid (already seeded+trained by product).
    # Instance train: owner_kind+owner_id → that user/org instance (manual trigger).
    # Never invent empty MemoryGrid here.
    if memory_grid is None:
        if owner_kind in ("user", "org") and owner_id:
            try:
                from training.background_training import resolve_training_grid
                memory_grid = resolve_training_grid(
                    owner_kind=owner_kind,
                    owner_id=str(owner_id),
                    prefer_platform=False,
                )
            except Exception as e:
                raise RuntimeError(
                    f"train: instance grid {owner_kind}:{owner_id} unavailable: {e}"
                ) from e
            if memory_grid is None:
                raise RuntimeError(
                    f"train: instance grid {owner_kind}:{owner_id} missing — "
                    "provision at signup from platform snapshot"
                )
        else:
            try:
                try:
                    from memory.platform_grid import load_platform_grid
                    memory_grid = load_platform_grid(require_docs=True, allow_empty=False)
                except Exception:
                    from memory.shared_grid import get_shared_grid
                    memory_grid = get_shared_grid(require_docs=True)
            except Exception as e:
                raise RuntimeError(
                    "train requires PLATFORM MemoryGrid with documents — "
                    "platform seed+train already done; load platform snapshot"
                ) from e
    docs = getattr(memory_grid, "documents", None) or {}
    if len(docs) == 0:
        raise RuntimeError("train refused: bound grid has 0 documents")
    if not TORCH_AVAILABLE:
        raise RuntimeError(
            "torch is required for training. Install it on the runtime "
            "(pip install torch) before calling train()."
        )

    """
    Train MiniCompanionAI from MemoryGrid knowledge.

    MemoryGrid is the primary training source.

    Architecture:

        MemoryGrid
             ↓
        stored tokenized words
             ↓
        vocabulary
             ↓
        encoded sequences
             ↓
        MiniCompanionAI
             ↓
        model checkpoint
    """

    # ----------------------------------------------------------------
    # DEVICE
    # ----------------------------------------------------------------

    if device is None:

        device = torch.device(
            "cuda"
            if torch.cuda.is_available()
            else "cpu"
        )

    # ----------------------------------------------------------------
    # MEMORY GRID
    # ----------------------------------------------------------------

    if memory_grid is None:
        try:
            from integration import get_shared_grid
            memory_grid = get_shared_grid()
        except Exception:
            memory_grid = None
        if memory_grid is None:
            raise RuntimeError(
                "train: no MemoryGrid bound — pass platform grid or instance owner grid "
                "(never invent empty MemoryGrid)"
            )

    # ----------------------------------------------------------------
    # COLLECT TRAINING DATA
    # ----------------------------------------------------------------

    records = collect_training_data(
        memory_grid=memory_grid,
        data_dir=data_dir,
    )

    if not records:

        raise RuntimeError(
            "No training data found in MemoryGrid."
        )

    print(
        f"Collected {len(records)} "
        "training records from MemoryGrid."
    )

    # ----------------------------------------------------------------
    # LANGUAGE DISTRIBUTION
    # ----------------------------------------------------------------

    language_counts: Dict[
        str,
        int
    ] = {}

    for record in records:

        lang = normalize_lang(
            record.get(
                "lang",
                "en",
            )
        )

        language_counts[lang] = (
            language_counts.get(
                lang,
                0,
            )
            + 1
        )

    print(
        f"Languages represented: "
        f"{language_counts}"
    )

    # ----------------------------------------------------------------
    # VOCABULARY
    # ----------------------------------------------------------------

    vocab, reverse = build_vocab(
        records
    )

    print(
        f"Vocabulary size: "
        f"{len(vocab)}"
    )

    # ----------------------------------------------------------------
    # ENCODE
    # ----------------------------------------------------------------

    # ACCD-OPEN-TABLE-SIZE: use open-chain table after build_vocab (not fixed 8192)
    _open_rows = int(getattr(build_vocab, "_embed_rows", 0) or 0)
    encoded_docs = encode_records(
        records,
        vocab,
        embed_rows=_open_rows if _open_rows >= 8 else None,
    )

    if not encoded_docs:

        raise RuntimeError(
            "MemoryGrid contained no encodable token sequences."
        )

    print(
        f"Encoded "
        f"{len(encoded_docs)} "
        "documents."
    )

    # ----------------------------------------------------------------
    # MODEL
    # ----------------------------------------------------------------

    # ACCD-OPEN-TABLE-SIZE: clear fixed 8192 path for model
    _open_rows = int(getattr(build_vocab, "_embed_rows", 0) or 0)
    if _open_rows < 8:
        raise RuntimeError(
            "open-chain table missing after build_vocab — "
            "ACCD-OPEN-CHAIN-INTEGRATE must define build_vocab._embed_rows"
        )
    embed_rows = _open_rows
    import os as _os_accd
    _os_accd.environ["ACCD_EMBED_ROWS"] = str(embed_rows)  # downstream readers see open size
    print(f"Open-chain table: content_rows={embed_rows} (specials 0000-0004 on special emb only)")
    model = MiniCompanionAI(
        vocab_size=embed_rows,
    )

    model.to(
        device
    )

    optimizer = optim.Adam(
        model.parameters(),
        lr=lr,
    )

    criterion = nn.CrossEntropyLoss(
        ignore_index=vocab[
            "<pad>"
        ]
    )

    # ----------------------------------------------------------------
    # TRAINING VERSION
    # ----------------------------------------------------------------

    timestamp = (
        datetime.now(
            timezone.utc
        ).strftime(
            "%Y%m%d_%H%M%S"
        )
    )

    batch_version = (
        f"manual_{timestamp}"
    )

    print(
        f"Starting manual training "
        f"Run [{batch_version}]..."
    )

    # ----------------------------------------------------------------
    # RESUME CHECKPOINT
    # ----------------------------------------------------------------

    avg_loss = 0.0
    start_epoch = 0

    if resume_checkpoint and os.path.isfile(resume_checkpoint):
        print(f"[resume] Loading checkpoint: {resume_checkpoint}")

        try:
            try:
                checkpoint = torch.load(
                    resume_checkpoint,
                    map_location=device,
                    weights_only=False,
                )
            except TypeError:
                checkpoint = torch.load(
                    resume_checkpoint,
                    map_location=device,
                )

            if checkpoint.get("vocab") != vocab:
                raise RuntimeError(
                    "Resume checkpoint vocabulary differs from the "
                    "current MemoryGrid vocabulary. Refusing to resume "
                    "with misaligned token IDs."
                )

            saved_hparams = checkpoint.get("hyperparameters", {})
            for key, current in (
                ("batch_size", batch_size),
                ("seq_len", seq_len),
            ):
                previous = saved_hparams.get(key)
                if previous is not None and previous != current:
                    raise RuntimeError(
                        f"Cannot resume: {key} changed from "
                        f"{previous} to {current}."
                    )

            model.load_state_dict(checkpoint["model_state_dict"])
            optimizer.load_state_dict(checkpoint["optimizer_state_dict"])

            start_epoch = int(checkpoint.get("completed_epochs", 0))
            avg_loss = float(checkpoint.get("avg_loss", 0.0))
            batch_version = checkpoint.get("batch_version", batch_version)

            if start_epoch < 0 or start_epoch > epochs:
                raise RuntimeError(
                    f"Checkpoint completed_epochs={start_epoch} is "
                    f"outside the requested training range 0..{epochs}."
                )

            print(
                f"[resume] Restored completed epochs: {start_epoch}/{epochs}; "
                f"next epoch: {start_epoch + 1}"
            )

        except Exception as e:
            raise RuntimeError(
                f"Could not safely resume training from "
                f"{resume_checkpoint}: {type(e).__name__}: {e}"
            ) from e

    else:
        print("[resume] No recovery checkpoint found; starting a new run.")

    for epoch in range(
        start_epoch,
        epochs
    ):

        model.train()

        total_loss = 0.0

        steps = max(
            1,
            min(
                50,
                len(encoded_docs)
                // max(
                    batch_size,
                    1,
                ),
            ),
        )

        batch_iterator = get_batch(
            encoded_docs,
            batch_size,
            seq_len,
            vocab,
        )

        for step in range(
            steps
        ):

            x, y = next(
                batch_iterator
            )

            x = x.to(
                device
            )

            y = y.to(
                device
            )

            optimizer.zero_grad()

            logits = model(
                x
            )

            # letter-chain: class dim = embedding table (8192), NOT len(vocab)
            V = logits.size(-1)
            loss = criterion(
                logits.reshape(-1, V),
                y.reshape(-1),
            )

            loss.backward()

            optimizer.step()

            total_loss += (
                loss.item()
            )

        avg_loss = (
            total_loss
            / steps
        )

        # Save a recoverable snapshot after every completed epoch.
        if resume_checkpoint:
            checkpoint_data = {
                "model_state_dict": model.state_dict(),
                "optimizer_state_dict": optimizer.state_dict(),
                "completed_epochs": epoch + 1,
                "avg_loss": avg_loss,
                "batch_version": batch_version,
                "vocab": vocab,
                "hyperparameters": {
                    "lr": lr,
                    "batch_size": batch_size,
                    "seq_len": seq_len,
                    "epochs": epochs,
                },
                "saved_at": datetime.now(timezone.utc).isoformat(),
            }

            checkpoint_tmp = resume_checkpoint + ".tmp"
            torch.save(checkpoint_data, checkpoint_tmp)
            os.replace(checkpoint_tmp, resume_checkpoint)

            print(
                f"[checkpoint] Saved after epoch {epoch + 1}/{epochs}: "
                f"{resume_checkpoint}"
            )

        if (
            (epoch + 1) % 10 == 0
            or epoch == 0
            or epoch == epochs - 1
        ):

            print(
                f"Epoch "
                f"{epoch + 1}/"
                f"{epochs}, "
                f"Loss: "
                f"{avg_loss:.4f}"
            )

    # ----------------------------------------------------------------
    # SOURCE STATISTICS
    # ----------------------------------------------------------------

    source_counts: Dict[
        str,
        int
    ] = {}

    for record in records:

        source = record.get(
            "source",
            "",
        )

        if not source:

            source = "memorygrid"

        source_counts[source] = (
            source_counts.get(
                source,
                0,
            )
            + 1
        )

    # ----------------------------------------------------------------
    # METADATA
    # ----------------------------------------------------------------

    metadata = {

        "batch_version":
            batch_version,

        "trained_at":
            datetime.now(
                timezone.utc
            ).isoformat(),

        "training_source":
            "memorygrid",

        "total_training_records":
            len(records),

        "total_encoded_documents":
            len(encoded_docs),

        "final_loss":
            avg_loss,

        "languages":
            language_counts,

        "sources":
            source_counts,

        "hyperparameters": {
            "lr": lr,
            "epochs": epochs,
            "batch_size": batch_size,
            "seq_len": seq_len,
        },

        "vocab":
            vocab,

        "reverse":
            reverse,
    }

    # ----------------------------------------------------------------
    # HISTORICAL CHECKPOINT
    # ----------------------------------------------------------------

    torch.save(
        model.state_dict(),
        f"companion_model_"
        f"{batch_version}.pth",
    )

    with open(
        f"tokenizer_vocab_"
        f"{batch_version}.json",
        "w",
        encoding="utf-8",
    ) as f:

        json.dump(
            metadata,
            f,
            indent=4,
            ensure_ascii=False,
        )

    # ----------------------------------------------------------------
    # PRODUCTION CHECKPOINT
    # ----------------------------------------------------------------

    torch.save(
        model.state_dict(),
        save_model,
    )

    try:
        from main import load_model_if_exists
        load_model_if_exists()
        print("[train] load_model_if_exists() called")
    except Exception as _e:
        print("[train] load_model_if_exists skipped:", type(_e).__name__, _e)


    with open(
        save_vocab,
        "w",
        encoding="utf-8",
    ) as f:

        json.dump(
            metadata,
            f,
            indent=4,
          ensure_ascii=False,
        )

    print(
        "Model and aligned vocab metadata "
        f"saved under deployment pointer: "
        f"{batch_version}"
    )

    return {
        "batch_version":
            batch_version,

        "training_source":
            "memorygrid",

        "training_records":
            len(records),

        "encoded_documents":
            len(encoded_docs),

        "vocabulary_size":
            len(vocab),

        "languages":
            language_counts,

        "sources":
            source_counts,

        "final_loss":
            avg_loss,

        "model_path":
            save_model,

        "vocab_path":
            save_vocab,
    }


# ============================================================================
# ENTRY POINT
# ============================================================================

# Standalone training entry point is defined at the end of this file.
         

# ============================================================================
# SEED-CRAWLER-AUTOSTART — fill the grid with external content before training
# ============================================================================
#
# On import: waits a few seconds so the module finishes loading, then checks
# whether the grid has enough content. If it's below a threshold, it fires
# the seed crawler in a background thread.
#
# Nothing in train() or train_model() changes. This is a pre-flight that runs
# once per process. Disable with ACCD_SEED_ENABLED=0.
# ============================================================================

import threading as _seed_threading
import time as _seed_time

SEED_ENABLED = os.environ.get("ACCD_SEED_ENABLED", "1") == "1"
SEED_THRESHOLD = int(os.environ.get("ACCD_SEED_THRESHOLD", "20"))
SEED_PER_LICENSE = int(os.environ.get("ACCD_SEED_PER_LICENSE", "3"))

_seed_done = False
_seed_lock = _seed_threading.Lock()


def ensure_seed_crawl(*, force: bool = False, grid=None):
    """Run the seed crawl once if the grid is thin. Idempotent."""
    global _seed_done
    with _seed_lock:
        if _seed_done and not force:
            return {"skipped": True, "reason": "already ran"}
        _seed_done = True

    # Use the caller's grid when supplied, so seeding and training
    # operate on the exact same MemoryGrid instance.
    if grid is None:
        try:
            from integration import get_state
            grid = get_state().get("grid")
        except Exception:
            pass

    if grid is None:
        try:
            from integration import get_shared_grid
            grid = get_shared_grid()
        except Exception:
            grid = None
        if grid is None:
            try:
                from memory.platform_grid import load_platform_grid
                grid = load_platform_grid(require_docs=False, allow_empty=True)
            except Exception:
                grid = None
        if grid is None:
            return {"ok": False, "reason": "no platform/shared grid — refuse empty MemoryGrid invent"}

    
    # ACCD-ENSURE-SEED-LOAD — restore persisted seed before counting
    try:
        _docs0 = getattr(grid, "documents", None) or {}
        if len(_docs0) == 0:
            try:
                from memory.memory_grid import load_grid
            except Exception:
                from memory_grid import load_grid
            g2 = load_grid()
            if g2 is not None and len(getattr(g2, "documents", {}) or {}) > 0:
                grid = g2
                print("[seed] loaded grid snapshot docs=", len(grid.documents))
    except Exception as e:
        print("[seed] load_grid skip:", e)

    docs = getattr(grid, "documents", None)
    current = len(docs) if docs else 0
    if current >= SEED_THRESHOLD and not force:
        print(f"[seed] skip (grid already has {current} docs)")
        return {"ok": True, "skipped": True, "grid_count": current}

    # import and run seed crawler
    seed_crawl = None
    for path in ("external.seed_crawler", "seed_crawler"):
        try:
            mod = __import__(path, fromlist=["seed_crawl"])
            seed_crawl = getattr(mod, "seed_crawl", None)
            if seed_crawl:
                break
        except ImportError:
            continue
    if seed_crawl is None:
        print("[seed] seed_crawler module not importable")
        return {"ok": False, "reason": "module missing"}

    print(f"[seed] running (grid has {current} docs, threshold {SEED_THRESHOLD})")
    try:
        stats = seed_crawl(grid=grid)
        # ACCD-ENSURE-SEED-SAVE (seed_crawl also saves; re-save if path missing)
        try:
            if not (stats or {}).get("grid_path"):
                import os
                try:
                    from memory.memory_grid import save_grid
                except Exception:
                    from memory_grid import save_grid
                path = save_grid(grid, os.environ.get("ACCD_GRID_PATH") or None)
                if isinstance(stats, dict):
                    stats["grid_path"] = path
                print("[seed] ensure save_grid", path)
        except Exception as e:
            print("[seed] ensure save_grid skip:", e)
        return {"ok": True, "stats": stats}
    except Exception as e:
        print(f"[seed] failed: {type(e).__name__}: {e}")
        return {"ok": False, "reason": f"{type(e).__name__}: {e}"}


def _seed_thread_main():
    try:
        _seed_time.sleep(3.0)   # let the module finish loading
        ensure_seed_crawl()
    except Exception as e:
        print(f"[seed] daemon failed: {type(e).__name__}: {e}")


def _seed_autostart():
    if not SEED_ENABLED:
        return
    t = _seed_threading.Thread(
        target=_seed_thread_main,
        daemon=True,
        name="seed-crawler",
    )
    t.start()

# Preserve background seeding for importers, but do not race the
# standalone training entry point against its own synchronous seed pass.
if __name__ != "__main__":
    try:
        _seed_autostart()
    except Exception:
        pass


if __name__ == "__main__":
    try:
        from integration import get_shared_grid
        grid = get_shared_grid()
    except Exception:
        grid = None
    if grid is None:
        try:
            from memory.memory_grid import get_process_grid, load_grid
            grid = get_process_grid()
            if grid is not None and not getattr(grid, "documents", None):
                load_grid()
                grid = get_process_grid()
        except Exception:
            grid = None
    if grid is None:
        grid = MemoryGrid()
    # Seed into THIS grid, then train
    try:
        ensure_seed_crawl(force=False, grid=grid)
    except Exception as e:
        print("[train __main__] seed:", type(e).__name__, e)
    print("[train __main__] grid docs:", len(getattr(grid, "documents", {}) or {}))


    docs_before = getattr(grid, "documents", None)
    count_before = len(docs_before) if docs_before is not None else 0
    print(f"[seed] Initial MemoryGrid documents: {count_before}")

    if SEED_ENABLED:
        seed_result = ensure_seed_crawl(grid=grid)
        print(f"[seed] result: {seed_result}")

        if seed_result.get("ok") is False:
            raise SystemExit(
                "[train] STOP: seed crawler failed; training was not started."
            )

        stats = seed_result.get("stats", {})
        if stats and stats.get("written", 0) <= 0 and count_before == 0:
            raise SystemExit(
                "[train] STOP: crawler wrote no documents; "
                "training was not started."
            )

    docs = getattr(grid, "documents", None)
    doc_count = len(docs) if docs is not None else 0
    print(f"[train] MemoryGrid documents after seeding: {doc_count}")

    if doc_count <= 0:
        raise SystemExit(
            "[train] STOP: MemoryGrid is empty; training was not started."
        )

    records = collect_training_data(memory_grid=grid)
    print(f"[train] Usable training records: {len(records)}")

    if not records:
        raise SystemExit(
            "[train] STOP: MemoryGrid has no usable training records; "
            "training was not started."
        )

    train(memory_grid=grid)

# ACCD-B2-TRAIN-PERSIST
def persist_training_artifacts_to_b2(grid=None, vocab=None, model_path=None):
    """Best-effort: push grid snapshot + vocab JSON to B2 for durable training corpus."""
    try:
        from docs_store import persist_grid_snapshot, persist_vocab_snapshot
    except Exception as e:
        print("[b2] docs_store import", e)
        return {}
    out = {}
    try:
        if grid is not None:
            out["grid_key"] = persist_grid_snapshot(grid, kind="memory_grid")
    except Exception as e:
        print("[b2] grid", e)
    try:
        if vocab is not None:
            out["vocab_key"] = persist_vocab_snapshot(vocab if isinstance(vocab, dict) else {"vocab": vocab})
    except Exception as e:
        print("[b2] vocab", e)
    return out

def _accd_persist_after_train(grid, vocab=None):
    try:
        from memory.shared_grid import persist_shared_grid
        print("[train] persist", persist_shared_grid(grid))
    except Exception as e:
        print("[train] persist", e)
    try:
        from docs_store import persist_vocab_snapshot
        if vocab is not None:
            print("[train] vocab b2", persist_vocab_snapshot(vocab if isinstance(vocab, dict) else {"v": vocab}))
    except Exception as e:
        print("[train] vocab b2", e)

# =============================================================================


# ACCD-OPEN-CHAIN-INTEGRATE
# Specials = marker identities 0000-0004 only. Never content seats.
# Content board from 0: lang → code symbols → numbers → chains (units > 2).
# Identity stream e.g. home: 0003, 7, 14, 12, 4, 0004
# Tensor rows: specials 0..4 (markers); content seat s → 5+s (model only).
# Code symbols: POSITIVE face seats (symbol_base+col). No negative tensor ids.

_ACCD_OPEN = {
    "scheme": "open_chain_v1",
    "next_id": 0,
    "uid_to_embed": {},
    "chain_to_embed": {},
    "embed_meta": {},
    "occupied": set(),
    "special_id": {
        "0000": "pad",
        "0001": "unk",
        "0002": "reserved",
        "0003": "start",
        "0004": "end",
    },
    "special_tensor": None,  # filled after content: marker -> next_id+k (not 0-4)
    "content_tensor_base": 0,  # training tokens: seat s -> tensor s
}

def _accd_bind_special_tensors():
    """Specials = hardcoded 0000-0004 only. Local index 0-4 in special emb — NOT content rows."""
    st = {m: i for i, m in enumerate(["0000", "0001", "0002", "0003", "0004"])}
    _ACCD_OPEN["special_tensor"] = st
    _ACCD_OPEN["special_only"] = True
    return st


def _accd_probe_seat(preferred=None):
    occ = _ACCD_OPEN["occupied"]
    if preferred is not None:
        pref = int(preferred)
        if pref >= 0 and pref not in occ:
            occ.add(pref)
            if pref >= _ACCD_OPEN["next_id"]:
                _ACCD_OPEN["next_id"] = pref + 1
            return pref
    n = max(0, int(_ACCD_OPEN["next_id"]))
    while n in occ:
        n += 1
    occ.add(n)
    _ACCD_OPEN["next_id"] = n + 1
    return n

def _accd_seat_unit(identity, *, kind, surface, id_index=None, preferred=None):
    key = identity if isinstance(identity, str) else int(identity)
    if key in _ACCD_OPEN["uid_to_embed"]:
        return _ACCD_OPEN["uid_to_embed"][key]
    seat = _accd_probe_seat(preferred if preferred is not None else id_index)
    _ACCD_OPEN["uid_to_embed"][key] = seat
    _ACCD_OPEN["embed_meta"][seat] = {
        "kind": kind,
        "identity": key,
        "surface": surface,
        "id_index": id_index,
    }
    return seat

def _accd_import_tokenizer():
    try:
        import tokenizer as T
        return T
    except Exception:
        try:
            from tokenizer import tokenizer as T
            return T
        except Exception:
            return None

def _accd_content_tensor(seat: int) -> int:
    return int(_ACCD_OPEN["content_tensor_base"]) + int(seat)

def _accd_special_tensor(marker: str) -> int:
    st = _ACCD_OPEN.get("special_tensor")
    if not st:
        st = _accd_bind_special_tensors()
    return int(st[marker])

def _accd_seed_singular_units():
    T = _accd_import_tokenizer()
    alphabets = {}
    if T is not None:
        alphabets = getattr(T, "ALPHABETS", None) or getattr(T, "LANGUAGE_ALPHABETS", None) or {}
    if not isinstance(alphabets, dict) or not alphabets:
        alphabets = {"en": "abcdefghijklmnopqrstuvwxyz"}

    # 1) languages — a index 0 → content seat 0
    for lang, alpha in alphabets.items():
        if not isinstance(alpha, str):
            continue
        seen = set()
        for i, ch in enumerate(alpha):
            if ch in seen:
                continue
            seen.add(ch)
            if lang in ("en", "default"):
                ident, pref = int(i), int(i)
            else:
                ident, pref = f"{lang}:{i}:{ch}", None
            _accd_seat_unit(ident, kind="lang", surface=ch, id_index=int(i), preferred=pref)

    # 2) code symbols — positive face seats after langs/digits
    markers = []
    if T is not None:
        for name in ("CODE_SYMBOL_MARKERS", "SYMBOL_MARKERS", "NEGATIVE_MARKERS", "SYMBOL_UIDS"):
            v = getattr(T, name, None)
            if isinstance(v, dict) and v:
                markers = list(v.items())
                break
            if isinstance(v, (list, tuple)) and v:
                markers = [(m, m) for m in v]
                break
    if not markers:
        syms = list(r"{}[]()<>+-*/%=&|^~!?:;@#$'\"`.,")
        markers = [(-(100 + i), ch) for i, ch in enumerate(syms)]
    special_ids = set(_ACCD_OPEN["special_id"])
    for mid, surface in markers:
        try:
            neg = int(mid)
        except Exception:
            neg = -(abs(hash(str(mid)) % 100000) + 1)
        if neg >= 0:
            neg = -abs(neg) if neg != 0 else -1
        ident = f"sym:{neg}"
        if ident in special_ids or f"{abs(neg):04d}" in special_ids:
            continue
        _accd_seat_unit(ident, kind="code", surface=str(surface), id_index=neg, preferred=None)

    # 3) numbers
    digit_markers = {}
    if T is not None:
        digit_markers = getattr(T, "DIGIT_MARKERS", None) or {}
    if not isinstance(digit_markers, dict) or not digit_markers:
        digit_markers = {str(d): f"{d:03d}" for d in range(10)}
    for d, marker in digit_markers.items():
        m = str(marker)
        if m in special_ids:
            m = f"dig:{m}"
        ident = m if str(m).startswith("dig:") else f"dig:{m}"
        _accd_seat_unit(
            ident, kind="number", surface=str(d),
            id_index=int(d) if str(d).isdigit() else None, preferred=None,
        )
    print("[open_chain] content singular next_id=", _ACCD_OPEN["next_id"])

def _accd_units_for_token(token_str, lang="en"):
    T = _accd_import_tokenizer()
    s = str(token_str or "").strip()
    if not s:
        return []
    code = "en"
    if T is not None and hasattr(T, "normalize_lang"):
        try:
            code = T.normalize_lang(lang)
        except Exception:
            code = lang or "en"
    norm = s
    if T is not None and hasattr(T, "normalize_lexical_token"):
        try:
            norm = T.normalize_lexical_token(s, code) or s
        except Exception:
            norm = s
    raw = None
    if T is not None:
        fn = getattr(T, "uid_chain", None) or getattr(T, "uid_sequence", None)
        if callable(fn):
            try:
                raw = fn(norm, code)
            except Exception:
                raw = None
    units = []
    if raw:
        for u in raw:
            if isinstance(u, int):
                units.append((f"sym:{u}", str(u)) if u < 0 else (int(u), str(u)))
            else:
                ss = str(u)
                if ss in _ACCD_OPEN["special_id"]:
                    continue
                if ss.startswith("-") and ss[1:].isdigit():
                    units.append((f"sym:{ss}", ss))
                elif ss.isdigit() and len(ss) == 3:
                    units.append((f"dig:{ss}", ss))
                elif ss.startswith("u") and ss[1:].isdigit():
                    units.append((f"sym:-{ss[1:]}", ss))
                else:
                    try:
                        units.append((int(ss), ss))
                    except Exception:
                        units.append((f"raw:{ss}", ss))
        return units
    alpha = "abcdefghijklmnopqrstuvwxyz"
    if T is not None and hasattr(T, "alphabet_for"):
        try:
            alpha = T.alphabet_for(code) or alpha
        except Exception:
            pass
    for ch in norm:
        if ch.isdigit():
            units.append((f"dig:{int(ch):03d}", ch))
        elif ch.lower() in alpha:
            units.append((int(alpha.index(ch.lower())), ch))
        else:
            units.append((f"sym:-{ord(ch)}", ch))
    return units

def _accd_register_chain(uids):
    parts = []
    for u in uids:
        if isinstance(u, int):
            parts.append(str(u))
        else:
            parts.append(str(u).replace("sym:", "").replace("dig:", ""))
    key = "_".join(parts)
    if key in _ACCD_OPEN["chain_to_embed"]:
        return key, _ACCD_OPEN["chain_to_embed"][key]
    seat = _accd_probe_seat(None)
    _ACCD_OPEN["chain_to_embed"][key] = seat
    _ACCD_OPEN["embed_meta"][seat] = {"kind": "chain", "key": key, "uids": list(uids)}
    return key, seat

def letter_chain_id(token_str: str, lang: str = "en") -> int:
    """Content seat for chain (>2 units) or last unit. Not a special marker."""
    units = _accd_units_for_token(token_str, lang)
    if not units:
        return -1
    uids = []
    for ident, surface in units:
        if isinstance(ident, int) and ident >= 0:
            _accd_seat_unit(ident, kind="lang", surface=surface, id_index=ident, preferred=ident)
            uids.append(ident)
        else:
            kind = "code" if str(ident).startswith("sym:") else "number"
            _accd_seat_unit(ident, kind=kind, surface=surface, id_index=None, preferred=None)
            uids.append(ident)
    if len(uids) > 2:
        _key, seat = _accd_register_chain(uids)
        return int(seat)
    last = uids[-1]
    return int(_ACCD_OPEN["uid_to_embed"].get(last, -1))

def chain_to_row(chain_id: int, embed_rows: int = None) -> int:
    if chain_id is None or int(chain_id) < 0:
        return _accd_special_tensor("0001")  # unk tensor
    return _accd_content_tensor(int(chain_id))

def build_vocab(records, embed_rows: int = None):
    _ACCD_OPEN["uid_to_embed"].clear()
    _ACCD_OPEN["chain_to_embed"].clear()
    _ACCD_OPEN["embed_meta"].clear()
    _ACCD_OPEN["occupied"] = set()
    _ACCD_OPEN["next_id"] = 0

    _accd_seed_singular_units()
    # specials: hardcoded 0000-0004 only; tensor AFTER content (not rows 0-4)
    _accd_bind_special_tensors()

    vocab = {
        "<pad>": _accd_special_tensor("0000"),
        "<unk>": _accd_special_tensor("0001"),
        "<reserved>": _accd_special_tensor("0002"),
        "<start>": _accd_special_tensor("0003"),
        "<end>": _accd_special_tensor("0004"),
        "0000": _accd_special_tensor("0000"),
        "0001": _accd_special_tensor("0001"),
        "0002": _accd_special_tensor("0002"),
        "0003": _accd_special_tensor("0003"),
        "0004": _accd_special_tensor("0004"),
    }
    reverse = {v: k for k, v in vocab.items() if k.startswith("<")}

    for record in records or []:
        lang = record.get("lang") or "en"
        for token in record.get("tokens") or []:
            if not isinstance(token, dict):
                continue
            word = (token.get("normalized") or token.get("stem") or token.get("original") or "")
            word = str(word).strip()
            if not word:
                continue
            seat = letter_chain_id(word, lang)
            if seat < 0:
                continue
            tid = _accd_content_tensor(seat)
            vocab[word] = tid
            reverse.setdefault(tid, word)

    for ident, seat in _ACCD_OPEN["uid_to_embed"].items():
        tid = _accd_content_tensor(seat)
        vocab[f"uid:{ident}"] = tid
        reverse.setdefault(tid, f"uid:{ident}")
    for key, seat in _ACCD_OPEN["chain_to_embed"].items():
        tid = _accd_content_tensor(seat)
        vocab[f"chain:{key}"] = tid
        reverse.setdefault(tid, f"chain:{key}")

    content_n = int(_ACCD_OPEN["next_id"])
    # content 0..content_n-1; specials next_id..next_id+4
    table_size = content_n + 5
    build_vocab._last_chain_to_word = dict(_ACCD_OPEN["chain_to_embed"])  # type: ignore
    build_vocab._embed_rows = table_size  # type: ignore
    build_vocab._accd_open = _ACCD_OPEN  # type: ignore
    print(
        "[open_chain] content_seats", content_n,
        "tensor_table", table_size,
        "specials", "0000-0004 after content",
        "units", len(_ACCD_OPEN["uid_to_embed"]),
        "chains", len(_ACCD_OPEN["chain_to_embed"]),
    )
    return vocab, reverse

def encode_records(records, vocab, embed_rows: int = None):
    """
    Identity stream (debug): 0003, unit_uids..., 0004
    Tensor stream (train):   special_tensor, content_tensor(seat)..., special_tensor
    Returns tensor ids for MiniCompanionAI; also sets encode_records.last_identity.
    """
    encoded = []
    identities = []
    start_m, end_m, unk_m = "0003", "0004", "0001"
    start_t = _accd_special_tensor(start_m)
    end_t = _accd_special_tensor(end_m)
    unk_t = _accd_special_tensor(unk_m)

    for record in records or []:
        lang = record.get("lang") or "en"
        ids = [start_t]
        ident_row = [start_m]
        for token in record.get("tokens") or []:
            if not isinstance(token, dict):
                continue
            word = (token.get("normalized") or token.get("stem") or token.get("original") or "")
            word = str(word).strip()
            if not word:
                ids.append(unk_t)
                ident_row.append(unk_m)
                continue
            units = _accd_units_for_token(word, lang)
            if not units:
                ids.append(unk_t)
                ident_row.append(unk_m)
                continue
            uids = []
            for unit_ident, surface in units:
                if isinstance(unit_ident, int) and unit_ident >= 0:
                    seat = _accd_seat_unit(
                        unit_ident, kind="lang", surface=surface,
                        id_index=unit_ident, preferred=unit_ident,
                    )
                    uids.append(unit_ident)
                    ids.append(_accd_content_tensor(seat))
                    ident_row.append(unit_ident)
                else:
                    kind = "code" if str(unit_ident).startswith("sym:") else "number"
                    seat = _accd_seat_unit(
                        unit_ident, kind=kind, surface=surface,
                        id_index=None, preferred=None,
                    )
                    uids.append(unit_ident)
                    ids.append(_accd_content_tensor(seat))
                    # identity: positive face seat for code; digit markers for numbers
                    if str(unit_ident).startswith("sym:"):
                        try:
                            ident_row.append(int(str(unit_ident).split(":", 1)[1]))
                        except Exception:
                            ident_row.append(unit_ident)
                    else:
                        ident_row.append(unit_ident)
            if len(uids) > 2:
                _accd_register_chain(uids)
        ids.append(end_t)
        ident_row.append(end_m)
        if len(ids) > 2:
            encoded.append(ids)
            identities.append(ident_row)

    encode_records.last_identity = identities  # type: ignore
    return encoded

print("[open_chain] integrated: specials=0000-0004 markers only; content seats from 0; home identity 0003,7,14,12,4,0004")


# ACCD-DEDUPE-UNITS
# One surface unit → one seat (shared Latin a..z). Digraphs atomic (g != gb).
# Lang-specific glyphs (é, ṣ, …) get their own seat. Chains unique by key.
# Specials markers 0000-0004; CE class ids next_id+0..4. No negative tensor ids.
# Grid may repeat docs; vocab seats never duplicate.

_ACCD_DIGRAPHS = {
    "yo": ["gb", "gh", "kp", "sh"],
    "ig": ["ch", "gb", "gw", "kp", "kw", "ny", "nw", "sh"],
    "ha": ["sh", "ts", "kw", "gw", "fy", "ky"],
    "en": [],
    "fr": [],
    "de": [],
}

_LATIN = set("abcdefghijklmnopqrstuvwxyz")

def _accd_unit_list_for_lang(lang, alpha_str):
    code = str(lang or "en").lower().split("-")[0]
    digs = sorted(set(_ACCD_DIGRAPHS.get(code) or []), key=lambda x: (-len(x), x))
    units, seen = [], set()
    for d in digs:
        d = d.lower()
        if d and d not in seen:
            units.append(d)
            seen.add(d)
    for ch in str(alpha_str or ""):
        c = ch.lower()
        if not c or c in seen:
            continue
        units.append(c)
        seen.add(c)
    return units

def _accd_match_units(text, lang, alpha_str):
    units_alpha = sorted(_accd_unit_list_for_lang(lang, alpha_str), key=lambda x: (-len(x), x))
    s = str(text or "").lower()
    out, i = [], 0
    while i < len(s):
        hit = None
        for u in units_alpha:
            if u and s.startswith(u, i):
                hit = u
                break
        if hit is None:
            out.append(s[i]); i += 1
        else:
            out.append(hit); i += len(hit)
    return out

def _accd_unit_identity(surface: str, lang: str = "en"):
    """Stable identity: shared Latin by index; digraphs/glyphs by surface key."""
    s = str(surface or "").lower()
    if not s:
        return None
    if len(s) == 1 and s in _LATIN:
        return ord(s) - ord("a")  # 0..25 shared all langs
    if s.isdigit() and len(s) == 1:
        return f"dig:{int(s):03d}"
    # digraph or extended glyph — one seat per surface form
    return f"u:{s}"

def _accd_seat_unit(identity, *, kind, surface, id_index=None, preferred=None):
    """Dedupe: same identity → same seat. Never allocate twice."""
    key = identity if isinstance(identity, str) else int(identity)
    if key in _ACCD_OPEN["uid_to_embed"]:
        return _ACCD_OPEN["uid_to_embed"][key]
    # also dedupe by surface for letter-like units
    surf = str(surface or "").lower()
    if surf and kind == "lang":
        for k, seat in list(_ACCD_OPEN["uid_to_embed"].items()):
            meta = (_ACCD_OPEN.get("embed_meta") or {}).get(seat) or {}
            if meta.get("surface") == surf and meta.get("kind") == "lang":
                _ACCD_OPEN["uid_to_embed"][key] = seat
                return seat
    seat = _accd_probe_seat(None)  # sequential only
    _ACCD_OPEN["uid_to_embed"][key] = seat
    _ACCD_OPEN.setdefault("embed_meta", {})[seat] = {
        "kind": kind, "surface": surf or str(identity), "id_index": id_index,
    }
    return seat

def _accd_probe_seat(preferred=None):
    occ = _ACCD_OPEN["occupied"]
    n = max(0, int(_ACCD_OPEN["next_id"]))
    while n in occ:
        n += 1
    occ.add(n)
    _ACCD_OPEN["next_id"] = n + 1
    return n

def _accd_register_chain(uids):
    parts = []
    for u in uids:
        if isinstance(u, int):
            parts.append(str(u))
        else:
            parts.append(str(u).replace("sym:", "").replace("dig:", "").replace("u:", ""))
    key = "_".join(parts)
    if key in _ACCD_OPEN["chain_to_embed"]:
        return key, _ACCD_OPEN["chain_to_embed"][key]
    seat = _accd_probe_seat(None)
    _ACCD_OPEN["chain_to_embed"][key] = seat
    _ACCD_OPEN.setdefault("embed_meta", {})[seat] = {"kind": "chain", "surface": key}
    return key, seat

def _accd_bind_special_tensors():
    base = int(_ACCD_OPEN.get("next_id") or 0)
    st = {m: base + i for i, m in enumerate(["0000", "0001", "0002", "0003", "0004"])}
    _ACCD_OPEN["special_tensor"] = st
    return st

def _accd_special_tensor(marker: str) -> int:
    st = _ACCD_OPEN.get("special_tensor") or _accd_bind_special_tensors()
    return int(st[str(marker)])

def _accd_seed_singular_units():
    T = _accd_import_tokenizer()
    alphabets = {}
    if T is not None:
        alphabets = getattr(T, "ALPHABETS", None) or {}
    if not isinstance(alphabets, dict) or not alphabets:
        alphabets = {"en": "abcdefghijklmnopqrstuvwxyz"}

    _ACCD_OPEN["uid_to_embed"].clear()
    _ACCD_OPEN["chain_to_embed"].clear()
    _ACCD_OPEN["embed_meta"].clear()
    _ACCD_OPEN["occupied"] = set()
    _ACCD_OPEN["next_id"] = 0
    _ACCD_OPEN["special_tensor"] = None

    # 1) shared Latin a-z first (one seat each)
    for i, ch in enumerate("abcdefghijklmnopqrstuvwxyz"):
        _accd_seat_unit(i, kind="lang", surface=ch, id_index=i, preferred=None)

    # 2) digraphs + extended glyphs from all langs (deduped by surface)
    for lang, alpha in alphabets.items():
        if lang in ("default",) or not isinstance(alpha, str):
            continue
        for unit in _accd_unit_list_for_lang(lang, alpha):
            if len(unit) == 1 and unit in _LATIN:
                continue  # already seated
            ident = _accd_unit_identity(unit, lang)
            _accd_seat_unit(ident, kind="lang", surface=unit, id_index=None, preferred=None)

    # 3) code symbols
    special_ids = set(_ACCD_OPEN.get("special_id") or {})
    syms = list(r"{}[]()<>+-*/%=&|^\~!?:;@#$'\"`.,")
    for i, ch in enumerate(syms):
        neg = -(100 + i)
        ident = f"sym:{neg}"
        if ident in special_ids:
            continue
        _accd_seat_unit(ident, kind="code", surface=ch, id_index=None, preferred=None)

    # 4) digits dig:000..009
    for d in range(10):
        _accd_seat_unit(f"dig:{d:03d}", kind="number", surface=str(d), id_index=None, preferred=None)

    print("[open_chain] dedupe seed next_id=", _ACCD_OPEN["next_id"])
    # a must be single seat
    seats_a = [s for s, m in (_ACCD_OPEN.get("embed_meta") or {}).items() if m.get("surface") == "a" and m.get("kind") == "lang"]
    print("[open_chain] seats for surface 'a'", seats_a)
    g = _ACCD_OPEN["uid_to_embed"].get(_accd_unit_identity("g"))
    gb = _ACCD_OPEN["uid_to_embed"].get(_accd_unit_identity("gb"))
    print("[open_chain] g", g, "gb", gb, "distinct", g != gb)

def _accd_units_for_token(token_str, lang="en"):
    T = _accd_import_tokenizer()
    s = str(token_str or "").strip()
    if not s:
        return []
    code = str(lang or "en").lower().split("-")[0]
    alpha = "abcdefghijklmnopqrstuvwxyz"
    if T is not None:
        alph = getattr(T, "ALPHABETS", None) or {}
        if isinstance(alph, dict):
            alpha = alph.get(code) or alph.get("en") or alpha
    parts = _accd_match_units(s, code, alpha)
    out = []
    for part in parts:
        ident = _accd_unit_identity(part, code)
        if ident is None:
            continue
        out.append((ident, part))
    return out

def _accd_vocab_size_content_plus_specials():
    return int(_ACCD_OPEN.get("next_id") or 0) + 5

_orig_build_vocab_dedupe = build_vocab

def build_vocab(records, embed_rows=None):
    vocab, reverse = _orig_build_vocab_dedupe(records, embed_rows=embed_rows)
    try:
        _accd_bind_special_tensors()
        build_vocab._embed_rows = _accd_vocab_size_content_plus_specials()
    except Exception:
        pass
    return vocab, reverse

print("[open_chain] ACCD-DEDUPE-UNITS bound: shared Latin, unique surfaces, unique chains")

# ACCD-MAP-SEAT-9E9
# Letter-chain uID in tensor. Seat = uID % ACCD_TOTAL_SEATS only.
# No string hash, no 9_000_000_000 band, no digit-pack story.
ACCD_TOTAL_SEATS = 9_505_550_000  # 10-digit, starts with 9 — source of truth

def _accd_L_probe(lang="en"):
    return max(1, {"en": 26, "yo": 36, "fr": 40, "ig": 34}.get((lang or "en")[:2].lower(), 26))

def _accd_chain_uid_int(uids) -> int:
    """Numeric identity from letter-chain unit ids (stable, not a hash of the key string)."""
    if not uids:
        return 0
    # Prefer existing letter_chain_id / serialize if available for same number train uses
    try:
        # build key only for table; numeric id from units
        n = 0
        for u in uids:
            if isinstance(u, int):
                x = abs(int(u))
            else:
                s = str(u)
                if s.lstrip("-").isdigit():
                    x = abs(int(s))
                else:
                    continue
            n = n * 100 + (x % 100)  # width-2 fold so 7,14 stay ordered; value IS the uID stream
        return int(n)
    except Exception:
        return 0

def _accd_row_from_uids(uids) -> int:
    """seat = uID % TOTAL only."""
    uid = _accd_chain_uid_int(uids)
    return int(uid) % int(ACCD_TOTAL_SEATS)

def _accd_bind_chain_row(uids, lang="en"):
    key = "_".join(str(u) for u in uids)
    if "_ACCD_OPEN" not in globals() and "_ACCD_OPEN" not in dir():
        pass
    try:
        open_ = _ACCD_OPEN
    except NameError:
        open_ = globals().setdefault("_ACCD_OPEN", {
            "chain_to_embed": {}, "seat_owner": {}, "occupied": set(), "embed_meta": {},
        })
    ct = open_.setdefault("chain_to_embed", {})
    if key in ct:
        return key, int(ct[key])
    owner = open_.setdefault("seat_owner", {})
    occ = open_.setdefault("occupied", set())
    seat = _accd_row_from_uids(uids)
    L = _accd_L_probe(lang)
    # probe bound so we never spin 9.5e9 times; seat space still TOTAL
    for _ in range(1_000_000):
        cur = owner.get(seat)
        if cur is None or cur == key:
            owner[seat] = key
            occ.add(seat)
            ct[key] = seat
            open_.setdefault("embed_meta", {})[seat] = {
                "kind": "chain", "key": key, "uids": list(uids), "uid": _accd_chain_uid_int(uids),
            }
            return key, seat
        seat = (seat + L) % ACCD_TOTAL_SEATS
    raise RuntimeError("seat probe exhausted")

def _accd_register_chain(uids, lang="en"):
    return _accd_bind_chain_row(uids, lang=lang)

print("[ACCD] map seat: seat = chain_uID % TOTAL_SEATS; TOTAL=", ACCD_TOTAL_SEATS)


# ACCD-TRAIN-SEAT-FACE
# Single seat authority: tokenizer face_seat_resolve / face_encode_prompt_token.
# Logical seat (direct|hash_out|band) -> dense physical row for MiniCompanionAI.
# No letter_chain_id hash; no chain_to_row embed_rows clamp as identity.

def _accd_face_encode_api():
    try:
        from tokenizer.tokenizer import (
            face_encode_prompt_token,
            face_seat_resolve,
            face_seat_for_token,
            ACCD_FACE,
            ACCD_MAX_SEAT,
        )
        return face_encode_prompt_token, face_seat_resolve, face_seat_for_token, ACCD_FACE, ACCD_MAX_SEAT
    except Exception:
        from tokenizer import (
            face_encode_prompt_token,
            face_seat_resolve,
            face_seat_for_token,
            ACCD_FACE,
            ACCD_MAX_SEAT,
        )
        return face_encode_prompt_token, face_seat_resolve, face_seat_for_token, ACCD_FACE, ACCD_MAX_SEAT

# physical table state for one build_vocab / encode pass
_ACCD_TRAIN_SEAT = {
    "logical_to_row": {},   # logical seat int -> dense row
    "row_to_logical": {},
    "row_to_surface": {},
    "surface_to_row": {},
    "known_surfaces": set(),
    "next_row": 4,          # 0 pad, 1 unk, 2 start, 3 end
    "bound": {},            # logical seat -> surface (exclusive)
}

def _accd_reset_train_seat():
    _ACCD_TRAIN_SEAT["logical_to_row"].clear()
    _ACCD_TRAIN_SEAT["row_to_logical"].clear()
    _ACCD_TRAIN_SEAT["row_to_surface"].clear()
    _ACCD_TRAIN_SEAT["surface_to_row"].clear()
    _ACCD_TRAIN_SEAT["known_surfaces"].clear()
    _ACCD_TRAIN_SEAT["bound"].clear()
    _ACCD_TRAIN_SEAT["next_row"] = 4

def _accd_bind_surface(surface: str, lang: str = "en") -> int:
    """Bind surface via face encoder; return dense physical row."""
    surface = (surface or "").strip()
    if not surface:
        return 1  # unk row
    key = surface.lower()
    st = _ACCD_TRAIN_SEAT
    if key in st["surface_to_row"]:
        return int(st["surface_to_row"][key])
    enc, resolve, for_tok, face, max_seat = _accd_face_encode_api()
    rec = enc(surface, lang, bound=st["bound"], known_surfaces=st["known_surfaces"] or None)
    # During train build, treat as known once we bind
    logical = int(rec["seat"])
    # exclusive: if logical owned by other surface, face already shift/hash_out
    owner = st["bound"].get(logical)
    if owner is not None and owner != key:
        rec = resolve(rec.get("units") or [], surface=key, lang=lang, bound=st["bound"])
        logical = int(rec["seat"])
    st["bound"][logical] = key
    st["known_surfaces"].add(key)
    if logical in st["logical_to_row"]:
        row = int(st["logical_to_row"][logical])
        st["surface_to_row"][key] = row
        st["row_to_surface"][row] = key
        return row
    row = int(st["next_row"])
    st["next_row"] = row + 1
    st["logical_to_row"][logical] = row
    st["row_to_logical"][row] = logical
    st["row_to_surface"][row] = key
    st["surface_to_row"][key] = row
    return row

def build_vocab(records, embed_rows=None):
    """Open table from face seats; physical size = bound rows only."""
    _accd_reset_train_seat()
    vocab = {"<pad>": 0, "<unk>": 1, "<start>": 2, "<end>": 3}
    reverse = {0: "<pad>", 1: "<unk>", 2: "<start>", 3: "<end>"}
    for rec in records or []:
        lang = (rec.get("lang") or "en") if isinstance(rec, dict) else "en"
        text = ""
        if isinstance(rec, dict):
            text = rec.get("text") or rec.get("content") or ""
            toks = rec.get("tokens") or []
        else:
            toks = []
        words = []
        if toks:
            for t in toks:
                if isinstance(t, dict):
                    w = t.get("normalized") or t.get("original") or t.get("token") or ""
                else:
                    w = str(t)
                if w.strip():
                    words.append(w.strip())
        if not words and text:
            words = [w for w in str(text).replace("\n", " ").split() if w]
        for w in words:
            row = _accd_bind_surface(w, lang)
            key = w.lower()
            vocab[key] = row
            vocab[w] = row
            reverse[row] = key
    # also expose logical map for debug
    n = int(_ACCD_TRAIN_SEAT["next_row"])
    build_vocab._embed_rows = max(n, 8)
    build_vocab._logical_to_row = dict(_ACCD_TRAIN_SEAT["logical_to_row"])
    build_vocab._bound = dict(_ACCD_TRAIN_SEAT["bound"])
    build_vocab._known = set(_ACCD_TRAIN_SEAT["known_surfaces"])
    print(
        "[ACCD-TRAIN-SEAT] physical_rows=%s bound=%s known=%s"
        % (build_vocab._embed_rows, len(build_vocab._bound), len(build_vocab._known))
    )
    return vocab, reverse

def encode_records(records, vocab, embed_rows=None):
    """start + dense rows from face bind + end. last_identity = logical seats."""
    pad, unk, start, end = 0, 1, 2, 3
    out = []
    identities = []
    known = set(getattr(build_vocab, "_known", None) or _ACCD_TRAIN_SEAT["known_surfaces"])
    bound = dict(getattr(build_vocab, "_bound", None) or _ACCD_TRAIN_SEAT["bound"])
    try:
        enc, resolve, for_tok, face, max_seat = _accd_face_encode_api()
    except Exception as e:
        print("[ACCD-TRAIN-SEAT] face api missing", e)
        enc = None
    for rec in records or []:
        lang = (rec.get("lang") or "en") if isinstance(rec, dict) else "en"
        text = ""
        toks = []
        if isinstance(rec, dict):
            text = rec.get("text") or rec.get("content") or ""
            toks = rec.get("tokens") or []
        words = []
        if toks:
            for t in toks:
                if isinstance(t, dict):
                    w = t.get("normalized") or t.get("original") or t.get("token") or ""
                else:
                    w = str(t)
                if str(w).strip():
                    words.append(str(w).strip())
        if not words and text:
            words = [w for w in str(text).replace("\n", " ").split() if w]
        ids = [start]
        ident = ["0003"]
        for w in words:
            key = w.lower()
            if key in _ACCD_TRAIN_SEAT["surface_to_row"]:
                row = int(_ACCD_TRAIN_SEAT["surface_to_row"][key])
                logical = int(_ACCD_TRAIN_SEAT["row_to_logical"].get(row, -1))
            elif key in (vocab or {}):
                row = int(vocab[key])
                logical = int(_ACCD_TRAIN_SEAT["row_to_logical"].get(row, -1))
            else:
                # OOV at encode: face path + unk_bpe; bind densifies if training continues
                row = _accd_bind_surface(w, lang)
                logical = int(_ACCD_TRAIN_SEAT["row_to_logical"].get(row, -1))
                if enc:
                    try:
                        r = enc(w, lang, bound=bound, known_surfaces=known)
                        logical = int(r.get("seat") or logical)
                    except Exception:
                        pass
            ids.append(row)
            ident.append(logical if logical >= 0 else w)
        ids.append(end)
        ident.append("0004")
        out.append(ids)
        identities.append(ident)
    encode_records.last_identity = identities
    return out

print("[ACCD-TRAIN-SEAT] face seat wire bound: logical face -> dense rows")

