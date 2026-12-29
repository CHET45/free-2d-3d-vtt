import { html, nothing } from 'lit-html';
import { t } from '../../shared/i18n.ts';
import type { Ability, AbilityChoice, AbilityDoes, AbilityRoll, Character } from '../../shared/model.ts';
import { infoTip } from '../table/ui/info-tip.ts';

type Change = (edit: (a: Ability) => void) => void;
const input = (e:Event) => (e.currentTarget as HTMLInputElement).value;
const text = (label:string, value:string|number|undefined, write:(v:string)=>void, type='text') =>
  html`<label>${label}<input aria-label=${label} type=${type} .value=${String(value ?? '')}
    @input=${(e:Event) => write(input(e))}></label>`;
const kindNames={swap:t('Поменять местами'),charge:t('Зарядить предмет'),extend:t('Продлить эффект'),end:t('Завершить эффект'),state:t('Состояние фигурки'),take:t('Достать из тайника')};

export function cardRules(a:Ability, c:Character, stats:readonly string[], change:Change) {
  function roll<K extends keyof AbilityRoll>(key:K, value:AbilityRoll[K]) {
    change(d => {
      const roll = {...d.roll};
      if (value === undefined || value === '') delete roll[key]; else roll[key]=value;
      d.roll=Object.keys(roll).length ? roll : null;
    });
  }
  function choice<K extends keyof AbilityChoice>(key:K, value:AbilityChoice[K]) {
    change(d => {
      if (!d.choice) return;
      if (value === undefined) delete d.choice[key]; else d.choice[key]=value;
    });
  }
  const action = a.does;
  const spend = a.choice;
  const save = a.roll?.save;
  const chooseAction = (kind:AbilityDoes['kind']|'') => change(d => {
    switch(kind) {
      case '': d.does=null; break;
      case 'charge': case 'swap': case 'take': d.does={kind};break;
      case 'state': d.does={kind,state:'ready'};break;
      case 'end': case 'extend': d.does={kind,of:d.id};break;
    }
  });
  return html`<details><summary>${t('Броски и правила применения')}${infoTip('wk.rules')}</summary>
    <div class="wk-grid">${text(t('Формула попадания'), a.roll?.hit, v=>roll('hit',v))}
    ${text(t('Формула урона'), a.roll?.damage, v=>roll('damage',v))}</div>
    <label>${t('Прибавить к урону или лечению')}<select aria-label=${t('Прибавить к урону или лечению')} @change=${(e:Event)=>roll('plus',(input(e)||undefined) as AbilityRoll['plus'])}>
      ${([['',t('Ничего')],['ce',t('Модификатор заклинаний или техник')],['level',t('Уровень')]] as const).map(([k,v])=>html`<option value=${k} ?selected=${(a.roll?.plus ?? '')===k}>${v}</option>`)}</select></label>
    ${text(t('Уровни, с которых кубиком больше (через запятую)'),a.roll?.grows?.join(', '),v=>roll('grows',v.trim()?v.split(',').map(Number):undefined))}
    ${text(t('Атаки листа (ID через запятую)'), a.roll?.attack?.join(', '), v=>roll('attack',v.trim()?v.split(',').map(s=>s.trim()):undefined))}
    ${text(t('Состояние для удвоения урона'),a.roll?.doubles,v=>roll('doubles',v))}
    ${text(t('Ближняя дальность, фт'),a.roll?.near,v=>roll('near',v===''?undefined:Number(v)),'number')}
    <label><span>${t('Спасбросок целей')}${infoTip('wk.save')}</span><select aria-label=${t('Спасбросок целей')} @change=${(e:Event)=>{
      const v=input(e);
      roll('save', v==='' ? undefined : {stat:Number(v), ...(save?.half ? {half:true as const} : {})});
    }}><option value="" ?selected=${!save}>${t('Нет')}</option>
      ${stats.map((name,i)=>html`<option value=${i} ?selected=${save?.stat===i}>${name}</option>`)}</select></label>
    ${save?html`<label class="wk-check"><input type="checkbox" .checked=${Boolean(save.half)} @change=${(e:Event)=>
      roll('save',{stat:save.stat, ...((e.currentTarget as HTMLInputElement).checked ? {half:true as const} : {})})}>${t('При успехе половина урона')}</label>`:nothing}
    <label class="wk-check"><input type="checkbox" .checked=${Boolean(spend)} @change=${(e:Event)=>change(d=>{
      d.choice=(e.currentTarget as HTMLInputElement).checked?{kind:'energy',counter:c.vitals.counters[0]?.id ?? 'energy',min:1,max:1}:null;
    })}>${t('Расход счётчика')}${infoTip('wk.spend')}</label>
    ${spend?html`${text(t('ID счётчика'),spend.counter,v=>choice('counter',v))}
      <div class="wk-grid">${text(t('Минимальный расход'),spend.min,v=>choice('min',Number(v)),'number')}
      ${text(t('Максимальный расход (число или ce)'),spend.max,v=>choice('max',v==='ce'?'ce':Number(v)))}</div>
      ${(['area','height','hp'] as const).map((key,i)=>text([t('Прирост области, фт'),t('Прирост высоты, фт'),t('Прирост хитов')][i],spend[key],v=>choice(key,v===''?undefined:Number(v)),'number'))}`:nothing}
    <label><span>${t('Действие на игровом столе')}${infoTip('wk.does')}</span><select @change=${(e:Event)=>chooseAction(input(e) as AbilityDoes['kind']|'')}>
      <option value="" ?selected=${!action}>${t('Без действия')}</option>
      ${Object.entries(kindNames).map(([k,v])=>html`<option value=${k} ?selected=${action?.kind===k}>${v}</option>`)}</select></label>
    ${action?.kind==='end'||action?.kind==='extend' ? text(t('ID способности с эффектом'),action.of,v=>change(d=>{ if(d.does?.kind==='end'||d.does?.kind==='extend')d.does.of=v; })):nothing}
    ${action?.kind==='extend'?text(t('Дополнительные раунды'),action.turns,v=>change(d=>{if(d.does?.kind==='extend')d.does.turns=v===''?undefined:Number(v); }),'number'):nothing}
    ${action?.kind==='swap'?text(t('Момент обмена, с'),action.at,v=>change(d=>{if(d.does?.kind==='swap')d.does.at=v===''?undefined:Number(v); }),'number'):nothing}
    ${action?.kind==='state'?html`${text(t('ID состояния'),action.state,v=>change(d=>{if(d.does?.kind==='state')d.does.state=v;}))}
      ${text(t('Ступень (число или up)'),action.n,v=>change(d=>{if(d.does?.kind==='state')d.does.n=v===''?undefined:v==='up'?'up':Number(v);}))}
      ${text(t('Предел ступеней'),action.max,v=>change(d=>{if(d.does?.kind==='state')d.does.max=v===''?undefined:Number(v);}),'number')}
      <label class="wk-check"><input type="checkbox" .checked=${Boolean(action.clear)} @change=${(e:Event)=>change(d=>{if(d.does?.kind==='state')d.does.clear=(e.currentTarget as HTMLInputElement).checked;})}>${t('Снять состояние')}</label>`:nothing}
  </details>`;
}
