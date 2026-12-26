"""Links of the tables of the tyre fitting stay inside one company: composite foreign keys, as in
the other modules."""

from django.db import migrations

# table, column, the table it points at
LINKS = (
    ("tyre_post", "location_id", "location"),
    ("tyre_price", "work_id", "tyre_work"),
    ("tyre_price", "vehicle_type_id", "tyre_vehicle_type"),
    ("tyre_price", "location_id", "location"),
    ("tyre_visit", "order_id", "orders"),
    ("tyre_visit", "vehicle_card_id", "vehicle_card"),
    ("tyre_visit", "location_id", "location"),
    ("tyre_visit", "vehicle_type_id", "tyre_vehicle_type"),
    ("tyre_visit", "post_id", "tyre_post"),
    ("tyre_job", "visit_id", "tyre_visit"),
    ("tyre_job", "order_id", "orders"),
    ("tyre_job", "work_id", "tyre_work"),
    ("tyre_job_executor", "job_id", "tyre_job"),
    ("tyre_job_executor", "employment_id", "employment"),
)


def _name(table: str, column: str) -> str:
    return f"{table}_{column[:-3]}_same_company_fk"


FORWARD = "\n".join(
    f"ALTER TABLE {table} ADD CONSTRAINT {_name(table, column)} "
    f"FOREIGN KEY (company_id, {column}) REFERENCES {target} (company_id, id);"
    for table, column, target in LINKS
)
BACKWARD = "\n".join(
    f"ALTER TABLE {table} DROP CONSTRAINT {_name(table, column)};" for table, column, _ in LINKS
)


class Migration(migrations.Migration):
    dependencies = [("tyres", "0001_tyre_fitting")]

    operations = [migrations.RunSQL(FORWARD, BACKWARD)]
