const cdn = (id) => `https://files.facepunch.com/rust/item/${id}_512.png`;
export const GROUPS = [
  ['Готовая взрывчатка', [['c4', 'C4', 'explosive.timed'], ['rocket', 'Ракеты', 'ammo.rocket.basic'], ['satchel', 'Сатчели', 'explosive.satchel'], ['ammo', 'Разрывные патроны', 'ammo.rifle.explosive'], ['beancan', 'Бобовки', 'grenade.beancan']]],
  ['Из чего делать', [['sulfur', 'Сера', 'sulfur'], ['coal', 'Уголь', 'charcoal'], ['powder', 'Порох', 'gunpowder'], ['expl', 'Взрывчатое вещество', 'explosives'], ['metal', 'Фрагменты металла', 'metal.fragments'], ['fuel', 'Топливо', 'lowgradefuel'],
    ['pipe', 'Трубы', 'metalpipe'], ['tech', 'Старые микросхемы', 'techparts'], ['cloth', 'Ткань', 'cloth'], ['rope', 'Верёвка', 'rope']]],
];
export const ITEMS = new Map(GROUPS.flatMap(([, l]) => l).map(([id, name, img]) => [id, { id, name, img: cdn(img) }]));
