'use strict';
let pushConfig;
const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const workerReady = 'serviceWorker' in navigator
  ? navigator.serviceWorker.register('/events/sw.js',{scope:'/events'}).then(() => navigator.serviceWorker.ready).catch(() => null)
  : Promise.resolve(null);
const pushLabels = {
  Assignment:'New assignments',Reassigned:'Assignment changes',Update:'Progress updates',
  Done:'Completed tasks',Reminder:'Manual reminders',deadlines:'Deadline reminders',
  overdue:'Overdue reminders',eventReminder:'Event reminders',summary:'Daily summary'
};
const pushCall = (action,extra = {}) => api('/api/push',{eventId:activeEventId,action,...extra});
async function currentSubscription() {
  if (!pushSupported) return null;
  const worker = await workerReady;
  return worker ? worker.pushManager.getSubscription() : null;
}
async function disconnectPush() {
  localStorage.removeItem('focus-push-owner');
  const subscription = await currentSubscription().catch(() => null);
  if (!subscription) return '';
  await subscription.unsubscribe().catch(() => false);
  return subscription.endpoint;
}
async function restorePushDevice() {
  const owner = localStorage.getItem('focus-push-owner');
  if (owner && owner !== currentId) await disconnectPush();
  if (owner !== currentId || !pushSupported || Notification.permission !== 'granted') return;
  const subscription = await currentSubscription();
  if (!subscription) await enablePush((await pushCall('settings')).publicKey);
}
async function enablePush(publicKey) {
  const worker = await workerReady;
  if (!worker) throw new Error('Unable to start background notifications. Reload and try again.');
  const key = atob(publicKey.replaceAll('-','+').replaceAll('_','/').padEnd(Math.ceil(publicKey.length/4)*4,'='));
  const subscription = await worker.pushManager.subscribe({
    userVisibleOnly:true,applicationServerKey:Uint8Array.from(key,character => character.charCodeAt(0))
  });
  await pushCall('enable',{subscription:subscription.toJSON()});
  localStorage.setItem('focus-push-owner',currentId);
}
async function pushAction(action,target) {
  const eventId = activeEventId;
  target.disabled = true;
  try {
    if (action === 'push-enable') {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Allow notifications in your browser or phone settings.');
      await enablePush(pushConfig.publicKey);
    } else if (action === 'push-disable') {
      await pushCall('disable',{endpoint:await disconnectPush()});
    } else if (action === 'push-test') {
      const subscription = await currentSubscription();
      if (!subscription) throw new Error('Enable push again on this device.');
      await pushCall('test',{endpoint:subscription.endpoint});
      message('Test scheduled. Close the app now and check your lock screen in 1–2 minutes.');
      return;
    } else if (action === 'push-reset') {
      await pushCall('preferences',{settings:{}});
    }
    const subscription = await currentSubscription();
    const result = await pushCall('settings',{endpoint:subscription?.endpoint});
    if (activeEventId !== eventId || !current()) return;
    pushConfig = result;
    openModal('push-settings');
  } finally {target.disabled = false;}
}
function pushFields(settings,personal) {
  const audience = [['participants','PIC & members'],['leads','PM & VPM'],['both','PIC, members, PM & VPM']];
  const list = Object.entries(pushLabels).map(([key,label]) => {
    const locked = personal && state.pushRules?.[key] === false;
    return locked ? '<p class="fine">'+label+' · disabled for event</p>' : check(label,key,settings[key]);
  }).join('');
  return check(personal ? 'Receive push for this event' : 'Enable push for this event','enabled',settings.enabled) +
    '<fieldset class="roster"><legend>Notify about</legend><div>'+list+'</div></fieldset>' +
    input('Days before deadline (0 = due date)','days',settings.days.join(', '),'text','required') +
    input('Days before event (0 = event day)','eventDays',settings.eventDays.join(', '),'text','required') +
    '<div class="form-grid">'+input('Send time (WIB)','time',settings.time,'time','required') +
    input('Repeat overdue every (days)','repeat',settings.repeat,'number','required min="1" max="30"') +
    input('Quiet from (WIB)','quietStart',settings.quietStart,'time') +
    input('Quiet until (WIB)','quietEnd',settings.quietEnd,'time')+'</div>' +
    (personal ? '' : select('Deadlines','deadlineAudience',optionList(audience,settings.deadlineAudience)) +
      select('Overdue','overdueAudience',optionList(audience,settings.overdueAudience)) +
      select('Progress & completion','updateAudience',optionList(audience,settings.updateAudience)) +
      select('Event reminders','eventAudience',optionList([['team','Event team'],['leads','PM & VPM']],settings.eventAudience)));
}
function pushDrawer() {
  const rules = {...pushConfig.defaults,...state?.pushRules};
  const personal = {...rules,...pushConfig.settings};
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let device;
  if (ios && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches) {
    device = '<p>On iPhone or iPad with iOS 16.4+, tap Share → Add to Home Screen. Open that icon and enable push here.</p>';
  } else if (!pushSupported) device = '<p>Use a browser with Web Push support.</p>';
  else if (pushConfig.enabled && Notification.permission === 'granted') {
    device = '<div class="row wrap">'+button('Test in 1 minute','push-test',{className:'btn primary'})+
      button('Disable this device','push-disable')+'</div>';
  } else device = button('Enable on this device','push-enable',{className:'btn primary'});
  if (!state) return ['Push settings',device+'<p class="fine">Join or create an event to configure reminders. Signing out disconnects this device.</p>'];
  const own = modalForm('push-personal',pushFields(personal,true)+saveButton('Save my preferences'));
  const manage = canAssign() ? '<details class="rule"><summary class="strong">Event settings</summary>'+
    (pushConfig.templates.length ? select('Copy settings from','copy-rules',optionList([['','Choose another event'],...pushConfig.templates.map(item => [item.id,item.name])],'')) : '')+
    modalForm('push-event',pushFields(rules,false)+saveButton('Save event settings'))+'</details>' : '';
  return ['Push settings',device+'<p class="fine">Enable each device separately. Signing out disconnects this device.</p>'+
    '<h3 class="panel-title">'+html(state.event.name)+'</h3>'+
    (!rules.enabled ? '<p>Push is paused for this event.</p>' : '')+
    '<p class="fine">Personal settings apply across your devices. Event restrictions and quiet hours apply to everyone.</p>'+
    manage+own+button('Use event defaults','push-reset',{className:'text-button'})];
}
document.addEventListener('change',event => {
  if (event.target.name !== 'copy-rules') return;
  const source = pushConfig.templates.find(item => item.id === event.target.value);
  const form = event.target.closest('details').querySelector('form');
  form.innerHTML = pushFields({...pushConfig.defaults,...(source?.rules || state.pushRules)},false)+saveButton('Save event settings');
});
async function savePushForm(form,kind,data,error) {
  const settings = Object.fromEntries(data);
  for (const key of ['enabled',...Object.keys(pushLabels)]) {
    if (form.elements.namedItem(key)) settings[key] = data.has(key);
  }
  for (const key of ['days','eventDays']) {
    const values = settings[key].split(',').map(value => value.trim());
    if (values.some(value => !/^\d{1,3}$/.test(value))) throw new Error('Separate day numbers with commas, for example 7, 3, 1, 0.');
    settings[key] = values.map(Number);
  }
  settings.repeat = Number(settings.repeat);
  if (kind === 'push-event') {
    await change('push-rules',settings,() => {closeModal(); render();},error,modal.revision);
  } else {
    await pushCall('preferences',{settings});
    closeModal();
    message('Your notification preferences are saved.');
  }
}
