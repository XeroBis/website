"""infra/backups/expired.sh: which dumps are deleted from Google Drive."""

import subprocess
from datetime import date, timedelta
from pathlib import Path

SCRIPT = Path(__file__).parents[2] / "infra/backups/expired.sh"
TODAY = date(2026, 12, 30)


def expired(names: list[str], today: date) -> set[str]:
    result = subprocess.run(
        [SCRIPT, f"{today:%Y%m%d}"],
        input="".join(f"{name}\n" for name in names),
        capture_output=True,
        text=True,
        check=True,
    )
    return set(result.stdout.split())


def dump(day: date) -> str:
    return f"website-{day:%Y%m%d}.dump"


def aged(*ages: int) -> list[str]:
    return [dump(TODAY - timedelta(days=age)) for age in ages]


def test_daily_runs_settle_on_seven_dailies_and_one_dump_per_tier():
    kept: dict[str, date] = {}
    for offset in range(150):
        today = TODAY + timedelta(days=offset)
        kept[dump(today)] = today
        for name in expired(list(kept), today):
            del kept[name]
        if offset < 90:
            continue
        ages = sorted((today - day).days for day in kept.values())
        assert ages[:7] == list(range(7))
        assert len(ages) <= 10
        assert any(7 <= age <= 14 for age in ages)
        assert any(14 < age <= 30 for age in ages)
        assert 30 < ages[-1] <= 62


def test_keeps_the_newest_seven_when_backups_stopped_long_ago():
    names = aged(*range(200, 207))
    assert expired(names, TODAY) == set()


def test_keeps_the_oldest_dump_of_each_tier():
    names = aged(*range(61))
    kept = set(names) - expired(names, TODAY)
    assert kept == set(aged(0, 1, 2, 3, 4, 5, 6, 14, 30, 60))


def test_ignores_other_files_and_an_empty_folder():
    assert expired([], TODAY) == set()
    assert expired(["notes.txt", "website-latest.dump"], TODAY) == set()
