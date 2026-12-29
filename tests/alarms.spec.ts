import { test, expect, type Page } from '@playwright/test';
async function add(page: Page, name = 'Morning walk') {
  await page.getByRole('button',{name:'Add local plan',exact:false}).click();
  await page.getByLabel('Time',{exact:true}).fill('07:30');
  await page.getByLabel('Label',{exact:true}).fill(name);
  await page.getByRole('checkbox',{name:'Mon',exact:true}).check();
  await page.getByRole('button',{name:'Save local plan',exact:true}).click();
}
test('create, persist, edit, toggle, filter and delete an alarm',async({page})=>{
  await page.goto('/');
  await expect(page.getByText('Your first reminder is the start of something good.')).toBeVisible();
  await add(page);
  let card=page.locator('.alarm-card');
  await expect(card).toContainText('Morning walk');
  await expect(card).toContainText('Mon');
  await expect(card).toContainText('Not synced');
  await page.reload();
  await expect(card).toContainText('Morning walk');
  await page.getByRole('button',{name:'Edit Morning walk',exact:true}).click();
  await page.getByLabel('Time',{exact:true}).fill('08:45');
  await page.getByLabel('Label',{exact:true}).fill('Start the day');
  await page.getByRole('button',{name:'Save local plan',exact:true}).click();
  await expect(card).toContainText('08:45');
  await page.getByRole('switch',{name:'Disable Start the day'}).click();
  await expect(card).toContainText('Paused');
  await page.getByRole('button',{name:'Enabled',exact:true}).click();
  await expect(card).toHaveCount(0);
  await page.getByRole('button',{name:'Show all alarms'}).click();
  await page.getByRole('button',{name:'Delete Start the day',exact:true}).click();
  await page.getByRole('button',{name:'Keep alarm'}).click();
  await expect(card).toHaveCount(1);
  await page.getByRole('button',{name:'Delete Start the day',exact:true}).click();
  await page.getByRole('button',{name:'Delete alarm',exact:true}).click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(card).toHaveCount(0);
});
test('offline app shell and stored alarms survive reload',async({page,context})=>{
  await page.goto('/');
  await add(page);
  await page.evaluate(async()=> { await navigator.serviceWorker.ready; });
  await expect.poll(()=>page.evaluate(async()=> (await caches.keys()).length)).toBeGreaterThan(0);
  await page.reload();
  await page.evaluate(async()=>{ await navigator.serviceWorker.ready; });
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.alarm-card')).toContainText('Morning walk');
  await expect(page.getByText('Offline · Changes save on this device')).toBeVisible();
  await page.getByRole('button',{name:'Edit Morning walk',exact:true}).click();
  await page.getByLabel('Label',{exact:true}).fill('Offline reminder');
  await page.getByRole('button',{name:'Save local plan',exact:true}).click();
  await page.reload();
  await expect(page.locator('.alarm-card')).toContainText('Offline reminder');
});
test('band connection requirements are explained',async({page})=>{
  await page.goto('/');
  await page.getByRole('button',{name:'Your band',exact:false}).click();
  await expect(page.getByRole('heading',{name:'Connect your Garmin CIRQA'})).toBeVisible();
  await expect(page.locator('#band-dialog').getByText('Safari on iPhone does not support it.',{exact:false})).toBeVisible();
});
test('mobile layout stays within viewport and editor works',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await add(page,'Drink water');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await expect(page.locator('.alarm-card')).toContainText('Drink water');
});
test('corrupt storage is preserved and reported',async({page})=>{
  await page.goto('/');
  await page.evaluate(()=>localStorage.setItem('cirqa.alarms.v1','broken'));
  await page.reload();
  await expect(page.getByRole('alert').filter({hasText:'could not be read'})).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem('cirqa.alarms.v1'))).toBe('broken');
});
test('unavailable storage does not silently accept changes',async({page})=>{
  await page.goto('/');
  await page.evaluate(()=>{Storage.prototype.setItem=()=>{throw new Error('Storage full');};});
  await add(page);
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('#form-error')).toContainText('Could not save changes');
  await expect(page.locator('.alarm-card')).toHaveCount(0);
});
test('labels render as text',async({page})=>{
  await page.goto('/');
  await add(page,'<img src=x onerror=alert(1)>');
  await expect(page.locator('.alarm-card')).toContainText('<img src=x onerror=alert(1)>');
  await expect(page.locator('.alarm-card img')).toHaveCount(0);
});

test('next occurrence follows weekdays and skips disabled alarms',async()=>{
  const {nextOccurrence, isAlarm}=await import('../src/alarms');
  const alarm={id:'a',label:'Weekdays',time:'07:00',days:[0,1,2,3,4],enabled:true};
  const friday=new Date(2026,0,2,8,0);
  const next=nextOccurrence(alarm,friday)!;
  expect(next.getDay()).toBe(1);
  expect(next.getDate()).toBe(5);
  expect(next.getHours()).toBe(7);
  expect(nextOccurrence({...alarm,enabled:false},friday)).toBeNull();
  expect(nextOccurrence({...alarm,days:[]},friday)!.getDate()).toBe(3);
  expect(isAlarm({...alarm,time:'25:00'})).toBe(false);
  expect(isAlarm({...alarm,days:[0,0]})).toBe(false);
});
