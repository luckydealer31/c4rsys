ใบส่งมอบงาน

# ใบส่งมอบงาน เลขที่ {{document.number}}

วันที่: {{document.date}}
คำสั่งซื้อเลขที่: {{order.number}}
งานบริการเลขที่: {{service.number}}

**ผู้ให้บริการ:** {{company.name}}
- ข้อมูลการจดทะเบียน: {{company.registration}}
- ที่อยู่: {{company.address}}
- โทรศัพท์: {{company.phone}}

**ลูกค้า:** {{client.full_name}}
- โทรศัพท์: {{client.phone}}

## 1. รถและงานบริการ
- รถ: {{vehicle.name}}
- ทะเบียนรถ: {{vehicle.plate}}
- เลขตัวถัง: {{vehicle.vin}}
- สาเหตุ: {{service.reason}}
- รับรถเมื่อ: {{service.accepted_at}}
- งานเสร็จเมื่อ: {{service.finished_at}}

## 2. งานที่ทำ
{{table:service.works}}

## 3. อะไหล่และวัสดุที่ใช้
{{table:service.materials}}

**รวม: {{service.total}}**

## 4. การรับมอบ
ลูกค้าได้ตรวจผลงานและรับมอบงาน อะไหล่ และวัสดุตามรายการข้างต้นแล้ว
หมายเหตุ: ________________________________
การรับประกันงานและอะไหล่: ________________________________

## 5. ลายมือชื่อ
ผู้ให้บริการ: ____________ {{employee.full_name}}
ลูกค้า: ____________ {{client.full_name}}
