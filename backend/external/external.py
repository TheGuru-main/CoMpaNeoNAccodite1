# # YOUTUBE-REMOVED
"""
CoMpaNeoN External Source Adapter Layer
========================================

External acquisition providers used by web_crawler.py.

Responsibilities
----------------
- Define external source directions/endpoints.
- Provide normalized adapters for external APIs.
- Support dictionaries, news, books, e-library, Wikipedia,
  GitHub, financial sources and APITube.
- Return normalized external documents to web_crawler.py.
- Preserve source identity and provenance.
- Detect language where possible.
- Provide video metadata, subtitles and transcript information
  where legitimately available.

IMPORTANT
---------
external.py does NOT:

- crawl autonomously
- decide MemoryGrid placement
- perform GSP placement
- rank knowledge
- build WordChain relationships
- perform WordUnderstanding
- manage STM/LTM
- generate prompts
- generate AI responses

Architecture
------------

                external.py
                     │
             source adapters
                     │
                     ▼
               web_crawler.py
                     │
       ┌─────────────┼─────────────┐
       │             │             │
   validate       checksum      normalize
       │             │             │
       └─────────────┼─────────────┘
                     ▼
                MemoryGrid
                     │
                     ▼
                  Ranking
                     │
                     ▼
                 WordChain
                     │
                     ▼
              WordUnderstanding

The crawler is the owner of acquisition.
This module simply knows how to communicate with external sources.
"""

from __future__ import annotations

import hashlib
import os
from typing import (
    Any,
    Dict,
    List,
    Optional,
)

import httpx

try:
    from langdetect import detect as detect_language
except ImportError:
    detect_language = None


# ============================================================================
# CONFIGURATION
# ============================================================================

DEFAULT_TIMEOUT = 20.0
DEFAULT_LIMIT = 5


# ============================================================================
# SOURCE REGISTRY
# ============================================================================

EXTERNAL_SOURCES: Dict[str, Dict[str, Any]] = {

    "dictionary": {
        "type": "dictionary",
        "provider": "dictionaryapi.dev",
        "base_url": (
            "https://api.dictionaryapi.dev/api/v2/entries/en"
        ),
        "requires_key": False,
        "capabilities": [
            "definitions",
            "meanings",
            "phonetics",
        ],
    },

    "news": {
        "type": "news",
        "provider": "gnews",
        "base_url": (
            "https://gnews.io/api/v4/search"
        ),
        "requires_key": True,
        "environment_key": "GNEWS_API_KEY",
        "capabilities": [
            "search",
            "articles",
            "publication_date",
        ],
    },

    "openlibrary": {
        "type": "book",
        "provider": "openlibrary",
        "base_url": (
            "https://openlibrary.org/search.json"
        ),
        "requires_key": False,
        "capabilities": [
            "books",
            "authors",
            "subjects",
            "publication_year",
        ],
    },

    "google_books": {
        "type": "ebook",
        "provider": "google_books",
        "base_url": (
            "https://www.googleapis.com/books/v1/volumes"
        ),
        "requires_key": False,
        "capabilities": [
            "books",
            "authors",
            "subjects",
            "metadata",
            "preview",
        ],
    },

    "wikipedia": {
        "type": "encyclopedia",
        "provider": "wikipedia",
        "base_url": (
            "https://en.wikipedia.org/w/api.php"
        ),
        "requires_key": False,
        "capabilities": [
            "search",
            "summary",
            "encyclopedia",
        ],
    },

    "github": {
        "type": "repository",
        "provider": "github",
        "base_url": (
            "https://api.github.com"
        ),
        "requires_key": False,
        "environment_key": "GITHUB_TOKEN",
        "capabilities": [
            "repositories",
            "code",
            "documentation",
            "ebooks",
        ],
    },

    "alphavantage": {
        "type": "financial",
        "provider": "alpha_vantage",
        "base_url": (
            "https://www.alphavantage.co/query"
        ),
        "requires_key": True,
        "environment_key": "ALPHA_VANTAGE_API_KEY",
        "capabilities": [
            "stocks",
            "market_data",
        ],
    },

    "financial_modeling_prep": {
        "type": "financial",
        "provider": "financial_modeling_prep",
        "base_url": (
            "https://financialmodelingprep.com/api/v3"
        ),
        "requires_key": True,
        "environment_key": "FMP_API_KEY",
        "capabilities": [
            "company_profile",
            "financial_data",
        ],
    },

    "apitube": {
        "type": "video",
        "provider": "apitube",
        "base_url": (
            "https://api.apitube.io"
        ),
        "requires_key": True,
        "environment_key": "APITUBE_API_KEY",
        "capabilities": [
            "video_search",
            "video_metadata",
            "media_discovery",
        ],
    },
    "scrapingbee": {
        "name": "ScrapingBee",
        "provider": "scrapingbee",
        "base_url": "https://app.scrapingbee.com/api/v1/",
        "environment_key": "SCRAPINGBEE_API_KEY",
        "kind": "fallback",
    },

}


# ============================================================================
# NORMALIZATION
# ============================================================================

def normalize_source(
    source: str,
) -> str:
    """
    Normalize an external source name.
    """

    return str(
        source or ""
    ).strip().lower()


# SCRAPINGBEE-FALLBACK

def _scrapingbee_available() -> bool:
    import os
    return bool(os.environ.get("SCRAPINGBEE_API_KEY", "").strip())


async def fetch_scrapingbee(url: str, *, render_js: bool = True) -> dict:
    """
    Fallback fetcher for pages the standard fetchers can't reach.
    Uses ScrapingBee when SCRAPINGBEE_API_KEY is configured.
    Returns a normalized dict: {ok, url, text, source, error}.
    """
    if not _scrapingbee_available():
        return {"ok": False, "url": url, "text": "",
                "source": "scrapingbee",
                "error": "SCRAPINGBEE_API_KEY not set"}
    try:
        try:
            from external.scrapingbee import fetch_page
        except ImportError:
            from scrapingbee import fetch_page  # type: ignore
        data = await fetch_page(url, render_js=render_js)
        if isinstance(data, dict):
            data.setdefault("ok", True)
            data.setdefault("source", "scrapingbee")
            return data
        return {"ok": True, "url": url, "text": str(data),
                "source": "scrapingbee", "error": None}
    except Exception as e:
        return {"ok": False, "url": url, "text": "",
                "source": "scrapingbee",
                "error": f"{type(e).__name__}: {e}"}


def get_source(
    source: str,
) -> Optional[Dict[str, Any]]:
    """
    Return source configuration.
    """

    return EXTERNAL_SOURCES.get(
        normalize_source(source)
    )


def list_sources() -> List[str]:
    """
    Return all registered external sources.
    """

    return list(
        EXTERNAL_SOURCES.keys()
    )


# ============================================================================
# LANGUAGE
# ============================================================================

def detect_content_language(
    text: str,
) -> Optional[str]:
    """
    Detect language using langdetect when available.

    This is deliberately advisory.

    tokenizer.py remains the canonical linguistic tokenizer.
    """

    if not text:
        return None

    if detect_language is None:
        return None

    try:
        return detect_language(
            str(text)
        )
    except Exception:
        return None


# ============================================================================
# CHECKSUM
# ============================================================================

def content_checksum(
    content: str,
) -> str:
    """
    Produce a deterministic SHA-256 checksum.

    The crawler can use this to identify duplicate content.
    """

    return hashlib.sha256(
        str(content).encode(
            "utf-8"
        )
    ).hexdigest()


# ============================================================================
# NORMALIZED DOCUMENT
# ============================================================================

def normalize_document(
    *,
    source: str,
    source_type: str,
    content: str = "",
    title: str = "",
    url: str = "",
    external_id: Optional[str] = None,
    metadata: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Convert an external result into the common crawler document format.

    web_crawler.py consumes this structure.
    """

    metadata = dict(
        metadata or {}
    )

    language = (
        metadata.get("language")
        or detect_content_language(
            content
        )
    )

    return {
        "source": normalize_source(
            source
        ),

        "source_type": source_type,

        "external_id": external_id,

        "url": url,

        "title": title,

        "content": content,

        "language": language,

        "checksum": content_checksum(
            content
        ) if content else None,

        "metadata": metadata,
    }


# ============================================================================
# HTTP CLIENT
# ============================================================================

def _client() -> httpx.AsyncClient:
    """
    Construct a standard external HTTP client.

    The crawler controls when requests are made.
    """

    return httpx.AsyncClient(
        timeout=DEFAULT_TIMEOUT,
        follow_redirects=True,
        headers={
            "User-Agent": (
                "CoMpaNeoN-WebCrawler/1.0"
            )
        },
    )


# ============================================================================
# DICTIONARY
# ============================================================================

async def fetch_dictionary(
    word: str,
) -> Dict[str, Any]:

    source = get_source(
        "dictionary"
    )

    if not source:
        return {
            "documents": []
        }

    url = (
        f"{source['base_url']}/"
        f"{word}"
    )

    async with _client() as client:

        try:

            response = await client.get(
                url
            )

            if response.status_code != 200:
                return {
                    "documents": []
                }

            data = response.json()

            if not data:
                return {
                    "documents": []
                }

            entry = data[0]

            meanings = entry.get(
                "meanings",
                []
            )

            content = (
                f"{word}\n"
                f"{meanings}"
            )

            document = normalize_document(
                source="dictionary",
                source_type="dictionary",
                content=content,
                title=word,
                url=url,
                external_id=word,
                metadata={
                    "meanings": meanings,
                    "phonetics": entry.get(
                        "phonetics",
                        []
                    ),
                },
            )

            return {
                "documents": [
                    document
                ]
            }

        except Exception as exc:

            return {
                "documents": [],
                "error": str(exc),
            }


# ============================================================================
# NEWS
# ============================================================================

async def fetch_news(
    query: str,
    limit: int = DEFAULT_LIMIT,
) -> Dict[str, Any]:

    api_key = os.getenv(
        "GNEWS_API_KEY"
    )

    if not api_key:
        return {
            "documents": [],
            "note": (
                "GNEWS_API_KEY not set"
            ),
        }

    source = get_source(
        "news"
    )

    params = {
        "q": query,
        "token": api_key,
        "lang": "en",
        "max": limit,
    }

    async with _client() as client:

        try:

            response = await client.get(
                source["base_url"],
                params=params,
            )

            if response.status_code != 200:
                return {
                    "documents": []
                }

            articles = response.json().get(
                "articles",
                []
            )

            documents = []

            for article in articles:

                content = (
                    article.get(
                        "content"
                    )
                    or article.get(
                        "description"
                    )
                    or ""
                )

                documents.append(
                    normalize_document(
                        source="news",
                        source_type="article",
                        content=content,
                        title=article.get(
                            "title",
                            "",
                        ),
                        url=article.get(
                            "url",
                            "",
                        ),
                        external_id=article.get(
                            "url"
                        ),
                        metadata={
                            "published_at": article.get(
                                "publishedAt"
                            ),
                            "source_name": (
                                article.get(
                                    "source",
                                    {}
                                ).get(
                                    "name"
                                )
                            ),
                            "image": article.get(
                                "image"
                            ),
                        },
                    )
                )

            return {
                "documents": documents
            }

        except Exception as exc:

            return {
                "documents": [],
                "error": str(exc),
            }


# ============================================================================
# OPENLIBRARY
# ============================================================================

async def fetch_books(
    query: str,
    category: str = "",
    limit: int = DEFAULT_LIMIT,
) -> Dict[str, Any]:

    source = get_source(
        "openlibrary"
    )

    params = {
        "q": query,
        "limit": limit,
    }

    if category:
        params[
            "subject"
        ] = category

    async with _client() as client:

        try:

            response = await client.get(
                source["base_url"],
                params=params,
            )

            if response.status_code != 200:
                return {
                    "documents": []
                }

            docs = response.json().get(
                "docs",
                []
            )

            documents = []

            for book in docs:

                title = book.get(
                    "title",
                    ""
                )

                authors = book.get(
                    "author_name",
                    []
                )

                content = (
                    f"Title: {title}\n"
                    f"Authors: "
                    f"{', '.join(authors)}\n"
                    f"Subjects: "
                    f"{', '.join(book.get('subject', [])[:10])}"
                )

                documents.append(
                    normalize_document(
                        source="openlibrary",
                        source_type="book",
                        content=content,
                        title=title,
                        external_id=str(
                            book.get(
                                "key",
                                title,
                            )
                        ),
                        metadata={
                            "authors": authors,
                            "year": book.get(
                                "first_publish_year"
                            ),
                            "subjects": book.get(
                                "subject",
                                []
                            )[:20],
                        },
                    )
                )

            return {
                "documents": documents
            }

        except Exception as exc:

            return {
                "documents": [],
                "error": str(exc),
            }


# ============================================================================
# GOOGLE BOOKS / E-LIBRARY
# ============================================================================

async def fetch_elibrary(
    query: str,
    category: str = "",
    limit: int = DEFAULT_LIMIT,
) -> Dict[str, Any]:

    source = get_source(
        "google_books"
    )

    params = {
        "q": query,
        "maxResults": limit,
    }

    if category:
        params[
            "subject"
        ] = category

    async with _client() as client:

        try:

            response = await client.get(
                source["base_url"],
                params=params,
            )

            if response.status_code != 200:
                return {
                    "documents": []
                }

            items = response.json().get(
                "items",
                []
            )

            documents = []

            for item in items:

                info = item.get(
                    "volumeInfo",
                    {}
                )

                title = info.get(
                    "title",
                    ""
                )

                authors = info.get(
                    "authors",
                    []
                )

                description = info.get(
                    "description",
                    ""
                )

                content = (
                    f"Title: {title}\n"
                    f"Authors: "
                    f"{', '.join(authors)}\n"
                    f"{description}"
                )

                documents.append(
                    normalize_document(
                        source="google_books",
                        source_type="ebook",
                        content=content,
                        title=title,
                        url=info.get(
                            "infoLink",
                            "",
                        ),
                        external_id=item.get(
                            "id"
                        ),
                        metadata={
                            "authors": authors,
                            "published_date": info.get(
                                "publishedDate"
                            ),
                            "categories": info.get(
                                "categories",
                                []
                            ),
                            "description": description,
                        },
                    )
                )

            return {
                "documents": documents
            }

        except Exception as exc:

            return {
                "documents": [],
                "error": str(exc),
            }


# ============================================================================
# WIKIPEDIA
# ============================================================================

async def fetch_wikipedia(
    query: str,
    lang: str = "en",
    limit: int = 3,
) -> Dict[str, Any]:

    search_url = (
        f"https://{lang}.wikipedia.org/"
        "w/api.php"
    )

    summary_base = (
        f"https://{lang}.wikipedia.org/"
        "api/rest_v1/page/summary/"
    )

    params = {
        "action": "query",
        "list": "search",
        "srsearch": query,
        "format": "json",
        "srlimit": limit,
        "srprop": "",
    }

    async with _client() as client:

        try:

            response = await client.get(
                search_url,
                params=params,
            )

            if response.status_code != 200:
                return {
                    "documents": []
                }

            search_results = response.json().get(
                "query",
                {}
            ).get(
                "search",
                []
            )

            documents = []

            for result in search_results:

                title = result.get(
                    "title",
                    ""
                )

                try:

                    summary_response = await client.get(
                        f"{summary_base}{title}"
                    )

                    if summary_response.status_code != 200:
                        continue

                    data = summary_response.json()

                    extract = data.get(
                        "extract",
                        ""
                    )

                    documents.append(
                        normalize_document(
                            source="wikipedia",
                            source_type="encyclopedia",
                            content=extract,
                            title=title,
                            url=(
                                data.get(
                                    "content_urls",
                                    {}
                                )
                                .get(
                                    "desktop",
                                    {}
                                )
                                .get(
                                    "page",
                                    ""
                                )
                            ),
                            external_id=title,
                            metadata={
                                "language": lang,
                                "description": data.get(
                                    "description"
                                ),
                            },
                        )
                    )

                except Exception:
                    continue

            return {
                "documents": documents
            }

        except Exception as exc:

            return {
                "documents": [],
                "error": str(exc),
            }


# ============================================================================
# GITHUB
# ============================================================================

async def fetch_github_ebooks(
    query: str,
    limit: int = DEFAULT_LIMIT,
) -> Dict[str, Any]:

    token = os.getenv(
        "GITHUB_TOKEN"
    )

    headers = {
        "Accept": (
            "application/vnd.github+json"
        )
    }

    if token:
        headers[
            "Authorization"
        ] = f"Bearer {token}"

    source = get_source(
        "github"
    )

    params = {
        "q": f"{query} ebook",
        "per_page": limit,
    }

    async with _client() as client:

        try:

            response = await client.get(
                f"{source['base_url']}/search/repositories",
                headers=headers,
                params=params,
            )

            if response.status_code != 200:
                return {
                    "documents": []
                }

            items = response.json().get(
                "items",
                []
            )

            documents = []

            for repo in items:

                content = (
                    repo.get(
                        "description"
                    )
                    or ""
                )

                documents.append(
                    normalize_document(
                        source="github",
                        source_type="repository",
                        content=content,
                        title=repo.get(
                            "full_name",
                            ""
                        ),
                        url=repo.get(
                            "html_url",
                            ""
                        ),
                        external_id=str(
                            repo.get(
                                "id"
                            )
                        ),
                        metadata={
                            "stars": repo.get(
                                "stargazers_count"
                            ),
                            "language": repo.get(
                                "language"
                            ),
                            "description": repo.get(
                                "description"
                            ),
                        },
                    )
                )

            return {
                "documents": documents
            }

        except Exception as exc:

            return {
                "documents": [],
                "error": str(exc),
            }


# ============================================================================
# CODE TEXTBOOK
# ============================================================================

async def fetch_code_textbook(
    query: str,
) -> Dict[str, Any]:

    return await fetch_elibrary(
        f"{query} programming"
    )


# ============================================================================
# ALPHA VANTAGE
# ============================================================================

async def fetch_alphavantage(
    symbol: str,
) -> Dict[str, Any]:

    api_key = os.getenv(
        "ALPHA_VANTAGE_API_KEY"
    )

    if not api_key:
        return {
            "documents": [],
            "note": (
                "ALPHA_VANTAGE_API_KEY not set"
            ),
        }

    source = get_source(
        "alphavantage"
    )

    params = {
        "function": "GLOBAL_QUOTE",
        "symbol": symbol,
        "apikey": api_key,
    }

    async with _client() as client:

        try:

            response = await client.get(
                source["base_url"],
                params=params,
            )

            if response.status_code != 200:
                return {
                    "documents": []
                }

            quote = response.json().get(
                "Global Quote",
                {}
            )

            content = str(
                quote
            )

            return {
                "documents": [
                    normalize_document(
                        source="alphavantage",
                        source_type="financial",
                        content=content,
                        title=symbol,
                        external_id=symbol,
                        metadata={
                            "quote": quote
                        },
                    )
                ]
            }

        except Exception as exc:

            return {
                "documents": [],
                "error": str(exc),
            }


# ============================================================================
# FINANCIAL MODELING PREP
# ============================================================================

async def fetch_financial_modelling_prep(
    symbol: str,
) -> Dict[str, Any]:

    api_key = os.getenv(
        "FMP_API_KEY"
    )

    if not api_key:
        return {
            "documents": [],
            "note": (
                "FMP_API_KEY not set"
            ),
        }

    source = get_source(
        "financial_modeling_prep"
    )

    url = (
        f"{source['base_url']}/"
        f"profile/{symbol}"
    )

    params = {
        "apikey": api_key
    }

    async with _client() as client:

        try:

            response = await client.get(
                url,
                params=params,
            )

            if response.status_code != 200:
                return {
                    "documents": []
                }

            data = response.json()

            profile = (
                data[0]
                if data
                else {}
            )

            content = str(
                profile
            )

            return {
                "documents": [
                    normalize_document(
                        source=(
                            "financial_modeling_prep"
                        ),
                        source_type="financial",
                        content=content,
                        title=symbol,
                        external_id=symbol,
                        metadata={
                            "profile": profile
                        },
                    )
                ]
            }

        except Exception as exc:

            return {
                "documents": [],
                "error": str(exc),
            }




# ============================================================================
# APITUBE
# ============================================================================

async def fetch_apitube_videos(
    query: str,
    limit: int = DEFAULT_LIMIT,
) -> Dict[str, Any]:
    """
    APITube video/media discovery adapter.

    The exact API route may vary according to the APITube account/product
    being used. Therefore the endpoint is configurable through:

        APITUBE_API_BASE_URL

    rather than being permanently embedded into the crawler.
    """

    api_key = os.getenv(
        "APITUBE_API_KEY"
    )

    if not api_key:
        return {
            "documents": [],
            "note": (
                "APITUBE_API_KEY not set"
            ),
        }

    base_url = os.getenv(
        "APITUBE_API_BASE_URL",
        "https://api.apitube.io",
    )

    endpoint = os.getenv(
        "APITUBE_VIDEO_SEARCH_PATH",
        "/v1/videos/search",
    )

    params = {
        "q": query,
        "limit": limit,
        "api_key": api_key,
    }

    async with _client() as client:

        try:

            response = await client.get(
                f"{base_url.rstrip('/')}"
                f"/{endpoint.lstrip('/')}",
                params=params,
            )

            if response.status_code != 200:
                return {
                    "documents": [],
                    "error": (
                        f"HTTP "
                        f"{response.status_code}"
                    ),
                }

            data = response.json()

            items = (
                data.get("results")
                or data.get("items")
                or data.get("videos")
                or []
            )

            documents = []

            for item in items:

                title = (
                    item.get("title")
                    or ""
                )

                description = (
                    item.get(
                        "description"
                    )
                    or ""
                )

                url = (
                    item.get("url")
                    or item.get(
                        "web_url"
                    )
                    or ""
                )

                external_id = (
                    item.get("id")
                    or item.get(
                        "video_id"
                    )
                )

                content = (
                    f"{title}\n"
                    f"{description}"
                )

                documents.append(
                    normalize_document(
                        source="apitube",
                        source_type="video",
                        content=content,
                        title=title,
                        url=url,
                        external_id=(
                            str(external_id)
                            if external_id
                            else None
                        ),
                        metadata={
                            "raw_provider": item,
                            "license": (
                                item.get("license")
                                or item.get("license_name")
                                or item.get("license_type")
                                or item.get("licence")
                                or item.get("licence_name")
                                or item.get("licence_type")
                            ),
                            "license_url": (
                                item.get("license_url")
                                or item.get("licence_url")
                            ),
                            "transcript_available": bool(
                                item.get("transcript")
                            ),
                            "subtitles_available": bool(
                                item.get("subtitles")
                            ),
                        },
                    )
                )

            return {
                "documents": documents
            }

        except Exception as exc:

            return {
                "documents": [],
                "error": str(exc),
            }


# ============================================================================
# VIDEO TRANSCRIPT NORMALIZATION
# ===================================================

def normalize_video_transcript(
    *,
    source: str,
    video_id: str,
    transcript: str,
    title: str = "",
    url: str = "",
    metadata: Optional[
        Dict[str, Any]
    ] = None,
) -> Dict[str, Any]:
    """
    Convert a retrieved video transcript into a crawler document.

    The actual transcript acquisition is deliberately left to the
    appropriate provider/crawler implementation.
    """

    metadata = dict(
        metadata or {}
    )

    metadata[
        "transcript_available"
    ] = bool(
        transcript
    )

    return normalize_document(
        source=source,
        source_type="video_transcript",
        content=transcript,
        title=title,
        url=url,
        external_id=video_id,
        metadata=metadata,
    )


# ============================================================================
# PROVIDER DISPATCH
# ============================================================================

async def search_external(
    source: str,
    query: str,
    **kwargs: Any,
) -> Dict[str, Any]:
    """
    Generic provider dispatcher.

    web_crawler.py can call:

        await search_external(
            query,
        )

    without knowing the implementation details of the provider.
    """

    source = normalize_source(
        source
    )

    if source == "dictionary":
        return await fetch_dictionary(
            query
        )

    if source == "news":
        return await fetch_news(
            query,
            **kwargs,
        )

    if source == "openlibrary":
        return await fetch_books(
            query,
            **kwargs,
        )

    if source == "google_books":
        return await fetch_elibrary(
            query,
            **kwargs,
        )

    if source == "wikipedia":
        return await fetch_wikipedia(
            query,
            **kwargs,
        )

    if source == "github":
        return await fetch_github_ebooks(
            query,
            **kwargs,
        )
# SOURCE METADATA
# ============================================================================

def source_metadata(
    source: str,
) -> Dict[str, Any]:
    """
    Return crawler-facing information about a source.
    """

    config = get_source(
        source
    )

    if not config:
        return {}

    result = dict(
        config
    )

    environment_key = config.get(
        "environment_key"
    )

    if environment_key:
        result[
            "configured"
        ] = bool(
            os.getenv(
                environment_key
            )
        )
    else:
        result[
            "configured"
        ] = True

    return result


# ============================================================================
# REGISTRY
# ============================================================================

def external_registry() -> Dict[str, Any]:
    """
    Return the complete external provider registry.

    Useful for web_crawler.py initialization and diagnostics.
    """

    return {
        source: source_metadata(
            source
        )
        for source in list_sources()
    }


# ============================================================================
# DEVELOPMENT TEST
# ============================================================================

if __name__ == "__main__":

    print(
        "Registered external sources:"
    )

    for source in list_sources():

        info = source_metadata(
            source
        )

        print(
            source,
            "->",
            info.get(
                "provider"
            ),
            "| configured:",
            info.get(
                "configured"
            ),
        )


# ACCD-GURU-CORE-REPOS — product codebases for seed + breakdown
GURU_CORE_REPOS = [
    "https://github.com/TheGuru-main/lominii",
    "https://github.com/TheGuru-main/shop-near-me",
    "https://github.com/TheGuru-main/Hi-Mate-Messenger",
    "https://github.com/TheGuru-main/GURUINNOVATIONS",
    "https://github.com/TheGuru-main/CoMpaNeoNAccodite1",
]

def guru_core_repo_urls():
    return list(GURU_CORE_REPOS)

def fetch_guru_core_repo_docs(*, max_files_per_repo: int = 200, max_file_bytes: int = 120000):
    """
    Clone/read GURU_CORE_REPOS and return normalize_document-shaped dicts (sync).
    Used by seed_crawler code domain + training seed.
    """
    import subprocess, tempfile, os
    from pathlib import Path as P
    docs = []
    CODE_EXT = {".py", ".js", ".ts", ".tsx", ".jsx", ".go", ".rs", ".java", ".css", ".html", ".sql", ".sh", ".md", ".json"}
    SKIP = {".git", "node_modules", "dist", "build", "__pycache__", "venv", ".venv", ".next"}
    root = P(os.environ.get("ACCD_SEED_REPOS_DIR") or (tempfile.gettempdir() + "/accd_guru_repos"))
    root.mkdir(parents=True, exist_ok=True)
    for url in GURU_CORE_REPOS:
        name = url.rstrip("/").split("/")[-1]
        dest = root / name
        if not (dest / ".git").exists():
            subprocess.run(["git", "clone", "--depth", "1", url + ("" if url.endswith(".git") else ".git"), str(dest)], check=False)
        if not dest.is_dir():
            continue
        n = 0
        for fp in dest.rglob("*"):
            if n >= max_files_per_repo:
                break
            if not fp.is_file() or any(s in fp.parts for s in SKIP):
                continue
            if fp.suffix.lower() not in CODE_EXT:
                continue
            try:
                if fp.stat().st_size > max_file_bytes or fp.stat().st_size < 20:
                    continue
                text = fp.read_text(encoding="utf-8", errors="replace")
            except Exception:
                continue
            rel = str(fp.relative_to(dest))
            body = f"REPO {name} FILE {rel}\n{text[:8000]}"
            try:
                doc = normalize_document(
                    source=f"github:{name}",
                    source_type="repository",
                    content=body,
                    title=f"{name}/{rel}",
                    url=f"{url}/blob/main/{rel}",
                    external_id=f"{name}:{rel}",
                    metadata={"repo": name, "path": rel, "guru_core": True},
                )
            except Exception:
                doc = {"source": f"github:{name}", "content": body, "title": f"{name}/{rel}", "metadata": {"guru_core": True}}
            docs.append(doc)
            n += 1
        print("[guru-core]", name, "files", n)
    return {"documents": docs, "count": len(docs)}

