/* Service worker cho app Lịch họp TNG.
   Lấy mạng trước, hỏng mạng mới lấy bản đã lưu — để bản mới đẩy lên luôn tới tay người dùng. */

var CACHE = 'lichhop-v1';

self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (ks) {
      return Promise.all(ks.filter(function (k) { return k !== CACHE; })
                          .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

/* Nhận thông báo đẩy từ máy chủ */
self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Lịch họp TNG', {
    body: d.body || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: d.tag || 'lich-hop',
    renotify: true,
    data: { url: d.url || '/' }
  }));
});

/* Chạm vào thông báo thì mở app, không mở thêm cửa sổ mới nếu đang mở sẵn */
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var dich = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (ds) {
      for (var i = 0; i < ds.length; i++) {
        if (ds[i].url.indexOf(self.location.origin) === 0 && 'focus' in ds[i]) return ds[i].focus();
      }
      return self.clients.openWindow(dich);
    })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  if (new URL(req.url).origin !== location.origin) return;  // không đụng vào lời gọi Supabase

  e.respondWith(
    fetch(req).then(function (res) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(req, copy); });
      return res;
    }).catch(function () {
      return caches.match(req);
    })
  );
});
