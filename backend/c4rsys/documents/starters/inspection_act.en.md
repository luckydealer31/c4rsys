Vehicle inspection certificate

# Vehicle inspection certificate No. {{document.number}}

Date: {{document.date}}

**Company:** {{company.name}}
- Address: {{company.address}}
- Phone: {{company.phone}}

## 1. Vehicle
- Vehicle: {{vehicle.name}}
- Make and model: {{vehicle.make}} {{vehicle.model}}
- Year: {{vehicle.year}}
- Colour: {{vehicle.color}}
- Plate number: {{vehicle.plate}}
- VIN: {{vehicle.vin}}

## 2. Inspection
- Kind: {{inspection.kind}}
- Applies to: {{inspection.application}} {{inspection.operation}}
- Date and time: {{inspection.performed_at}}
- Place: {{inspection.place}}
- Performed by: {{inspection.performer}}
- Second participant: {{inspection.participant}}
- Condition check: {{inspection.check_status}}

## 3. Readings
- Odometer: {{inspection.odometer}}
- Fuel or charge, as on the panel: {{inspection.fuel}}
- Cleanliness: {{inspection.cleanliness}}

## 4. Damage
{{table:inspection.damages}}

## 5. Photos and videos
Photos: {{inspection.photo_count}}, videos: {{inspection.video_count}}

{{table:inspection.photos}}

## 6. Confirmation
The participants have read the result of the inspection. The signature confirms the condition of the vehicle recorded in this document.
Remarks: ________________________________

Performed by: ____________ {{inspection.performer}}
Second participant: ____________ {{inspection.participant}}
