/*
 * pwa.js: makes the dashboard installable and wires the two header buttons.
 *   #btn-install  shown only when the browser offers to install the app
 *   #btn-devices  opens the "move data to another device" window (devicesyncui.js)
 * The service worker is registered only on https or localhost, where browsers allow it.
 */
(function () {
  "use strict";
  function el(tag, attrs, kids) {
    const n = document.createElement(tag);
    for (const k of Object.keys(attrs || {})) {
      const v = attrs[k];
      if (k === "text") n.textContent = v; else if (k.slice(0, 2) === "on" && typeof v === "function") n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
    }
    for (const c of kids || []) n.appendChild(c);
    return n;
  }
  let deferred = null, ui = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e; const b = document.getElementById("btn-install"); if (b) b.hidden = false; });
  window.addEventListener("appinstalled", () => { deferred = null; const b = document.getElementById("btn-install"); if (b) b.hidden = true; });
  function start() {
    const dev = document.getElementById("btn-devices");
    if (dev) dev.addEventListener("click", () => {
      if (!window.Devicesyncui || !window.Devicesync) { alert("Add web/lib/devicesync.js and web/lib/devicesyncui.js next to the other files, then reload."); return; }
      if (!ui) ui = window.Devicesyncui.mount({ win: window, el, storage: window.localStorage });
      ui.open();
    });
    const inst = document.getElementById("btn-install");
    if (inst) inst.addEventListener("click", async () => { if (!deferred) return; deferred.prompt(); try { await deferred.userChoice; } catch (e) { /* ignore */ } deferred = null; inst.hidden = true; });
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
      navigator.serviceWorker.register("sw.js").catch(() => { /* the app works without it */ });
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
