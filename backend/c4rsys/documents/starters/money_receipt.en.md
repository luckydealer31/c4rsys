Receipt for a payment or deposit

# Receipt No. {{document.number}} for a payment or deposit

Date: {{document.date}}

**Received by:** {{company.name}}
- Registration details: {{company.registration}}
- Address: {{company.address}}
- Phone: {{company.phone}}

**Received from:** {{payment.payer}}

## 1. Payment
- Record No.: {{payment.number}}
- Date and time: {{payment.date}}
- **Amount: {{payment.total}}**
- Way of payment: {{payment.method}}
- Comment: {{payment.comment}}

## 2. What the money is for
{{table:payment.parts}}

- For the orders: {{payment.order_amount}}
- As a deposit: {{payment.deposit_amount}}

The amount received as a deposit is not a payment for the services. It is paid back on the terms of the agreement with the client.

Received by: ____________ {{employee.full_name}}
