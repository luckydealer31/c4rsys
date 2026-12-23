Квитанция о получении оплаты или залога

# Квитанция № {{document.number}} о получении оплаты или залога

Дата: {{document.date}}

**Получатель:** {{company.name}}
- Регистрационные данные: {{company.registration}}
- Адрес: {{company.address}}
- Телефон: {{company.phone}}

**Плательщик:** {{payment.payer}}

## 1. Платёж
- Запись № {{payment.number}}
- Дата и время: {{payment.date}}
- **Сумма: {{payment.total}}**
- Способ оплаты: {{payment.method}}
- Комментарий: {{payment.comment}}

## 2. Назначение денег
{{table:payment.parts}}

- В оплату заказов: {{payment.order_amount}}
- В залог: {{payment.deposit_amount}}

Сумма, полученная в залог, не является оплатой услуг. Она возвращается на условиях договора с клиентом.

Получил(а): ____________ {{employee.full_name}}
