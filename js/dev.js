import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { PageHead, Icon, ic } from './ui.js';

/* Разработчику: сайт глазами других людей. Внутри рамки тот же сайт с вымышленными данными, ничего настоящего он не меняет */
const WHO = [['guest', 'Гость'], ['new', 'Новичок'], ['recruit', 'Рекрут'], ['reserve', 'Резервист'], ['viewer', 'Гражданин'], ['senator', 'Сенатор'], ['admin', 'Админ'], ['owner', 'Глава']];
const NETS = [['google', 'Google'], ['discord', 'Discord'], ['steam', 'Steam'], ['telegram', 'Telegram']];
const WIDE = 1366, PHONE = [390, 780];

export function DevPage() {
  const [who, setWho] = useState('viewer');
  const [phone, setPhone] = useState(false);
  const [turn, setTurn] = useState(0);
  const [width, setWidth] = useState(0);
  const box = useRef(null);
  useEffect(() => {
    const eye = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    eye.observe(box.current);
    return () => eye.disconnect();
  }, []);
  // Адрес без лишнего: каждая роль открывается со своей первой страницы
  const url = `./?demo=${who}#/${['guest', 'new', 'noclan'].includes(who) || who.startsWith('no-') ? '' : 'home'}`;
  const pick = (k, label) => html`<button type="button" key=${k} class="dev-pick" aria-pressed=${who === k} onClick=${() => setWho(k)}>${label}</button>`;
  const scale = phone ? 1 : Math.min(1, width / WIDE), high = phone ? PHONE[1] : Math.round(820 / (scale || 1));
  return html`<section class="dev">
    <${PageHead} title="Разработчику" lead="Сайт глазами других людей. Люди внутри вымышленные, можно нажимать всё." />
    <div class="dev-who">
      <div class="panel"><h2>Роль</h2><div class="dev-picks">${WHO.map(([k, l]) => pick(k, l))}</div></div>
      <div class="panel"><h2>Чего не хватает</h2><div class="dev-nets">${NETS.map(([k, l]) => html`<div key=${k}><h3>Без ${l}</h3>${pick(`no-${k}`, 'Из клана')}${pick(`no-${k}-out`, 'Чужой')}</div>`)}
        <div><h3>Остальное</h3>${pick('terms', 'Без согласия')}${pick('noclan', 'Без роли')}</div></div></div></div>
    <div class="dev-bar"><div class="segments" role="group" aria-label="Экран">${[[false, 'ПК'], [true, 'Телефон']].map(([v, l]) => html`<button type="button" key=${l} aria-pressed=${phone === v} onClick=${() => setPhone(v)}>${l}</button>`)}</div>
      <button type="button" class="act" onClick=${() => setTurn(turn + 1)}>${ic('redo')}Начать заново</button>
      <a class="act" href=${url} target="_blank" rel="noopener">${ic('ext')}В отдельной вкладке</a></div>
    <div class=${phone ? 'dev-stage dev-phone' : 'dev-stage'} ref=${box} style=${{ height: `${Math.round(high * scale)}px` }}>
      ${width > 0 && html`<iframe key=${`${who}${turn}`} title="Просмотр сайта" src=${url} style=${{ width: `${phone ? Math.min(PHONE[0], width) : WIDE}px`, height: `${high}px`, transform: scale < 1 ? `scale(${scale})` : 'none' }}></iframe>`}</div>
  </section>`;
}
