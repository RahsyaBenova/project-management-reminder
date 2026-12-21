self.addEventListener('install',event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event => event.waitUntil(self.clients.claim()));
self.addEventListener('push',event => {
  const payload = event.data?.json() || {};
  const url = new URL('/events',self.location.origin);
  if (payload.event) url.searchParams.set('event',payload.event);
  if (payload.task) url.searchParams.set('task',payload.task);
  event.waitUntil(self.registration.showNotification(payload.title || 'Focus Event Kit',{
    body:payload.body, icon:'/events/icon-192.png', tag:payload.tag, data:{url:url.href}
  }));
});
self.addEventListener('notificationclick',event => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data.url));
});
