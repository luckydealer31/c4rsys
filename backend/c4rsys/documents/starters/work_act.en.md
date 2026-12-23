Certificate of completed work

# Certificate of completed work No. {{document.number}}

Date: {{document.date}}
Order No.: {{order.number}}
Service No.: {{service.number}}

**Contractor:** {{company.name}}
- Registration details: {{company.registration}}
- Address: {{company.address}}
- Phone: {{company.phone}}

**Customer:** {{client.full_name}}
- Phone: {{client.phone}}

## 1. Vehicle and service
- Vehicle: {{vehicle.name}}
- Plate number: {{vehicle.plate}}
- VIN: {{vehicle.vin}}
- Reason: {{service.reason}}
- Accepted: {{service.accepted_at}}
- Completed: {{service.finished_at}}

## 2. Works performed
{{table:service.works}}

## 3. Parts and materials used
{{table:service.materials}}

**Total: {{service.total}}**

## 4. Acceptance
The customer has checked the result of the works and accepts the works, parts and materials listed above.
Remarks: ________________________________
Warranty for the works and parts: ________________________________

## 5. Signatures
Contractor: ____________ {{employee.full_name}}
Customer: ____________ {{client.full_name}}
