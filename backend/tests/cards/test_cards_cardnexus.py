"""Cardnexus lines (domains/cards/cardnexus.py): expansion names, subset
numbers and the foil marker. Pure rendering, no database."""

import pytest

from domains.cards import cardnexus, decklists
from domains.cards import models as m


def line(set_code="SSP", card_number="057", name="Pikachu ex", variant="standard"):
    card = m.CardCatalog(name=name, set_code=set_code, card_number=card_number)
    return cardnexus.render_cardnexus(
        [decklists.Entry(2, name, card, variant_type=variant)]
    )


@pytest.mark.parametrize(
    "set_code,card_number,expected",
    [
        ("SSP", "057", ("SV08: Surging Sparks", "57")),
        ("MEW", "151", ("SV: Scarlet & Violet 151", "151")),
        ("BRS", "186", ("SWSH09: Brilliant Stars", "186")),
        ("BRS", "187", ("SWSH09: Brilliant Stars Trainer Gallery", "TG01")),
        ("SIT", "245", ("SWSH12: Silver Tempest Trainer Gallery", "TG30")),
        ("CRZ", "230", ("SWSH: Crown Zenith: Galarian Gallery", "GG70")),
        ("SWSH45", "74", ("Shining Fates: Shiny Vault", "SV001")),
        ("CEL", "26", ("Celebrations: Classic Collection", "")),
        ("30C", "162", ("ME: 30th Celebration Classic Collection", "1")),
        ("WC24", "12", (None, "12")),
        ("SVP", "SVP001", ("SV: Scarlet & Violet Promo Cards", "SVP001")),
    ],
)
def test_expansion_and_number(set_code, card_number, expected):
    assert cardnexus.expansion_and_number(set_code, card_number) == expected


def test_line_shapes():
    assert line() == "2 Pikachu ex (SV08: Surging Sparks) 57"
    assert line(variant="reverse") == "2 Pikachu ex (SV08: Surging Sparks) 57 *F*"
    assert line(variant="reverse_masterball").endswith(" 57 *F*")
    # Only reverses and balls are foil; other special prints read as standard.
    assert line(variant="stamp_league") == "2 Pikachu ex (SV08: Surging Sparks) 57"
    assert line("CEL", "30", "Dark Gyarados") == (
        "2 Dark Gyarados (Celebrations: Classic Collection)"
    )
    assert line("Energies", "1", "Grass Energy") == "2 Grass Energy 1"
    unmatched = decklists.Entry(3, "Mystery card")
    assert cardnexus.render_cardnexus([unmatched]) == "3 Mystery card"


def test_names_stay_english():
    card = m.CardCatalog(
        name="Pikachu", display_name="Pikachu FR", set_code="SVI", card_number="25"
    )
    entry = decklists.entry(card, 1, language="fr")
    assert decklists.render([entry], "cardnexus") == (
        "1 Pikachu (SV01: Scarlet & Violet Base Set) 25"
    )
