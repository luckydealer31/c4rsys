Акт выполненных работ

# Акт выполненных работ № {{document.number}}

Дата: {{document.date}}
Заказ № {{order.number}}
Сервис № {{service.number}}

**Исполнитель:** {{company.name}}
- Регистрационные данные: {{company.registration}}
- Адрес: {{company.address}}
- Телефон: {{company.phone}}

**Заказчик:** {{client.full_name}}
- Телефон: {{client.phone}}

## 1. Т/С и обслуживание
- Т/С: {{vehicle.name}}
- Регистрационный номер: {{vehicle.plate}}
- VIN: {{vehicle.vin}}
- Причина обращения: {{service.reason}}
- Принято: {{service.accepted_at}}
- Завершено: {{service.finished_at}}

## 2. Выполненные работы
{{table:service.works}}

## 3. Использованные запчасти и материалы
{{table:service.materials}}

**Итого: {{service.total}}**

## 4. Приёмка
Заказчик проверил результат работ и принимает перечисленные выше работы, запчасти и материалы.
Замечания: ________________________________
Гарантия на работы и запчасти: ________________________________

## 5. Подписи
Исполнитель: ____________ {{employee.full_name}}
Заказчик: ____________ {{client.full_name}}
