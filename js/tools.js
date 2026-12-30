import { html, useState } from '../vendor/preact-htm.js';
import { PageHead, Search, copy, ic } from './ui.js';
import { Pic } from './raid.js';
import { CHECKED, OUT, PARTS, RECYCLERS, recycle, CAMS, LAB } from './tools-data.js';

const num = (x) => (Math.round(x * 10) / 10).toLocaleString('ru-RU');
const load = () => { try { const x = JSON.parse(localStorage.getItem('spqr-recycle')); return x && typeof x === 'object' ? Object.fromEntries(PARTS.map((p) => [p.id, Math.min(99999, Math.floor(x[p.id]) || 0)]).filter(([, n]) => n > 0)) : {}; } catch { return {}; } };

/* ---------- Переработчик ---------- */
export function RecyclePage() {
  const [list, setList] = useState(load);
  const [kind, setKind] = useState('green');
  const [again, setAgain] = useState(true);
  const save = (x) => { setList(x); try { localStorage.setItem('spqr-recycle', JSON.stringify(x)); } catch { /* без сохранения */ } };
  const put = (id, v) => save({ ...list, [id]: Math.max(0, Math.min(99999, Math.floor(Number(v)) || 0)) });
  const r = RECYCLERS.find((x) => x.id === kind);
  const got = recycle(list, r.rate, again), rows = Object.keys(OUT).filter((k) => got[k] > 0);
  const any = Object.values(list).some((n) => n > 0);
  return html`<section>
    <${PageHead} title="Переработчик" lead="Впиши, сколько у тебя компонентов, и увидишь, что из них выйдет." />
    <div class="recycle"><div>
        <div class="segments wide-segments" role="group" aria-label="Какой переработчик">${RECYCLERS.map((x) => html`<button type="button" key=${x.id} aria-pressed=${x.id === kind} onClick=${() => setKind(x.id)}>${x.name}, ${x.rate}%</button>`)}</div>
        <p class="muted recycle-note">${r.note}</p>
        <div class="panel list-panel"><table class="recycle-table"><thead><tr><th>Компонент</th><th>Сколько</th><th>Из одной штуки</th></tr></thead>
          <tbody>${PARTS.map((p) => html`<tr key=${p.id} class=${list[p.id] > 0 ? 'on' : ''}><td><span class="recycle-name"><${Pic} src=${p.img} name=${p.name} />${p.name}</span></td>
            <td><input type="number" inputmode="numeric" min="0" max="99999" placeholder="0" aria-label=${p.name} value=${list[p.id] || ''} onInput=${(e) => put(p.id, e.target.value)} /></td>
            <td class="recycle-gives">${Object.entries(p.gives).map(([k, v]) => html`<span key=${k} title=${OUT[k][0]}><${Pic} src=${OUT[k][1]} name=${OUT[k][0]} />${num((v * r.rate) / 100)}</span>`)}</td></tr>`)}</tbody></table></div></div>
      <aside class="panel recycle-out"><header><h2>Выйдет</h2>${any && html`<button class="act" onClick=${() => save({})}>${ic('x')}Очистить</button>`}</header>
        ${rows.length ? html`<dl>${rows.map((k) => html`<div key=${k}><dt><${Pic} src=${OUT[k][1]} name=${OUT[k][0]} />${OUT[k][0]}</dt><dd>${num(got[k])}</dd></div>`)}</dl>` : html`<p class="muted">Впиши количество в таблицу.</p>`}
        <label class="check"><input type="checkbox" checked=${again} onChange=${(e) => setAgain(e.target.checked)} /><span>Микросхемы и верёвку, которые выпадут, тоже переработать</span></label>
        <p class="muted">Это среднее. Дробь означает шанс: 1,5 это одна штука точно и вторая в половине случаев. Сломанные вещи дают меньше.</p></aside></div>
    <p class="muted raid-foot">Цифры для обычного сервера после августовского обновления 2026 года, проверено ${CHECKED}. Картинки предметов принадлежат Facepunch Studios, сайт неофициальный.</p>
  </section>`;
}

/* ---------- Коды камер ---------- */
export function CamsPage() {
  const [q, setQ] = useState('');
  const t = q.trim().toLowerCase();
  const shown = CAMS.map(([name, list]) => [name, name.toLowerCase().includes(t) ? list : list.filter(([c, d]) => c.toLowerCase().includes(t) || d.toLowerCase().includes(t))]).filter(([, l]) => l.length);
  const take = (code) => copy(code, `Скопировано: ${code}`);
  return html`<section>
    <${PageHead} title="Камеры" lead="Коды камер на монументах. Нажми на код, чтобы скопировать." />
    <div class="filters"><${Search} value=${q} onInput=${setQ} label="Монумент или код" /></div>
    ${shown.length ? html`<div class="cams">${shown.map(([name, list]) => html`<section class="panel" key=${name}><header><h2>${name}</h2>${list.length > 1 && html`<button class="act" onClick=${() => copy(list.map(([c]) => c).join('\n'), `Скопировано кодов: ${list.length}`)}>${ic('copy')}Скопировать все</button>`}</header>
      <ul>${list.map(([code, about]) => html`<li key=${code}><button type="button" onClick=${() => take(code)} title="Скопировать"><b>${code}</b><span>${about}</span></button></li>`)}</ul></section>`)}</div>` : html`<p class="muted">Ничего не нашлось.</p>`}
    <div class="cams-more"><section class="panel"><h2>Как подключиться</h2><p>Поставь компьютерную станцию, сядь за неё и впиши код заглавными буквами в поле слева внизу. Питание станции не нужно. Одинаковые коды работают на всех серверах, если админ сервера не отключил камеры.</p></section>
      <section class="panel"><h2>Где коды каждый раз новые</h2><p><strong>Подводные лаборатории:</strong> название комнаты и 4 цифры, например CANTINA1234. Свои цифры у каждой лаборатории, их показывает компьютерная станция внутри.</p>
        <p class="cams-lab">${LAB.map((x) => html`<code key=${x}>${x}</code>`)}</p>
        <p><strong>Заброшенная военная база:</strong> COMPOUND или OUTDOOR и число. Код написан на станции в палатке связи.</p></section></div>
    <p class="muted raid-foot">Проверено ${CHECKED}. Если код перестал подходить, значит камеру переименовали в обновлении: напиши в тикет.</p>
  </section>`;
}
