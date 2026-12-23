Order settlement statement

# Order settlement statement No. {{document.number}}

Date: {{document.date}}
Order No.: {{order.number}}

**Company:** {{company.name}}
- Registration details: {{company.registration}}
- Address: {{company.address}}
- Phone: {{company.phone}}

**Client:** {{client.full_name}}
- Address: {{client.address}}
- Phone: {{client.phone}}
- For a company, registration details: {{client.registration}}

## 1. Charges
{{table:order.composition}}

## 2. Total on the date of the document
- Charged: {{order.charged}}
- Paid: {{order.paid}}
- Balance to pay: {{order.balance}}

A balance with a minus is an overpayment by the client. The deposit is accounted for separately and is not included in the amounts above.

## 3. Payment details
________________________________________________

Prepared by: ____________ {{employee.full_name}}
