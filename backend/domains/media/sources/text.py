"""Plain text from the HTML descriptions Google Books and AniList return."""

import html
import re

_TAG = re.compile(r"<[^>]+>")
_BREAK = re.compile(r"<\s*(br|/p|/div|/li)\s*/?>", re.IGNORECASE)


def plain_text(description: str | None) -> str | None:
    """Paragraphs on their own lines, tags dropped, entities decoded."""
    if not description:
        return None
    text = html.unescape(_TAG.sub("", _BREAK.sub("\n", description)))
    lines = [line.strip() for line in text.splitlines()]
    return "\n".join(line for line in lines if line).strip() or None
