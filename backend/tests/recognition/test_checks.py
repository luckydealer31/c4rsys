"""The digits a VIN and a machine-readable zone carry for their own check."""

import pytest

from c4rsys.parties import recognition as parties
from c4rsys.recognition import checks

# The example of ICAO 9303, part 4.
UTO = "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<\nL898902C36UTO7408122F1204159ZE184226B<<<<<10"
# The example of ICAO 9303, part 5: an ID card with three lines.
CARD = (
    "I<UTOD231458907<<<<<<<<<<<<<<<\n7408122F1204159UTO<<<<<<<<<<<6\nERIKSSON<<ANNA<MARIA<<<<<<<<<<"
)


@pytest.mark.parametrize(
    ("value", "code"),
    [
        ("", None),
        ("1M8GDM9AXKP042788", None),
        ("1M8GDM9A1KP042788", "vin_check_digit"),
        # Out of North America and China the ninth sign means nothing.
        ("MR2K29F30N1234567", None),
        ("MR2K29F3ON1234567", "vin_characters"),
        ("MR2K29F30N123456", "vin_length"),
    ],
)
def test_vin(value: str, code: str | None) -> None:
    assert [c.code for c in checks.vin(value)] == ([code] if code else [])


def test_a_russian_plate_has_one_alphabet() -> None:
    assert checks.russian_plate("m649th 23", "RU") == "М649ТН23"  # noqa: RUF001 -- Cyrillic
    assert checks.russian_plate("М649ТН23", "RU") == "М649ТН23"  # noqa: RUF001 -- Cyrillic
    assert checks.russian_plate("M649TH23", "TH") == "M649TH23"
    assert checks.russian_plate("1234 AB 77", "RU") == "1234 AB 77"


def _found(zone: str, number: str, birth: str, expires: str) -> list[tuple[str, str, str]]:
    return [(c.field, c.code, c.value) for c in checks.mrz(zone, number, birth, expires)]


@pytest.mark.parametrize(("zone", "number"), [(UTO, "L898902C3"), (CARD, "D23145890")])
def test_the_zone_is_compared_with_what_is_printed(zone: str, number: str) -> None:
    assert _found(zone, number, "1974-08-12", "2012-04-15") == []
    assert _found(zone, number[:-1] + "9", "1974-08-12", "2012-04-15") == [
        ("number", "mrz_differs", number)
    ]
    assert _found(zone, number, "1974-08-21", "") == [
        ("birth_date", "mrz_differs", "12.08.74"),
        ("expires_on", "mrz_differs", "15.04.12"),
    ]


def test_a_misread_zone_proves_nothing_about_the_print() -> None:
    wrong = UTO.replace("L898902C36", "L898903C36")
    assert _found(wrong, "L898902C3", "1974-08-12", "2012-04-15") == [("number", "mrz_digit", "")]
    # No zone, or not a zone at all: nothing to say.
    for text in ("", "hello", "one\ntwo", UTO.splitlines()[0]):
        assert _found(text, "L898902C3", "", "") == []


def test_a_short_number_and_a_wrong_count_of_fillers() -> None:
    # The filler is worth nothing, so a service that miscounts it does not raise a false alarm.
    digit = sum(int(c) * w for c, w in zip("1234567", (7, 3, 1, 7, 3, 1, 7), strict=True)) % 10
    for fillers in ("<", "<<", "<<<"):
        zone = f"P<UTOA<<B\n1234567{fillers}{digit}UTO7408122F1204159<<<<"
        assert _found(zone, "123 4567", "1974-08-12", "2012-04-15") == []


def test_the_russian_internal_passport_keeps_a_digit_of_its_series_apart() -> None:
    # Series 45 06, number 123456: the zone has 450123456 and the 6 among the optional data.
    digit = sum(int(c) * (7, 3, 1)[i % 3] for i, c in enumerate("450123456")) % 10
    zone = f"PNRUSIVANOV<<IVAN<<<\n450123456{digit}RUS7408122M1204159" + "6070101770001<54"
    assert _found(zone, "45 06 123456", "1974-08-12", "2012-04-15") == []


def test_the_zone_does_not_change_the_card() -> None:
    """A wrong printed number stays as read: the employee is told, nothing is corrected."""
    read = parties.parse(
        {
            "document_kind": "passport",
            "parties": [
                {
                    "party_kind": "person",
                    "id_type": "passport",
                    "last_name": "ERIKSSON",
                    "number": "L898902C8",
                    "birth_date": "1974-08-12",
                    "expires_on": "2012-04-15",
                    "mrz": UTO,
                }
            ],
        }
    )["parties"][0]
    assert read["card"]["id_document"]["number"] == "L898902C8"
    assert read["checks"] == [{"field": "number", "code": "mrz_differs", "value": "L898902C3"}]
    assert "mrz" not in read["card"]
