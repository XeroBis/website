"""Cardnexus lines (domains/cards/cardnexus.py): expansion codes and subset
numbers. Pure rendering, no database."""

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
        ("SSP", "057", ("SV08-SURGING-SPARKS", "057")),
        ("SSP", "11", ("SV08-SURGING-SPARKS", "011")),
        ("MEW", "151", ("SV-SCARLET-AND-VIOLET-151", "151")),
        ("BRS", "186", ("SWSH09-BRILLIANT-STARS", "186")),
        ("BRS", "187", ("SWSH09-BRILLIANT-STARS-TRAINER-GALLERY", "TG01")),
        ("SIT", "245", ("SWSH12-SILVER-TEMPEST-TRAINER-GALLERY", "TG30")),
        ("CRZ", "230", ("SWSH-CROWN-ZENITH-GALARIAN-GALLERY", "GG70")),
        ("SWSH45", "74", ("SHINING-FATES-SHINY-VAULT", "SV001")),
        ("CEL", "26", ("CELEBRATIONS-CLASSIC-COLLECTION", "")),
        ("30C", "162", ("ME-30TH-CELEBRATION-CLASSIC-COLLECTION", "001")),
        ("WC24", "12", (None, "012")),
        ("SVP", "SVP001", ("SV-SCARLET-AND-VIOLET-PROMO-CARDS", "SVP001")),
    ],
)
def test_expansion_and_number(set_code, card_number, expected):
    assert cardnexus.expansion_and_number(set_code, card_number) == expected


def test_line_shapes():
    assert line() == "2 Pikachu ex (SV08-SURGING-SPARKS) 057"
    # No print marker: every print reads like the standard line.
    for variant in ("reverse", "reverse_masterball", "stamp_league"):
        assert line(variant=variant) == "2 Pikachu ex (SV08-SURGING-SPARKS) 057"
    assert line("CEL", "30", "Dark Gyarados") == (
        "2 Dark Gyarados (CELEBRATIONS-CLASSIC-COLLECTION)"
    )
    assert line("Energies", "1", "Grass Energy") == "2 Grass Energy 001"
    unmatched = decklists.Entry(3, "Mystery card")
    assert cardnexus.render_cardnexus([unmatched]) == "3 Mystery card"


def test_names_stay_english():
    card = m.CardCatalog(
        name="Pikachu", display_name="Pikachu FR", set_code="SVI", card_number="25"
    )
    entry = decklists.entry(card, 1, language="fr")
    assert decklists.render([entry], "cardnexus") == (
        "1 Pikachu (SV01-SCARLET-AND-VIOLET-BASE-SET) 025"
    )


@pytest.mark.parametrize(
    "set_code,card_number,name,expected",
    [
        ("DLR", "132", "Bubbly Water Energy", "Bubbly W Energy"),
        ("SWSH3", "175", "Hiding Darkness Energy", "Hiding D Energy"),
        # Most special energies keep the word.
        ("POR", "88", "Telepathic Psychic Energy", "Telepathic Psychic Energy"),
        ("CRI", "85", "Magnetic Metal Energy", "Magnetic Metal Energy"),
        ("DLR", "80", "Legendary Marine Trench", "Legendary Trench"),
        ("MEW", "29", "Nidoran ♀", "Nidoran F"),
        ("DRI", "117", "Team Rocket's Nidoran ♂", "Team Rocket's Nidoran M"),
        ("OBF", "060", "Finizen", "Finizen 60/197"),
        ("OBF", "76", "Tadbulb", "Tadbulb 076/197"),
        # Basic energies and other cards keep their name.
        ("SVE", "2", "Basic Fire Energy", "Basic Fire Energy"),
        ("SVI", "1", "Fire Energy", "Fire Energy"),
        ("SSP", "1", "Legendary Marine Trench", "Legendary Marine Trench"),
        ("TWM", "59", "Finizen", "Finizen"),
    ],
)
def test_cardnexus_names(set_code, card_number, name, expected):
    assert cardnexus.cardnexus_name(set_code, card_number, name) == expected
