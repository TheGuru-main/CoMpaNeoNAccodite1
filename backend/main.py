import os
import hashlib
import json
import asyncio

# ACCD-TORCH-GUARD: torch is optional at import time.
# Real inference requires torch; everything else works without it.
try:
    import torch
    import torch.nn.functional as F
    TORCH_AVAILABLE = True
except ImportError:
    torch = None
    F = None
    TORCH_AVAILABLE = False
    import warnings
    warnings.warn(
        "torch not installed — model inference is disabled. "
        "Install torch on the runtime to enable generation.",
        RuntimeWarning, stacklevel=2,
    )

from fastapi import FastAPI, HTTPException, Depends, BackgroundTasks
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from typing import List, Optional, Dict, Any
from datetime import datetime

from phone_util import normalize_phone, variants
from database import engine, SessionLocal, Base
from db_models import User, Workspace, Message, APIKey
from model.ai_model import MiniCompanionAI
from auth import get_current_user, hash_password, verify_password, create_access_token, validate_phone, compute_user_cell, get_db
from api_auth import verify_api_key, rate_limiter
from tokenizer import tokenize, normalize_lang, grid_dims, supported_languages
from memory_grid import MemoryGrid
from grid_crawler import crawl as grid_crawl
from web_crawler import WebCrawler
from data_mixer import DataMixer
from prompts_manager import build_prompt
from intent_analyzer import detect_domain
from external import fetch_dictionary, fetch_news, fetch_books, fetch_elibrary, fetch_wikipedia
from symbols import recognize_symbols
from code_languages import CODE_TERMS
from search_cache import SearchCache
from memory_cache import MemoryCache
from background_training import start_background_training 
from rules import enforce_rules

def _accd_ft_filter_generated(generated: str, prompt: str = "", *, store: bool = False) -> str:
    """ACCD-GO3-FT-RESPONSE-FILTER"""
    try:
        from agent.ft_response_filter import filter_response
        out, info = filter_response(generated or "", prompt=prompt or "", store=store)
        if info.get("notes"):
            print("[ACCD-GO3-FT]", {k: info.get(k) for k in ("weight", "domains", "notes")})
        return out
    except Exception as e:
        print("[ACCD-GO3-FT] skip", type(e).__name__, e)
        return generated or ""

# BUBBLE-REMOVED: module not present in Accodite fork
from word_understanding import WordUnderstanding
from summary import generate_summary as generate_ai_summary
from follow_up import generate_follow_ups
from message import send_message, get_conversations, get_messages_between, DirectMessage

# ACCD-INTEGRATION
from integration import (
    run_job as _run_job,
    bootstrap as accd_bootstrap,
    handle_message as accd_handle_message,
    verify_and_frame as accd_verify_and_frame,
)

app = FastAPI(title="CoMpaNeoN AI", version="1.0.0")

# ACCD-ROOMS
try:
    from rooms import router as _rooms_router
    app.include_router(_rooms_router)
    print("[ACCD] rooms router mounted at /rooms/*")
except Exception as _e:
    print(f"[ACCD] rooms router not mounted: {_e}")

try:
    from admin import router as _admin_router
    app.include_router(_admin_router)
    print("[ACCD] admin router mounted at /admin/*")
except Exception as _e:
    print(f"[ACCD] admin router not mounted: {_e}")

try:
    from rooms import contacts_router as _contacts_router
    app.include_router(_contacts_router)
    print("[ACCD] contacts router mounted at /contacts/*")
except Exception as _e:
    print(f"[ACCD] contacts router not mounted: {_e}")

try:
    from org_rooms import router as _org_rooms_router
    app.include_router(_org_rooms_router)
    print("[ACCD] org rooms router mounted at /orgs/{id}/rooms")
except Exception as _e:
    print(f"[ACCD] org rooms router not mounted: {_e}")

try:
    from uploads import router as _uploads_router
    app.include_router(_uploads_router)
    print("[ACCD] uploads router mounted at /uploads/*")
except Exception as _e:
    print(f"[ACCD] uploads router not mounted: {_e}")

try:
    from search import router as _search_router
    app.include_router(_search_router)
    print("[ACCD] search router mounted at /search")
except Exception as _e:
    print(f"[ACCD] search router not mounted: {_e}")

# WEIGHTS-RELAY
try:
    from weights_relay import router as _weights_router
    app.include_router(_weights_router)
    print("[ACCD] weights relay mounted at /weights/*")
except Exception as _e:
    print(f"[ACCD] weights relay not mounted: {_e}")

_cors_origins = [
    o.strip() for o in (os.getenv("ACCD_CORS_ORIGINS") or os.getenv("CORS_ORIGINS") or "").split(",")
    if o.strip()
]
if not _cors_origins:
    # development default: permissive; production should set ACCD_CORS_ORIGINS
    _env = (os.getenv("ENV") or os.getenv("ACCD_ENV") or "development").lower()
    if _env in ("production", "prod", "staging"):
        _cors_origins = []  # must set explicitly
    else:
        _cors_origins = ["*"]
# ACCD-CORS: production must set ACCD_CORS_ORIGINS (comma-separated full origins)
_cors_list = _cors_origins or ["https://localhost"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_list,
    allow_credentials=True if "*" not in _cors_list else False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Requested-With", "X-API-Key", "Accept"],
    expose_headers=["X-Request-Id"],
)

device = (torch.device("cuda" if torch.cuda.is_available() else "cpu") if TORCH_AVAILABLE else "cpu")

# Global components
model: Optional[MiniCompanionAI] = None
tokenizer_vocab: Optional[Dict[str, int]] = None
reverse_vocab: Optional[Dict[int, str]] = None

try:
    from memory.shared_grid import bootstrap_shared_grid, get_shared_grid as strict_grid
    memory = bootstrap_shared_grid(create_if_missing=True)
except Exception as _sg_err:
    print("[main] shared grid bootstrap:", type(_sg_err).__name__, _sg_err)
    try:
        from integration import get_shared_grid
        memory = get_shared_grid()
    except Exception:
        memory = None
    if memory is None:
        raise RuntimeError(
            "Shared MemoryGrid required at startup — check ACCD_GRID_PATH / B2 / seed"
        ) from _sg_err
try:
    from memory.memory_grid import set_process_grid
    set_process_grid(memory)
except Exception:
    try:
        from memory_grid import set_process_grid
        set_process_grid(memory)
    except Exception:
        pass
mixer = DataMixer()
try:
    web_crawler = WebCrawler(memory, data_mixer=mixer)
except TypeError:
    web_crawler = WebCrawler(memory)
search_cache = SearchCache(ttl_seconds=300)
memory_cache = MemoryCache()
# Always bind WordUnderstanding to the shared process grid
word_understanding = WordUnderstanding(memory)

# Load model if exists — paths independent of process CWD
_BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
_MODEL_DATA_DIR = os.environ.get("ACCD_MODEL_DIR") or os.environ.get("MODEL_DATA_DIR") or _BACKEND_DIR
# Also accept Colab /content artifacts and repo root
_MODEL_SEARCH_DIRS = [
    _MODEL_DATA_DIR,
    _BACKEND_DIR,
    os.path.join(_BACKEND_DIR, ".."),
    "/content",
    os.getcwd(),
]

def _find_model_asset(name: str) -> str:
    for d in _MODEL_SEARCH_DIRS:
        if not d:
            continue
        cand = os.path.join(d, name)
        if os.path.isfile(cand):
            return cand
    return name  # fall back to relative name for error messages



def load_model_if_exists():
    """Platform weights from ACCD_MODEL_DIR (HF pull). Size/geometry from checkpoint — not fixed 8192."""
    global model, tokenizer_vocab, reverse_vocab

    vocab_path = _find_model_asset("tokenizer_vocab.json")
    weights_path = (
            _find_model_asset("companion_model_int8.pth")
            or _find_model_asset("companion_model_fp16.pth")
            or _find_model_asset("companion_model.pth")
        )  # ACCD-M6-INT8-PATH
    if not os.path.isfile(weights_path):
        weights_path = _find_model_asset(
            os.environ.get("ACCD_HF_WEIGHTS") or "companion_model_fp16.pth"
        )
    if not os.path.isfile(weights_path):
        weights_path = _find_model_asset("companion_model_fp16.pth")

    if os.path.isfile(vocab_path):
        with open(vocab_path, "r", encoding="utf-8") as f:
            data = json.load(f)
            tokenizer_vocab = data.get("vocab") or data
            rev = data.get("reverse") or {}
            if rev:
                reverse_vocab = {int(k): v for k, v in rev.items()}
            else:
                reverse_vocab = {
                    int(v): k for k, v in tokenizer_vocab.items()
                    if isinstance(v, int)
                }
        print(f"[ACCD] vocab loaded from {vocab_path} size={len(tokenizer_vocab)}")
        # ACCD-M6-SEAT-META-RESTORE
        try:
            _sm = data.get("seat_meta") if isinstance(data, dict) else None
            if _sm:
                tokenizer_vocab["_seat_meta"] = _sm
                try:
                    from training import train as _T
                    if hasattr(_T, "build_vocab"):
                        _T.build_vocab._logical_to_row = dict(_sm.get("logical_to_row") or {})
                        _T.build_vocab._bound = dict(_sm.get("bound") or {})
                        _T.build_vocab._known = set(_sm.get("known") or [])
                        if _sm.get("embed_rows"):
                            _T.build_vocab._embed_rows = int(_sm["embed_rows"])
                except Exception as _se:
                    print("[ACCD] seat_meta train bind", type(_se).__name__, _se)
                print("[ACCD] seat_meta restored keys", list(_sm.keys()) if isinstance(_sm, dict) else type(_sm))
        except Exception as _sme:
            print("[ACCD] seat_meta restore skip", type(_sme).__name__, _sme)

        # ACCD-P0-SEAT-META restore TRAIN-SEAT maps for encode parity
        try:
            _sm = data.get("seat_meta") if isinstance(data, dict) else None
            if _sm:
                try:
                    from training import train as _T
                    if hasattr(_T, "build_vocab"):
                        if _sm.get("logical_to_row") is not None:
                            _T.build_vocab._logical_to_row = _sm["logical_to_row"]
                        if _sm.get("bound") is not None:
                            _T.build_vocab._bound = _sm["bound"]
                        if _sm.get("known") is not None:
                            _T.build_vocab._known = set(_sm["known"]) if not isinstance(_sm["known"], set) else _sm["known"]
                        print("[ACCD] seat_meta restored", len(getattr(_T.build_vocab, "_bound", {}) or {}))
                except Exception as _se:
                    print("[ACCD] seat_meta restore skip", _se)
        except Exception:
            pass

    else:
        tokenizer_vocab = {"0000": 0, "0001": 1, "0002": 2, "0003": 3, "0004": 4}
        reverse_vocab = {0: "0000", 1: "0001", 2: "0002", 3: "0003", 4: "0004"}
        print("[ACCD] vocab missing; markers only")

    if os.path.isfile(weights_path) and TORCH_AVAILABLE:
        try:
            raw = torch.load(weights_path, map_location=device)
            state = raw
            if isinstance(raw, dict):
                if "model_state_dict" in raw:
                    state = raw["model_state_dict"]
                elif "state_dict" in raw:
                    state = raw["state_dict"]
            if isinstance(state, dict):
                cleaned = {}
                for k, v in state.items():
                    nk = k[6:] if k.startswith("module.") else k
                    cleaned[nk] = v
                state = cleaned

            # Geometry from checkpoint (tiny open-chain: e.g. [V, 32])
            vocab_size = None
            d_model_ck = None
            for k, v in (state.items() if isinstance(state, dict) else []):
                if "token_embedding" in k and hasattr(v, "shape") and len(v.shape) == 2:
                    vocab_size = int(v.shape[0])
                    d_model_ck = int(v.shape[1])
                    break
            if not vocab_size:
                raise RuntimeError("no token_embedding in checkpoint")

            # ACCD-P0-CPU-SAFE-LOAD: geometry from checkpoint, not env defaults
            d_model = int(os.environ.get("ACCD_D_MODEL") or d_model_ck or 32)
            d_ff = int(os.environ.get("ACCD_D_FF") or 0) or None
            n_layers = int(os.environ.get("ACCD_N_LAYERS") or 0) or None
            n_heads = int(os.environ.get("ACCD_N_HEADS") or 0) or None
            n_kv_heads = None
            try:
                if "blocks.0.ff.0.weight" in state:
                    d_ff = int(state["blocks.0.ff.0.weight"].shape[0])
                layer_ids = set()
                for k in state:
                    if k.startswith("blocks.") and k.split(".")[1].isdigit():
                        layer_ids.add(int(k.split(".")[1]))
                if layer_ids:
                    n_layers = max(layer_ids) + 1
                if "head_segment_map" in state and hasattr(state["head_segment_map"], "numel"):
                    n_heads = int(state["head_segment_map"].numel())
                # GQA: k_linear out = n_kv_heads * head_dim
                if "blocks.0.attn.k_linear.weight" in state and d_model:
                    k_out = int(state["blocks.0.attn.k_linear.weight"].shape[0])
                    # infer after n_heads known
            except Exception as _g:
                print("[ACCD] geometry infer partial", _g)
            if not n_layers:
                n_layers = 2
            if not d_ff:
                d_ff = 128
            if not n_heads:
                if d_model == 2800:
                    try:
                        from model.head_router import TOTAL_HEADS
                        n_heads = int(TOTAL_HEADS)
                    except Exception:
                        n_heads = 4
                elif d_model % 20 == 0 and (d_model // 20) % 2 == 0:
                    n_heads = d_model // 20
                else:
                    n_heads = 4
            if d_model % n_heads != 0 or (d_model // n_heads) % 2 != 0:
                for cand in (n_heads, 4, 2, 8, 16):
                    if cand and d_model % cand == 0 and (d_model // cand) % 2 == 0:
                        n_heads = cand
                        break
            try:
                if "blocks.0.attn.k_linear.weight" in state:
                    k_out = int(state["blocks.0.attn.k_linear.weight"].shape[0])
                    head_dim = d_model // n_heads
                    if head_dim > 0 and k_out % head_dim == 0:
                        n_kv_heads = k_out // head_dim
            except Exception:
                n_kv_heads = None
            if os.environ.get("ACCD_LOW_RAM", "0") in ("1", "true", "True") or str(device) == "cpu":
                try:
                    import torch as _t
                    _t.set_num_threads(int(os.environ.get("ACCD_TORCH_THREADS", "1")))
                except Exception:
                    pass
            # CPU: cast fp16 weights to float32 before load
            if str(device) == "cpu" and isinstance(state, dict):
                for _k, _v in list(state.items()):
                    if hasattr(_v, "dtype") and str(_v.dtype) == "torch.float16":
                        state[_k] = _v.float()
            print(
                f"[ACCD] building MiniCompanionAI vocab={vocab_size} "
                f"d_model={d_model} heads={n_heads} kv={n_kv_heads} layers={n_layers} d_ff={d_ff}"
            )
            _kw = dict(vocab_size=vocab_size, d_model=d_model, n_heads=n_heads, n_layers=n_layers, d_ff=d_ff)
            try:
                import inspect
                if "n_kv_heads" in inspect.signature(MiniCompanionAI.__init__).parameters:
                    _kw["n_kv_heads"] = n_kv_heads
            except Exception:
                pass
            model = MiniCompanionAI(**_kw)
            missing, unexpected = model.load_state_dict(state, strict=False)
            if missing:
                print("[ACCD] load missing keys sample", list(missing)[:5])
            if unexpected:
                print("[ACCD] load unexpected keys sample", list(unexpected)[:5])
            model.to(device)
            if os.environ.get("ACCD_MODEL_HALF", "0") in ("1", "true", "True") and str(device) != "cpu":
                try:
                    model = model.half()
                except Exception as _h:
                    print("[ACCD] half skip", _h)
            model.eval()
            # ACCD-P0: dynamic INT8 on CPU / low RAM when not already int8 checkpoint
            if (
                str(device) == "cpu"
                or os.environ.get("ACCD_LOW_RAM", "0") in ("1", "true", "True")
            ) and os.environ.get("ACCD_CPU_INT8", "1") in ("1", "true", "True"):
                try:
                    import torch as _tq
                    model = _tq.ao.quantization.quantize_dynamic(
                        model, { _tq.nn.Linear }, dtype=_tq.qint8
                    )
                    print("[ACCD] CPU dynamic int8 applied")
                except Exception as _q:
                    print("[ACCD] int8 quant skip", type(_q).__name__, _q)
            # expose for encode (open-chain size, not 8192)
            os.environ["ACCD_EMBED_ROWS"] = str(vocab_size)
            print(
                f"[ACCD] model loaded from {weights_path} "
                f"vocab_size={vocab_size} d_model={d_model} device={device}"
            )
        except Exception as e:
            model = None
            print(f"[ACCD] model load failed: {type(e).__name__}: {e}")
    else:
        model = None
        if not TORCH_AVAILABLE:
            print("[ACCD] model not loaded: torch unavailable")
        else:
            print(
                f"[ACCD] model weights not found "
                f"(searched {_MODEL_SEARCH_DIRS}) path={weights_path!r}"
            )


def reload_model_if_exists():
    """Reload the model from disk. Called by the weights relay."""
    global model, tokenizer_vocab, reverse_vocab
    try:
        load_model_if_exists()
        return {"ok": True, "model": type(model).__name__ if model else None}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}

def _rate_client_id(user=None, request=None) -> str:
    try:
        if user is not None and getattr(user, "id", None):
            return f"user:{user.id}"
    except Exception:
        pass
    try:
        if request is not None and getattr(request, "client", None):
            return f"ip:{request.client.host}"
    except Exception:
        pass
    return "anonymous"

def model_readiness() -> dict:
    """Separate liveness from inference readiness."""
    return {
        "torch_available": bool(TORCH_AVAILABLE),
        "model_loaded": model is not None,
        "vocab_size": len(tokenizer_vocab) if tokenizer_vocab else 0,
        "model_dir": _MODEL_DATA_DIR,
        "ready": bool(TORCH_AVAILABLE and model is not None and tokenizer_vocab and len(tokenizer_vocab) > 4),
    }


try:
    from model.weight_resolve import ensure_platform_weights_from_hf
    ensure_platform_weights_from_hf()
except Exception as _wboot:
    print("[ACCD] platform weights HF:", type(_wboot).__name__, _wboot)

load_model_if_exists()
# ACCD-STARTUP-READY
try:
    _rd = model_readiness()
    print("[ACCD] readiness", _rd)
    if not _rd.get("ready"):
        print("[ACCD] WARNING: inference not ready — set ACCD_MODEL_DIR and deploy companion_model.pth + tokenizer_vocab.json")
except Exception as _re:
    print("[ACCD] readiness check skip", _re)

# ACCD-INTEGRATION: build pipeline singletons (idempotent)
try:
    accd_bootstrap(root=os.path.dirname(os.path.abspath(__file__)) + "/..")
except Exception as _accd_boot_err:
    print(f"[ACCD] bootstrap error: {type(_accd_boot_err).__name__}: {_accd_boot_err}")

# Helpers

# ACCD-ENCODE-ALIGN: same embed seats as training (chain identity → row)
def _accd_embed_rows() -> int:
    return max(8, int(os.environ.get("ACCD_EMBED_ROWS", "8192")))

def _accd_token_to_row(token_str: str, lang: str = "en") -> int:
    """Map surface token to embed row; train-compatible chain fingerprint."""
    try:
        from training.train import letter_chain_id, chain_to_row, EMBED_ROWS
        cid = letter_chain_id(token_str, lang)
        if cid is None or int(cid) < 0:
            return int(tokenizer_vocab.get("<unk>", 1)) if tokenizer_vocab else 1
        return int(chain_to_row(int(cid), int(os.environ.get("ACCD_EMBED_ROWS", EMBED_ROWS))))
    except Exception:
        pass
    if not tokenizer_vocab:
        return 1
    if token_str in tokenizer_vocab:
        return int(tokenizer_vocab[token_str])
    return int(tokenizer_vocab.get("<unk>", 1))

def encode_text(text: str, lang: str = "en") -> List[int]:
    """Encode like train: each token → chain identity → embed row (not string-only vocab)."""
    tokens = tokenize(text, lang)
    tv = tokenizer_vocab or {}
    start_id = int(tv.get("0003", tv.get("<start>", 2)))
    end_id = int(tv.get("0004", tv.get("<end>", 3)))
    ids = [start_id]
    for t in tokens:
        if not isinstance(t, dict):
            continue
        word = (t.get("stem") or t.get("original") or t.get("normalized") or "")
        word = str(word).strip()
        if not word:
            continue
        # Prefer chain→row (train). Vocab string hit is only a soft alias.
        row = _accd_token_to_row(word, lang)
        ids.append(int(row))
    ids.append(end_id)
    # Budget: leave room for generation inside model max context
    try:
        max_ctx = int(os.environ.get("ACCD_MAX_CTX", "4096"))
        gen_budget = int(os.environ.get("ACCD_GEN_BUDGET", "256"))
        max_prompt = max(32, max_ctx - gen_budget)
        if len(ids) > max_prompt:
            # keep <start> + tail + <end>
            core = ids[1:-1][-(max_prompt - 2):]
            ids = [start_id] + core + [end_id]
            print(f"[ACCD] encode_text truncated prompt_tokens={len(ids)} max_prompt={max_prompt}")
    except Exception:
        pass
    print(f"[ACCD] encode_text prompt_tokens={len(ids)}")
    return ids




def decode_ids(ids: List[int]) -> str:
    return ' '.join([reverse_vocab.get(i, '<unk>') for i in ids if i not in {0,2,3}])

def get_context_from_memory_LEGACY_UNUSED(query: str) -> str:
    # ACCD-A10-DEAD: was shared-grid; do not call: never invent empty grid for retrieval
    """
    Central retrieval before generate / stream:
    shared MemoryGrid → GridCrawler root → context text.
    Falls back to WordUnderstanding if crawl path fails.
    """
    q = (query or "").strip()
    if not q:
        return ""

    # 1) Prefer package-level rooter (save/load + shared grid)
    try:
        try:
            from memory.memory_grid import (
                root_query_for_context,
                get_process_grid,
                load_grid,
            )
        except ImportError:
            from memory_grid import (
                root_query_for_context,
                get_process_grid,
                load_grid,
            )
        grid = get_process_grid()
        if grid is not None and not getattr(grid, "documents", None):
            try:
                load_grid()
            except Exception:
                pass
        ctx = root_query_for_context(q) or ""
        if ctx.strip():
            return ctx
    except Exception as e:
        print("[memory] root_query_for_context skipped:", type(e).__name__, e)

    # 2) GridCrawler crawl_query on shared grid (correct API)
    try:
        try:
            from grid_crawler import crawl_query
        except ImportError:
            from memory.grid_crawler import crawl_query
        # ACCD-A3-INSTANCE-RAG: crawl tenant instance only (not platform seed grid)
        grid = None
        try:
            from memory.instance_grid import load_instance_grid, resolve_instance_owner, crawl_instance_context
            owner = resolve_instance_owner(
                phone=str(os.environ.get("ACCD_RAG_PHONE") or ""),
                org_phone=str(os.environ.get("ACCD_RAG_ORG_PHONE") or ""),
                room_kind=str(os.environ.get("ACCD_RAG_ROOM_KIND") or ""),
            )
            # prefer explicit context string if crawl helper works
            _ctx = crawl_instance_context(q, owner, lang="en", limit=32)
            if _ctx:
                return _ctx
            grid = load_instance_grid(owner, create_if_missing=True)
        except Exception as _ig:
            print("[memory] instance RAG:", type(_ig).__name__, _ig)
            grid = None
        if grid is None:
            grid = memory  # process grid may be instance-bound at request; not platform write
        raw = crawl_query(grid, q, lang="en", limit=32)
        candidates = []
        if isinstance(raw, dict):
            candidates = raw.get("candidates") or raw.get("full_query") or []
        elif isinstance(raw, list):
            candidates = raw
        parts = []
        seen = set()
        for c in (candidates or [])[:32]:
            if not isinstance(c, dict):
                continue
            doc_id = c.get("doc_id")
            t = c.get("text") or c.get("original") or c.get("snippet") or ""
            if doc_id is not None and hasattr(grid, "documents"):
                doc = grid.documents.get(int(doc_id))
                if isinstance(doc, dict) and doc.get("text"):
                    t = doc["text"]
            t = (t or "").strip()
            if t and t not in seen:
                seen.add(t)
                parts.append(t[:800])
        if parts:
            return "\n\n".join(parts)
    except Exception as e:
        print("[memory] crawl_query skipped:", type(e).__name__, e)

    # 3) Legacy word understanding on the same memory object
    try:
        wu = word_understanding.get_context(q)
        if isinstance(wu, dict):
            return (wu.get("context") or "") or ""
        return (wu or "") if isinstance(wu, str) else ""
    except Exception:
        return ""

def generate_from_prompt(prompt: str, max_len: int, temperature: float) -> str:
    try:
        from prompts.prompts_manager import accd_apply_tool_routing_prompt
        prompt = accd_apply_tool_routing_prompt(prompt)
    except Exception:
        try:
            from agent.tool_dispatch_prompt import append_tool_branches
            prompt = append_tool_branches(prompt)
        except Exception:
            pass

    if not TORCH_AVAILABLE:
        # FALLBACK-MSG: clear placeholder so the UI doesn't look like
        # the AI is echoing the user's input back
        return (
            "[Accodite is not yet trained on this instance. "
            "Once a training run finishes on a host with torch and the "
            "weights are loaded, this space will hold the model's response.]"
        )
    # MODEL-NONE-FALLBACK
    if model is None or tokenizer_vocab is None:
        return (
            "[Accodite is not yet trained on this instance. "
            "Once a model has been trained and the weights loaded, "
            "this space will hold the model's response.]"
        )
    if model is not None and tokenizer_vocab is not None:
        input_ids = torch.tensor([encode_text(prompt)], dtype=torch.long).to(device)
        output_ids = []
        with torch.no_grad():
            for _ in range(max_len):
                logits = model(input_ids)[0, -1, :] / temperature
                probs = F.softmax(logits, dim=-1)
                next_id = torch.multinomial(probs, 1).item()
                output_ids.append(next_id)
                input_ids = torch.cat([input_ids, torch.tensor([[next_id]], device=device)], dim=1)
                if next_id == tokenizer_vocab.get("<end>", 3):
                    break
        return decode_ids(output_ids)
    else:
        return prompt

# Pydantic models

class SignupRequest(BaseModel):
    # Matches your db_models.py max capacity of 255
    full_name: str = Field(..., min_length=2, max_length=255)
    
    # Enforces standard international telephone number constraints (7 to 20 characters)
    phone: str = Field(..., min_length=7, max_length=15)
    
    password: str = Field(..., min_length=6, max_length=100)
    language: str = Field("en", max_length=10)
    
    # Adjusted to max_length=100 to safely match the database field layout
    country: str = Field("Nigeria", max_length=100)
    temperament: str = Field("sanguine", max_length=20)

class LoginRequest(BaseModel):
    phone: str = Field(..., min_length=7, max_length=15)
    password: str = Field(..., min_length=6, max_length=100)


class WorkspaceCreate(BaseModel):
    first_message: str = Field(..., min_length=1)
    project_name: Optional[str] = Field(default=None, max_length=255)

class MessageRequest(BaseModel):
    content: str

class GenerateRequest(BaseModel):
    prompt: str
    max_len: int = 500
    temperature: float = 0.8
    workspace_name: Optional[str] = ""
    conversation_history: Optional[str] = ""
    temperament: str = "sanguine"
    # ACCD-MARATHON: instance grid + room scope (phone resolved server-side)
    org_id: Optional[str] = None
    workspace_id: Optional[str] = None
    room_id: Optional[str] = None
    ref_message_id: Optional[str] = None  # slide/reply target

class ResearchRequest(BaseModel):
    query: str

class CrawlRequest(BaseModel):
    url: str

class TrainRequest(BaseModel):
    epochs: int = 1           # manual trigger default; pass more for a long run
    batch_size: int = 8
    max_texts: int = 500      # cap on grid documents pulled per run
    lr: float = 3e-4
    label: str = "manual"     # free-form tag for trace logging

class PredictRequest(BaseModel):
    text: str
    top_k: int = 5

class SummaryRequest(BaseModel):
    text: str

class FollowUpRequest(BaseModel):
    query: str
    answer: str

class DirectMessageRequest(BaseModel):
    recipient_phone: str
    content: str


# ==============================================================================
# AUTH ENDPOINTS
# ==============================================================================

@app.post("/auth/signup")
async def signup(req: SignupRequest):
    db = SessionLocal()
    try:
        # Maps full country name selections from your HTML form into 2-letter ISO codes for validation
        country_mapping = {
            "Nigeria": "NG", "Ghana": "GH", "Kenya": "KE", "South Africa": "ZA",
            "Egypt": "EG", "Ethiopia": "ET", "Morocco": "MA", "Cameroon": "CM",
            "Ivory Coast": "CI", "Uganda": "UG", "United States": "US", 
            "United Kingdom": "GB", "India": "IN", "Canada": "CA", "Australia": "AU",
            "Germany": "DE", "France": "FR", "China": "CN", "Brazil": "BR", 
            "United Arab Emirates": "AE"
        }
        
        # Check if it's already a 2-letter fallback code, otherwise map it
        if len(req.country) == 2:
            country_code = req.country.upper()
        else:
            country_code = country_mapping.get(req.country, "NG")

        if not validate_phone(req.phone, country_code):
            raise HTTPException(400, "Invalid phone number.")
            
        # PHONE-NORM: canonicalize before duplicate check + insert
        req.phone = normalize_phone(req.phone, default_country="NG") or req.phone
        existing = db.query(User).filter(User.phone == req.phone).first()
        if existing:
            raise HTTPException(400, "Phone already registered")
            
        hashed = hash_password(req.password)
        start_row, start_col = compute_user_cell(req.full_name, req.phone)
        
        # SIGNUP-FIELDS: set all required columns explicitly
        import uuid as _uuid
        personal_ai_uid = f"user-{_uuid.uuid4().hex[:12]}"
        new_user = User(
            full_name=req.full_name,
            phone=req.phone,
            password_hash=hashed,
            language=req.language,
            country=req.country,
            temperament=req.temperament,
            start_row=start_row,
            start_col=start_col,
            account_type="regular",
            personal_ai_uid=personal_ai_uid,
        )
        db.add(new_user)
        db.commit()
        db.refresh(new_user)
        # ACCD: personal instance grid keyed by phone UID (not DB UUID)
        grid_info = {"ok": False, "path": None, "error": None}
        try:
            from memory.instance_grid import OwnerRef, create_instance_grid, grid_path
            from memory.owner_identity import phone_uid
            _pu = phone_uid(new_user.phone)
            if not _pu:
                raise RuntimeError("phone_uid empty after normalize")
            owner = OwnerRef("user", _pu)
            gp = create_instance_grid(
                owner,
                platform_version=int(os.environ.get("ACCD_PLATFORM_GRID_VERSION") or "1"),
                allow_empty_if_no_platform=False,
            )
            grid_info = {"ok": True, "path": str(gp), "owner": owner.key}
            print(f"[ACCD-SIGNUP] instance grid ready {owner.key} -> {gp}")
            try:
                from memory.b2_grid_layout import publish_instance_grid_file
                from pathlib import Path as _P
                _gpp = str(gp)
                if _P(_gpp).is_file():
                    _bg = publish_instance_grid_file("user", _pu, _gpp)
                    grid_info["b2_grid"] = _bg
                    print("[ACCD-SIGNUP] b2 grid", _bg)
            except Exception as _bgerr:
                print("[ACCD-SIGNUP] b2 grid", type(_bgerr).__name__, _bgerr)
            try:
                from model.weight_resolve import ensure_platform_weights_from_hf, publish_instance_weights_to_b2
                ensure_platform_weights_from_hf()
                _pw = publish_instance_weights_to_b2("user", _pu)
                print("[ACCD-SIGNUP] instance weights", _pw)
            except Exception as _uw:
                print("[ACCD-SIGNUP] instance weights:", type(_uw).__name__, _uw)
        except Exception as _ug:
            grid_info["error"] = f"{type(_ug).__name__}: {_ug}"
            print(f"[ACCD-SIGNUP] user instance grid: {grid_info['error']}")
        token = create_access_token(str(new_user.id))
        return {
            "access_token": token,
            "user": {
                "id": str(new_user.id),
                "full_name": new_user.full_name,
                "start_row": start_row,
                "phone": new_user.phone,
            },
            "instance_grid": grid_info,
        }
    finally:
        db.close()

# ACCD-ORG: org create + join
class OrgCreateRequest(BaseModel):
    # ORG-EXTRAS
    phone: str = Field(..., min_length=5, max_length=32)
    password: str = Field(..., min_length=6, max_length=200)
    org_name: str = Field(..., min_length=2, max_length=255)
    org_email: Optional[str] = None
    country: str = "Nigeria"
    org_type: str = "software"          # software | healthcare | school | other
    goals: str = ""                     # free text
    ai_temperament: str = "sanguine"    # AI personality for the org brain
    language: str = "en"


class OrgJoinRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=255)
    phone: str = Field(..., min_length=5, max_length=32)
    password: str = Field(..., min_length=6, max_length=200)
    worker_credential: str = Field(..., min_length=3, max_length=255)
    department: str = Field(..., min_length=1, max_length=100)
    role: str = "member"  # must be in org live_roles enabled keys
    title: Optional[str] = None
    language: str = "en"


@app.post("/auth/org/create")
async def org_create(req: OrgCreateRequest):
    """Create an org + admin user. Credential is orgname:orgphone:workerid."""
    import uuid as _uuid
    import secrets as _secrets
    from db_models import User, Organization
    from org.roles import ROLE_CEO

    db = SessionLocal()
    try:
        req.phone = normalize_phone(req.phone, default_country="NG") or req.phone
        if db.query(User).filter(User.phone == req.phone).first():
            raise HTTPException(400, "phone already registered")

        # ACCD: organizations.email is unique — fail clear 400, not 500
        _email = (req.org_email or "").strip().lower() or None
        if _email:
            existing_org = db.query(Organization).filter(Organization.email == _email).first()
            if existing_org is not None:
                raise HTTPException(
                    400,
                    f"org email already registered ({_email}). "
                    "Use a different email, or log in to the existing organization.",
                )
        if db.query(Organization).filter(Organization.phone == req.phone).first():
            raise HTTPException(400, "org phone already registered — use a different phone or join the existing org")

        # NO-AUTO-CRED: placeholder brain uid. The real credential is
        # generated by the admin in the dashboard; that becomes ai_uid.
        org_uid = f"org-pending-{_secrets.token_hex(6)}"
        start_row, start_col = compute_user_cell(req.org_name, req.phone)

        admin_user = User(
            id=_uuid.uuid4(),
            full_name=req.org_name,
            phone=req.phone,
            password_hash=hash_password(req.password),
            language=req.language,
            country=req.country,
            temperament=req.ai_temperament,
            start_row=start_row,
            start_col=start_col,
            account_type="admin",
            personal_ai_uid=f"user-{_uuid.uuid4().hex[:12]}",
        )
        db.add(admin_user)
        db.flush()

        settings_blob = {
            "org_type": req.org_type,
            "goals": req.goals,
            "ai_temperament": req.ai_temperament,
        }
        org = Organization(
            id=_uuid.uuid4(),
            name=req.org_name,
            slug=org_uid,                     # reused column, now holds the uid
            email=req.org_email,
            phone=req.phone,                  # org phone == admin phone
            country=req.country,
            language=req.language,
            settings=settings_blob,
            ai_uid=org_uid,
            start_row=start_row,
            start_col=start_col,
        )
        db.add(org)
        db.flush()

        # ADMIN-MEMBERSHIP: the admin must have a membership row for
        # /auth/me, hasOrg, and /admin/* to work.
        from db_models import OrganizationMembership
        admin_membership = OrganizationMembership(
            id=_uuid.uuid4(),
            user_id=admin_user.id,
            organization_id=org.id,
            role="ceo",
            department="Administration",
            title="Founder",
            # Unique per admin+org — empty string violates UNIQUE index
            credential_hash=hashlib.sha256(
                f"admin:{admin_user.id}:{org.id}".encode("utf-8")
            ).hexdigest(),
            credential_active=True,
        )
        db.add(admin_membership)

        try:
            from org.departments import create_department_room
            create_department_room(
                session=db,
                organization_id=str(org.id),
                department_name="Administration",
                created_by=str(admin_user.id),
            )
        except Exception as e:
            print(f"[ACCD-ORG] dept setup skipped: {type(e).__name__}: {e}")

        db.commit()
        # ACCD: org instance grid from platform snapshot (disk + optional B2 layout)
        try:
            from memory.instance_grid import OwnerRef, create_instance_grid, grid_path
            from memory.owner_identity import phone_uid
            _org_phone = phone_uid(getattr(org, "phone", None) or req.phone)
            owner = OwnerRef("org", _org_phone)
            try:
                gp = create_instance_grid(owner, platform_version=int(os.environ.get("ACCD_PLATFORM_GRID_VERSION") or "1"), allow_empty_if_no_platform=False)
                print(f"[ACCD-ORG] instance grid ready {owner.key} -> {gp}")
                try:
                    from model.weight_resolve import ensure_platform_weights_from_hf, publish_instance_weights_to_b2
                    ensure_platform_weights_from_hf()
                    _op = getattr(owner, "id", None) or _org_phone
                    _pw = publish_instance_weights_to_b2("org", str(_op))
                    print("[ACCD-ORG] instance weights", _pw)
                except Exception as _ow:
                    print("[ACCD-ORG] instance weights:", type(_ow).__name__, _ow)
            except TypeError:
                gp = create_instance_grid(owner, platform_version=1, allow_empty_if_no_platform=False)
                print(f"[ACCD-ORG] instance grid ready {owner.key} -> {gp}")
            except Exception as _cg:
                print(f"[ACCD-ORG] create_instance_grid: {type(_cg).__name__}: {_cg}")
            try:
                from memory.b2_grid_layout import publish_instance_grid_file
                gp = grid_path(owner)
                if gp.is_file():
                    publish_instance_grid_file("org", _org_phone, str(gp))
            except Exception as _b2:
                print(f"[ACCD-ORG] b2 instance publish: {type(_b2).__name__}: {_b2}")
        except Exception as _ig:
            print(f"[ACCD-ORG] instance grid skipped: {type(_ig).__name__}: {_ig}")
        token = create_access_token(str(admin_user.id))
        return {
            "access_token": token,
            "user": {
                "id": str(admin_user.id),
                "phone": admin_user.phone,
                "full_name": admin_user.full_name,
                "role": ROLE_CEO,
            },
            "org": {
                "id": str(org.id),
                "name": org.name,
                "ai_uid": org.ai_uid,
            },
        }
    except HTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        from sqlalchemy.exc import IntegrityError
        if isinstance(e, IntegrityError):
            msg = str(getattr(e, "orig", e))
            if "ix_organizations_email" in msg or "organizations_email" in msg:
                raise HTTPException(400, "org email already registered — use a different email") from e
            if "phone" in msg.lower() and "unique" in msg.lower():
                raise HTTPException(400, "phone already registered") from e
            raise HTTPException(400, f"database conflict: {msg[:200]}") from e
        print(f"[ACCD-ORG] create failed: {type(e).__name__}: {e}")
        raise HTTPException(500, f"org create failed: {type(e).__name__}") from e
    finally:
        db.close()




# ACCD-LIVE-ROLES: admin configures; workers pick at signup
@app.get("/orgs/{org_id}/roles")
async def org_list_roles(org_id: str, user=Depends(get_current_user)):
    from db_models import Organization
    from org.live_roles import get_org_roles
    db = SessionLocal()
    try:
        org = db.query(Organization).filter(Organization.id == org_id).first()
        if not org:
            raise HTTPException(404, "org not found")
        return {"ok": True, "roles": get_org_roles(org)}
    finally:
        db.close()


@app.put("/orgs/{org_id}/roles")
async def org_set_roles(org_id: str, body: dict, user=Depends(get_current_user)):
    from db_models import Organization, OrganizationMembership
    from org.live_roles import set_org_roles, get_org_roles
    from org.roles import ROLE_CEO, ROLE_OWNER, can_write_ltm
    db = SessionLocal()
    try:
        org = db.query(Organization).filter(Organization.id == org_id).first()
        if not org:
            raise HTTPException(404, "org not found")
        mem = db.query(OrganizationMembership).filter(
            OrganizationMembership.organization_id == org.id,
            OrganizationMembership.user_id == user.id,
            OrganizationMembership.credential_active == True,
        ).first()
        role = getattr(mem, "role", None) if mem else None
        if role not in (ROLE_CEO, ROLE_OWNER, "ceo", "owner", "admin") and not (role and can_write_ltm(role)):
            raise HTTPException(403, "only org admin/ceo can edit live roles")
        set_org_roles(org, body.get("roles") or [])
        db.add(org)
        db.commit()
        return {"ok": True, "roles": get_org_roles(org)}
    finally:
        db.close()


@app.get("/auth/org/roles_by_credential")
async def roles_by_credential(worker_credential: str):
    """Public-ish: worker signup UI lists enabled roles for an org credential."""
    from db_models import Organization
    from org.live_roles import get_org_roles
    db = SessionLocal()
    try:
        # credential format orgname:orgphone:workerid — match phone segment
        parts = (worker_credential or "").split(":")
        org = None
        if len(parts) >= 2:
            phone = parts[1].strip()
            org = db.query(Organization).filter(Organization.phone == phone).first()
        if not org and len(parts) >= 1:
            # fallback name
            org = db.query(Organization).filter(Organization.name == parts[0].strip()).first()
        if not org:
            return {"ok": True, "roles": [r for r in __import__("org.live_roles", fromlist=["default_role_catalog"]).default_role_catalog() if r.get("enabled")]}
        roles = [r for r in get_org_roles(org) if r.get("enabled")]
        return {"ok": True, "org_id": str(org.id), "org_name": org.name, "roles": roles}
    finally:
        db.close()


@app.post("/auth/org/join")
async def org_join(req: OrgJoinRequest):
    """Worker signup: credential = orgname:orgphone:workerid (pending approval)."""
    import uuid as _uuid
    from db_models import User, Organization, OrganizationMembership

    db = SessionLocal()
    try:
        # split — orgname may contain spaces but no colons
        parts = req.worker_credential.split(":")
        if len(parts) < 3:
            raise HTTPException(400, "invalid credential format")

        org_name = parts[0].strip()
        org_phone_raw = parts[1].strip()
        worker_id = ":".join(parts[2:]).strip()

        org_phone = normalize_phone(org_phone_raw) or org_phone_raw
        org = db.query(Organization).filter(Organization.phone == org_phone).first()
        if not org:
            raise HTTPException(404, "no organization matches that credential")

        # verify the full credential hash
        stored_hash = getattr(org, "worker_credential_hash", None)
        if stored_hash:
            presented = hashlib.sha256(
                req.worker_credential.encode("utf-8")
            ).hexdigest()
            if presented != stored_hash:
                raise HTTPException(403, "invalid worker credential")

        phone = normalize_phone(req.phone, default_country="NG") or req.phone
        if db.query(User).filter(User.phone == phone).first():
            raise HTTPException(400, "phone already registered")

        start_row, start_col = compute_user_cell(req.full_name, phone)
        worker_user = User(
            id=_uuid.uuid4(),
            full_name=req.full_name,
            phone=phone,
            password_hash=hash_password(req.password),
            country=org.country,
            language=req.language,
            start_row=start_row,
            start_col=start_col,
            account_type="worker",
            # Workers do not own an instance grid — org grid only when credential_active
            personal_ai_uid=f"user-{_uuid.uuid4().hex[:12]}",
        )
        db.add(worker_user)
        db.flush()

        from org.live_roles import enabled_role_keys
        _role = str(getattr(req, "role", None) or "member").strip().lower() or "member"
        _allowed = set(enabled_role_keys(org)) or {"member"}
        if _role not in _allowed:
            raise HTTPException(400, f"role not enabled for this org: {_role}")
        membership = OrganizationMembership(
            id=_uuid.uuid4(),
            user_id=worker_user.id,
            organization_id=org.id,
            role=_role,

            department=req.department,
            title=req.title,
            # CRED-HASH-UNIQUE: per-worker hash to avoid the UNIQUE collision
            # on the shared org credential
            credential_hash=hashlib.sha256(
                (phone + ":" + req.worker_credential).encode("utf-8")
            ).hexdigest(),
            credential_active=False,
        )
        db.add(membership)
        db.commit()
        return {
            "pending": True,
            "user_id": str(worker_user.id),
            "org_name": org.name,
            "message": "submitted; waiting for admin approval",
        }
    finally:
        db.close()


@app.post("/auth/login")
async def login(req: LoginRequest):
    db = SessionLocal()
    try:
        # PENDING-BLOCK: refuse duplicate rows for the same phone (defensive)
        # PHONE-NORM: try every plausible stored form
        candidates = variants(req.phone) or [req.phone]
        users = db.query(User).filter(User.phone.in_(candidates)).all()
        if len(users) > 1:
            raise HTTPException(
                409,
                "multiple accounts exist for this phone — contact support",
            )
        user = users[0] if users else None
        if not user or not verify_password(req.password, user.password_hash):
            raise HTTPException(401, "Invalid credentials")

        # PENDING-BLOCK: worker signups awaiting admin approval cannot log in
        try:
            from db_models import OrganizationMembership as _OM
            memberships = db.query(_OM).filter(_OM.user_id == user.id).all()
            if memberships and not any(getattr(m, "credential_active", False)
                                       for m in memberships):
                return {
                    "pending": True,
                    "message": "Your signup is awaiting admin approval.",
                    "note": "Worker uses org instance grid after approval; no personal grid",
                    "user": {"id": str(user.id), "full_name": user.full_name},
                }
        except Exception:
            pass

        # ACCD-LOGIN-INSTANCE: load signup instance (grid + vocab/weights) from B2/local
        instance_info = {"ok": False}
        try:
            from memory.instance_grid import load_instance_for_login
            from memory.owner_identity import phone_uid
            org_phone = ""
            try:
                from db_models import Organization, OrganizationMembership as _OM2
                mems = db.query(_OM2).filter(
                    _OM2.user_id == user.id,
                    _OM2.credential_active.is_(True),
                ).all()
                if mems:
                    org = db.query(Organization).filter(Organization.id == mems[0].organization_id).first()
                    if org is not None:
                        org_phone = phone_uid(getattr(org, "phone", None) or "") or (org.phone or "")
            except Exception as _oe:
                print("[login] org resolve", type(_oe).__name__, _oe)
            instance_info = load_instance_for_login(
                phone=user.phone or "",
                org_phone=org_phone,
                account_type=getattr(user, "account_type", "") or "",
            )
            # Prefer instance weight dir for this process when present
            try:
                wd = instance_info.get("weight_dir")
                if wd:
                    os.environ["ACCD_MODEL_DIR"] = str(wd)
            except Exception:
                pass
            print("[ACCD-LOGIN-INSTANCE]", instance_info)
        except Exception as _li:
            instance_info = {"ok": False, "error": f"{type(_li).__name__}: {_li}"}
            print("[ACCD-LOGIN-INSTANCE]", instance_info)

        token = create_access_token(str(user.id))
        return {
            "access_token": token,
            "user": {
                "id": str(user.id),
                "full_name": user.full_name,
                "start_row": user.start_row,
                "phone": getattr(user, "phone", None),
            },
            "instance": instance_info,
        }
    finally:
        db.close()


# ==============================================================================
# WORKSPACE ENDPOINTS (Complete & Corrected)
# ==============================================================================

def _backfill_room_brain_uid(engine):
    """BRAIN-BACKFILL: give every existing room a brain_uid."""
    try:
        from db_models import Workspace, Organization, User
        from database import SessionLocal
        db = SessionLocal()
        try:
            rooms = db.query(Workspace).filter(Workspace.brain_uid.is_(None)).all()
            fixed = 0
            for ws in rooms:
                uid = None
                if ws.workspace_type == "personal_brainstorm" and ws.user_id:
                    u = db.query(User).filter(User.id == ws.user_id).first()
                    uid = getattr(u, "personal_ai_uid", None) if u else None
                elif ws.organization_id:
                    org = db.query(Organization).filter(
                        Organization.id == ws.organization_id
                    ).first()
                    uid = getattr(org, "ai_uid", None) if org else None
                elif ws.workspace_type == "group":
                    import hashlib
                    h = hashlib.sha256(
                        ((ws.project_name or "") + "::" + str(ws.id)).encode()
                    ).hexdigest()[:16]
                    uid = f"room-{h}"
                if uid:
                    ws.brain_uid = uid
                    fixed += 1
            if fixed:
                db.commit()
            print(f"[ACCD] brain-backfill: {fixed} room(s) updated")
        finally:
            db.close()
    except Exception as e:
        print(f"[ACCD] brain-backfill failed: {type(e).__name__}: {e}")


def _backfill_admin_membership(db, user):
    """
    # MEMBERSHIP-BACKFILL
    If this user owns an Organization (by phone) but has no membership
    row, insert one now. Also repair ai_uid so it matches the credential.
    """
    try:
        from db_models import Organization, OrganizationMembership
        import hashlib as _h, uuid as _u

        # AI-UID-REPAIR: the org brain uID must equal the worker credential.
        owned_orgs = db.query(Organization).filter(
            Organization.phone == user.phone
        ).all()
        for _org in owned_orgs:
            _cred = getattr(_org, "worker_credential", None)
            if _cred and _org.ai_uid != _cred:
                print(f"[ACCD] repairing ai_uid for org={_org.name}: "
                      f"{_org.ai_uid!r} -> credential")
                _org.ai_uid = _cred
        if owned_orgs:
            db.commit()

        existing = db.query(OrganizationMembership).filter(
            OrganizationMembership.user_id == user.id
        ).first()
        if existing:
            return  # already has one
        org = db.query(Organization).filter(Organization.phone == user.phone).first()
        if not org:
            return  # user doesn't own an org
        cred = getattr(org, "worker_credential", "") or ""
        membership = OrganizationMembership(
            id=_u.uuid4(),
            user_id=user.id,
            organization_id=org.id,
            role="ceo",
            department="Administration",
            title="Founder",
            credential_hash=(
                _h.sha256(cred.encode("utf-8")).hexdigest()
                if cred
                else _h.sha256(f"admin:{user.id}:{org.id}".encode("utf-8")).hexdigest()
            ),
            credential_active=True,
        )
        db.add(membership)
        db.commit()
        print(f"[ACCD] backfilled admin membership for user={user.phone} org={org.name}")
    except Exception as e:
        print(f"[ACCD] membership backfill error: {type(e).__name__}: {e}")


@app.get("/auth/me")
async def me(user: User = Depends(get_current_user)):
    """Return the current user's identity, orgs, roles, and admin flag."""
    db = SessionLocal()
    try:
        from db_models import OrganizationMembership, Organization
        _backfill_admin_membership(db, user)
        memberships = db.query(OrganizationMembership).filter(
            OrganizationMembership.user_id == user.id
        ).all()
        orgs = []
        for m in memberships:
            org = db.query(Organization).filter(Organization.id == m.organization_id).first()
            orgs.append({
                "org_id": str(m.organization_id),
                "org_name": org.name if org else None,
                "ai_uid": org.ai_uid if org else None,
                "role": m.role,
                "department": getattr(m, "department", None),
                "title": getattr(m, "title", None),
                "credential_active": bool(getattr(m, "credential_active", False)),
            })
        active = [o for o in orgs if o["credential_active"]]
        primary_role = active[0]["role"] if active else ("owner" if not orgs else (orgs[0]["role"] or "member"))
        return {
            "user": {
                "id": str(user.id),
                "phone": user.phone,
                "full_name": user.full_name,
                "country": user.country,
                "temperament": user.temperament,
                "start_row": user.start_row,
            },
            "orgs": orgs,
            "primary_role": primary_role,
            "is_admin": primary_role in ("ceo", "c_suite", "hr", "dept_head"),
            "has_org": len(active) > 0,
        }
    finally:
        db.close()


# ACCD-PROFILE + DOCUMENTS
class ArtifactCreate(BaseModel):
    kind: str = Field(..., min_length=2, max_length=40)
    name: str = Field(..., min_length=1, max_length=255)
    workspace_id: Optional[str] = None
    path: Optional[str] = None
    size: Optional[int] = None
    content: Optional[str] = None
    metadata_json: Optional[Dict[str, Any]] = None


@app.get("/auth/profile")
async def profile(user: User = Depends(get_current_user)):
    """Full user detail card — powers the profile modal."""
    db = SessionLocal()
    try:
        from db_models import OrganizationMembership, Organization
        memberships = db.query(OrganizationMembership).filter(
            OrganizationMembership.user_id == user.id
        ).all()
        orgs = []
        # ORG-BRAIN-IN-PROFILE
        for m in memberships:
            org = db.query(Organization).filter(
                Organization.id == m.organization_id
            ).first()
            _org_cred = getattr(org, "worker_credential", None) if org else None
            _org_uid = getattr(org, "ai_uid", None) if org else None
            _pending = (not _org_cred) or (
                isinstance(_org_uid, str) and _org_uid.startswith("org-pending-")
            )
            orgs.append({
                "org_id": str(m.organization_id),
                "org_name": org.name if org else None,
                "ai_uid": _org_uid,
                "brain_status": "pending" if _pending else "active",
                "role": m.role,
                "department": getattr(m, "department", None),
                "title": getattr(m, "title", None),
                "credential_active": bool(getattr(m, "credential_active", False)),
                "joined_at": m.created_at.isoformat() if getattr(m, "created_at", None) else None,
            })
        return {
            "id": str(user.id),
            "phone": user.phone,
            "full_name": user.full_name,
            "country": user.country,
            "language": getattr(user, "language", None),
            "temperament": user.temperament,
            "start_row": user.start_row,
            "start_col": user.start_col,
            "account_type": getattr(user, "account_type", "regular"),
            "personal_ai_uid": getattr(user, "personal_ai_uid", None),
            "avatar_url": getattr(user, "avatar_url", None),
            "created_at": user.created_at.isoformat() if user.created_at else None,
            "orgs": orgs,
        }
    finally:
        db.close()


@app.get("/documents")
async def list_documents(
    workspace_id: Optional[str] = None,
    kind: Optional[str] = None,
    limit: int = 200,
    user: User = Depends(get_current_user),
):
    """List artifacts the caller has access to."""
    db = SessionLocal()
    try:
        from db_models import Artifact
        q = db.query(Artifact).filter(Artifact.user_id == user.id)
        if workspace_id:
            q = q.filter(Artifact.workspace_id == workspace_id)
        if kind:
            q = q.filter(Artifact.kind == kind)
        q = q.order_by(Artifact.created_at.desc()).limit(min(limit, 500))
        rows = q.all()
        # group by kind for the UI
        grouped: Dict[str, list] = {}
        flat = []
        for r in rows:
            item = {
                "id": str(r.id),
                "kind": r.kind,
                "name": r.name,
                "path": r.path,
                "size": r.size,
                "workspace_id": str(r.workspace_id) if r.workspace_id else None,
                "metadata": r.metadata_json or {},
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            flat.append(item)
            grouped.setdefault(r.kind, []).append(item)
        return {"items": flat, "grouped": grouped, "count": len(flat)}
    finally:
        db.close()


@app.post("/documents")
async def create_document(req: ArtifactCreate, user: User = Depends(get_current_user)):
    """Register a new artifact (called by tools after creating a PDF/ZIP/etc.)."""
    db = SessionLocal()
    try:
        from db_models import Artifact
        import uuid as _uuid
        row = Artifact(
            id=_uuid.uuid4(),
            user_id=user.id,
            workspace_id=req.workspace_id,
            kind=req.kind,
            name=req.name,
            path=req.path,
            size=req.size,
            content=req.content,
            metadata_json=req.metadata_json or {},
        )
        db.add(row)
        db.commit()
        db.refresh(row)
        return {
            "id": str(row.id),
            "kind": row.kind,
            "name": row.name,
            "created_at": row.created_at.isoformat() if row.created_at else None,
        }
    finally:
        db.close()


@app.post("/workspace")
async def create_workspace(
    req: WorkspaceCreate,
    user: User = Depends(get_current_user)
):
    db = SessionLocal()

    try:
        project_name = (
            req.project_name.strip()
            if req.project_name
            else req.first_message.strip()[:80]
        )

        initial_keywords = extract_keywords(req.first_message)

        project_grid_cv = build_project_grid_cv(initial_keywords)

        temporal_context = build_temporal_context()

        ws = Workspace(
            user_id=user.id,
            project_name=project_name,
            project_domain=detect_domain(req.first_message),
            project_keywords=initial_keywords,
            project_grid_cv=project_grid_cv,
            context_summary=req.first_message,
            temporal_context=temporal_context,
            context_version=1
        )

        db.add(ws)
        db.commit()
        db.refresh(ws)

        msg = Message(
            workspace_id=ws.id,
            user_id=user.id,
            role="user",
            content=req.first_message,
            detected_domain=detect_domain(req.first_message),
            keywords=initial_keywords,
            grid_cv=project_grid_cv,
            temporal_context=temporal_context
        )

        db.add(msg)
        db.commit()

        return {
            "workspace_id": str(ws.id),
            "project_name": ws.project_name,
            "project_domain": ws.project_domain,
            "keywords": initial_keywords,
            "grid_cv": project_grid_cv,
            "temporal_context": temporal_context
        }

    finally:
        db.close()


@app.post("/workspace/{ws_id}/message")
async def add_workspace_message(
    ws_id: str,
    req: MessageRequest,
    user: User = Depends(get_current_user)
):
    db = SessionLocal()

    try:
        ws = (
            db.query(Workspace)
            .filter(
                Workspace.id == ws_id,
                Workspace.user_id == user.id
            )
            .first()
        )

        if not ws:
            raise HTTPException(404, "Workspace not found")

        message_keywords = extract_keywords(req.content)

        all_keywords = merge_keywords(
            ws.project_keywords,
            message_keywords
        )

        project_grid_cv = build_project_grid_cv(all_keywords)

        temporal_context = build_temporal_context()

        message_domain = detect_domain(req.content)

        msg = Message(
            workspace_id=ws.id,
            user_id=user.id,
            role="user",
            content=req.content,
            detected_domain=message_domain,
            keywords=message_keywords,
            grid_cv=build_project_grid_cv(message_keywords),
            temporal_context=temporal_context
        )

        db.add(msg)

        ws.project_keywords = all_keywords
        ws.project_grid_cv = project_grid_cv
        ws.project_domain = message_domain
        ws.temporal_context = temporal_context
        ws.updated_at = datetime.utcnow()

        db.commit()

        # ACCD-INTEGRATION: decide whether the AI should respond
        try:
            from models_org import WorkspaceMember
            member_count = 1 + db.query(WorkspaceMember).filter(
                WorkspaceMember.workspace_id == ws.id
            ).count()
        except Exception:
            member_count = 1

        try:
            ai_state = accd_handle_message(
                workspace_id=str(ws.id),
                user_id=str(user.id),
                text=req.content,
                member_count=member_count,
            )
        except Exception as e:
            ai_state = {"invoked": False, "trigger": None,
                        "error": f"{type(e).__name__}: {e}"}

        return {
            "ok": True,
            "workspace_id": str(ws.id),
            "keywords": all_keywords,
            "grid_cv": project_grid_cv,
            "domain": message_domain,
            "temporal_context": temporal_context,
            "member_count": member_count,
            "ai_invoked": ai_state.get("invoked", False),
            "ai_trigger": ai_state.get("trigger"),
        }

    finally:
        db.close()


@app.post("/workspace/{ws_id}/generate")
async def generate_in_workspace(
    ws_id: str,
    req: GenerateRequest,
    user: User = Depends(get_current_user)
):
    db = SessionLocal()

    try:
        ws = (
            db.query(Workspace)
            .filter(
                Workspace.id == ws_id,
                Workspace.user_id == user.id
            )
            .first()
        )

        if not ws:
            raise HTTPException(404, "Workspace not found")

        msgs = (
            db.query(Message)
            .filter(Message.workspace_id == ws_id)
            .order_by(Message.created_at.desc())
            .limit(20)
            .all()
        )

        history = "\n".join(
            f"{m.role}: {m.content}"
            for m in reversed(msgs)
        )

        # Refresh temporal context when the room is used.
        temporal_context = build_temporal_context()

        ws.temporal_context = temporal_context

        memory_context = get_context_from_memory(req.prompt)

        project_context = {
            "project_name": ws.project_name,
            "project_domain": ws.project_domain,
            "project_keywords": ws.project_keywords or [],
            "project_grid_cv": ws.project_grid_cv or {},
            "context_summary": ws.context_summary or "",
            "temporal_context": temporal_context
        }

        room_context = json.dumps(
            project_context,
            ensure_ascii=False
        )

        combined_context = (
            f"PROJECT/ROOM CONTEXT:\n"
            f"{room_context}\n\n"
            f"GLOBAL MEMORY CONTEXT:\n"
            f"{memory_context}"
        )

        prompt = build_prompt(
            query=req.prompt,
            context=combined_context,
            workspace_name=ws.project_name,
            conversation_history=history,
            temperament=user.temperament
        )

        # MODE-WIRE: classify request before generation
        _accd_mode = None
        _accd_policy = None
        try:
            from cognition.control import CognitionControl
            from agent.mode_classifier import classify as _classify_mode, policy_for as _policy_for
            _decision = _classify_mode(text=req.prompt)
            _policy = _policy_for(_decision.mode)
            _accd_mode = _decision.mode.value
            _accd_policy = {
                "code_mode": _policy.code_mode,
                "verification_level": _policy.verification_level,
                "max_iterations": _policy.max_iterations,
                "allow_mutations": _policy.allow_mutations,
                "read_only": _policy.read_only,
                "emit_planning_status": _policy.emit_planning_status,
            }
            print(f"[ACCD-MODE] {_accd_mode} conf={_decision.confidence:.2f}")
        except Exception as e:
            print(f"[ACCD-MODE] classify skipped: {type(e).__name__}: {e}")

        # JOB-BRANCH: end-to-end pipeline (plan -> per-step generate+verify+retry)
        # tools available to each step via registry from integration state
        if _accd_mode == "job":
            try:
                from integration import get_state as _accd_state
                _reg = _accd_state().get("registry")

                def _gen(p: str) -> str:
                    return generate_from_prompt(p, req.max_len, req.temperature)

                accd_frames = list(_run_job(
                    workspace_id=str(ws.id),
                    user_id=str(user.id),
                    prompt=req.prompt,
                    generate_fn=_gen,
                    max_steps=8,
                    max_iterations=(_accd_policy or {}).get("max_iterations", 5),
                    code_mode=True,
                    verify_each_step=True,
                    registry=_reg,
                    enable_tools=True,
                    max_tool_rounds=5,
                ))
                accd_summary = {
                    "mode": "job",
                    "frames": len(accd_frames),
                    "tools_available": len(_reg._tools) if _reg is not None else 0,
                }
            except Exception as e:
                accd_frames = [f"#error#run_job: {type(e).__name__}: {e}"]
                accd_summary = {"error": str(e)}

            _job_msg = Message(
                workspace_id=ws.id,
                user_id=user.id,
                role="assistant",
                content="[job streamed]",
                detected_domain="code",
                keywords=extract_keywords(req.prompt),
                grid_cv=build_project_grid_cv(extract_keywords(req.prompt)),
                temporal_context=temporal_context,
            )
            db.add(_job_msg)
            db.commit()

            return {
                "generated": "[job streamed]",
                "mode": _accd_mode,
                "mode_policy": _accd_policy,
                "frames": accd_frames,
                "verification": accd_summary,
                "workspace": {
                    "id": str(ws.id),
                    "project_name": ws.project_name,
                    "domain": ws.project_domain,
                    "keywords": ws.project_keywords,
                    "temporal_context": temporal_context,
                },
            }

        generated = generate_from_prompt(
            prompt,
            req.max_len,
            req.temperature
        )

        if not enforce_rules(generated, user.temperament):
            generated = "I apologize, I cannot provide that answer."
            generated = _accd_ft_filter_generated(generated, getattr(req, 'prompt', '') if 'req' in dir() else '', store=False)  # ACCD-GO3-FT-RESPONSE-FILTER

        # MODE-AWARE: verify code blocks only when code_mode is on
        try:
            if _accd_policy and not _accd_policy.get("code_mode", True):
                # chat / plan / research — stream as prose
                accd_frames = [f"#prose#{generated}"] if generated else []
                accd_summary = {
                    "blocks": 0, "verified": 0, "rejected": 0, "iterations": 0,
                    "mode_skipped_verification": _accd_mode or "chat",
                }
            else:
                accd_frames, accd_summary = accd_verify_and_frame(
                    generated,
                    max_iterations=(_accd_policy or {}).get("max_iterations", 3),
        generated = _accd_ft_filter_generated(generated, locals().get('req') and getattr(req, 'prompt', '') or '', store=False)  # ACCD-GO3-FT-RESPONSE-FILTER
                )
        except Exception as e:
            accd_frames = [f"#error#integration: {type(e).__name__}: {e}"]
            accd_summary = {"error": str(e)}

        msg = Message(
            workspace_id=ws.id,
            user_id=user.id,
            role="assistant",
            content=generated,
            detected_domain=detect_domain(req.prompt),
            keywords=extract_keywords(req.prompt),
            grid_cv=build_project_grid_cv(
                extract_keywords(req.prompt)
            ),
            temporal_context=temporal_context
        )

        db.add(msg)
        db.commit()

        return {
            "generated": generated,
            "mode": _accd_mode,
            "mode_policy": _accd_policy,
            "frames": accd_frames,
            "verification": accd_summary,
            "workspace": {
                "id": str(ws.id),
                "project_name": ws.project_name,
                "domain": ws.project_domain,
                "keywords": ws.project_keywords,
                "temporal_context": temporal_context
            }
        }

    finally:
        db.close()

# General generation
@app.post("/generate")
async def generate(req: GenerateRequest, user: User = Depends(get_current_user)):
    try:
        from api_auth import enforce_rate_limit, prune_rate_limiter
        enforce_rate_limit(_rate_client_id(user))
        prune_rate_limiter()
    except HTTPException:
        raise
    except Exception:
        pass
    context = get_context_from_memory(req.prompt)
    prompt = build_prompt(
        query=req.prompt,
        context=context,
        workspace_name=req.workspace_name,
        conversation_history=req.conversation_history,
        temperament=req.temperament
    )
    generated = generate_from_prompt(prompt, req.max_len, req.temperature)
    follow_ups = generate_follow_ups(req.prompt, generated, detect_domain(req.prompt))
    if not enforce_rules(generated, req.temperament):
        generated = "I apologize, I cannot provide that answer."
    return {"generated": generated, "follow_ups": follow_ups}

    generated = _accd_ft_filter_generated(generated, locals().get('req') and getattr(req, 'prompt', '') or '', store=False)  # ACCD-GO3-FT-RESPONSE-FILTER
# Prediction
@app.post("/predict")
async def predict(req: PredictRequest, user: User = Depends(get_current_user)):
    if model is None or tokenizer_vocab is None:
        raise HTTPException(400, "Model not trained")
    input_ids = torch.tensor([encode_text(req.text)], dtype=torch.long).to(device)
    with torch.no_grad():
        logits = model(input_ids)[0, -1, :]
        probs = F.softmax(logits, dim=-1)
        topk = torch.topk(probs, req.top_k)
        predictions = []
        for i in range(req.top_k):
            word = reverse_vocab.get(topk.indices[i].item(), "<unk>")
            predictions.append({"word": word, "prob": topk.values[i].item()})
    return {"predictions": predictions}

# Research
@app.post("/research")
async def research(req: ResearchRequest, user: User = Depends(get_current_user)):
    query = req.query.strip()
    cached = search_cache.get(query)
    if cached:
        return cached
    results = await asyncio.gather(
        fetch_dictionary(query.split()[0] if query.split() else query),
        fetch_news(query),
        fetch_books(query),
        fetch_elibrary(query),
        fetch_wikipedia(query)
    )
    data = {
        "dictionary": results[0],
        "news": results[1],
        "books": results[2],
        "elibrary": results[3],
        "wikipedia": results[4]
    }
    search_cache.set(query, data)
    return data


# Crawl
@app.post("/crawl")
async def crawl_web(req: CrawlRequest, user: User = Depends(get_current_user)):
    try:
        from api_auth import enforce_rate_limit, heavy_rate_limiter
        enforce_rate_limit(_rate_client_id(user), limiter=heavy_rate_limiter)
    except HTTPException:
        raise
    except Exception:
        pass
    text = web_crawler.crawl(req.url)
    doc_id = memory.add_document(text, "en", source=req.url)
    
    # Securely create the folder if it doesn't exist to avoid FileNotFoundError
    os.makedirs('data', exist_ok=True)
    with open('data/web_words.txt', 'a', encoding='utf-8') as f:
        f.write(text + '\n')
        
    return {"message": "Crawled", "doc_id": doc_id, "words": len(text.split())}


# Train
@app.post("/train")
async def train(req: TrainRequest, user: User = Depends(get_current_user)):
    try:
        from api_auth import enforce_rate_limit, heavy_rate_limiter
        enforce_rate_limit(_rate_client_id(user), limiter=heavy_rate_limiter)
    except HTTPException:
        raise
    except Exception:
        pass
    # ACCD-TRAIN: report torch availability, pass through params, keep model reload
    try:
        from training.train import train as do_train, TORCH_AVAILABLE as _TR
    except SyntaxError as e:
        return {
            "ok": False,
            "reason": f"training module syntax error: {e}",
            "label": req.label,
        }
    except ImportError as e:
        try:
            from train import train as do_train, TORCH_AVAILABLE as _TR
        except SyntaxError as e2:
            return {"ok": False, "reason": f"training module syntax error: {e2}", "label": req.label}
        except ImportError as e2:
            return {
                "ok": False,
                "reason": f"training import failed: {type(e2).__name__}: {e2}",
                "label": req.label,
            }
        except Exception as e2:
            return {"ok": False, "reason": f"training import failed: {type(e2).__name__}: {e2}", "label": req.label}
    except Exception as e:
        return {
            "ok": False,
            "reason": f"training import failed: {type(e).__name__}: {e}",
            "label": req.label,
        }

    if not _TR:
        return {
            "ok": False,
            "reason": "torch not installed on this runtime",
            "hint": "pip install torch (or deploy via the HF Spaces Docker image)",
            "label": req.label,
        }

    try:
        kwargs = {
            "epochs": req.epochs,
            "batch_size": req.batch_size,
        }
        # pass extended params only if the signature accepts them
        import inspect
        sig = inspect.signature(do_train)
        if "max_texts" in sig.parameters:
            kwargs["max_texts"] = req.max_texts
        if "lr" in sig.parameters:
            kwargs["lr"] = req.lr

        report = await asyncio.to_thread(do_train, **kwargs)
        load_model_if_exists()
        return {
            "ok": True,
            "label": req.label,
            "params": kwargs,
            "report": report if isinstance(report, dict) else str(report),
        }
    except Exception as e:
        print(f"[train] error: {type(e).__name__}: {e}")
        return {
            "ok": False,
            "reason": "training failed",
            "error_id": type(e).__name__,
            "label": req.label,
        }


@app.get("/train/status")
async def train_status(user: User = Depends(get_current_user)):
    try:
        from training.train import TORCH_AVAILABLE as _TR
    except Exception:
        try:
            from train import TORCH_AVAILABLE as _TR
        except Exception:
            _TR = True
    return {
        "torch_available": _TR,
        "ready": _TR,
    }

# Summary
@app.post("/summary")
async def summary(req: SummaryRequest):
    summary_text = generate_ai_summary(req.text)
    return {"summary": summary_text}

# Follow-up
@app.post("/follow_up")
async def follow_up(req: FollowUpRequest):
    domain = detect_domain(req.query)
    follow_ups = generate_follow_ups(req.query, req.answer, domain)
    return {"follow_ups": follow_ups}

# Direct messaging endpoints (internal)
@app.post("/api/messages/send")
async def send_direct_message(req: DirectMessageRequest, user: User = Depends(get_current_user)):
    try:
        msg = send_message(user.phone, req.recipient_phone, req.content)
        return {"id": msg.id, "sender": msg.sender_phone, "recipient": msg.recipient_phone,
                "content": msg.content, "created_at": msg.created_at.isoformat()}
    except ValueError as e:
        raise HTTPException(404, str(e))

@app.get("/api/messages/conversations")
async def list_conversations(user: User = Depends(get_current_user)):
    return get_conversations(user.phone)

@app.get("/api/messages/with/{other_phone}")
async def get_messages(other_phone: str, user: User = Depends(get_current_user)):
    msgs = get_messages_between(user.phone, other_phone)
    return [{"id": m.id, "sender": m.sender_phone, "recipient": m.recipient_phone,
             "content": m.content, "created_at": m.created_at.isoformat()} for m in msgs]

# Public API endpoints (indexer, crawler, tokenizer, general AI)
@app.post("/api/v1/public/tokenize")
async def public_tokenize(text: str, lang: str = "en", api_key: str = Depends(verify_api_key)):
    tokens = tokenize(text, lang)
    return {
        "tokens": tokens,
        "grid_dims": grid_dims(lang),
        "languages": supported_languages()
    }

@app.post("/api/v1/public/index")
async def public_index(text: str, lang: str = "en", source: str = "", api_key: str = Depends(verify_api_key)):
    doc_id = memory.add_document(text, lang, source)
    return {"doc_id": doc_id, "message": "Document indexed"}

@app.post("/api/v1/public/crawl")
async def public_crawl(url: str, api_key: str = Depends(verify_api_key)):
    text = web_crawler.crawl(url)
    doc_id = memory.add_document(text, "en", url)
    return {"doc_id": doc_id, "words": len(text.split())}

@app.post("/api/v1/public/generate")
async def public_generate(req: GenerateRequest, api_key: str = Depends(verify_api_key)):
    context = get_context_from_memory(req.prompt)
    prompt = build_prompt(
        query=req.prompt,
        context=context,
        workspace_name=req.workspace_name,
        conversation_history=req.conversation_history,
        temperament=req.temperament
    )
    generated = generate_from_prompt(prompt, req.max_len, req.temperature)
    follow_ups = generate_follow_ups(req.prompt, generated, detect_domain(req.prompt))
    return {"generated": generated, "follow_ups": follow_ups}

@app.post("/api/v1/public/predict")
async def public_predict(req: PredictRequest, api_key: str = Depends(verify_api_key)):
    return await predict(req)

@app.post("/api/v1/public/research")
async def public_research(req: ResearchRequest, api_key: str = Depends(verify_api_key)):
    return await research(req)

@app.post("/api/v1/public/train")
async def public_train(req: TrainRequest, api_key: str = Depends(verify_api_key)):
    return await train(req)

# ==============================================================================
# APPLICATION LIFECYCLE
# ==============================================================================
from fastapi.responses import RedirectResponse as _AccdRedirect

@app.get("/")
async def _accd_root():
    return _AccdRedirect(url="/app")

@app.head("/")
async def _accd_root_head():
    return None

@app.head("/health")
async def _accd_health_head():
    return None

@app.get("/ready")
async def _accd_ready():
    r = model_readiness()
    code = 200 if r.get("ready") else 503
    from fastapi.responses import JSONResponse
    return JSONResponse(r, status_code=code)

@app.get("/health")
async def _accd_health():
    return {"ok": True, "service": "accodite"}

@app.on_event("startup")
async def startup_event():
    # Line 1: Build structural database tables safely on launch
    Base.metadata.create_all(bind=engine) 
    
    # Line 2: Offload the machine learning loop onto a non-blocking background thread
    # STARTUP-FIX: run the monitor task directly on the app's loop
    try:
        from training.background_training import auto_train_monitor as _accd_monitor
        asyncio.create_task(_accd_monitor())
        print("[ACCD] background monitor scheduled")
    except Exception as _e:
        print(f"[ACCD] monitor scheduling skipped: {type(_e).__name__}: {_e}")

    # SCHEMA-SYNC: add missing columns to existing tables (create_all can't)
    try:
        from db.sync_schema import sync_schema as _accd_sync
        added = _accd_sync(engine)
        if added:
            print(f"[ACCD] schema-sync added {len(added)} column(s)")
        else:
            print("[ACCD] schema-sync: no changes")
    except Exception as _e:
        print(f"[ACCD] schema-sync skipped: {type(_e).__name__}: {_e}")

    # BRAIN-BACKFILL
    try:
        _backfill_room_brain_uid(engine)
    except Exception as _e:
        print(f"[ACCD] brain-backfill skipped: {_e}")

    # UNIQUE-CONSTRAINTS: phone identity must be enforced at DB level
    try:
        from db.sync_schema import ensure_unique_constraints as _accd_uniq
        added_uniq = _accd_uniq(engine)
        if added_uniq:
            print(f"[ACCD] unique constraints added: {added_uniq}")
        else:
            print("[ACCD] unique constraints: all present")
    except Exception as _e:
        print(f"[ACCD] unique-constraints skipped: {type(_e).__name__}: {_e}")

    # ACCD-STARTUP: build pipeline singletons (grid, partition, gate, trigger, pstm)
    try:
        from integration import bootstrap as _accd_boot
        st = _accd_boot(root=os.path.dirname(os.path.abspath(__file__)) + "/..")
        print(f"[ACCD] bootstrap ready={st.get('ready')}")
        print(f"[ACCD] grid={type(st.get('grid')).__name__} "
              f"partition={type(st.get('partition')).__name__} "
              f"trigger={type(st.get('trigger')).__name__} "
              f"pstm={type(st.get('pstm')).__name__}")
    except Exception as e:
        print(f"[ACCD] startup error: {type(e).__name__}: {e}")


# ================================================
# SERVE FRONTEND (
#=====================================================
# FRONTEND-PATH: resolve relative to this file, not CWD
_frontend_candidates = [
    os.environ.get("ACCD_FRONTEND_DIR", ""),
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "frontend", "ui"),
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "frontend", "ui"),
    "../frontend/ui",
    "frontend/ui",
]
_frontend_dir = next((d for d in _frontend_candidates if d and os.path.isdir(d)), None)
if _frontend_dir:
    app.mount("/app", StaticFiles(directory=_frontend_dir, html=True), name="frontend")
    print(f"[ACCD] frontend mounted at /app from {_frontend_dir}")
else:
    print("[ACCD] frontend directory not found — /app will 404")




# ============================================================================
# ACCD-GENERAL-AI-V2
# ----------------------------------------------------------------------------
# General CoMpaNeoN generation path.
#
# This is appended intentionally so the existing implementation remains
# recoverable. The /generate route is rebound after all original routes exist.
#
# General AI flow:
#
# Request
#   -> Analyze
#   -> Memory
#   -> Linguistic / WordUnderstanding
#   -> Domain / Intent / Question type
#   -> PromptManager
#   -> Model
#   -> Rules
#   -> Follow-up
#
# Coding remains a specialized Accodite capability and is NOT made the
# identity of the general model.
# ============================================================================

try:
    from cognition.analyze import Analyze as _ACCDAnalyze
except Exception as _accd_analyze_import_error:
    _ACCDAnalyze = None
    print(
        "[ACCD-GENERAL] Analyze unavailable:",
        type(_accd_analyze_import_error).__name__,
        _accd_analyze_import_error,
    )


def _accd_general_analyze(
    query: str,
    language: str = "en",
    previous_context=None,
):
    """
    Safe general-purpose analysis.

    Analyze remains the authority. This wrapper only prevents one failed
    optional cognition component from killing ordinary generation.
    """

    if _ACCDAnalyze is None:
        return {
            "query": query,
            "language": language or "en",
            "intent": detect_domain(query),
            "domain": detect_domain(query),
            "question_type": "general",
            "question_approach": "direct_answer",
            "directives": {"items": []},
            "entities": [],
            "symbols": [],
            "linguistic": {},
            "domain_rules": {},
            "required_knowledge": [],
            "required_tools": [],
            "reasoning_path": ["direct_answer"],
            "previous_context": previous_context or {},
        }

    try:
        analyzer = _ACCDAnalyze()

        return analyzer.analyze(
            query=query,
            language=language or "en",
            previous_context=previous_context or {},
        )

    except Exception as exc:
        print(
            "[ACCD-GENERAL] Analyze fallback:",
            type(exc).__name__,
            exc,
        )

        return {
            "query": query,
            "language": language or "en",
            "intent": detect_domain(query),
            "domain": detect_domain(query),
            "question_type": "general",
            "question_approach": "direct_answer",
            "directives": {"items": []},
            "entities": [],
            "symbols": [],
            "linguistic": {},
            "domain_rules": {},
            "required_knowledge": [],
            "required_tools": [],
            "reasoning_path": ["direct_answer"],
            "previous_context": previous_context or {},
        }


def _accd_safe_json(value):
    """
    Convert analysis structures into compact prompt-safe text.
    """

    try:
        return json.dumps(
            value,
            ensure_ascii=False,
            default=str,
        )
    except Exception:
        return str(value)


def _accd_general_prompt(
    req,
    analysis,
    memory_context,
    pstm_context=None,
):
    """
    Build a general CoMpaNeoN prompt using the existing PromptManager.

    No second prompt engine is introduced.
    """

    # Mode templates (plan|research|board) beat topic detect_domain
    _mode_domain = ""
    try:
        from agent.mode_classifier import classify as _cl, policy_for as _pf
        _d = _cl(text=getattr(req, "prompt", None) or "")
        _pd = str(getattr(_pf(_d.mode), "prompt_domain", "") or "").lower()
        if _pd in ("plan", "research", "board", "board_light"):
            _mode_domain = _pd
    except Exception:
        _mode_domain = ""
    domain = _mode_domain or (analysis.get("domain") or "")
    intent = analysis.get("intent") or ""
    question_type = analysis.get("question_type") or "general"

    linguistic = analysis.get("linguistic") or {}
    domain_rules = analysis.get("domain_rules") or {}

    knowledge_context = "\n".join(
        [
            "Required knowledge:",
            _accd_safe_json(
                analysis.get("required_knowledge", [])
            ),
            "",
            "Domain rules:",
            _accd_safe_json(domain_rules),
            "",
            "Entities:",
            _accd_safe_json(
                analysis.get("entities", [])
            ),
            "",
            "Directives:",
            _accd_safe_json(
                analysis.get("directives", {})
            ),
            "",
            "Reasoning approach:",
            str(
                analysis.get(
                    "question_approach",
                    "direct_answer",
                )
            ),
        ]
    )

    linguistic_context = _accd_safe_json(
        linguistic
    )

    # Keep the established PromptManager as the final context assembler.
    return build_prompt(
        query=req.prompt,
        context=memory_context or "",
        language="en",
        conversation_history=req.conversation_history or "",
        workspace_name=req.workspace_name or "",
        temperament=req.temperament or "sanguine",

        domain=domain,
        intent=intent,
        question_type=question_type,

        linguistic_context=linguistic_context,
        knowledge_context=knowledge_context,

        # General AI must not inherit coding-agent controls.
        code_mode=False,
        verification_level="light",
        max_iterations=1,
        allow_mutations=False,
        domain_pack=(
            domain if domain not in ("plan", "research", "board", "board_light") else "general"
        ) or "general",
        pstm_context=pstm_context if isinstance(pstm_context, dict) else None,
    )


async def _accd_general_generate_v2(
    req: GenerateRequest,
):
    """
    General CoMpaNeoN generation endpoint.

    This deliberately does not route ordinary conversation through the
    Accodite coding job pipeline.
    """

    query = (req.prompt or "").strip()

    if not query:
        raise HTTPException(
            400,
            "Prompt cannot be empty.",
        )

    # ------------------------------------------------------------
    # 1. UNDERSTAND
    # ------------------------------------------------------------

    analysis = _accd_general_analyze(
        query=query,
        language="en",
        previous_context={
            "conversation_history": (
                req.conversation_history or ""
            ),
        },
    )

    # ------------------------------------------------------------
    # 2. MEMORY
    # ------------------------------------------------------------

    try:
        memory_context = get_context_from_memory(
            query
        )
    except Exception as exc:
        print(
            "[ACCD-GENERAL] memory context skipped:",
            type(exc).__name__,
            exc,
        )
        memory_context = ""

    # ------------------------------------------------------------
    # 3. PROMPT
    # ------------------------------------------------------------

    prompt = _accd_general_prompt(
        req=req,
        analysis=analysis,
        memory_context=memory_context,
    )

    # ------------------------------------------------------------
    # 4. GENERATE
    # ------------------------------------------------------------

    generated = generate_from_prompt(
        prompt,
        min(max(int(req.max_len), 1), 2048),
        max(float(req.temperature), 0.05),
    )

    # ------------------------------------------------------------
    # 5. GLOBAL RESPONSE RULES
    # ------------------------------------------------------------

    if not enforce_rules(
        generated,
        req.temperament,
    ):
        generated = (
            "I apologize, but I cannot provide "
            "that answer."
        )

    # ------------------------------------------------------------
    # 6. FOLLOW-UP
    # ------------------------------------------------------------

    try:
        follow_ups = generate_follow_ups(
            query,
        generated = _accd_ft_filter_generated(generated, locals().get('req') and getattr(req, 'prompt', '') or '', store=False)  # ACCD-GO3-FT-RESPONSE-FILTER
            generated,
            analysis.get("domain")
            or detect_domain(query),
        )
    except Exception as exc:
        print(
            "[ACCD-GENERAL] follow-up skipped:",
            type(exc).__name__,
            exc,
        )
        follow_ups = []

    # ------------------------------------------------------------
    # 7. RESPONSE CONTRACT
    # ------------------------------------------------------------

    return {
        "generated": generated,

        "follow_ups": follow_ups,

        "analysis": {
            "language": analysis.get(
                "language",
                "en",
            ),
            "intent": analysis.get(
                "intent",
                "",
            ),
            "domain": analysis.get(
                "domain",
                "",
            ),
            "question_type": analysis.get(
                "question_type",
                "general",
            ),
            "question_approach": analysis.get(
                "question_approach",
                "direct_answer",
            ),
            "required_knowledge": analysis.get(
                "required_knowledge",
                [],
            ),
            "required_tools": analysis.get(
                "required_tools",
                [],
            ),
        },

        "model": {
            "model_version": "1.0.0.1idr",
            "mode": "general",
        },
    }


# ---------------------------------------------------------------------------
# Rebind the existing /generate route.
#
# Changing both endpoint and dependant.call is important because FastAPI
# constructs a dependant object when the route is registered.
# ---------------------------------------------------------------------------

try:
    for _route in app.routes:
        if (
            getattr(_route, "path", None) == "/generate"
            and "POST" in getattr(
                _route,
                "methods",
                set(),
            )
        ):
            _route.endpoint = _accd_general_generate_v2

            if hasattr(
                _route,
                "dependant",
            ):
                _route.dependant.call = (
                    _accd_general_generate_v2
                )

            print(
                "[ACCD-GENERAL] /generate upgraded to general AI pipeline"
            )
            break

except Exception as _accd_generate_rebind_error:
    print(
        "[ACCD-GENERAL] /generate rebind failed:",
        type(_accd_generate_rebind_error).__name__,
        _accd_generate_rebind_error,
    )



# ============================================================================
# ACCD-GENERAL-STREAM
# ----------------------------------------------------------------------------
# Server-Sent Events endpoint for the general CoMpaNeoN AI.
#
# Frontend receives:
#
#   status
#   token
#   token
#   token
#   complete
#
# Each token event contains:
#
#   text          -> raw model token
#   display_token -> #token#
#   token_index   -> sequential stream index
#   token_id      -> model vocabulary ID
#   stream_text   -> cumulative response
# ============================================================================

@app.post("/rooms/{room_id}/messages/ai")
async def persist_room_ai_message(room_id: str, body: dict, user: User = Depends(get_current_user)):
    """Client fallback: persist a completed stream AI bubble into the room + B2."""
    from agent.stream_persist import persist_stream_ai_reply
    text = (body.get("content") or body.get("text") or "").strip()
    if not text:
        raise HTTPException(400, "content required")
    out = persist_stream_ai_reply(
        user=user,
        text=text,
        workspace_id=room_id,
        room_id=room_id,
        org_id=body.get("org_id"),
        ref_message_id=body.get("ref_message_id") or body.get("replies_to"),
        prompt=body.get("prompt") or "",
    )
    return out


try:
    from fastapi.responses import StreamingResponse
    from agent.response_stream import ResponseStream

    @app.post("/generate/stream")
    async def generate_stream(req: GenerateRequest, user: User = Depends(get_current_user)):
        try:
            from api_auth import enforce_rate_limit
            enforce_rate_limit(_rate_client_id(user))
        except HTTPException:
            raise
        except Exception:
            pass
        query = (req.prompt or "").strip()
        if not query:
            raise HTTPException(400, "Prompt cannot be empty.")

        # ACCD-MARATHON: bind owner instance grid (phone UID) + soft PSTM room scope
        try:
            from integration import ensure_request_grid
            ensure_request_grid(
                user_id=str(getattr(user, "id", "") or ""),
                org_id=getattr(req, "org_id", None),
            )
        except Exception as _eg:
            print("[ACCD-STREAM] ensure_request_grid:", type(_eg).__name__, _eg)
        try:
            from model.weight_resolve import resolve_weight_dir
            from memory.owner_identity import phone_uid as _phone_uid
            # NEVER mix: user_phone = PSTM actor; org_phone = org grid/weights only
            _user_phone = _phone_uid(getattr(user, "phone", None)) or ""
            _org_phone = ""
            _kind = "user"
            if getattr(req, "org_id", None):
                _kind = "org"
                try:
                    _org_phone = _phone_uid(getattr(req, "org_phone", None)) or ""
                    if not _org_phone:
                        from database import SessionLocal
                        from db_models import Organization
                        import uuid as _uuid
                        _dbw = SessionLocal()
                        try:
                            _org = _dbw.query(Organization).filter(
                                Organization.id == _uuid.UUID(str(req.org_id))
                            ).first()
                            if _org is not None:
                                _org_phone = _phone_uid(getattr(_org, "phone", None)) or ""
                        finally:
                            _dbw.close()
                except Exception as _op:
                    print("[ACCD-STREAM] org_phone resolve:", type(_op).__name__, _op)
                # org weights only if we have real org phone — do not fall back to user phone
                if _org_phone:
                    _d, _src = resolve_weight_dir(kind="org", phone_uid=_org_phone)
                    print("[ACCD-STREAM] weights", _src, _d, "owner=org")
                    if _src == "instance_b2":
                        import os as _os
                        _os.environ["ACCD_MODEL_DIR_INSTANCE"] = str(_d)
                else:
                    print("[ACCD-STREAM] weights skip: org context without org_phone")
            elif _user_phone:
                _d, _src = resolve_weight_dir(kind="user", phone_uid=_user_phone)
                print("[ACCD-STREAM] weights", _src, _d, "owner=user")
                if _src == "instance_b2":
                    import os as _os
                    _os.environ["ACCD_MODEL_DIR_INSTANCE"] = str(_d)
        except Exception as _wr:
            print("[ACCD-STREAM] weight_resolve:", type(_wr).__name__, _wr)
        scope = {}  # ACCD-PSTM-SCOPE — always defined for prompt
        try:
            from memory.pstm_scope import hydrate_worker_pstm, apply_pstm_scope
            from integration import get_state
            from memory.owner_identity import phone_uid as _phone_uid2
            st = get_state()
            pstm = st.get("pstm")
            # PSTM actor = user phone only; org_phone is metadata, never pstm_id
            _ws = getattr(req, "workspace_id", None) or getattr(req, "room_id", None) or ""
            _org_phone_meta = ""
            try:
                _org_phone_meta = _phone_uid2(getattr(req, "org_phone", None)) or ""
            except Exception:
                _org_phone_meta = ""
            _membership = None
            _room_kind = ""
            if getattr(req, "org_id", None):
                _room_kind = "org"
                try:
                    from database import SessionLocal
                    from db_models import OrganizationMembership, Organization
                    import uuid as _uuid
                    _db = SessionLocal()
                    try:
                        m = _db.query(OrganizationMembership).filter(
                            OrganizationMembership.user_id == user.id,
                            OrganizationMembership.organization_id == _uuid.UUID(str(req.org_id)),
                            OrganizationMembership.credential_active.is_(True),
                        ).first()
                        if m:
                            _membership = m
                        if not _org_phone_meta:
                            _org = _db.query(Organization).filter(
                                Organization.id == _uuid.UUID(str(req.org_id))
                            ).first()
                            if _org is not None:
                                _org_phone_meta = _phone_uid2(getattr(_org, "phone", None)) or ""
                    finally:
                        _db.close()
                except Exception as _m:
                    print("[ACCD-STREAM] membership hydrate:", type(_m).__name__, _m)
            scope = hydrate_worker_pstm(
                user=user,
                membership=_membership,
                workspace_id=_ws,
                org_phone=_org_phone_meta,  # org only; empty if unknown — never user phone
                room_kind=_room_kind,
            )
            # hard guard: pstm_id must not equal org_phone when both set
            _uid = (scope.get("phone_uid") or "").strip()
            _oid = (scope.get("org_phone_uid") or "").strip()
            if _uid and _oid and _uid == _oid:
                print("[ACCD-STREAM] WARN pstm phone == org phone; keeping user as pstm_id, check org record")
            _pstm_key = _uid or (scope.get("pstm_id") or "")
            if _pstm_key and _oid and _pstm_key == _oid and getattr(user, "phone", None):
                # refuse to key PSTM as org: force user phone normalize
                _pstm_key = _phone_uid2(getattr(user, "phone", None)) or _pstm_key
                scope["pstm_id"] = _pstm_key
                scope["phone_uid"] = _pstm_key
            if pstm and _pstm_key:
                apply_pstm_scope(
                    pstm,
                    str(getattr(req, "room_id", None) or "stream"),
                    _pstm_key,
                    scope,
                )
        except Exception as _ps:
            print("[ACCD-STREAM] pstm:", type(_ps).__name__, _ps)

        async def event_generator():
            if model is None:
                yield "data: " + json.dumps({"event": "error", "error": "Model is not loaded."}, ensure_ascii=False) + "\n\n"
                return

            # Flush a visible progress event before slow preprocessing starts.
            yield "data: " + json.dumps({
                "event": "status", "stage": "preparing", "label": "Preparing",
                "description": "Understanding your request and gathering context."
            }, ensure_ascii=False) + "\n\n"
            await asyncio.sleep(0.01)

            try:
                analysis = await asyncio.to_thread(
                    _accd_general_analyze, query=query, language="en",
                    previous_context={"conversation_history": req.conversation_history or ""})
                try:
                    memory_context = await asyncio.to_thread(get_context_from_memory, query)
                except Exception as exc:
                    print("[ACCD-STREAM] memory context skipped:", type(exc).__name__, exc)
                    memory_context = ""
                prompt = _accd_general_prompt(req=req, analysis=analysis, memory_context=memory_context, pstm_context=scope if isinstance(scope, dict) else None)
            except Exception as exc:
                yield "data: " + json.dumps({
                    "event": "error", "error": "Request preparation failed: " + type(exc).__name__ + ": " + str(exc)
                }, ensure_ascii=False) + "\n\n"
                return

            # ACCD-TOOL-LOOP soft: try registry tools once
            tool_final = ""
            try:
                from integration import run_registry_tool_loop, bootstrap
                bootstrap()
                def _gen_once(p):
                    try:
                        return generate_from_prompt(p, 256, 0.7) or ""
                    except Exception:
                        return ""
                tool_result = await asyncio.to_thread(
                    lambda: run_registry_tool_loop(
                        prompt=prompt, generate_fn=_gen_once,
                        actor_id=str(getattr(user, "phone", None) or user.id),
                        organization_id=getattr(req, "org_id", None),
                        workspace_id=getattr(req, "workspace_id", None) or getattr(req, "room_id", None),
                        max_rounds=4,
                    )
                )
                for c in (tool_result.get("calls") or []):
                    yield "data: " + json.dumps({"event": "status", "stage": "tool_result", "label": c.get("name"), "ok": c.get("ok")}, ensure_ascii=False) + "\n\n"
                tool_final = (tool_result.get("final") or "").strip()
            except Exception as _tl:
                print("[ACCD-STREAM] tool_loop:", type(_tl).__name__, _tl)
            if tool_final and len(tool_final) > 8:
                acc = ""
                for i, w in enumerate(tool_final.split(" ")):
                    piece = w if i == 0 else (" " + w)
                    acc += piece
                    yield "data: " + json.dumps({"event": "token", "text": piece, "stream_text": acc}, ensure_ascii=False) + "\n\n"
                # ACCD-STREAM-PERSIST
                try:
                    from agent.stream_persist import persist_stream_ai_reply
                    pers = persist_stream_ai_reply(
                        user=user, text=acc,
                        workspace_id=getattr(req, "workspace_id", None),
                        room_id=getattr(req, "room_id", None),
                        org_id=getattr(req, "org_id", None),
                        ref_message_id=getattr(req, "ref_message_id", None),
                        prompt=query,
                    )
                except Exception as _pe:
                    pers = {"ok": False, "error": str(_pe)}
                    print("[ACCD-STREAM] persist tool:", _pe)
                yield "data: " + json.dumps({"event": "complete", "stream_text": acc, "text": acc, "persist": pers}, ensure_ascii=False) + "\n\n"
                return

            streamer = ResponseStream(model=model, vocab=tokenizer_vocab or {},
                reverse=reverse_vocab or {}, model_version="1.0.0.1idr", device=device)
            context = streamer.create_context(language="en")
            _final_acc = ""
            _persisted = False
            _final_acc = ""  # ACCD-STREAM-R2-ACCUM
            _token_n = 0
            async for event in streamer.generate(
                prompt=prompt, context=context,
                max_len=min(max(int(req.max_len), 1), 2048),
                temperature=max(float(req.temperature), 0.05), stream_delay=0.0):
                try:
                    if isinstance(event, dict):
                        if event.get("stream_text"):
                            _final_acc = str(event.get("stream_text") or "")
                        if event.get("event") in ("complete", "done"):
                            _final_acc = str(event.get("stream_text") or event.get("text") or _final_acc)
                            if _final_acc.strip() and not _persisted:
                                try:
                                    from agent.stream_persist import persist_stream_ai_reply
                                    pers = persist_stream_ai_reply(
                                        user=user, text=_final_acc,
                                        workspace_id=getattr(req, "workspace_id", None),
                                        room_id=getattr(req, "room_id", None),
                                        org_id=getattr(req, "org_id", None),
                                        ref_message_id=getattr(req, "ref_message_id", None),
                                        prompt=query,
                                    )
                                    _persisted = True
                                    event = dict(event)
                                    event["persist"] = pers
                                    print("[ACCD-STREAM] persisted", pers)
                                except Exception as _pe_in:
                                    print("[ACCD-STREAM] persist in-loop:", type(_pe_in).__name__, _pe_in)
                except Exception:
                    pass
                
                if isinstance(event, dict):
                    evn = event.get("event")
                    if evn == "token":
                        piece = str(event.get("text") or "")
                        if event.get("stream_text"):
                            _final_acc = str(event.get("stream_text") or _final_acc)
                        elif piece:
                            if _final_acc and not _final_acc.endswith(" ") and not piece.startswith((" ", ".", ",")):
                                _final_acc += " "
                            _final_acc += piece
                        _token_n += 1
                        event = dict(event)
                        event["stream_text"] = _final_acc
                    elif evn in ("complete", "done"):
                        if not (_final_acc or "").strip():
                            try:
                                _final_acc = (generate_from_prompt(prompt, min(int(getattr(req, "max_len", 128) or 128), 256), float(getattr(req, "temperature", 0.8) or 0.8)) or "").strip()
                            except Exception as _gf:
                                print("[ACCD-STREAM-R2]", type(_gf).__name__, _gf)
                        if not (_final_acc or "").strip():
                            _final_acc = "[Accodite] Prompt received; no model tokens this turn."
                        event = dict(event)
                        event["stream_text"] = _final_acc
                        event["text"] = _final_acc
                
                yield "data: " + json.dumps(event, ensure_ascii=False) + "\n\n"
            if _final_acc.strip() and not _persisted:
                try:
                    from agent.stream_persist import persist_stream_ai_reply
                    pers = persist_stream_ai_reply(
                        user=user, text=_final_acc,
                        workspace_id=getattr(req, "workspace_id", None),
                        room_id=getattr(req, "room_id", None),
                        org_id=getattr(req, "org_id", None),
                        ref_message_id=getattr(req, "ref_message_id", None),
                        prompt=query,
                    )
                    print("[ACCD-STREAM] persisted after-loop", pers)
                    yield "data: " + json.dumps({"event": "complete", "stream_text": _final_acc, "text": _final_acc, "persist": pers}, ensure_ascii=False) + "\n\n"
                except Exception as _pe2:
                    print("[ACCD-STREAM] persist model:", type(_pe2).__name__, _pe2)
                    yield "data: " + json.dumps({"event": "complete", "stream_text": _final_acc, "text": _final_acc}, ensure_ascii=False) + "\n\n"


            # ACCD-STREAM-EMPTY-FALLBACK — always return text so UI path is testable
            if not (_final_acc or "").strip():
                _final_acc = (
                    "[Accodite] Path OK — model returned no tokens this turn "
                    "(tiny checkpoint / cold stream). Prompt was received."
                )
                yield "data: " + json.dumps({
                    "event": "token",
                    "text": _final_acc,
                    "stream_text": _final_acc,
                }, ensure_ascii=False) + "\n\n"
            if (_final_acc or "").strip() and not _persisted:
                try:
                    from agent.stream_persist import persist_stream_ai_reply
                    pers = persist_stream_ai_reply(
                        user=user, text=_final_acc,
                        workspace_id=getattr(req, "workspace_id", None),
                        room_id=getattr(req, "room_id", None),
                        org_id=getattr(req, "org_id", None),
                        ref_message_id=getattr(req, "ref_message_id", None),
                        prompt=query,
                    )
                    _persisted = True
                    print("[ACCD-STREAM] persisted fallback/after", pers)
                    yield "data: " + json.dumps({
                        "event": "complete",
                        "stream_text": _final_acc,
                        "text": _final_acc,
                        "persist": pers,
                    }, ensure_ascii=False) + "\n\n"
                except Exception as _pe_fb:
                    print("[ACCD-STREAM] persist fallback:", type(_pe_fb).__name__, _pe_fb)
                    yield "data: " + json.dumps({
                        "event": "complete",
                        "stream_text": _final_acc,
                        "text": _final_acc,
                    }, ensure_ascii=False) + "\n\n"

        return StreamingResponse(event_generator(), media_type="text/event-stream", headers={
            "Cache-Control": "no-cache, no-transform", "Connection": "keep-alive",
            "X-Accel-Buffering": "no"})

    print(
        "[ACCD-STREAM] /generate/stream mounted"
    )




except Exception as _accd_stream_route_error:

    print(
        "[ACCD-STREAM] stream route unavailable:",
        type(_accd_stream_route_error).__name__,
        _accd_stream_route_error,
    )

# ACCD-GRID-NS-ROUTES — DBase/sheets/codespace namespaces on owner instance grid
try:
    from pydantic import BaseModel as _BM

    class _NsPlaceReq(_BM):
        ns: str
        object_name: str
        text: str = ""
        description: str = ""
        org_id: Optional[str] = None
        workspace_id: Optional[str] = None
        media_type: Optional[str] = None
        mime: Optional[str] = None
        filename: Optional[str] = None
        payload_ref: Optional[str] = None
        payload_b64: Optional[str] = None

    @app.post("/grid/ns/place")
    async def grid_ns_place(req: _NsPlaceReq, user: User = Depends(get_current_user)):
        from memory.grid_ns_api import place_ns_object
        from memory.owner_identity import phone_uid, resolve_org_phone
        return place_ns_object(
            ns=req.ns,
            object_name=req.object_name,
            text=req.text,
            description=req.description,
            user_id=str(user.id),
            org_id=req.org_id or "",
            user_phone=phone_uid(getattr(user, "phone", None)),
            org_phone=resolve_org_phone(org_id=req.org_id) if req.org_id else "",
            workspace_id=req.workspace_id or "",
            media_type=req.media_type or "",
            mime=req.mime or "",
            filename=req.filename or "",
            payload_ref=req.payload_ref or "",
            payload_b64=req.payload_b64 or "",
        )

    @app.get("/grid/ns/list")
    async def grid_ns_list(
        ns: str = "dbase",
        org_id: Optional[str] = None,
        workspace_id: Optional[str] = None,
        q: Optional[str] = None,
        user: User = Depends(get_current_user),
    ):
        from memory.grid_ns_api import list_ns
        from memory.owner_identity import phone_uid, resolve_org_phone
        return list_ns(
            ns=ns,
            q=q or "",
            user_id=str(user.id),
            org_id=org_id or "",
            user_phone=phone_uid(getattr(user, "phone", None)),
            org_phone=resolve_org_phone(org_id=org_id) if org_id else "",
            workspace_id=workspace_id or "",
        )

    print("[ACCD] grid ns routes /grid/ns/place /grid/ns/list")
except Exception as _nsr:
    print("[ACCD] grid ns routes skipped:", type(_nsr).__name__, _nsr)


# ACCD: large attachment upload (multipart) → B2/local + GSP place by object name
try:
    from fastapi import File, Form, UploadFile

    @app.post("/grid/ns/upload")
    async def grid_ns_upload(
        ns: str = Form("dbase"),
        object_name: str = Form(...),
        description: str = Form(""),
        workspace_id: Optional[str] = Form(None),
        org_id: Optional[str] = Form(None),
        file: UploadFile = File(...),
        user: User = Depends(get_current_user),
    ):
        from memory.ownership_scope import resolve_ownership, ScopeError
        from memory.grid_ns_api import place_ns_object, _store_blob
        from memory.owner_identity import phone_uid, resolve_org_phone
        try:
            scope = resolve_ownership(
                user=user,
                surface=ns if ns != "pres" else "presentations",
                room_id=workspace_id,
                org_id=org_id,
            )
        except ScopeError as se:
            raise HTTPException(403, str(se))
        raw = await file.read()
        if len(raw) > 200 * 1024 * 1024:
            raise HTTPException(413, "file too large (max 200MB)")
        ref = _store_blob(
            raw=raw,
            filename=file.filename or "upload.bin",
            mime=file.content_type or "application/octet-stream",
            owner_phone=scope.phone_uid or phone_uid(getattr(user, "phone", None)),
        )
        try:
            from storage.b2 import b2_enabled, b2_put_bytes
            if b2_enabled() and scope.b2_prefix:
                from gsp_chain import uid_from_name
                uid = uid_from_name(object_name)
                key = f"{scope.b2_prefix.strip('/')}/{uid}/{(file.filename or 'bin')[:80]}"
                ref = b2_put_bytes(key, raw, content_type=file.content_type or "application/octet-stream")
        except Exception as e:
            print("[upload] ownership b2:", e)
        result = place_ns_object(
            ns=ns,
            object_name=object_name,
            text=description or object_name,
            description=description,
            user_id=str(user.id),
            org_id=scope.org_id or org_id,
            user_phone=scope.phone_uid,
            org_phone=resolve_org_phone(org_id=scope.org_id) if scope.org_id else None,
            workspace_id=workspace_id or scope.room_id,
            filename=file.filename or "",
            mime=file.content_type or "",
            payload_ref=ref,
        )
        if isinstance(result, dict):
            result = dict(result)
            result["ownership"] = scope.as_dict()
            result["payload_ref"] = ref
        return result

    print("[ACCD] /grid/ns/upload multipart mounted")
except Exception as _up:
    print("[ACCD] upload route skip:", type(_up).__name__, _up)


# ============================================================
# ACCD-SANDBOX (appended at EOF – do not move or interleave)
# ============================================================
try:
    from api.sandbox_api import router as _sandbox_router
    app.include_router(_sandbox_router)
    print("[ACCD] sandbox router mounted at /sandbox/*")
except Exception as _e:
    print(f"[ACCD] sandbox router not mounted: {_e}")


# ACCD-RAG-INSTANCE-ONLY
def get_context_from_memory(query: str) -> str:
    """Crawl bound instance grid only. Never platform."""
    q = (query or "").strip()
    if not q:
        return ""
    grid = None
    try:
        from integration import get_request_grid, get_active_grid
        grid = get_request_grid()
        if grid is None:
            grid = get_active_grid(allow_process_platform=False)
    except Exception as e:
        print("[RAG] get grid:", type(e).__name__, e)
    if grid is None:
        print("[RAG] no instance grid — empty context")
        return ""
    try:
        kind = getattr(grid, "grid_kind", None) or getattr(grid, "owner_kind", None)
        if kind == "platform" or getattr(grid, "is_platform", False):
            print("[RAG] refused platform grid")
            return ""
    except Exception:
        pass
    n = len(getattr(grid, "documents", None) or {})
    print(f"[RAG] instance docs={n} q={q[:60]!r}")
    try:
        from memory.grid_crawler import crawl_query
        raw = crawl_query(grid, q, lang="en", limit=32)
        cands = []
        if isinstance(raw, dict):
            cands = raw.get("candidates") or raw.get("full_query") or []
        elif isinstance(raw, list):
            cands = raw
        parts, seen = [], set()
        for c in (cands or [])[:32]:
            if not isinstance(c, dict):
                continue
            tx = (c.get("text") or c.get("snippet") or c.get("original") or "").strip()
            did = c.get("doc_id")
            if did is not None and hasattr(grid, "documents"):
                try:
                    doc = grid.documents.get(int(did))
                    if isinstance(doc, dict) and doc.get("text"):
                        tx = str(doc["text"]).strip()
                except Exception:
                    pass
            if tx and tx not in seen:
                seen.add(tx)
                parts.append(tx[:800])
        if not parts and n:
            qtok = set(q.lower().split())
            scored = []
            for doc in (grid.documents or {}).values():
                if not isinstance(doc, dict):
                    continue
                body = (doc.get("text") or "").strip()
                if not body:
                    continue
                sc = len(qtok & set(body.lower().split()))
                if sc:
                    scored.append((sc, body))
            scored.sort(key=lambda x: -x[0])
            for _, body in scored[:16]:
                if body not in seen:
                    parts.append(body[:800])
        ctx = "\n\n".join(parts)
        print(f"[RAG] context_chars={len(ctx)}")
        return ctx
    except Exception as e:
        print("[RAG] crawl:", type(e).__name__, e)
        return ""

print("[ACCD] RAG instance-only rebound")

# ACCD-HITL-TOOLS-EXECUTE
class ToolExecuteRequest(BaseModel):
    name: str
    args: dict = {}
    workspace_id: Optional[str] = None
    room_id: Optional[str] = None
    org_id: Optional[str] = None
    selected_steps: Optional[list] = None
    approved: bool = True

@app.post("/tools/execute")
async def tools_execute(req: ToolExecuteRequest, user: User = Depends(get_current_user)):
    """HITL Approve -> ToolRegistry.dispatch with approved=True."""
    from integration import bootstrap, get_state
    bootstrap()
    st = get_state()
    registry = st.get("registry")
    if registry is None:
        raise HTTPException(503, "tool registry not ready")
    from agent.tools import ToolCall, ToolResult
    name = (req.name or "").strip()
    if not name:
        raise HTTPException(400, "name required")
    args = dict(req.args or {})
    actor = str(getattr(user, "phone", None) or getattr(user, "id", "") or "")
    ws = req.workspace_id or req.room_id
    call = ToolCall(
        name=name,
        args=args,
        actor_id=actor,
        organization_id=req.org_id,
        workspace_id=ws,
    )
    try:
        result = registry.dispatch(
            call,
            allow_mutations=True,
            approved=bool(req.approved),
        )
    except Exception as e:
        print("[ACCD-HITL] dispatch", type(e).__name__, e)
        raise HTTPException(500, f"tool failed: {type(e).__name__}: {e}") from e
    if not isinstance(result, ToolResult):
        return {
            "ok": True,
            "name": name,
            "result": result,
            "selected_steps": req.selected_steps or [],
        }
    out_val = result.value
    try:
        if isinstance(out_val, (bytes, bytearray)):
            out_val = out_val[:500].decode("utf-8", errors="replace")
    except Exception:
        out_val = str(out_val)[:2000]
    return {
        "ok": bool(result.ok),
        "name": name,
        "result": out_val,
        "error": result.error,
        "hash": result.hash,
        "selected_steps": req.selected_steps or [],
    }

print("[ACCD] HITL /tools/execute mounted")


