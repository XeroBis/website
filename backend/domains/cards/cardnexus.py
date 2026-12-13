"""Cardnexus text lists: `<qty> <name> (<EXPANSION-CODE>) <number>`, one card
per line, no headers. Pasted into Cardnexus's text import, which fills a list
(not the inventory). Names are always English. The expansion code is
Cardnexus's own (its expansion page's slug in capitals, from
cardnexus.com/fr/explore/pokemon/expansions, December 2026), left out for a
set it doesn't list, so Cardnexus picks the printing. Its foil marker doesn't
apply to Pokémon: a reverse or ball print reads like the standard line, its
print set by hand in Cardnexus (as for Cardmarket)."""

from collections.abc import Sequence
from typing import TYPE_CHECKING, NamedTuple

from domains.cards.names import BASIC_ENERGY_LETTER_TO_NAME

if TYPE_CHECKING:
    from domains.cards.decklists import Entry

EXPANSIONS = {
    "DLR": "ME06-DELTA-REIGN",
    "30C": "ME-30TH-CELEBRATION",
    "PBL": "ME05-PITCH-BLACK",
    "CRI": "ME04-CHAOS-RISING",
    "POR": "ME03-PERFECT-ORDER",
    "ASC": "ME-ASCENDED-HEROES",
    "PFL": "ME02-PHANTASMAL-FLAMES",
    "MEE": "MEE-MEGA-EVOLUTION-ENERGIES",
    "MEP": "ME-MEGA-EVOLUTION-PROMO",
    "MEG": "ME01-MEGA-EVOLUTION",
    "BLK": "SV-BLACK-BOLT",
    "WHT": "SV-WHITE-FLARE",
    "DRI": "SV10-DESTINED-RIVALS",
    "JTG": "SV09-JOURNEY-TOGETHER",
    "PRE": "SV-PRISMATIC-EVOLUTIONS",
    "SSP": "SV08-SURGING-SPARKS",
    "SCR": "SV07-STELLAR-CROWN",
    "SFA": "SV-SHROUDED-FABLE",
    "TWM": "SV06-TWILIGHT-MASQUERADE",
    "TEF": "SV05-TEMPORAL-FORCES",
    "PAF": "SV-PALDEAN-FATES",
    "PAR": "SV04-PARADOX-RIFT",
    "MEW": "SV-SCARLET-AND-VIOLET-151",
    "OBF": "SV03-OBSIDIAN-FLAMES",
    "PAL": "SV02-PALDEA-EVOLVED",
    "SVE": "SVE-SCARLET-AND-VIOLET-ENERGIES",
    "SVI": "SV01-SCARLET-AND-VIOLET-BASE-SET",
    "SVP": "SV-SCARLET-AND-VIOLET-PROMO-CARDS",
    "CRZ": "SWSH-CROWN-ZENITH",
    "SIT": "SWSH12-SILVER-TEMPEST",
    "LOR": "SWSH11-LOST-ORIGIN",
    "PGO": "POKEMON-GO",
    "ASR": "SWSH10-ASTRAL-RADIANCE",
    "BRS": "SWSH09-BRILLIANT-STARS",
    "FST": "SWSH08-FUSION-STRIKE",
    "CEL": "CELEBRATIONS",
    "EVS": "SWSH07-EVOLVING-SKIES",
    "CRE": "SWSH06-CHILLING-REIGN",
    "SWSH5": "SWSH05-BATTLE-STYLES",
    "SWSH45": "SHINING-FATES",
    "SWSH4": "SWSH04-VIVID-VOLTAGE",
    "SWSH35": "CHAMPIONS-PATH",
    "SWSH3": "SWSH03-DARKNESS-ABLAZE",
    "SWSH2": "SWSH02-REBEL-CLASH",
    "SWSH1": "SWSH01-SWORD-AND-SHIELD-BASE-SET",
    "PRSWSH": "SWSH-SWORD-AND-SHIELD-PROMO-CARDS",
}


# Cardnexus numbers a card on at least three digits ("011"); ours are
# padded or not depending on the source.
NUMBER_WIDTH = 3


class Subset(NamedTuple):
    """Cards numbered after `last_main` in our catalog are, on Cardnexus, in
    `expansion`, numbered from 1 again: `prefix` + the number zero-padded to
    `width`, or no number at all when `prefix` is None."""

    last_main: int
    expansion: str
    prefix: str | None
    width: int = 0


SUBSETS = {
    "BRS": Subset(186, "SWSH09-BRILLIANT-STARS-TRAINER-GALLERY", "TG", 2),
    "ASR": Subset(216, "SWSH10-ASTRAL-RADIANCE-TRAINER-GALLERY", "TG", 2),
    "LOR": Subset(217, "SWSH11-LOST-ORIGIN-TRAINER-GALLERY", "TG", 2),
    "SIT": Subset(215, "SWSH12-SILVER-TEMPEST-TRAINER-GALLERY", "TG", 2),
    "CRZ": Subset(160, "SWSH-CROWN-ZENITH-GALARIAN-GALLERY", "GG", 2),
    "SWSH45": Subset(73, "SHINING-FATES-SHINY-VAULT", "SV", 3),
    # The Classic Collection reprints keep their original numbers, which
    # the catalog doesn't store.
    "CEL": Subset(25, "CELEBRATIONS-CLASSIC-COLLECTION", None),
    "30C": Subset(161, "ME-30TH-CELEBRATION-CLASSIC-COLLECTION", "", NUMBER_WIDTH),
}


# Cardnexus finds a card by its name too: names it spells differently from
# our catalog, by set (an unknown name is refused, "cannot find product").
NAMES = {
    "DLR": {
        "Legendary Marine Trench": "Legendary Trench",
        "Adventuring Lantern": "Adventure Lantern",
    },
}
# A special energy names its type by letter ("Bubbly W Energy"); a basic
# one keeps its word.
_ENERGY_LETTERS = {
    name.removesuffix(" Energy"): letter
    for letter, name in BASIC_ENERGY_LETTER_TO_NAME.items()
}


def cardnexus_name(set_code: str, name: str) -> str:
    """The name Cardnexus gives one of our cards."""
    name = NAMES.get(set_code, {}).get(name, name)
    words = name.split()
    if (
        len(words) == 3
        and words[0] != "Basic"
        and words[2] == "Energy"
        and words[1] in _ENERGY_LETTERS
    ):
        return f"{words[0]} {_ENERGY_LETTERS[words[1]]} Energy"
    return name


def expansion_and_number(set_code: str, card_number: str) -> tuple[str | None, str]:
    """Cardnexus's expansion code (None when it has no match) and number for one
    of our cards; an empty number is left out of the line."""
    number = card_number.strip()
    if not number.isdigit():
        return EXPANSIONS.get(set_code), number
    value = int(number)
    subset = SUBSETS.get(set_code)
    if subset and value > subset.last_main:
        if subset.prefix is None:
            return subset.expansion, ""
        position = str(value - subset.last_main).zfill(subset.width)
        return subset.expansion, subset.prefix + position
    return EXPANSIONS.get(set_code), str(value).zfill(NUMBER_WIDTH)


def render_cardnexus(entries: Sequence[Entry]) -> str:
    """One line per entry; an unmatched line is just its quantity and name."""
    rows = []
    for line in entries:
        card = line.card
        if card is None:
            rows.append(f"{line.quantity} {line.name}")
            continue
        parts = [str(line.quantity), cardnexus_name(card.set_code, card.name)]
        expansion, number = expansion_and_number(card.set_code, card.card_number)
        if expansion:
            parts.append(f"({expansion})")
        if number:
            parts.append(number)
        rows.append(" ".join(parts))
    return "\n".join(rows)
