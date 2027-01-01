from django.db import migrations


def weeks_of_applications(apps, schema_editor):
    """The hours are those of the applications; the location has none of its own (customer's
    decision of 01.01.2027). An application that followed its location takes the week of the
    location as its own. The dates with hours of their own are common to the location: those an
    application had by itself join them where the location has no such date."""
    Location = apps.get_model("companies", "Location")
    ActivityContext = apps.get_model("companies", "ActivityContext")
    LocationSchedule = apps.get_model("companies", "LocationSchedule")
    ContextSchedule = apps.get_model("companies", "ContextSchedule")
    always = [{"from": "00:00", "to": "24:00"}]
    days = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
    for location in Location.objects.all().iterator():
        base = LocationSchedule.objects.filter(location=location).first()
        week = base.weekly if base else {day: list(always) for day in days}
        dates = {item["date"]: item["intervals"] for item in (base.exceptions if base else [])}
        joined = False
        for context in ActivityContext.objects.filter(location=location):
            own = ContextSchedule.objects.filter(context=context).first()
            if own is None:
                ContextSchedule.objects.create(
                    context=context, company_id=context.company_id, weekly=week, exceptions=[]
                )
                continue
            for item in own.exceptions or []:
                if item["date"] not in dates:
                    dates[item["date"]] = item["intervals"]
                    joined = True
            if own.exceptions:
                own.exceptions = []
                own.save(update_fields=["exceptions"])
        if joined:
            merged = [{"date": k, "intervals": v} for k, v in sorted(dates.items())]
            if base is None:
                LocationSchedule.objects.create(
                    location=location, company_id=location.company_id, exceptions=merged
                )
            else:
                base.exceptions = merged
                base.save(update_fields=["exceptions"])


class Migration(migrations.Migration):
    dependencies = [
        ("companies", "0054_company_identifier_ids"),
    ]

    operations = [
        migrations.RunPython(weeks_of_applications, migrations.RunPython.noop),
    ]
