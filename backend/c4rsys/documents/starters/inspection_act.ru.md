Акт осмотра Т/С

# Акт осмотра транспортного средства № {{document.number}}

Дата: {{document.date}}

**Компания:** {{company.name}}
- Адрес: {{company.address}}
- Телефон: {{company.phone}}

## 1. Транспортное средство
- Т/С: {{vehicle.name}}
- Марка и модель: {{vehicle.make}} {{vehicle.model}}
- Год выпуска: {{vehicle.year}}
- Цвет: {{vehicle.color}}
- Регистрационный номер: {{vehicle.plate}}
- VIN: {{vehicle.vin}}

## 2. Осмотр
- Вид осмотра: {{inspection.kind}}
- Применение: {{inspection.application}} {{inspection.operation}}
- Дата и время: {{inspection.performed_at}}
- Место: {{inspection.place}}
- Осмотр провёл(а): {{inspection.performer}}
- Второй участник: {{inspection.participant}}
- Проверка состояния: {{inspection.check_status}}

## 3. Показания
- Одометр: {{inspection.odometer}}
- Топливо или заряд, по панели: {{inspection.fuel}}
- Чистота: {{inspection.cleanliness}}

## 4. Повреждения
{{table:inspection.damages}}

## 5. Фото и видео
Снимков: {{inspection.photo_count}}, видео: {{inspection.video_count}}

{{table:inspection.photos}}

## 6. Подтверждение
Участники ознакомлены с результатом осмотра. Подпись подтверждает состояние Т/С, указанное в этом документе.
Замечания: ________________________________

Осмотр провёл(а): ____________ {{inspection.performer}}
Второй участник: ____________ {{inspection.participant}}
