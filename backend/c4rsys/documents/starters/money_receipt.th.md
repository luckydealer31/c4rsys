ใบรับเงินค่าบริการหรือเงินมัดจำ

# ใบรับเงินค่าบริการหรือเงินมัดจำ เลขที่ {{document.number}}

วันที่: {{document.date}}

**ผู้รับเงิน:** {{company.name}}
- ข้อมูลการจดทะเบียน: {{company.registration}}
- ที่อยู่: {{company.address}}
- โทรศัพท์: {{company.phone}}

**ผู้ชำระเงิน:** {{payment.payer}}

## 1. การชำระเงิน
- รายการเลขที่: {{payment.number}}
- วันที่และเวลา: {{payment.date}}
- **จำนวนเงิน: {{payment.total}}**
- วิธีชำระ: {{payment.method}}
- หมายเหตุ: {{payment.comment}}

## 2. วัตถุประสงค์ของเงิน
{{table:payment.parts}}

- ชำระค่าคำสั่งซื้อ: {{payment.order_amount}}
- เป็นเงินมัดจำ: {{payment.deposit_amount}}

จำนวนที่รับเป็นเงินมัดจำไม่ใช่ค่าบริการ และจะคืนตามเงื่อนไขของสัญญากับลูกค้า

ผู้รับเงิน: ____________ {{employee.full_name}}
