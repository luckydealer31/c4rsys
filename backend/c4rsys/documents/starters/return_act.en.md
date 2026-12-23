Vehicle return certificate

# Vehicle return certificate No. {{document.number}}

Date: {{document.date}}
Rental No.: {{rental.number}}

**Returned by:** {{client.full_name}}
**Received by:** {{company.name}}

## 1. Vehicle
- Vehicle: {{vehicle.name}}
- Make and model: {{vehicle.make}} {{vehicle.model}}
- Plate number: {{vehicle.plate}}
- VIN: {{vehicle.vin}}

## 2. Return
- Date and time: {{rental.end}}
- Planned return: {{rental.planned_end}}
- Place: {{rental.return_place}}

## 3. Readings
- Odometer at handover: {{inspection.issue_odometer}}
- Odometer at return: {{inspection.return_odometer}}
- Fuel or charge at handover: {{inspection.issue_fuel}}
- Fuel or charge at return: {{inspection.return_fuel}}

## 4. Condition and accessories
- New damage: ________________________________
- Missing keys, documents or accessories: ________________________________

## 5. Charges for the rental
{{table:rental.charges}}

## 6. Confirmation
The vehicle has been returned and inspected in the presence of both parties.
Remarks of the parties: ________________________________

## 7. Signatures
Returned: ____________ {{client.full_name}}
Received: ____________ {{employee.full_name}}
