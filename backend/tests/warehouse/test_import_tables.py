"""Tables of other systems with any columns (ТЗ § 25.9.4)."""

import csv
import io
import json
from datetime import date
from typing import Any

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client
from openpyxl import Workbook, load_workbook

from c4rsys.fleet.models import VehicleCard
from c4rsys.parties.models import ClientCard
from c4rsys.platform.errors import ApiError
from c4rsys.recognition.models import Reading
from c4rsys.recognition.services import Outcome, ServiceError
from c4rsys.warehouse import import_tables, import_words, imports
from c4rsys.warehouse.models import ImportMapping, ImportOperation
from tests.accounts.helpers import post
from tests.companies.helpers import create_company, hire, key
from tests.recognition.helpers import service

HEADERS = ["№ п/п", "Марка, модель", "Гос. номер", "VIN-код", "Год выпуска", "КПП", "Пробег, км"]


@pytest.fixture
def cmp(owner: Client) -> str:
    public_id: str = create_company(owner, timezone="Asia/Bangkok").json()["company"]["public_id"]
    return public_id


@pytest.fixture
def location(owner: Client, cmp: str) -> str:
    made = post(owner, f"/api/c/{cmp}/locations", {"name": "Пхукет"}, key())
    assert made.status_code == 201, made.content
    code: str = made.json()["location"]["id"]
    return code


def xlsx(*rows: list[Any], sheet: str = "Лист1") -> bytes:
    book = Workbook()
    page = book.worksheets[0]
    page.title = sheet
    for row in rows:
        page.append(row)
    output = io.BytesIO()
    book.save(output)
    return output.getvalue()


def send(client: Client, cmp: str, path: str, content: bytes, kind: str, **data: str) -> Any:
    return client.post(
        f"/api/c/{cmp}/imports{path}",
        data={"file": SimpleUploadedFile("table.xlsx", content), "kind": kind, **data},
        headers=key(),
    )


def read(client: Client, cmp: str, content: bytes, kind: str, **data: str) -> dict[str, Any]:
    response = send(client, cmp, "/table", content, kind, **data)
    assert response.status_code == 200, response.content
    body: dict[str, Any] = response.json()
    return body


def check(
    client: Client, cmp: str, content: bytes, kind: str, mapping: dict[str, Any]
) -> dict[str, Any]:
    response = send(client, cmp, "/table/check", content, kind, mapping=json.dumps(mapping))
    assert response.status_code == 201, response.content
    operation: dict[str, Any] = response.json()["import"]
    return operation


def run(client: Client, cmp: str, operation: dict[str, Any]) -> dict[str, Any]:
    response = post(
        client,
        f"/api/c/{cmp}/imports/{operation['id']}/post",
        {"expected_version": operation["version"]},
        key(),
    )
    assert response.status_code == 200, response.content
    posted: dict[str, Any] = response.json()["import"]
    return posted


@pytest.mark.django_db
def test_two_hundred_vehicles_and_the_second_file_asks_nobody(
    owner: Client, cmp: str, location: str, settings: Any
) -> None:
    def rows(start: int) -> list[list[Any]]:
        return [
            [
                n,
                "Toyota Yaris Ativ",
                f"กข {n}",
                f"MR2K29F30N{n:07d}",
                2021,
                "АКПП",
                f"{n % 90} 500 км",
            ]
            for n in range(start, start + 200)
        ]

    asked: list[Any] = []

    def answer(content: bytes, kind: str) -> Any:
        asked.append(json.loads(content))
        return {"columns": [{"n": 0, "field": ""}, {"n": 7, "field": "color"}]}

    titles = [["Автопарк на 28.12.2026"], [], [*HEADERS, "Окрас ЛКП"]]
    first = xlsx(*titles, *[[*r, "белый"] for r in rows(1000)])
    with service(settings, answer):
        table = read(owner, cmp, first, "vehicles")
        assert (table["header_row"], table["rows_count"]) == (3, 200)
        mapping = table["mapping"]
        assert mapping["columns"] == {
            "номер п п": "",
            "марка модель": "make_model",
            "гос номер": "plate",
            "vin код": "vin",
            "год выпуска": "year",
            "кпп": "transmission",
            "пробег км": "odometer",
            "окрас лкп": "color",
        }
        # The single location and the unit of the title leave no choice; the relation does.
        assert mapping["defaults"] == {"location_id": location, "odometer_unit": "km"}
        assert table["columns"][-1]["source"] == "model"
        # Only the titles leave the system, never the rows.
        assert [c["title"] for c in asked[0]] == [*HEADERS, "Окрас ЛКП"]
        mapping["defaults"]["relation"] = "own"
        operation = check(owner, cmp, first, "vehicles", mapping)
        assert [r for r in operation["rows"] if r["errors"]] == []
        posted = run(owner, cmp, operation)
        assert (posted["loaded_count"], posted["skipped_count"]) == (200, 0)

        # The second table, with the columns in another order.
        second = xlsx(
            [*reversed([*HEADERS, "Окрас ЛКП"])],
            *[[*reversed([*r, "белый"])] for r in rows(3000)],
        )
        again = read(owner, cmp, second, "vehicles")
        assert again["saved"] is True
        assert again["mapping"] == mapping
        assert len(asked) == 1
        done = run(owner, cmp, check(owner, cmp, second, "vehicles", again["mapping"]))
        assert done["loaded_count"] == 200
    assert VehicleCard.objects.count() == 400
    card = VehicleCard.objects.select_related("vehicle").get(vehicle__vin="MR2K29F30N0001000")
    assert (card.vehicle.transmission, card.vehicle.color, card.vehicle.year) == (
        "automatic",
        "белый",
        2021,
    )
    assert Reading.objects.get().kind == "columns"
    assert ImportMapping.objects.count() == 1


@pytest.mark.django_db
def test_clients_of_a_csv(owner: Client, cmp: str) -> None:
    text = (
        "ФИО;Тип;Дата рождения;Телефон;Почта\r\n"
        "Иванов Пётр Сергеевич;физ. лицо;03.02.1990;"
        "+7 916 111-22-33, +7 916 111-22-44;a@example.com\r\n"
        "ООО «Ромашка»;Юрлицо;;8 495 111 22 33;b@example.com\r\n"
        "Сидоров Иван;VIP;31.12.2533;+66 81 234 5678;\r\n"
    )
    content = text.encode("cp1251")
    table = read(owner, cmp, content, "clients")
    assert table["columns"][2]["dates"] == "dmy"
    mapping = table["mapping"]
    assert mapping["columns"]["фио"] == "full_name_last_first"
    mapping["values"] = {"kind": {"VIP": "person"}}
    operation = check(owner, cmp, content, "clients", mapping)
    rows = [r["values"] for r in operation["rows"]]
    assert [r["errors"] for r in operation["rows"]] == [[], [], []]
    assert (rows[0]["last_name"], rows[0]["first_name"], rows[0]["middle_name"]) == (
        "Иванов",
        "Пётр",
        "Сергеевич",
    )
    assert (rows[0]["birth_date"], rows[0]["phone"], rows[0]["phone_2"]) == (
        "1990-02-03",
        "+7 916 111-22-33",
        "+7 916 111-22-44",
    )
    assert (rows[1]["company_name"], rows[1]["last_name"]) == ("ООО «Ромашка»", "")
    # A year of the Buddhist era.
    assert rows[2]["birth_date"] == "1990-12-31"
    assert run(owner, cmp, operation)["loaded_count"] == 3
    assert ClientCard.objects.count() == 3

    # The source is given back as it was, the rest of the import is as usual.
    source = owner.get(f"/api/c/{cmp}/imports/{operation['id']}/file")
    assert (source.content, source["Content-Type"]) == (content, "text/csv")
    cancelled = post(
        owner,
        f"/api/c/{cmp}/imports/{operation['id']}/cancel",
        {"expected_version": operation["version"] + 1},
        key(),
    )
    assert cancelled.status_code == 200, cancelled.content
    assert ClientCard.objects.count() == 0


@pytest.mark.django_db
def test_a_wrong_row_goes_to_the_file_for_correction(owner: Client, cmp: str) -> None:
    content = xlsx(["Наименование", "Ед. изм.", "Чужое"], ["Фильтр", "шт."], ["Масло", "бочка"])
    table = read(owner, cmp, content, "items")
    operation = check(owner, cmp, content, "items", table["mapping"])
    assert operation["warnings"] == [{"code": "COLUMN_NOT_LOADED", "column": "Чужое"}]
    # What is not understood stays as written.
    assert operation["rows"][1]["errors"] == [{"field": "unit", "code": "UNIT_UNKNOWN"}]
    assert operation["rows"][1]["values"]["unit"] == "бочка"
    posted = run(owner, cmp, operation)
    assert (posted["loaded_count"], posted["skipped_count"]) == (1, 1)
    file = owner.get(f"/api/c/{cmp}/imports/{operation['id']}/correction")
    sheet = load_workbook(io.BytesIO(file.content))["items"]
    assert [c.value for c in sheet[2]][:3] == ["R0002", "Масло", "бочка"]


@pytest.mark.django_db
def test_initial_stock_finds_the_items(owner: Client, cmp: str, location: str) -> None:
    for name, unit, article in (("Фильтр", "piece", "F-1"), ("Масло", "liter", "")):
        made = post(
            owner,
            f"/api/c/{cmp}/warehouse/items",
            {"name": name, "unit": unit, "article": article},
            key(),
        )
        assert made.status_code == 201, made.content
    content = xlsx(
        ["Артикул", "Товар", "Склад", "Остаток"],
        ["f-1", "", "Пхукет", 1],
        ["", "масло", "Пхукет", "1,5"],
        ["X-9", "Нет такого", "Пхукет", 2],
    )
    table = read(owner, cmp, content, "stock")
    assert set(table["mapping"]["columns"].values()) == {
        "item_id",
        "item_name",
        "context_id",
        "quantity",
    }
    table["mapping"]["own_lots"] = True
    operation = check(owner, cmp, content, "stock", table["mapping"])
    rows = operation["rows"]
    assert [r.get("extra", {}).get("item_name") for r in rows] == ["Фильтр", "Масло", None]
    assert rows[1]["values"]["quantity"] == "1.5"
    assert {"field": "item_id", "code": "ITEM_UNKNOWN"} in rows[2]["errors"]


@pytest.mark.django_db
def test_the_owner_of_an_own_vehicle_is_told_of_and_left(
    owner: Client, cmp: str, location: str
) -> None:
    content = xlsx(["Марка", "Принадлежность", "Собственник"], ["Kia", "свой", "Наша фирма"])
    mapping = read(owner, cmp, content, "vehicles")["mapping"]
    mapping["defaults"]["odometer_unit"] = "km"
    operation = check(owner, cmp, content, "vehicles", mapping)
    assert operation["rows"][0]["errors"] == []
    assert operation["warnings"] == [{"code": "OWNER_NOT_LOADED", "rows": 1}]


@pytest.mark.django_db
def test_the_service_gets_no_data_and_is_not_necessary(
    owner: Client, cmp: str, settings: Any
) -> None:
    def broken(content: bytes, kind: str) -> Any:
        raise ServiceError(Outcome.BUSY, "test")

    with service(settings, broken):
        table = read(owner, cmp, xlsx(["Имя", "Загадка"], ["Анна", "1"]), "clients")
        assert table["refusal"] == "RECOGNITION_BUSY"
        assert table["mapping"]["columns"] == {"имя": "first_name", "загадка": ""}
        # A table without titles: its first row may hold personal data and is not sent.
        table = read(
            owner, cmp, xlsx(["Анна", "+66812345678"], ["Иван", "+66812345679"]), "clients"
        )
        assert table["refusal"] == ""
    assert Reading.objects.count() == 1


@pytest.mark.django_db
def test_our_template_goes_the_usual_way_and_wrong_files_are_refused(
    owner: Client, cmp: str
) -> None:
    assert read(owner, cmp, imports.template("items"), "items") == {"template": True}

    def refused(content: bytes, **data: str) -> str:
        response = send(owner, cmp, "/table", content, "items", **data)
        assert response.status_code == 400, response.content
        code: str = response.json()["error"]["code"]
        return code

    assert refused(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1") == "IMPORT_FILE_XLS"
    assert refused(b"PK\x03\x04broken") == "IMPORT_FILE_NOT_TABLE"
    assert refused(b"\x00\x01\x02\x03") == "IMPORT_FILE_NOT_TABLE"
    assert refused(xlsx(["Название", "Ед"])) == "IMPORT_TABLE_EMPTY"
    assert refused(xlsx(["a"], ["b"]), header_row="7") == "IMPORT_HEADER_ROW"
    assert refused(xlsx(["a"], ["b"]), sheet="Нет") == "VALIDATION_ERROR"

    content = xlsx(["Название", "Ед"], ["Масло", "л"])
    for wrong, code in (
        ({"columns": {"название": "", "ед": ""}}, "IMPORT_NO_COLUMNS"),
        ({"columns": {"название": "name", "ед": "name"}}, "IMPORT_COLUMN_TWICE"),
        ({"columns": {"название": "owner"}}, "VALIDATION_ERROR"),
        ({"columns": {"чужое": "name"}}, "VALIDATION_ERROR"),
        ({"columns": {"название": "name"}, "defaults": {"unit": "barrel"}}, "VALIDATION_ERROR"),
        ({"columns": {"название": "name"}, "values": {"unit": {"л": "x"}}}, "VALIDATION_ERROR"),
        ({"columns": {"название": "name"}, "date_order": "ymd"}, "VALIDATION_ERROR"),
        ([], "VALIDATION_ERROR"),
    ):
        response = send(owner, cmp, "/table/check", content, "items", mapping=json.dumps(wrong))
        assert (response.status_code, response.json()["error"]["code"]) == (400, code), wrong
    assert ImportOperation.objects.count() == ImportMapping.objects.count() == 0

    rights = [
        {
            "type": "grant",
            "permission": "warehouse.catalog.manage",
            "locations": "all",
            "contexts": "all",
            "cash_accounts": "all",
        }
    ]
    staff, _ = hire(owner, cmp, "staff@example.com", rights)
    assert send(staff, cmp, "/table", content, "items").status_code == 403
    assert send(staff, cmp, "/table/check", content, "items").status_code == 403


@pytest.mark.django_db
def test_what_was_chosen_in_one_company_is_not_seen_in_another(owner: Client, cmp: str) -> None:
    content = xlsx(["Штуковина", "Ед"], ["Масло", "л"])
    mapping = read(owner, cmp, content, "items")["mapping"]
    assert mapping["columns"]["штуковина"] == ""
    mapping["columns"]["штуковина"] = "name"
    check(owner, cmp, content, "items", mapping)
    # Another table of the same company knows the title already.
    other = xlsx(["Штуковина", "Ед", "Артикул"], ["Масло", "л", "1"])
    table = read(owner, cmp, other, "items")
    assert (table["saved"], table["mapping"]["columns"]["штуковина"]) == (False, "name")
    foreign = create_company(owner, "c-2", display_name="Другая").json()["company"]["public_id"]
    assert read(owner, foreign, content, "items")["mapping"]["columns"]["штуковина"] == ""


@pytest.mark.parametrize(
    ("code", "written", "value"),
    [
        ("odometer", "35 000 км", "35000"),
        ("odometer", "35,000", "35000"),
        ("odometer", "35.000", "35000"),
        ("odometer", "1,234,567", "1234567"),
        ("odometer", "120 миль", "120 миль"),
        ("odometer", import_tables.Number("35.125"), "35.125"),
        ("unit_cost", "1 490,50", "1490.50"),
        ("unit_cost", "1,490.50", "1490.50"),
        ("unit_cost", "1.490,50", "1490.50"),
        ("unit_cost", "0,125", "0.125"),
        ("unit_cost", "250 USD", "250 USD"),
        ("engine_volume_cc", "1.5", "1500"),
        ("engine_volume_cc", "2,0 л", "2000"),
        ("engine_volume_cc", "1490 см3", "1490"),
        ("power_hp", "110 л.с.", "110"),
        ("power_hp", "81 кВт", "81 кВт"),
        ("year", "2564", "2021"),
        ("year", "01.02.2021", "2021"),
        ("year", "2021 г.", "2021"),
        ("birth_date", "1990-02-03", "1990-02-03"),
        ("birth_date", "03/02/1990", "1990-02-03"),
        ("birth_date", "31.02.1990", "31.02.1990"),
        ("birth_date", "3.2.90", "3.2.90"),
        ("plate", "1,000", "1,000"),
    ],
)
def test_values(code: str, written: str, value: str) -> None:
    assert import_tables._value(code, written, "dmy") == value


def test_reading_of_files() -> None:
    thai = "ทะเบียนรถ,ยี่ห้อ\nกข 1234,โตโยต้า\n"
    for encoding in ("utf-8", "utf-8-sig", "cp874", "utf-16"):
        table = import_tables.read(thai.encode(encoding), "vehicles")
        assert [c.title for c in table.columns] == ["ทะเบียนรถ", "ยี่ห้อ"], encoding
    russian = "Марка\tЦвет\nЛада\tбелый\n"
    table = import_tables.read(russian.encode("cp1251"), "vehicles")
    assert table.rows == [(2, ["Лада", "белый"])]
    quoted = io.StringIO()
    csv.writer(quoted, delimiter=";").writerows([["Марка", "Цвет"], ["a;b", "c\nd"]])
    table = import_tables.read(quoted.getvalue().encode(), "vehicles")
    assert table.rows == [(2, ["a;b", "c\nd"])]
    # Dates and numbers of Excel, a title twice, a column without a title.
    table = import_tables.read(
        xlsx(["Марка", "Марка", None], ["Kia", 0.1 + 0.2, date(2021, 5, 6)]), "vehicles"
    )
    assert [c.key for c in table.columns] == ["марка", "марка #2", "#C"]
    assert table.rows[0][1][:3] == ["Kia", "0.3", "2021-05-06"]
    with pytest.raises(ApiError):
        import_tables.read(xlsx(["Марка"], *[["Kia"]] * 5001), "vehicles")


def test_the_words_name_existing_fields() -> None:
    for kind in imports.KINDS:
        allowed = set(import_tables.targets(kind))
        assert set(import_words.COLUMNS[kind].values()) <= allowed, kind
        assert set(import_tables.DEFAULTS[kind]) <= allowed
