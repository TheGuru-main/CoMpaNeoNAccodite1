"""
ACCD-GO3-FT-RESPONSE-FILTER
Score outbound AI text with FineTuner domain signals; soft-filter; optional store.
Does not replace enforce_rules or verify_and_frame.
"""
from __future__ import annotations
from typing import Any, Dict, Optional, Tuple

_FT = None
_FT_ERR = None


def _get_ft(memory_grid=None):
    global _FT, _FT_ERR
    if _FT is not None:
        return _FT
    if _FT_ERR is not None and memory_grid is None:
        return None
    try:
        from training.fine_tuner_and_weight_scalar import FineTunerAndWeightScalar
        _FT = FineTunerAndWeightScalar(memory_grid=memory_grid) if memory_grid is not None else FineTunerAndWeightScalar()
        return _FT
    except Exception as e:
        try:
            from fine_tuner_and_weight_scalar import FineTunerAndWeightScalar
            _FT = FineTunerAndWeightScalar(memory_grid=memory_grid) if memory_grid is not None else FineTunerAndWeightScalar()
            return _FT
        except Exception as e2:
            _FT_ERR = e2
            return None


def score_response(
    text: str,
    *,
    prompt: str = "",
    lang: str = "en",
    metadata: Optional[Dict[str, Any]] = None,
    memory_grid=None,
    store: bool = False,
) -> Dict[str, Any]:
    """
    Returns:
      ok, weight, domains, notes, text (possibly unchanged)
    Low structural weight → notes only; empty/garbage → ok=False.
    """
    raw = (text or "").strip()
    meta = dict(metadata or {})
    meta.setdefault("source_type", "ai_response")
    meta.setdefault("role", "ai")
    out: Dict[str, Any] = {
        "ok": True,
        "weight": 1.0,
        "domains": [],
        "notes": [],
        "text": raw,
    }
    if not raw:
        out["ok"] = False
        out["notes"].append("empty_response")
        return out
    if len(raw) < 2:
        out["ok"] = False
        out["notes"].append("too_short")
        return out

    ft = _get_ft(memory_grid)
    if ft is None:
        out["notes"].append("finetuner_unavailable")
        return out

    # Domain detection via public-ish helpers when present
    domains = []
    weight = 1.0
    try:
        if hasattr(ft, "detect_domains"):
            domains = list(ft.detect_domains(raw) or [])
        elif hasattr(ft, "_detect_domains"):
            domains = list(ft._detect_domains(raw) or [])
    except Exception as e:
        out["notes"].append(f"domain_skip:{type(e).__name__}")

    try:
        if hasattr(ft, "domain_weight") and domains:
            weight = float(ft.domain_weight(domains[0])) if not isinstance(domains[0], (list, tuple)) else float(ft.domain_weight(domains[0][0]))
        elif hasattr(ft, "compute_weight"):
            weight = float(ft.compute_weight(raw, lang=lang) or 1.0)
        elif hasattr(ft, "structure_weight"):
            weight = float(ft.structure_weight(raw) or 1.0)
    except Exception as e:
        out["notes"].append(f"weight_skip:{type(e).__name__}")

    # Blend prompt alignment: if reply is only filler while prompt asks for code
    pl = (prompt or "").lower()
    if any(k in pl for k in ("code", "function", "implement", "fix", "compile", "endpoint")):
        if "```" not in raw and not any(k in raw.lower() for k in ("def ", "class ", "function", "return", "import ")):
            weight *= 0.85
            out["notes"].append("code_prompt_low_code_surface")

    weight = max(0.1, min(10.0, float(weight)))
    out["weight"] = weight
    out["domains"] = domains if isinstance(domains, list) else [domains]

    if weight < 0.35:
        out["notes"].append("low_domain_weight")
        # Soft: keep text; caller may prepend coaching — do not blank the answer
        out["ok"] = True

    if store and weight >= 0.9:
        try:
            meta["sample_weight"] = weight
            meta["domains"] = out["domains"]
            meta["training_eligible"] = True
            if hasattr(ft, "process_user_input"):
                ft.process_user_input(text=raw, lang=lang, metadata=meta, store=True)
            out["notes"].append("stored_for_ft")
        except Exception as e:
            out["notes"].append(f"store_skip:{type(e).__name__}")

    return out


def filter_response(
    text: str,
    *,
    prompt: str = "",
    temperament: str = "",
    lang: str = "en",
    metadata: Optional[Dict[str, Any]] = None,
    memory_grid=None,
    store: bool = False,
) -> Tuple[str, Dict[str, Any]]:
    """
    Apply score_response. On hard fail return a short safe line.
    Soft low-weight keeps text and attaches notes in the dict.
    """
    info = score_response(
        text,
        prompt=prompt,
        lang=lang,
        metadata=metadata,
        memory_grid=memory_grid,
        store=store,
    )
    if not info.get("ok"):
        return (
            "I need a clearer target to answer well. Please restate the goal in one line.",
            info,
        )
    return info.get("text") or text, info
