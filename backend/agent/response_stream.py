"""
Response Stream
---------------

Controls the streaming lifecycle of CoMpaNeoN responses.

Responsibilities:
- Stream high-level AI activity/status events.
- Stream generated response text.
- Keep frontend rendering synchronized with backend generation.
- Support response cancellation.
- Preserve user/session/workspace/message identity.
- Preserve model version.
- Never expose private chain-of-thought.

This module does NOT:
- rank candidates
- retrieve memory
- generate follow-up questions
- alter prompts
- modify the tokenizer
- modify the model architecture

Those systems continue doing their own jobs.
"""

from __future__ import annotations

import asyncio
import uuid
from dataclasses import dataclass, asdict
from datetime import datetime, timezone
from typing import AsyncGenerator, Optional, Dict, Any

import torch
import torch.nn.functional as F

from model.ai_model import MiniCompanionAI
from tokenizer import tokenize, normalize_lang


# ---------------------------------------------------------------------------
# RESPONSE STATE
# ---------------------------------------------------------------------------

@dataclass
class ResponseContext:
    """
    Identity and deployment information attached to one AI response.
    """

    response_id: str
    user_id: Optional[str] = None
    session_id: Optional[str] = None
    workspace_id: Optional[str] = None
    message_id: Optional[str] = None
    model_version: str = "1.0.0.1idr"
    language: str = "en"

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


# ---------------------------------------------------------------------------
# RESPONSE EVENTS
# ---------------------------------------------------------------------------

def make_event(
    event_type: str,
    context: ResponseContext,
    **payload,
) -> Dict[str, Any]:
    """
    Build a frontend-safe stream event.

    event_type examples:

        status
        token
        complete
        error
        cancelled
    """

    return {
        "event": event_type,
        "response_id": context.response_id,
        "user_id": context.user_id,
        "session_id": context.session_id,
        "workspace_id": context.workspace_id,
        "message_id": context.message_id,
        "model_version": context.model_version,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        **payload,
    }


# ---------------------------------------------------------------------------
# HIGH-LEVEL ACTIVITY STATES
# ---------------------------------------------------------------------------

ACTIVITY_STAGES = {
    "understanding": {
        "label": "Understanding",
        "description": "Understanding your request.",
    },

    "recalling": {
        "label": "Recalling",
        "description": "Checking relevant memory and conversation context.",
    },

    "retrieving": {
        "label": "Retrieving",
        "description": "Retrieving relevant knowledge.",
    },

    "analyzing": {
        "label": "Analyzing",
        "description": "Analyzing relationships and context.",
    },

    "planning": {
        "label": "Planning",
        "description": "Planning the response.",
    },

    "generating": {
        "label": "Generating",
        "description": "Generating the response.",
    },

    "complete": {
        "label": "Complete",
        "description": "Response complete.",
    },
}


def activity_event(
    context: ResponseContext,
    stage: str,
) -> Dict[str, Any]:

    info = ACTIVITY_STAGES.get(
        stage,
        {
            "label": stage.title(),
            "description": "",
        },
    )

    return make_event(
        "status",
        context,
        stage=stage,
        label=info["label"],
        description=info["description"],
    )


# ---------------------------------------------------------------------------
# CANCELLATION
# ---------------------------------------------------------------------------

class ResponseCancellation:
    """
    Lightweight cancellation registry.

    A response can be cancelled by its response_id.

    This remains local to the running AI process.
    """

    def __init__(self):
        self._cancelled = set()

    def cancel(self, response_id: str):
        self._cancelled.add(response_id)

    def is_cancelled(self, response_id: str) -> bool:
        return response_id in self._cancelled

    def clear(self, response_id: str):
        self._cancelled.discard(response_id)


# Global cancellation controller.
cancellation = ResponseCancellation()


# ---------------------------------------------------------------------------
# TOKENIZER HELPERS
# ---------------------------------------------------------------------------



class ResponseStream:
    """
    Main response streaming controller.

    It sits between the AI backend and the frontend transport layer.

    Retrieval, ranking, memory, word-chain and prompt systems are
    external to this class and should be executed before generation.
    """

    def __init__(
        self,
        model: MiniCompanionAI,
        vocab: Dict[str, int],
        reverse: Dict[int, str],
        model_version: str = "1.0.0.1idr",
        device: Optional[torch.device] = None,
    ):

        self.model = model
        self.vocab = vocab
        self.reverse = reverse
        self.model_version = model_version

        self.device = device or torch.device(
            "cuda"
            if torch.cuda.is_available()
            else "cpu"
        )

        self.model.to(self.device)
        self.model.eval()

    # -----------------------------------------------------------------------
    # CREATE CONTEXT
    # -----------------------------------------------------------------------

    def create_context(
        self,
        user_id: Optional[str] = None,
        session_id: Optional[str] = None,
        workspace_id: Optional[str] = None,
        message_id: Optional[str] = None,
        language: str = "en",
    ) -> ResponseContext:

        return ResponseContext(
            response_id=str(uuid.uuid4()),
            user_id=user_id,
            session_id=session_id,
            workspace_id=workspace_id,
            message_id=message_id,
            model_version=self.model_version,
            language=normalize_lang(language),
        )

    # -----------------------------------------------------------------------
    # GENERATE
    # -----------------------------------------------------------------------

    async def generate(
        self,
        prompt: str,
        context: ResponseContext,
        max_len: int = 256,
        temperature: float = 0.7,
        stream_delay: float = 0.0,
    ) -> AsyncGenerator[Dict[str, Any], None]:
        """
        Generate and stream one response.

        The frontend receives:

            status
            token
            complete

        or:

            cancelled

        or:

            error
        """

        try:

            # ---------------------------------------------------------------
            # UNDERSTANDING
            # ---------------------------------------------------------------

            yield activity_event(
                context,
                "understanding",
            )

            await asyncio.sleep(0)

            if cancellation.is_cancelled(
                context.response_id
            ):
                yield make_event(
                    "cancelled",
                    context,
                )
                return

            # ---------------------------------------------------------------
            # RECALLING
            #
            # This is a status event only.
            #
            # Actual memory retrieval is performed outside this class.
            # ---------------------------------------------------------------

            yield activity_event(
                context,
                "recalling",
            )

            await asyncio.sleep(0)

            if cancellation.is_cancelled(
                context.response_id
            ):
                yield make_event(
                    "cancelled",
                    context,
                )
                return

            # ---------------------------------------------------------------
            # RETRIEVING
            # ---------------------------------------------------------------

            yield activity_event(
                context,
                "retrieving",
            )

            await asyncio.sleep(0)

            if cancellation.is_cancelled(
                context.response_id
            ):
                yield make_event(
                    "cancelled",
                    context,
                )
                return

            # ---------------------------------------------------------------
            # ANALYZING
            # ---------------------------------------------------------------

            yield activity_event(
                context,
                "analyzing",
            )

            await asyncio.sleep(0)

            if cancellation.is_cancelled(
                context.response_id
            ):
                yield make_event(
                    "cancelled",
                    context,
                )
                return

            # ---------------------------------------------------------------
            # PLANNING
            # ---------------------------------------------------------------

            yield activity_event(
                context,
                "planning",
            )

            await asyncio.sleep(0)

            if cancellation.is_cancelled(
                context.response_id
            ):
                yield make_event(
                    "cancelled",
                    context,
                )
                return

            # ---------------------------------------------------------------
            # GENERATION
            # ---------------------------------------------------------------

            yield activity_event(
                context,
                "generating",
            )

            input_ids = encode_prompt(
                prompt,
                self.vocab,
                context.language,
            )

            input_tensor = torch.tensor(
                [input_ids],
                dtype=torch.long,
                device=self.device,
            )

            generated_ids = []

            # ---------------------------------------------------------------
            # MODEL GENERATION (KV-cache: prefill once, then decode step tokens)
            # Each request owns its own cache; never reused across requests.
            # ---------------------------------------------------------------

            with torch.no_grad():
                kv_cache = {}
                # Prefill full prompt
                logits = self.model(input_tensor, kv_cache=kv_cache)[0, -1, :]

                for _ in range(max_len):

                    if cancellation.is_cancelled(
                        context.response_id
                    ):
                        yield make_event(
                            "cancelled",
                            context,
                            generated_tokens=len(
                                generated_ids
                            ),
                        )
                        return

                    # Prevent invalid temperatures.
                    safe_temperature = max(
                        float(temperature),
                        0.05,
                    )

                    step_logits = logits / safe_temperature

                    probs = F.softmax(
                        step_logits,
                        dim=-1,
                    )

                    next_id = torch.multinomial(
                        probs,
                        1,
                    ).item()

                    generated_ids.append(
                        next_id
                    )

                    if next_id == self.vocab.get(
                        "<end>",
                        3,
                    ):
                        break

                    # Decode only the new token with cache
                    step = torch.tensor(
                        [[next_id]],
                        dtype=torch.long,
                        device=self.device,
                    )
                    logits = self.model(step, kv_cache=kv_cache)[0, -1, :]

                    text = decode_token(
                        next_id,
                        self.reverse,
                        self.vocab,
                    )

                    if text is None:
                        continue

                    yield make_event(
                        "token",
                        context,
                        text=text,
                        token_id=next_id,
                    )

                    if stream_delay > 0:
                        await asyncio.sleep(
                            stream_delay
                        )
                    else:
                        await asyncio.sleep(0)

            # ---------------------------------------------------------------
            # COMPLETE
            # ---------------------------------------------------------------

            yield activity_event(
                context,
                "complete",
            )

            yield make_event(
                "complete",
                context,
                generated_tokens=len(
                    generated_ids
                ),
            )

        except asyncio.CancelledError:

            yield make_event(
                "cancelled",
                context,
            )

        except Exception as exc:

            yield make_event(
                "error",
                context,
                error=str(exc),
            )

        finally:

            cancellation.clear(
                context.response_id
            )


# ---------------------------------------------------------------------------
# RESPONSE CANCELLATION API
# ---------------------------------------------------------------------------

def cancel_response(
    response_id: str,
) -> bool:
    """
    Cancel an active response.
    """

    cancellation.cancel(
        response_id
    )

    return True


# ---------------------------------------------------------------------------
# SIMPLE STREAM HELPER
# ---------------------------------------------------------------------------

async def stream_response(
    model: MiniCompanionAI,
    vocab: Dict[str, int],
    reverse: Dict[int, str],
    prompt: str,
    user_id: Optional[str] = None,
    session_id: Optional[str] = None,
    workspace_id: Optional[str] = None,
    message_id: Optional[str] = None,
    language: str = "en",
    model_version: str = "1.0.0.1idr",
    max_len: int = 256,
    temperature: float = 0.7,
    stream_delay: float = 0.0,
) -> AsyncGenerator[Dict[str, Any], None]:
    """
    Convenience function for API routes.

    The API does not need to know the internal implementation
    of ResponseStream.
    """

    streamer = ResponseStream(
        model=model,
        vocab=vocab,
        reverse=reverse,
        model_version=model_version,
    )

    context = streamer.create_context(
        user_id=user_id,
        session_id=session_id,
        workspace_id=workspace_id,
        message_id=message_id,
        language=language,
    )

    async for event in streamer.generate(
        prompt=prompt,
        context=context,
        max_len=max_len,
        temperature=temperature,
        stream_delay=stream_delay,
    ):
        yield event

# ============================================================================
# RESPONSE STREAM V2
# ----------------------------------------------------------------------------
# Append-only production stream upgrade.
#
# Adds:
#   - per-token sequence numbers
#   - frontend #token# display form
#   - cumulative response text
#   - repetition penalty
#   - top-k sampling
#   - top-p sampling
#   - safer temperature handling
#   - richer completion metadata
#   - cancellation checks
#
# Existing ResponseContext / make_event / cancellation contracts remain.
# ============================================================================

def _accd_apply_repetition_penalty(
    logits,
    generated_ids,
    penalty: float,
):
    if penalty <= 1.0 or not generated_ids:
        return logits

    result = logits.clone()

    for token_id in set(generated_ids):
        value = result[token_id]

        if value < 0:
            result[token_id] = value * penalty
        else:
            result[token_id] = value / penalty

    return result


def _accd_top_k_filter(
    logits,
    top_k: int,
):
    if top_k <= 0:
        return logits

    top_k = min(
        int(top_k),
        logits.shape[-1],
    )

    values, _ = torch.topk(
        logits,
        top_k,
    )

    threshold = values[-1]

    return torch.where(
        logits < threshold,
        torch.full_like(
            logits,
            float("-inf"),
        ),
        logits,
    )


def _accd_top_p_filter(
    logits,
    top_p: float,
):
    if top_p >= 1.0:
        return logits

    top_p = max(
        float(top_p),
        0.05,
    )

    sorted_logits, sorted_indices = torch.sort(
        logits,
        descending=True,
    )

    sorted_probs = F.softmax(
        sorted_logits,
        dim=-1,
    )

    cumulative_probs = torch.cumsum(
        sorted_probs,
        dim=-1,
    )

    remove_mask = (
        cumulative_probs > top_p
    )

    # Keep at least the most probable token.
    remove_mask[0] = False

    sorted_logits = sorted_logits.masked_fill(
        remove_mask,
        float("-inf"),
    )

    filtered = torch.full_like(
        logits,
        float("-inf"),
    )

    filtered.scatter_(
        0,
        sorted_indices,
        sorted_logits,
    )

    return filtered


def _accd_render_stream_text(tokens) -> str:
    """Join tokens without inserting spaces before common closing punctuation."""
    result = ""
    closing = set(".,!?;:%)]}»”’")
    opening = set("([{«“‘")
    for item in tokens or []:
        token = str(item or "")
        if not token: continue
        if not result: result = token
        elif token[0] in closing or result[-1] in opening or token.startswith(("'", "’")): result += token
        else: result += " " + token
    return result


def _accd_frontend_token(text: str) -> str:
    """
    Frontend rendering contract.

    The backend retains the raw token in `text`.
    The frontend receives a predictable #token# representation.
    """

    if text is None:
        return ""

    value = str(text)

    if not value:
        return ""

    # Existing punctuation is kept inside the token.
    return f"#{value}#"


async def _accd_response_generate_v2(
    self,
    prompt: str,
    context: ResponseContext,
    max_len: int = 256,
    temperature: float = 0.7,
    stream_delay: float = 0.0,
    top_k: int = 40,
    top_p: float = 0.95,
    repetition_penalty: float = 1.05,
) -> AsyncGenerator[Dict[str, Any], None]:

    generated_ids = []
    generated_text = []
    self._stream_accum = ""

    safe_temperature = max(
        min(float(temperature), 2.0),
        0.05,
    )

    try:

        # ------------------------------------------------------------
        # UNDERSTANDING
        # ------------------------------------------------------------

        yield activity_event(
            context,
            "understanding",
        )

        await asyncio.sleep(0)

        # ------------------------------------------------------------
        # RECALLING
        # ------------------------------------------------------------

        if cancellation.is_cancelled(
            context.response_id
        ):
            yield make_event(
                "cancelled",
                context,
            )
            return

        yield activity_event(
            context,
            "recalling",
        )

        await asyncio.sleep(0)

        # ------------------------------------------------------------
        # RETRIEVING
        # ------------------------------------------------------------

        if cancellation.is_cancelled(
            context.response_id
        ):
            yield make_event(
                "cancelled",
                context,
            )
            return

        yield activity_event(
            context,
            "retrieving",
        )

        await asyncio.sleep(0)

        # ------------------------------------------------------------
        # ANALYZING
        # ------------------------------------------------------------

        if cancellation.is_cancelled(
            context.response_id
        ):
            yield make_event(
                "cancelled",
                context,
            )
            return

        yield activity_event(
            context,
            "analyzing",
        )

        await asyncio.sleep(0)

        # ------------------------------------------------------------
        # PLANNING
        # ------------------------------------------------------------

        if cancellation.is_cancelled(
            context.response_id
        ):
            yield make_event(
                "cancelled",
                context,
            )
            return

        yield activity_event(
            context,
            "planning",
        )

        await asyncio.sleep(0)

        # ------------------------------------------------------------
        # GENERATING
        # ------------------------------------------------------------

        yield activity_event(
            context,
            "generating",
        )

        input_ids = encode_prompt(prompt, self.vocab, context.language)
        if not input_ids:
            input_ids = [self.vocab.get("<start>", 2)]
        input_tensor = torch.tensor([input_ids], dtype=torch.long, device=self.device)
        kv_cache: Dict[int, Dict[str, Any]] = {}
        safe_temperature = max(min(float(temperature), 2.0), 0.05)

        # Prefill once, then decode each new token through the existing KV cache.
        with torch.inference_mode():
            logits = self.model(input_tensor, kv_cache=kv_cache)[0, -1, :].clone()

        for token_index in range(max(int(max_len), 1)):
            if cancellation.is_cancelled(context.response_id):
                yield make_event("cancelled", context, generated_tokens=len(generated_ids))
                return
            with torch.inference_mode():
                next_id = _accd_fast_sample_next_token(
                    logits,
                    generated_ids,
                    temperature=safe_temperature,
                    top_k=top_k,
                    top_p=top_p,
                    repetition_penalty=repetition_penalty,
                )
            generated_ids.append(next_id)
            if next_id == self.vocab.get("<end>", 3) or next_id == self.vocab.get("0004", 3):
                break

            token_text = decode_token(next_id, self.reverse, self.vocab)
            if token_text is not None:
                generated_text.append(token_text)
                # ACCD-P2 O(1) append
                if not hasattr(self, "_stream_accum"):
                    rendered_text = _accd_append_token_text("", token_text)
                else:
                    rendered_text = _accd_append_token_text(getattr(self, "_stream_accum", ""), token_text)
                self._stream_accum = rendered_text
                yield make_event("token", context, text=token_text,
                    display_token=_accd_frontend_token(token_text),
                    token_index=token_index, token_id=next_id,
                    stream_text=rendered_text, generated_tokens=len(generated_ids))
                if stream_delay > 0:
                    await asyncio.sleep(stream_delay)
                else:
                    await asyncio.sleep(0)

            next_tensor = torch.tensor([[next_id]], dtype=torch.long, device=self.device)
            with torch.inference_mode():
                logits = self.model(next_tensor, kv_cache=kv_cache)[0, -1, :].clone()

        # ------------------------------------------------------------
        # COMPLETE
        # ------------------------------------------------------------

        final_text = _accd_render_stream_text(generated_text)
        # ACCD-GO3-FT-RESPONSE-FILTER
        try:
            from agent.ft_response_filter import filter_response
            final_text, _fti = filter_response(final_text or '', prompt=str(getattr(self, '_last_prompt', '') or ''), store=False)
        except Exception:
            try:
                from ft_response_filter import filter_response
                final_text, _fti = filter_response(final_text or '', store=False)
            except Exception:
                pass

        yield activity_event(
            context,
            "complete",
        )

        yield make_event(
            "complete",
            context,

            text=final_text,

            stream_text=final_text,

            generated_tokens=len(
                generated_ids
            ),

            token_count=len(
                generated_text
            ),
        )

    except asyncio.CancelledError:

        yield make_event(
            "cancelled",
            context,
            generated_tokens=len(
                generated_ids
            ),
        )

    except Exception as exc:

        yield make_event(
            "error",
            context,
            error=str(exc),
            generated_tokens=len(
                generated_ids
            ),
        )

    finally:

        cancellation.clear(
            context.response_id
        )


# Replace the class method after the original class definition.
ResponseStream.generate = _accd_response_generate_v2

print(
    "[ACCD-STREAM] ResponseStream V2 enabled"
)



# ACCD-OPENCHAIN-ENCODE
# Align stream encode with open-chain vocab (0003/0004 markers, content seats).




# ACCD-STREAM-R2-TEXT


print("[ACCD-STREAM-R2-TEXT] encode clamp + decode")

# ACCD-ENCODE-FINAL-STABLE — sole runtime encode/decode for stream
def encode_prompt_DEAD_0(text, vocab, lang="en"):
    try:
        from tokenizer import tokenize, normalize_lang as _nl
        lang = _nl(lang or "en")
        tokens = tokenize(text, lang) or []
    except Exception:
        tokens = [{"normalized": w, "original": w, "stem": w} for w in str(text or "").split()]
    def _id(*keys, default=1):
        for k in keys:
            if k in vocab:
                try:
                    return int(vocab[k])
                except Exception:
                    pass
        return int(default)
    try:
        V = max(int(v) for v in vocab.values() if isinstance(v, (int, float))) + 1
    except Exception:
        V = max(len(vocab), 8)
    def _clamp(i):
        try:
            i = int(i)
        except Exception:
            return _id("0001", "<unk>", default=1) % max(V, 1)
        if i < 0:
            i = abs(i) % max(V, 1)
        if i >= V:
            i = i % max(V, 1)
        return i
    start_id = _clamp(_id("0003", "<start>", "start", default=2))
    end_id = _clamp(_id("0004", "<end>", "end", default=3))
    unk_id = _clamp(_id("0001", "<unk>", "unk", default=1))
    ids = [start_id]
    for token in tokens:
        if not isinstance(token, dict):
            continue
        word = str(token.get("stem") or token.get("normalized") or token.get("original") or "").strip()
        if not word:
            continue
        row = None
        for key in (word, word.lower()):
            if key in vocab:
                try:
                    row = int(vocab[key])
                    break
                except Exception:
                    pass
        if row is None:
            for ch in word.lower():
                ids.append(_clamp(vocab[ch]) if ch in vocab else unk_id)
            continue
        ids.append(_clamp(row))
    ids.append(end_id)
    return ids if len(ids) >= 2 else [start_id, end_id]

def decode_token(token_id, reverse, vocab):
    try:
        token_id = int(token_id)
    except Exception:
        return None
    start_id = int(vocab.get("0003", vocab.get("<start>", 2)))
    end_id = int(vocab.get("0004", vocab.get("<end>", 3)))
    pad_id = int(vocab.get("0000", vocab.get("<pad>", 0)))
    if token_id in {pad_id, start_id, end_id}:
        return None
    text = reverse.get(token_id) or reverse.get(str(token_id))
    if not text:
        return None
    s = str(text)
    if (s.startswith("<") and s.endswith(">")) or s.startswith("uid:") or s.startswith("chain:"):
        return None
    return s

print("[ACCD-ENCODE-FINAL-STABLE] stream encode/decode locked")

# ACCD-P2-FAST-SAMPLE + O(1) append
def _accd_append_token_text(current_text: str, next_token: str) -> str:
    tok = str(next_token or "")
    if not tok:
        return current_text
    if not current_text:
        return tok
    if tok[0] in ".,!?;:%)]}»”’" or current_text[-1] in "([{«“‘" or tok.startswith(("'", "’")):
        return current_text + tok
    return current_text + " " + tok

def _accd_fast_sample_next_token(
    logits,
    generated_ids,
    *,
    temperature: float = 0.7,
    top_k: int = 40,
    top_p: float = 0.95,
    repetition_penalty: float = 1.05,
) -> int:
    import torch
    import torch.nn.functional as F
    step_logits = logits.clone()
    if repetition_penalty and float(repetition_penalty) > 1.0 and generated_ids:
        for tid in set(generated_ids[-64:]):
            try:
                tid = int(tid)
                val = step_logits[tid]
                step_logits[tid] = val * repetition_penalty if val < 0 else val / repetition_penalty
            except Exception:
                pass
    safe_temp = max(min(float(temperature), 2.0), 0.05)
    step_logits = step_logits / safe_temp
    vocab_dim = int(step_logits.shape[-1])
    k = min(max(int(top_k), 1), vocab_dim) if top_k and int(top_k) > 0 else vocab_dim
    top_vals, top_idx = torch.topk(step_logits, k)
    if top_p is not None and float(top_p) < 1.0 and k > 1:
        p_thresh = max(float(top_p), 0.05)
        probs = F.softmax(top_vals, dim=-1)
        cum = torch.cumsum(probs, dim=-1)
        remove = cum > p_thresh
        remove[0] = False
        top_vals = top_vals.masked_fill(remove, float("-inf"))
    probs = F.softmax(top_vals, dim=-1)
    if torch.isnan(probs).any() or float(probs.sum()) <= 0:
        return int(top_idx[0].item())
    chosen = int(torch.multinomial(probs, 1).item())
    return int(top_idx[chosen].item())

print("[ACCD-P2-FAST-SAMPLE] topk then topp + O(1) append ready")

# ACCD-P2-ENCODE-PARITY — override encode_prompt (last wins)
def encode_prompt(text, vocab, lang="en", max_len=4096):
    try:
        from tokenizer import tokenize, normalize_lang as _nl
        lang = _nl(lang or "en")
        tokens = tokenize(text, lang) or []
    except Exception:
        tokens = [{"normalized": w, "original": w, "stem": w} for w in str(text or "").split()]
    def _id(*keys, default=1):
        for k in keys:
            if k in vocab:
                try:
                    return int(vocab[k])
                except Exception:
                    pass
        return int(default)
    try:
        V = max(int(v) for v in vocab.values() if isinstance(v, (int, float))) + 1
    except Exception:
        V = max(len(vocab), 8)
    def _clamp(i):
        try:
            i = int(i)
        except Exception:
            return _id("0001", "<unk>", default=1) % max(V, 1)
        if i < 0:
            i = abs(i) % max(V, 1)
        if i >= V:
            i = i % max(V, 1)
        return i
    start_id = _clamp(_id("0003", "<start>", "start", default=2))
    end_id = _clamp(_id("0004", "<end>", "end", default=3))
    unk_id = _clamp(_id("0001", "<unk>", "unk", default=1))
    body = []
    for token in tokens:
        if not isinstance(token, dict):
            continue
        # TRAIN-SEAT order: original / normalized before stem
        word = str(
            token.get("original")
            or token.get("normalized")
            or token.get("stem")
            or ""
        ).strip()
        if not word:
            continue
        row = None
        for key in (word, word.lower()):
            if key in vocab:
                try:
                    row = int(vocab[key])
                    break
                except Exception:
                    pass
        if row is None:
            try:
                from tokenizer import face_encode_prompt_token
                row = face_encode_prompt_token(word, lang)
            except Exception:
                row = None
        if row is None:
            for ch in word.lower():
                body.append(_clamp(vocab[ch]) if ch in vocab else unk_id)
            continue
        body.append(_clamp(row))
    ml = max(8, int(max_len or 4096))
    if len(body) > ml - 2:
        body = body[-(ml - 2):]
    ids = [start_id] + body + [end_id]
    return ids if len(ids) >= 2 else [start_id, end_id]

print("[ACCD-P2-ENCODE-PARITY] original/normalized first + max_len + face OOV")
