"""Shared httpx2 client for the metadata sources.

Tests replace `transport` with an `httpx2.MockTransport`, so no test ever
reaches TMDB or Google Books.
"""

import logging

import httpx2

logger = logging.getLogger(__name__)

USER_AGENT = "alanbignon-media/1.0 (media.alanbignon.com)"
TIMEOUT = httpx2.Timeout(10.0)

transport: httpx2.BaseTransport | None = None


class SourceError(Exception):
    """The external source failed or is not configured. The message reaches
    the user (a 502's detail, an MCP tool error): never a URL or a raw HTTP
    error."""


class NotAtSourceError(SourceError):
    """The source has no such item (it answered 404)."""


def failure(source: str, exc: httpx2.HTTPError) -> SourceError:
    """A readable error for a failed request to `source`; the raw one, with
    its URL, only goes to the log."""
    logger.warning("%s request failed: %s", source, exc)
    if isinstance(exc, httpx2.HTTPStatusError):
        status = exc.response.status_code
        if status == 404:
            return NotAtSourceError(f"{source} has no such item")
        return SourceError(f"{source} failed (HTTP {status}), try again later")
    return SourceError(f"{source} could not be reached, try again later")


def client(**kwargs) -> httpx2.Client:
    headers = {"User-Agent": USER_AGENT, **kwargs.pop("headers", {})}
    kwargs.setdefault("follow_redirects", True)
    return httpx2.Client(
        transport=transport,
        timeout=TIMEOUT,
        headers=headers,
        **kwargs,
    )
