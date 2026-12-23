import { html, nothing } from 'lit-html';
import type { Ability, AbilityChoice, AbilityDoes, AbilityRoll, Character } from '../../shared/model.ts';
import { infoTip } from '../table/ui/info-tip.ts';

type Change = (edit: (a: Ability) => void) => void;
const input = (e:Event) => (e.currentTarget as HTMLInputElement).value;
const text = (label:string, value:string|number|undefined, write:(v:string)=>void, type='text') =>
  html`<label>${label}<input aria-label=${label} type=${type} .value=${String(value ?? '')}
    @input=${(e:Event) => write(input(e))}></label>`;
const kindNames={swap:'Поменять местами',charge:'Зарядить предмет',extend:'Продлить эффект',end:'Завершить эффект',state:'Состояние фигурки',take:'Достать из тайника'};

export function cardRules(a:Ability, c:Character, change:Change) {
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
  const chooseAction = (kind:AbilityDoes['kind']|'') => change(d => {
    switch(kind) {
      case '': d.does=null; break;
      case 'charge': case 'swap': case 'take': d.does={kind};break;
      case 'state': d.does={kind,state:'ready'};break;
      case 'end': case 'extend': d.does={kind,of:d.id};break;
    }
  });
  return html`<details><summary>Броски и правила применения${infoTip('wk.rules')}</summary>
    <div class="wk-grid">${text('Формула попадания', a.roll?.hit, v=>roll('hit',v))}
    ${text('Формула урона', a.roll?.damage, v=>roll('damage',v))}</div>
    ${text('Атаки листа (ID через запятую)', a.roll?.attack?.join(', '), v=>roll('attack',v.trim()?v.split(',').map(s=>s.trim()):undefined))}
    ${text('Состояние для удвоения урона',a.roll?.doubles,v=>roll('doubles',v))}
    ${text('Ближняя дальность, фт',a.roll?.near,v=>roll('near',v===''?undefined:Number(v)),'number')}
    <label class="wk-check"><input type="checkbox" .checked=${Boolean(spend)} @change=${(e:Event)=>change(d=>{
      d.choice=(e.currentTarget as HTMLInputElement).checked?{kind:'energy',counter:c.vitals.counters[0]?.id ?? 'energy',min:1,max:1}:null;
    })}>Расход счётчика${infoTip('wk.spend')}</label>
    ${spend?html`${text('ID счётчика',spend.counter,v=>choice('counter',v))}
      <div class="wk-grid">${text('Минимальный расход',spend.min,v=>choice('min',Number(v)),'number')}
      ${text('Максимальный расход (число или ce)',spend.max,v=>choice('max',v==='ce'?'ce':Number(v)))}</div>
      ${(['area','height','hp'] as const).map((key,i)=>text(['Прирост области, фт','Прирост высоты, фт','Прирост хитов'][i],spend[key],v=>choice(key,v===''?undefined:Number(v)),'number'))}`:nothing}
    <label><span>Действие на игровом столе${infoTip('wk.does')}</span><select @change=${(e:Event)=>chooseAction(input(e) as AbilityDoes['kind']|'')}>
      <option value="" ?selected=${!action}>Без действия</option>
      ${Object.entries(kindNames).map(([k,v])=>html`<option value=${k} ?selected=${action?.kind===k}>${v}</option>`)}</select></label>
    ${action?.kind==='end'||action?.kind==='extend' ? text('ID способности с эффектом',action.of,v=>change(d=>{ if(d.does?.kind==='end'||d.does?.kind==='extend')d.does.of=v; })):nothing}
    ${action?.kind==='extend'?text('Дополнительные раунды',action.turns,v=>change(d=>{if(d.does?.kind==='extend')d.does.turns=v===''?undefined:Number(v); }),'number'):nothing}
    ${action?.kind==='swap'?text('Момент обмена, с',action.at,v=>change(d=>{if(d.does?.kind==='swap')d.does.at=v===''?undefined:Number(v); }),'number'):nothing}
    ${action?.kind==='state'?html`${text('ID состояния',action.state,v=>change(d=>{if(d.does?.kind==='state')d.does.state=v;}))}
      ${text('Ступень (число или up)',action.n,v=>change(d=>{if(d.does?.kind==='state')d.does.n=v===''?undefined:v==='up'?'up':Number(v);}))}
      ${text('Предел ступеней',action.max,v=>change(d=>{if(d.does?.kind==='state')d.does.max=v===''?undefined:Number(v);}),'number')}
      <label class="wk-check"><input type="checkbox" .checked=${Boolean(action.clear)} @change=${(e:Event)=>change(d=>{if(d.does?.kind==='state')d.does.clear=(e.currentTarget as HTMLInputElement).checked;})}>Снять состояние</label>`:nothing}
  </details>`;
}
