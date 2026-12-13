"""Cardnexus text lists: `<qty> <name> (<expansion>) <number>`, one card per
line, ` *F*` at the end for a foil (here: a reverse or ball print), no
headers. Pasted into Cardnexus's text import, which fills a list (not the
inventory). Names are always English; the expansion is Cardnexus's own name
for the set (cardnexus.com/fr/explore/pokemon/expansions, December 2026),
left out for a set it doesn't list, so Cardnexus picks the printing."""

from collections.abc import Sequence
from typing import TYPE_CHECKING, NamedTuple

from domains.cards.variant_order import BALL_VARIANTS

if TYPE_CHECKING:
    from domains.cards.decklists import Entry

EXPANSIONS = {
    "DLR": "ME06: Delta Reign",
    "30C": "ME: 30th Celebration",
    "PBL": "ME05: Pitch Black",
    "CRI": "ME04: Chaos Rising",
    "POR": "ME03: Perfect Order",
    "ASC": "ME: Ascended Heroes",
    "PFL": "ME02: Phantasmal Flames",
    "MEE": "MEE: Mega Evolution Energies",
    "MEP": "ME: Mega Evolution Promo",
    "MEG": "ME01: Mega Evolution",
    "BLK": "SV: Black Bolt",
    "WHT": "SV: White Flare",
    "DRI": "SV10: Destined Rivals",
    "JTG": "SV09: Journey Together",
    "PRE": "SV: Prismatic Evolutions",
    "SSP": "SV08: Surging Sparks",
    "SCR": "SV07: Stellar Crown",
    "SFA": "SV: Shrouded Fable",
    "TWM": "SV06: Twilight Masquerade",
    "TEF": "SV05: Temporal Forces",
    "PAF": "SV: Paldean Fates",
    "PAR": "SV04: Paradox Rift",
    "MEW": "SV: Scarlet & Violet 151",
    "OBF": "SV03: Obsidian Flames",
    "PAL": "SV02: Paldea Evolved",
    "SVE": "SVE: Scarlet & Violet Energies",
    "SVI": "SV01: Scarlet & Violet Base Set",
    "SVP": "SV: Scarlet & Violet Promo Cards",
    "CRZ": "SWSH: Crown Zenith",
    "SIT": "SWSH12: Silver Tempest",
    "LOR": "SWSH11: Lost Origin",
    "PGO": "Pokemon GO",
    "ASR": "SWSH10: Astral Radiance",
    "BRS": "SWSH09: Brilliant Stars",
    "FST": "SWSH08: Fusion Strike",
    "CEL": "Celebrations",
    "EVS": "SWSH07: Evolving Skies",
    "CRE": "SWSH06: Chilling Reign",
    "SWSH5": "SWSH05: Battle Styles",
    "SWSH45": "Shining Fates",
    "SWSH4": "SWSH04: Vivid Voltage",
    "SWSH35": "Champion's Path",
    "SWSH3": "SWSH03: Darkness Ablaze",
    "SWSH2": "SWSH02: Rebel Clash",
    "SWSH1": "SWSH01: Sword & Shield Base Set",
    "PRSWSH": "SWSH: Sword & Shield Promo Cards",
}


class Subset(NamedTuple):
    """Cards numbered after `last_main` in our catalog are, on Cardnexus, in
    `expansion`, numbered from 1 again: `prefix` + the number zero-padded to
    `width`, or no number at all when `prefix` is None."""

    last_main: int
    expansion: str
    prefix: str | None
    width: int = 0


SUBSETS = {
    "BRS": Subset(186, "SWSH09: Brilliant Stars Trainer Gallery", "TG", 2),
    "ASR": Subset(216, "SWSH10: Astral Radiance Trainer Gallery", "TG", 2),
    "LOR": Subset(217, "SWSH11: Lost Origin Trainer Gallery", "TG", 2),
    "SIT": Subset(215, "SWSH12: Silver Tempest Trainer Gallery", "TG", 2),
    "CRZ": Subset(160, "SWSH: Crown Zenith: Galarian Gallery", "GG", 2),
    "SWSH45": Subset(73, "Shining Fates: Shiny Vault", "SV", 3),
    # The Classic Collection reprints keep their original numbers, which
    # the catalog doesn't store.
    "CEL": Subset(25, "Celebrations: Classic Collection", None),
    "30C": Subset(161, "ME: 30th Celebration Classic Collection", ""),
}

_FOIL_PRINTS = {"reverse", *BALL_VARIANTS}


def _unpadded(card_number: str) -> str:
    number = card_number.strip()
    return str(int(number)) if number.isdigit() else number


def expansion_and_number(set_code: str, card_number: str) -> tuple[str | None, str]:
    """Cardnexus's expansion (None when it has no match) and number for one
    of our cards; an empty number is left out of the line."""
    number = _unpadded(card_number)
    subset = SUBSETS.get(set_code)
    if subset and number.isdigit() and int(number) > subset.last_main:
        if subset.prefix is None:
            return subset.expansion, ""
        position = str(int(number) - subset.last_main).zfill(subset.width)
        return subset.expansion, subset.prefix + position
    return EXPANSIONS.get(set_code), number


def render_cardnexus(entries: Sequence[Entry]) -> str:
    """One line per entry; an unmatched line is just its quantity and name."""
    rows = []
    for line in entries:
        card = line.card
        if card is None:
            rows.append(f"{line.quantity} {line.name}")
            continue
        parts = [str(line.quantity), card.name]
        expansion, number = expansion_and_number(card.set_code, card.card_number)
        if expansion:
            parts.append(f"({expansion})")
        if number:
            parts.append(number)
        if line.variant_type in _FOIL_PRINTS:
            parts.append("*F*")
        rows.append(" ".join(parts))
    return "\n".join(rows)
