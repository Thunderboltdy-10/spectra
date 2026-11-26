// What a browser's own window gives a page and the app's window does not: a way
// out of a page that did not load, links that leave for the person's browser,
// and the reload and back keys on a Mac.
(function () {
  if (window.top !== window) return;
  // The page never came: back to the local start page, which waits for it.
  if (location.protocol === "chrome-error:") {
    location.replace("http://tauri.localhost/index.html#failed");
    return;
  }
  var origins = __ORIGINS__;
  if (origins.indexOf(location.origin) < 0) return;

  var home = origins.map(function (origin) { return new URL(origin).hostname; });
  function leaves(url) {
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    if (origins.indexOf(url.origin) >= 0) return false;
    return !home.some(function (host) { return url.hostname.slice(-host.length - 1) === "." + host; }) &&
      !/\.accounts\.dev$/.test(url.hostname);
  }
  window.addEventListener("click", function (event) {
    if (event.defaultPrevented || event.button !== 0) return;
    var target = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!target || target.hasAttribute("download") || target.target === "_blank" || target.isContentEditable) return;
    var url;
    try { url = new URL(target.href); } catch { return; }
    if (!leaves(url)) return;
    event.preventDefault();
    window.open(url.href, "_blank", "noopener,noreferrer");
  });

  if (/Mac/.test(navigator.platform)) {
    window.addEventListener("keydown", function (event) {
      if (event.defaultPrevented || !event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "r" || event.key === "R") { event.preventDefault(); location.reload(); }
      else if (event.key === "[") { event.preventDefault(); history.back(); }
      else if (event.key === "]") { event.preventDefault(); history.forward(); }
    });
  }

  // Something answered in Spectra's place (an error of the host, a bare response).
  window.addEventListener("load", function () {
    setTimeout(function () {
      if (window.next || self.__next_f || !document.body) return;
      var bar = document.createElement("div");
      bar.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);display:flex;gap:8px;align-items:center;padding:10px 12px 10px 16px;border-radius:14px;background:#fbfaf7;color:#1d1b21;border:1px solid #d9d5cc;font:14px 'Segoe UI',-apple-system,system-ui,sans-serif;z-index:2147483647";
      bar.appendChild(document.createTextNode("Spectra didn’t load."));
      [["Go back", function () { history.back(); }], ["Reload", function () { location.reload(); }]].forEach(function (entry) {
        var button = document.createElement("button");
        button.textContent = entry[0];
        button.style.cssText = "font:inherit;font-weight:600;color:inherit;background:transparent;border:1px solid #d9d5cc;border-radius:9px;padding:5px 12px;cursor:pointer";
        button.onclick = entry[1];
        bar.appendChild(button);
      });
      document.body.appendChild(bar);
    }, 4000);
  });
})();
