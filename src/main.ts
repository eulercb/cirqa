import './style.css';
import { initBandUI } from './band-ui';
import { days, isAlarm, nextOccurrence, repeatLabel, storageKey, type Alarm } from './alarms';
const app = document.querySelector<HTMLDivElement>('#app')!;
const escape = (s: string) => s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
let alarms: Alarm[] = [];
let storageError = '';
try { const raw = localStorage.getItem(storageKey); if (raw) { const parsed: unknown = JSON.parse(raw); if (!Array.isArray(parsed) || !parsed.every(isAlarm) || new Set(parsed.map(a => a.id)).size !== parsed.length) throw Error(); alarms = parsed; } } catch { storageError = 'Saved alarms could not be read. Your existing data has been kept. Changes will only be saved if you choose to make them.'; }
let filter: 'all' | 'enabled' = 'all';
let editing: string | null = null;
let installPrompt: any = null;
app.innerHTML = `
<div class="shell"><aside class="sidebar"><a class="brand" href="/" aria-label="CIRQA home"><span class="brand-mark">◔</span> CIRQA<span class="brand-dot">®</span></a><div class="workspace-label">YOUR DAILY RHYTHM</div><nav><a class="nav-item active" href="#alarms"><span>◷</span> Alarms <span class="nav-count">0</span></a><button class="nav-item" id="band-nav"><span>⌁</span> Your band <span class="status-dot"></span></button></nav><div class="sidebar-bottom"><span class="small-circle">C</span><div>Made for your everyday<small>A little more in rhythm.</small></div></div></aside>
<div class="main"><header><span class="breadcrumb">Your space <span>/</span> <b>Alarms</b></span><button class="install-button" id="install"><svg class="inline-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-4-4 4 4 4-4M5 16v5h14v-5"/></svg> <span>Install app</span></button></header><main id="alarms"><div class="eyebrow"><span class="tiny-line"></span> SMALL MOMENTS, BETTER DAYS</div><div class="page-heading"><div><h1>Your daily rhythm<span>.</span></h1><p>A gentle nudge, right when you need it.</p></div><button class="primary" id="add">＋ Add local plan</button></div>
<section class="band-card" aria-label="Band connection"><div class="band-illustration" aria-hidden="true"><div class="strap"></div><div class="watch"><span class="screenless-mark">◌</span></div></div><div class="band-copy"><div class="eyebrow">YOUR CIRQA BAND</div><h2>Good days start connected.</h2><p>Keep your everyday reminders close at hand.</p><span class="connection"><span class="status-dot"></span> Band not connected</span></div><button class="secondary" id="connect">Connection details <svg class="inline-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10"/></svg></button></section>
<div class="notice"><span>ⓘ</span><p><b>Saved here, ready for later.</b> Local plans stay in this browser. Connect your band to manage its active alarms in the section below.</p></div><p id="storage-error" class="error" role="alert"></p>
<section class="alarm-section" aria-labelledby="alarm-title"><div class="section-heading"><div><h2 id="alarm-title">Local plans <span id="total">0</span></h2><p>Make room for the things that matter.</p></div><div class="segmented" aria-label="Filter alarms"><button class="selected" id="filter-all" aria-pressed="true">All alarms</button><button id="filter-enabled" aria-pressed="false">Enabled</button></div></div><div id="alarm-list"></div></section>
<div class="bottom-note"><span>✧</span><div><b>A rhythm that feels like you.</b><p>Build a routine one small reminder at a time.</p></div><span class="note-orbit" aria-hidden="true">◎</span></div><footer><span>CIRQA · A little more in rhythm. · <a href="https://github.com/eulercb/cirqa">Source · AGPL-3.0</a></span><span id="offline-state">Available offline after your first visit</span></footer></main></div></div>
<dialog id="editor" aria-labelledby="editor-title"><form id="alarm-form"><div class="dialog-heading"><div><div class="eyebrow">YOUR DAILY RHYTHM</div><h2 id="editor-title">New alarm</h2></div><button type="button" class="icon-button" id="close-editor" aria-label="Close alarm editor">×</button></div><label class="field">Time<input id="time" name="time" type="time" required value="07:00"></label><label class="field">Label<input id="label" name="label" maxlength="40" placeholder="e.g. A fresh start" autocomplete="off"></label><fieldset><legend>Repeat</legend><div class="days">${days.map((d,i)=>`<label><input type="checkbox" name="day" value="${i}"><span>${d}</span></label>`).join('')}</div><p class="hint">No days selected means the next occurrence only.</p></fieldset><label class="enabled-field"><span>Enable alarm</span><input type="checkbox" id="enabled" role="switch" checked></label><p class="hint">Saved on this device. Not synced to your band.</p><p class="error" id="form-error" role="alert"></p><div class="dialog-actions"><button type="button" class="secondary" id="cancel">Cancel</button><button class="primary" type="submit">Save local plan</button></div></form></dialog>
<dialog id="band-dialog" aria-labelledby="band-title"><div class="dialog-heading"><h2 id="band-title">Your band</h2><button class="icon-button" id="close-band" aria-label="Close connection details">×</button></div><div class="connection-panel"><span class="connection-symbol">⌁</span><h3>Connect your Garmin CIRQA</h3><p>Put your band in pairing mode, keep it nearby, and pause Gadgetbridge or Garmin Connect while using this app. Complete any pairing prompt from your phone or computer.</p><p>The app reads the band before making changes and reads it again to verify each update. Keep this app open during transfers. Bluetooth support is experimental until verified on your CIRQA software 5.20.</p><p>Web Bluetooth requires a compatible browser, such as Chrome on Android or desktop. Safari on iPhone does not support it. Installing this app doesn’t add Bluetooth support.</p><p id="bluetooth-support"></p></div><button class="primary full" id="pair-band">Connect with Bluetooth</button><button class="secondary full" id="band-done">Close</button></dialog>
<dialog id="delete-dialog" aria-labelledby="delete-title"><h2 id="delete-title">Delete alarm?</h2><p id="delete-description"></p><div class="dialog-actions"><button class="secondary" id="keep">Keep alarm</button><button class="danger" id="confirm-delete">Delete alarm</button></div><p class="error" id="delete-error" role="alert"></p></dialog><div id="toast" role="status" aria-live="polite"></div>`;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const editor = $<HTMLDialogElement>('editor');
function notify(message: string) { $('toast').textContent = message; $('toast').classList.add('visible'); window.setTimeout(() => $('toast').classList.remove('visible'), 3500); }
function persist(next: Alarm[]) { try { localStorage.setItem(storageKey, JSON.stringify(next)); alarms = next; storageError = ''; render(); return true; } catch { storageError = 'Could not save changes. Your device storage may be full or unavailable. Your previous alarms are unchanged.'; $('storage-error').textContent = storageError; return false; } }
function render() {
  $('storage-error').textContent = storageError;
  $('total').textContent = String(alarms.length); document.querySelector('.nav-count')!.textContent = String(alarms.length);
  const visible = alarms.filter(a => filter === 'all' || a.enabled).sort((a,b) => a.time.localeCompare(b.time));
  $('filter-all').classList.toggle('selected',filter === 'all'); $('filter-enabled').classList.toggle('selected',filter === 'enabled');
  $('filter-all').setAttribute('aria-pressed', String(filter === 'all')); $('filter-enabled').setAttribute('aria-pressed', String(filter === 'enabled'));
  if (!visible.length) { $('alarm-list').innerHTML = `<div class="empty"><span class="empty-clock">◷</span><h3>${filter === 'all' ? 'A little space for your routine' : 'A quiet moment'}</h3><p>${filter === 'all' ? 'Your first reminder is the start of something good.' : 'No enabled alarms. Enable one from All alarms.'}</p><button class="${filter === 'all' ? 'primary' : 'secondary'}" id="empty-action">${filter === 'all' ? '＋ Create your first local plan' : 'Show all alarms'}</button></div>`; $('empty-action').onclick = () => { if (filter === 'all') openEditor(); else { filter = 'all'; render(); } }; return; }
  $('alarm-list').innerHTML = visible.map(a => {
    const [h,m] = a.time.split(':'); const hour = Number(h); const next = nextOccurrence(a);
    const upcoming = next ? new Intl.DateTimeFormat(undefined,{weekday:'short',hour:'numeric',minute:'2-digit'}).format(next) : 'Paused';
    return `<article class="alarm-card ${a.enabled?'':'paused'}" data-alarm="${escape(a.id)}"><span class="alarm-symbol" aria-hidden="true">${hour < 12 ? '☼' : '☾'}</span><div class="alarm-time">${String(hour%12 || 12).padStart(2,'0')}:${m}<span>${hour<12?'AM':'PM'}</span></div><div class="alarm-info"><h3>${escape(a.label || 'Alarm')}</h3><p>${escape(repeatLabel(a.days))}</p><small>${a.enabled ? 'Next planned: '+escape(upcoming) : 'Paused'} · Not synced</small></div><button class="toggle" role="switch" aria-checked="${a.enabled}" aria-label="${a.enabled?'Disable':'Enable'} ${escape(a.label || 'alarm')}" data-action="toggle"><span></span></button><div class="card-actions"><button class="icon-button" aria-label="Edit ${escape(a.label || 'alarm')}" data-action="edit">✎</button><button class="icon-button delete-icon" aria-label="Delete ${escape(a.label || 'alarm')}" data-action="delete">×</button></div></article>`;
  }).join('');
}
function openEditor(alarm?: Alarm) {
  editing = alarm?.id ?? null; $<HTMLFormElement>('alarm-form').reset(); $('editor-title').textContent = alarm ? 'Edit local plan' : 'New local plan'; $<HTMLInputElement>('time').value = alarm?.time ?? '07:00'; $<HTMLInputElement>('label').value = alarm?.label ?? ''; $<HTMLInputElement>('enabled').checked = alarm?.enabled ?? true;
  document.querySelectorAll<HTMLInputElement>('input[name="day"]').forEach(input => input.checked = alarm?.days.includes(Number(input.value)) ?? false); $('form-error').textContent = ''; editor.showModal();
}
$('add').onclick = () => openEditor(); $('close-editor').onclick = $('cancel').onclick = () => editor.close();
$('filter-all').onclick = () => {filter = 'all'; render();}; $('filter-enabled').onclick = () => {filter = 'enabled'; render();};
$('alarm-form').onsubmit = event => {
  event.preventDefault();
  const alarm: Alarm = {id: editing ?? crypto.randomUUID(), label: $<HTMLInputElement>('label').value.trim(), time: $<HTMLInputElement>('time').value, enabled:$<HTMLInputElement>('enabled').checked, days:Array.from(document.querySelectorAll<HTMLInputElement>('input[name="day"]:checked'), input=>Number(input.value))};
  if (!isAlarm(alarm)) { $('form-error').textContent = 'Please choose a valid time and label.'; return; }
  if (persist(editing ? alarms.map(a=>a.id===editing?alarm:a) : [...alarms,alarm])) { editor.close(); notify('Alarm saved on this device'); } else $('form-error').textContent = storageError;
};
let deleting: string | null = null;
$('alarm-list').onclick = event => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-action]'); if (!button) return;
  const id = button.closest<HTMLElement>('[data-alarm]')!.dataset.alarm; const alarm = alarms.find(a=>a.id===id); if (!alarm) return;
  if (button.dataset.action === 'edit') openEditor(alarm);
  if (button.dataset.action === 'toggle') { if(persist(alarms.map(a=>a.id===id?{...a,enabled:!a.enabled}:a))) notify(alarm.enabled?'Alarm paused':'Alarm enabled locally'); }
  if (button.dataset.action === 'delete') {deleting = alarm.id; $('delete-description').textContent = `Remove “${alarm.label || 'Alarm'}” at ${alarm.time} from this device?`; $('delete-error').textContent = ''; $<HTMLDialogElement>('delete-dialog').showModal();}
};
$('keep').onclick = () => $<HTMLDialogElement>('delete-dialog').close();
$('confirm-delete').onclick = () => {if(persist(alarms.filter(a=>a.id!==deleting))) {$<HTMLDialogElement>('delete-dialog').close(); notify('Alarm deleted');} else $('delete-error').textContent=storageError;};
$('close-band').onclick = $('band-done').onclick = ()=>$<HTMLDialogElement>('band-dialog').close();
window.addEventListener('storage', event => {if(event.key===storageKey || event.key===null) {try {const parsed: unknown=JSON.parse(localStorage.getItem(storageKey) ?? '[]'); if(!Array.isArray(parsed)||!parsed.every(isAlarm)||new Set(parsed.map(a=>a.id)).size!==parsed.length) throw Error(); alarms=parsed; render();} catch {notify('Saved data changed but could not be read. Reload to review.');}}});
window.addEventListener('beforeinstallprompt', (event: Event) => {event.preventDefault(); installPrompt=event;});
$('install').onclick = async () => {if(installPrompt) {await installPrompt.prompt(); installPrompt=null;} else notify('Use your browser menu → Install app or Add to Home Screen.');};
function onlineStatus() { $('offline-state').textContent = navigator.onLine ? 'Your plans, always close.' : 'Offline · Changes save on this device'; }
window.addEventListener('online',onlineStatus); window.addEventListener('offline',onlineStatus); onlineStatus();
render(); initBandUI(notify); window.setInterval(render,60000);
if('serviceWorker' in navigator) window.addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js').catch(()=>notify('Offline setup failed. Reconnect and reload to try again.'));});
