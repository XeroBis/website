"""Status transitions, viewings, and series and webtoon progress.

Implements documentation/data-model.md's "Business rules". Functions mutate
the entry (and its viewings) in place; the caller commits.
"""

from collections.abc import Iterable
from datetime import date

from domains.media.models import EntryStatus, LibraryEntry, MediaType, Viewing

type Episode = tuple[int, int]


class RuleError(Exception):
    """A transition that isn't allowed from the entry's current state."""


def _is_series(entry: LibraryEntry) -> bool:
    return entry.media_item.type == MediaType.series


def _is_webtoon(entry: LibraryEntry) -> bool:
    return entry.media_item.type == MediaType.webtoon


def _in_parts(entry: LibraryEntry) -> bool:
    return _is_series(entry) or _is_webtoon(entry)


# ── where the entry is ───────────────────────────────────────────────────────


def run_viewings(entry: LibraryEntry) -> list[Viewing]:
    """The viewings of the current time through."""
    return [v for v in entry.viewings if v.run == entry.run]


def seen_episodes(entry: LibraryEntry) -> set[Episode]:
    return {
        (v.season, v.episode)
        for v in run_viewings(entry)
        if v.season is not None and v.episode is not None
    }


def current_episode(entry: LibraryEntry) -> Episode | None:
    """The furthest episode watched; S1 E0 once started, none before."""
    if not _is_series(entry):
        return None
    seen = seen_episodes(entry)
    if seen:
        return max(seen)
    return (1, 0) if entry.status == EntryStatus.in_progress else None


def current_chapter(entry: LibraryEntry) -> int | None:
    """The last chapter read; 0 once started, none before."""
    if not _is_webtoon(entry):
        return None
    chapters = [v.chapter for v in run_viewings(entry) if v.chapter is not None]
    if chapters:
        return max(chapters)
    return 0 if entry.status == EntryStatus.in_progress else None


def _known_count(counts: list[int] | None, season: int) -> int | None:
    if counts and 1 <= season <= len(counts) and counts[season - 1] > 0:
        return counts[season - 1]
    return None


def episodes_in_season(entry: LibraryEntry, season: int) -> int | None:
    """The season's episode count when the catalog knows it: no episode goes
    past it. Seasons past the known ones are open (a new season may have aired
    since the add)."""
    return _known_count(entry.media_item.season_episode_counts, season)


def known_episodes(entry: LibraryEntry) -> list[Episode] | None:
    """Every episode in order, when every season's count is known."""
    counts = entry.media_item.season_episode_counts
    if not _is_series(entry) or not counts or any(c <= 0 for c in counts):
        return None
    return [(s, e) for s, count in enumerate(counts, 1) for e in range(1, count + 1)]


def upcoming_episode(entry: LibraryEntry) -> Episode | None:
    """What +1 episode marks: the first known episode not watched yet, else
    the one after the last watched. None when the known ones are all watched
    and no later season was begun."""
    if not _is_series(entry):
        return None
    seen = seen_episodes(entry)
    known = known_episodes(entry)
    if known is not None:
        unseen = next((e for e in known if e not in seen), None)
        if unseen is not None:
            return unseen
        if max(seen)[0] == known[-1][0]:
            return None
    if not seen:
        return 1, 1
    season, episode = max(seen)
    count = episodes_in_season(entry, season)
    return (season + 1, 1) if count == episode else (season, episode + 1)


def is_complete(entry: LibraryEntry) -> bool:
    """Everything known is seen: all the episodes (and no later season begun),
    or the webtoon's known total. False when the total isn't known."""
    if _is_webtoon(entry):
        total = entry.media_item.chapter_count
        return bool(total) and (current_chapter(entry) or 0) >= total
    return known_episodes(entry) is not None and upcoming_episode(entry) is None


def progress(entry: LibraryEntry) -> tuple[int, int] | None:
    """(done, total): a series' episodes when every season's count is known, a
    webtoon's chapters when its total is known."""
    if _is_webtoon(entry):
        total = entry.media_item.chapter_count
        return (min(current_chapter(entry) or 0, total), total) if total else None
    known = known_episodes(entry)
    if known is None:
        return None
    return len(seen_episodes(entry).intersection(known)), len(known)


# ── viewings ─────────────────────────────────────────────────────────────────


def _add(entry: LibraryEntry, viewed_on: date | None, **part: int) -> None:
    entry.viewings.append(Viewing(viewed_on=viewed_on, run=entry.run, **part))


def _follow_parts(entry: LibraryEntry) -> None:
    """The status after new episodes or chapters: done once all are seen."""
    entry.status = EntryStatus.done if is_complete(entry) else EntryStatus.in_progress


def view_whole(entry: LibraryEntry, viewed_on: date | None) -> None:
    """A film or a book finished on a day. A book being read stays so: the
    date may be an earlier read's."""
    _add(entry, viewed_on)
    if (
        entry.media_item.type == MediaType.film
        or entry.status != EntryStatus.in_progress
    ):
        entry.status = EntryStatus.done


def view_episodes(
    entry: LibraryEntry, episodes: Iterable[Episode], viewed_on: date | None
) -> None:
    """One already watched gets another date."""
    for season, episode in dict.fromkeys(episodes):
        _add(entry, viewed_on, season=season, episode=episode)
    _follow_parts(entry)


def unseen_before(entry: LibraryEntry, last: Episode) -> list[Episode]:
    """The episodes not watched yet before this one. In a season whose count
    isn't known, those before it in its own season only."""
    known = known_episodes(entry) or []
    season = [(last[0], e) for e in range(1, last[1])]
    seen = seen_episodes(entry)
    return sorted(e for e in {*known, *season} if e < last and e not in seen)


def view_chapters(entry: LibraryEntry, last: int, viewed_on: date | None) -> None:
    """Read up to a chapter. More on the same day extends that day's row."""
    current = current_chapter(entry) or 0
    if last <= current:
        raise RuleError(f"You already read up to chapter {current}")
    latest = next((v for v in run_viewings(entry) if v.chapter == current), None)
    if latest is not None and latest.viewed_on == viewed_on:
        latest.chapter = last
    else:
        _add(entry, viewed_on, chapter=last)
    _follow_parts(entry)


def remove_viewing(entry: LibraryEntry, viewing: Viewing) -> None:
    """Takes a viewing back, and the status with it."""
    entry.viewings.remove(viewing)
    if not _in_parts(entry):
        if entry.status == EntryStatus.done and not entry.viewings:
            entry.status = EntryStatus.want
        return
    if entry.status == EntryStatus.dropped or viewing.run != entry.run:
        return
    if not run_viewings(entry):
        entry.status = EntryStatus.in_progress if entry.run > 1 else EntryStatus.want
    elif not is_complete(entry) and progress(entry) is not None:
        # Without a known total, done was the user's call: it stays.
        entry.status = EntryStatus.in_progress


# ── status actions ───────────────────────────────────────────────────────────


def start(entry: LibraryEntry) -> None:
    """want / done / dropped → in_progress. Doing a series or webtoon again
    begins a new run, from nothing seen; resuming a dropped one keeps its."""
    if entry.status == EntryStatus.in_progress:
        raise RuleError("Already in progress")
    if entry.status == EntryStatus.done and _in_parts(entry):
        entry.run += 1
    entry.status = EntryStatus.in_progress


def finish(entry: LibraryEntry, viewed_on: date | None) -> None:
    """→ done, on a day or an unknown one (None): whatever is left of a series
    or webtoon was seen then."""
    if entry.status == EntryStatus.done:
        raise RuleError("Already done")
    known = known_episodes(entry)
    total = entry.media_item.chapter_count if _is_webtoon(entry) else None
    if known is not None:
        seen = seen_episodes(entry)
        view_episodes(entry, [e for e in known if e not in seen], viewed_on)
    elif total:
        if (current_chapter(entry) or 0) < total:
            view_chapters(entry, total, viewed_on)
    elif not _in_parts(entry) or not run_viewings(entry):
        _add(entry, viewed_on)
    entry.status = EntryStatus.done


def drop(entry: LibraryEntry) -> None:
    """→ dropped. Giving up on a second time before seeing anything goes back
    to done: the first one still counts."""
    if entry.status not in (EntryStatus.want, EntryStatus.in_progress):
        raise RuleError("Only a wanted or in-progress item can be dropped")
    if entry.run > 1 and not run_viewings(entry):
        entry.run -= 1
        entry.status = EntryStatus.done
        return
    entry.status = EntryStatus.dropped


def next_episode(entry: LibraryEntry, viewed_on: date) -> None:
    """+1 episode; the last one finishes the series."""
    if not _is_series(entry):
        raise RuleError("+1 episode is only for series")
    if entry.status != EntryStatus.in_progress:
        raise RuleError("Start the series first")
    upcoming = upcoming_episode(entry)
    if upcoming is None:
        raise RuleError("That was the last known episode: finish it instead")
    view_episodes(entry, [upcoming], viewed_on)


def next_chapter(entry: LibraryEntry, viewed_on: date) -> None:
    """+1 chapter; the last one finishes the webtoon when its total is known."""
    if not _is_webtoon(entry):
        raise RuleError("+1 chapter is only for webtoons")
    if entry.status != EntryStatus.in_progress:
        raise RuleError("Start the webtoon first")
    view_chapters(entry, (current_chapter(entry) or 0) + 1, viewed_on)


def apply_initial_status(
    entry: LibraryEntry, status: EntryStatus, today: date, undated: bool = False
) -> None:
    """Status chosen on the add form, reached through the normal transitions."""
    if status == EntryStatus.in_progress:
        start(entry)
    elif status == EntryStatus.done:
        finish(entry, None if undated else today)
    elif status == EntryStatus.dropped:
        drop(entry)
