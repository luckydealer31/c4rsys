บันทึกการตรวจสภาพรถ

# บันทึกการตรวจสภาพรถ เลขที่ {{document.number}}

วันที่: {{document.date}}

**บริษัท:** {{company.name}}
- ที่อยู่: {{company.address}}
- โทรศัพท์: {{company.phone}}

## 1. รถ
- รถ: {{vehicle.name}}
- ยี่ห้อและรุ่น: {{vehicle.make}} {{vehicle.model}}
- ปี: {{vehicle.year}}
- สี: {{vehicle.color}}
- ทะเบียนรถ: {{vehicle.plate}}
- เลขตัวถัง: {{vehicle.vin}}

## 2. การตรวจสภาพ
- ประเภท: {{inspection.kind}}
- ใช้กับ: {{inspection.application}} {{inspection.operation}}
- วันที่และเวลา: {{inspection.performed_at}}
- สถานที่: {{inspection.place}}
- ผู้ตรวจ: {{inspection.performer}}
- ผู้เข้าร่วมอีกฝ่าย: {{inspection.participant}}
- การตรวจสภาพ: {{inspection.check_status}}

## 3. ค่าที่อ่านได้
- เลขไมล์: {{inspection.odometer}}
- น้ำมันหรือแบตเตอรี่ตามหน้าปัด: {{inspection.fuel}}
- ความสะอาด: {{inspection.cleanliness}}

## 4. ความเสียหาย
{{table:inspection.damages}}

## 5. รูปภาพและวิดีโอ
รูปภาพ: {{inspection.photo_count}}, วิดีโอ: {{inspection.video_count}}

{{table:inspection.photos}}

## 6. การยืนยัน
ผู้เข้าร่วมได้รับทราบผลการตรวจสภาพแล้ว ลายมือชื่อยืนยันสภาพรถตามที่บันทึกไว้ในเอกสารนี้
หมายเหตุ: ________________________________

ผู้ตรวจ: ____________ {{inspection.performer}}
ผู้เข้าร่วมอีกฝ่าย: ____________ {{inspection.participant}}
