/*
 * devicesyncui.js: the "move my data to another device" window.
 *
 * Two devices connect directly to each other (WebRTC). There is no server and nothing is stored anywhere in between.
 * To start the connection they swap two short codes, each shown as a QR code that the other device scans (or copies as text):
 *   sender shows an offer code  ->  receiver scans it and shows an answer code  ->  sender scans that  ->  the data flows.
 * The codes hold connection details only. Your data travels over the encrypted connection, never inside a QR code.
 *
 * Devicesyncui.mount({ win, el, storage, vendor }) returns { open, close }.
 *   vendor: folder of qrcode.js and jsQR.js, loaded only when needed (default "./lib/vendor/").
 */
(function (root) {
  "use strict";
  const DS = root.Devicesync || (typeof require === "function" ? require("./devicesync.js") : null);

  function mount(env) {
    const win = env.win || root, doc = win.document, el = env.el, storage = env.storage || win.localStorage;
    const vendor = env.vendor || "./lib/vendor/";
    const ICE = [{ urls: "stun:stun.l.google.com:19302" }];
    let S = null; // the current session: { pc, dc, scanner, timers }

    const q = (id) => doc.getElementById(id);
    const loaded = {};
    function loadScript(name) {
      if (loaded[name]) return loaded[name];
      return (loaded[name] = new Promise((res, rej) => { const s = doc.createElement("script"); s.src = vendor + name; s.onload = res; s.onerror = () => { loaded[name] = null; rej(new Error("Could not load " + name + ". Check your connection and try again.")); }; doc.head.appendChild(s); }));
    }

    // ---- QR drawing
    async function drawQr(host, text) {
      await loadScript("qrcode.js");
      const qr = win.qrcode(0, "L"); qr.addData(text, "Byte"); qr.make();
      const n = qr.getModuleCount(), cell = Math.max(3, Math.floor(300 / (n + 8))), size = (n + 8) * cell;
      const c = doc.createElement("canvas"); c.width = c.height = size; c.id = "ds-qr"; c.setAttribute("role", "img"); c.setAttribute("aria-label", "QR code to scan with the other device");
      c.style.cssText = "width:" + Math.min(size, 320) + "px;height:auto;image-rendering:pixelated;background:#fff";
      const g = c.getContext("2d"); if (g) { g.fillStyle = "#fff"; g.fillRect(0, 0, size, size); g.fillStyle = "#000"; for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (qr.isDark(r, k)) g.fillRect((k + 4) * cell, (r + 4) * cell, cell, cell); }
      host.textContent = ""; host.appendChild(c);
    }

    // ---- camera scanning
    async function startScan(host, onText, onError) {
      const nav = win.navigator;
      if (!nav.mediaDevices || !nav.mediaDevices.getUserMedia) { onError("This browser cannot use the camera here (it needs https). Paste the code instead."); return null; }
      let stream;
      try { stream = await nav.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false }); }
      catch (e) { onError("The camera could not be opened (" + (e && e.name || "blocked") + "). Allow camera access for this page, or paste the code instead."); return null; }
      const v = doc.createElement("video"); v.setAttribute("playsinline", ""); v.muted = true; v.srcObject = stream; v.style.cssText = "width:100%;max-width:320px;background:#000";
      host.textContent = ""; host.appendChild(v); try { await v.play(); } catch (e) { /* autoplay */ }
      let det = null;
      if (win.BarcodeDetector) { try { det = new win.BarcodeDetector({ formats: ["qr_code"] }); } catch (e) { det = null; } }
      if (!det) { try { await loadScript("jsQR.js"); } catch (e) { onError(e.message); } }
      const cv = doc.createElement("canvas"), cx = cv.getContext("2d", { willReadFrequently: true });
      let stopped = false;
      const stop = () => { stopped = true; try { stream.getTracks().forEach((t) => t.stop()); } catch (e) { /* ignore */ } if (v.parentNode) v.parentNode.removeChild(v); };
      (async function loop() {
        while (!stopped) {
          await new Promise((r) => win.setTimeout(r, 200));
          if (stopped || !v.videoWidth) continue;
          let text = "";
          try {
            if (det) { const f = await det.detect(v); if (f.length) text = f[0].rawValue; }
            else if (win.jsQR) { cv.width = v.videoWidth; cv.height = v.videoHeight; cx.drawImage(v, 0, 0); const im = cx.getImageData(0, 0, cv.width, cv.height); const r = win.jsQR(im.data, im.width, im.height); if (r) text = r.data; }
          } catch (e) { /* a frame that cannot be read is skipped */ }
          if (text && text.indexOf("JR1.") === 0) { stop(); onText(text); return; }
        }
      })();
      return { stop };
    }

    // ---- connection
    function waitIce(pc, ms) {
      return new Promise((res) => {
        if (pc.iceGatheringState === "complete") return res();
        const t = win.setTimeout(done, ms); function done() { win.clearTimeout(t); pc.removeEventListener("icegatheringstatechange", chk); res(); }
        function chk() { if (pc.iceGatheringState === "complete") done(); }
        pc.addEventListener("icegatheringstatechange", chk);
      });
    }
    function cleanup() {
      if (!S) return;
      if (S.scanner) S.scanner.stop();
      (S.timers || []).forEach((t) => win.clearTimeout(t));
      try { if (S.dc) S.dc.close(); } catch (e) { /* ignore */ }
      try { if (S.pc) S.pc.close(); } catch (e) { /* ignore */ }
      S = null;
    }
    const say = (t, bad) => { const n = q("ds-status"); if (n) { n.textContent = t; n.style.color = bad ? "#9a2a1a" : ""; } };
    const fail = (t) => { say(t, true); };

    function newPeer() {
      const RTC = win.RTCPeerConnection;
      if (!RTC) { fail("This browser cannot make a direct connection (no WebRTC)."); return null; }
      const pc = new RTC({ iceServers: ICE });
      pc.addEventListener("connectionstatechange", () => { if (pc.connectionState === "failed") fail("The two devices could not connect. They usually need to be on the same Wi-Fi, or on networks that allow direct connections. Try both on the same Wi-Fi."); });
      return pc;
    }

    // ---- screens
    const body = () => q("ds-body");
    function codeBlock(code, title) {
      const ta = el("textarea", { id: "ds-code", readonly: "", rows: "3", "aria-label": title, style: "width:100%;font-size:.75rem" }); ta.value = code;
      const qrHost = el("div", { id: "ds-qrhost", style: "margin:8px 0" });
      drawQr(qrHost, code).catch((e) => { qrHost.textContent = "The QR code could not be drawn (" + e.message + "). Copy the text code below instead."; });
      return [qrHost, el("p", { class: "small", text: "Or copy the code and paste it on the other device:" }), ta,
        el("div", { class: "row" }, [el("button", { class: "btn", id: "ds-copy", type: "button", text: "Copy code", onclick: async () => { try { await win.navigator.clipboard.writeText(code); say("Code copied."); } catch (e) { ta.select(); say("Select the code and copy it."); } } })])];
    }
    function inputBlock(prompt, onCode) {
      const host = el("div", { id: "ds-scanhost" });
      const paste = el("textarea", { id: "ds-paste", rows: "3", placeholder: "Paste the code here", "aria-label": "Paste the code from the other device", style: "width:100%;font-size:.75rem" });
      const go = async (text) => { try { say("Reading the code..."); await onCode(text); } catch (e) { fail(e.message || String(e)); } };
      return [el("p", { text: prompt }), host,
        el("div", { class: "row" }, [
          el("button", { class: "btn", id: "ds-scan", type: "button", text: "Scan with the camera", onclick: async () => { if (S && S.scanner) S.scanner.stop(); const sc = await startScan(host, go, fail); if (S) S.scanner = sc; } }),
        ]),
        el("p", { class: "small", text: "No camera? Paste the code instead:" }), paste,
        el("div", { class: "row" }, [el("button", { class: "btn", id: "ds-paste-go", type: "button", text: "Use this code", onclick: () => go(paste.value) })])];
    }
    function show(nodes) { const b = body(); b.textContent = ""; nodes.forEach((n) => b.appendChild(n)); }

    function home() {
      cleanup();
      const items = DS.summary(DS.collect(storage).items);
      show([
        el("p", { text: "Sync this device with another one: applications and their statuses, CV, training progress and settings, in both directions. Changes made on either device are kept, so you can update a status on your phone and bring it to the laptop at the next scan. The devices connect directly, usually over the same Wi-Fi, with nothing stored in between." }),
        el("p", { class: "small", text: "This browser holds " + items.length + " kinds of saved data" + (items.some((i) => i.secret) ? ", including your Gemini key" : "") + ". Both devices share their data with each other during a sync. Start on either one: choose Start on one device and Join on the other." }),
        el("div", { class: "row" }, [
          el("button", { class: "btn", id: "ds-send", type: "button", text: "Start (show the code)", onclick: sendFlow }),
          el("button", { class: "btn", id: "ds-receive", type: "button", text: "Join (scan the code)", onclick: receiveFlow }),
        ]),
        el("p", { class: "small", id: "ds-status", role: "status", "aria-live": "polite" }),
      ]);
    }

    async function sendFlow() {
      cleanup(); S = { timers: [] };
      show([el("p", { id: "ds-step", text: "Step 1 of 2. On the other device, open this app, choose Join, then scan this code." }), el("div", { id: "ds-main" }), el("p", { class: "small", id: "ds-status", role: "status", "aria-live": "polite", text: "Preparing the connection..." })]);
      const pc = newPeer(); if (!pc) return; S.pc = pc;
      const dc = pc.createDataChannel("sync"); S.dc = dc;
      wire(dc, "send");
      const offer = await pc.createOffer(); await pc.setLocalDescription(offer); await waitIce(pc, 4000);
      const code = await DS.encodeSignal(pc.localDescription);
      const main = q("ds-main"); main.textContent = "";
      codeBlock(code, "Code to show the other device").forEach((n) => main.appendChild(n));
      inputBlock("Step 2 of 2. The other device now shows a reply code. Scan it here:", async (text) => {
        const d = await DS.decodeSignal(text); if (d.type !== "answer") throw new Error("That is the first code. Scan the reply code the other device shows.");
        await pc.setRemoteDescription(d); say("Connecting to the other device...");
        S.timers.push(win.setTimeout(() => { if (dc.readyState !== "open") fail("Still not connected after 45 seconds. Both devices should be on the same Wi-Fi. Close this window and start again."); }, 45000));
      }).forEach((n) => main.appendChild(n));
      say("Waiting for the other device.");
    }

    async function receiveFlow() {
      cleanup(); S = { timers: [] };
      show([el("div", { id: "ds-main" }), el("p", { class: "small", id: "ds-status", role: "status", "aria-live": "polite" })]);
      const pc = newPeer(); if (!pc) return; S.pc = pc;
      pc.addEventListener("datachannel", (ev) => { S.dc = ev.channel; wire(ev.channel, "receive"); });
      const main = q("ds-main");
      inputBlock("Step 1 of 2. On the other device, open this app and choose Start. Scan the code it shows:", async (text) => {
        const d = await DS.decodeSignal(text); if (d.type !== "offer") throw new Error("That is the reply code. Scan the first code, from the device that chose Start.");
        await pc.setRemoteDescription(d); const ans = await pc.createAnswer(); await pc.setLocalDescription(ans); await waitIce(pc, 4000);
        const code = await DS.encodeSignal(pc.localDescription);
        if (S && S.scanner) S.scanner.stop();
        const m = q("ds-main"); m.textContent = "";
        m.appendChild(el("p", { id: "ds-step", text: "Step 2 of 2. Now scan this reply code with the device that chose Start." }));
        codeBlock(code, "Reply code to show the sending device").forEach((n) => m.appendChild(n));
        say("Waiting for the sending device to scan it...");
        S.timers.push(win.setTimeout(() => { if (S && S.dc == null) fail("Nothing arrived after 90 seconds. Close this window and start again."); }, 90000));
      }).forEach((n) => main.appendChild(n));
      say("Ready to scan.");
    }

    // Both devices send their copy, then both merge the two copies the same way. The receiving device shows
    // the result and asks; the sending device writes its half only after that device has saved.
    function wire(dc, role) {
      const rx = new DS.Receiver(); let pendingOk = false;
      const commitHere = () => { const r = DS.commit(storage, S.plan); say("Synced. " + r.written + " kinds of data updated on this device. Reloading..."); const st = q("ds-step"); if (st) st.textContent = "Finished."; win.setTimeout(() => (env.reload ? env.reload() : win.location.reload()), 1500); };
      const sendMine = async () => {
        if (S && S.scanner) S.scanner.stop();
        const st = q("ds-step"); if (st) st.textContent = "Connected. Comparing both devices..."; const mn = q("ds-main"); if (mn) mn.textContent = "";
        const msgs = DS.messages(DS.collect(storage));
        for (let i = 0; i < msgs.length; i++) {
          while (dc.bufferedAmount > 1000000) await new Promise((r) => win.setTimeout(r, 30));
          dc.send(msgs[i]);
        }
      };
      dc.addEventListener("open", sendMine); if (dc.readyState === "open") sendMine();
      dc.addEventListener("message", (m) => {
        if (m.data === "ok") { if (S && S.plan) commitHere(); else pendingOk = true; return; }
        const r = rx.feed(m.data);
        if (r.state === "progress") return say("Receiving " + r.got + " of " + r.count + "...");
        if (r.state === "error") return fail(r.error);
        const theirs = r.payload;
        S.plan = DS.plan(DS.collect(storage).items, theirs.items, DS.baseOf(storage), theirs.base || {}, role === "send");
        if (role === "send") { if (pendingOk) commitHere(); else say("Waiting for the other device to confirm the merge..."); return; }
        review(S.plan, theirs, dc);
      });
    }
    function review(p, theirs, dc) {
      const rows = p.rows.filter((r) => r.note).map((r) => el("li", { text: r.label + ": " + r.note }));
      const same = p.changes === 0;
      show([
        el("p", { id: "ds-step", text: same ? "Both devices already have the same data." : "Compared with the other device (its data was saved " + String(theirs.at || "").slice(0, 16).replace("T", " ") + "). Changes for this device:" }),
        same ? el("p", { class: "small", text: "Nothing to change." }) : el("ul", { id: "ds-summary" }, rows),
        p.conflicts ? el("p", { class: "small", id: "ds-conflicts", text: p.conflicts + " thing" + (p.conflicts === 1 ? " was" : "s were") + " changed on both devices. The newer change was kept, or the sending device's if there was no date. The older version is in the backup." }) : el("span", {}),
        el("p", { class: "small", text: "The other device gets the same result. Whatever is replaced here is backed up first." }),
        el("div", { class: "row" }, [el("button", { class: "btn", id: "ds-apply", type: "button", text: same ? "Done" : "Save and sync both devices", onclick: () => {
          q("ds-apply").disabled = true;
          try { dc.send("ok"); } catch (e) { /* sender closed */ }
          const r = DS.commit(storage, p); say("Synced. " + r.written + " kinds of data updated. Reloading..."); win.setTimeout(() => (env.reload ? env.reload() : win.location.reload()), 1500);
        } })]),
        el("p", { class: "small", id: "ds-status", role: "status", "aria-live": "polite" }),
      ]);
    }

    // ---- the window
    function close() { cleanup(); const m = q("ds-modal"); if (m) m.remove(); if (env.onClose) env.onClose(); }
    function open() {
      if (q("ds-modal")) return;
      const m = el("div", { id: "ds-modal", role: "dialog", "aria-modal": "true", "aria-label": "Move data to another device", style: "position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:50;display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:24px 12px" }, [
        el("div", { class: "tr-card", style: "background:var(--bg,#fff);max-width:520px;width:100%;padding:16px" }, [
          el("h3", { text: "Move data to another device" }),
          el("div", { id: "ds-body" }),
          el("div", { class: "row" }, [el("button", { class: "btn", id: "ds-close", type: "button", text: "Close", onclick: close })]),
        ]),
      ]);
      doc.body.appendChild(m); home();
      m.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
    }
    return { open, close, home };
  }

  const api = { mount };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Devicesyncui = api;
})(typeof window !== "undefined" ? window : globalThis);
