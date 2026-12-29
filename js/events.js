// Событие в формате Kafka: топик и записи {value}. Ключ (кто) ставит сервер по входу. Описание: docs/events.md
export const TOPIC = 'site.usage.v1';
export const event = (type, name) => ({ value: { id: crypto.randomUUID(), v: 1, type, name, at: new Date().toISOString() } });
// Больше за одну отправку не уходит: столько же принимает сервер
export const BATCH = 150;
