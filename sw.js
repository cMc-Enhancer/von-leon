// Service worker for the von-leon static demo.
// - App shell (HTML/JS/CSS/data.js): network-first, so a new deployment shows up immediately when
//   online and the last good copy is used when offline.
// - Art assets (assets/...): cache-first. They are large and effectively immutable per release;
//   bump ASSET_VERSION whenever assets/ is regenerated so the old cache is dropped on activate.
var ASSET_VERSION = "lossy1";
var SHELL_CACHE = "wings-shell-v1";
var ASSET_CACHE = "wings-assets-" + ASSET_VERSION;
var SHELL = ["./", "./index.html", "./style.css", "./app.js", "./battle.js", "./data.js"];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(SHELL_CACHE).then(function (c) { return c.addAll(SHELL); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) {
        return k.indexOf("wings-") === 0 && k !== SHELL_CACHE && k !== ASSET_CACHE;
      }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  var scope = new URL(self.registration.scope);
  if (url.pathname.indexOf(scope.pathname) !== 0) return;
  var rel = url.pathname.slice(scope.pathname.length);
  if (rel.indexOf("assets/") === 0) {
    e.respondWith(caches.open(ASSET_CACHE).then(function (cache) {
      return cache.match(req, { ignoreVary: true }).then(function (hit) {
        if (hit) return hit;
        return fetch(req).then(function (res) {
          if (res && res.ok && res.type === "basic") {
            cache.put(req, res.clone()).catch(function () {});
          }
          return res;
        });
      });
    }));
    return;
  }
  if (req.mode === "navigate" || rel === "" || rel === "index.html" || (/\.(js|css|json)$/.test(rel) && rel !== "sw.js")) {
    e.respondWith(fetch(req).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(SHELL_CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
      }
      return res;
    }).catch(function () {
      return caches.match(req, { ignoreSearch: true }).then(function (hit) {
        return hit || caches.match("./index.html");
      });
    }));
  }
});
