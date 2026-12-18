/* Presenterui: a face and a voice for the training screens that already exist. It speaks whatever
   those screens show (interview questions and follow-ups, quiz questions, a written lesson) and can
   record the session. It never writes questions or marks answers. The face, the speech engine and
   the recorder are passed in, so each can be replaced in a test. Recordings stay in the browser. */
(function (root) {
  "use strict";
  const P = root.Presenter || (typeof require !== "undefined" ? require("./presenter.js") : null);
  const CDN = "https://cdn.jsdelivr.net/gh/met4citizen/TalkingHead@1.8/";
  const AVATARS = {
    brunette: { url: CDN + "avatars/brunette.glb", body: "F" },
    "brunette-t": { url: CDN + "avatars/brunette-t.glb", body: "F" },
    avaturn: { url: CDN + "avatars/avaturn.glb", body: "F", baseline: { headRotateX: -0.05, eyeBlinkLeft: 0.15, eyeBlinkRight: 0.15 } },
    avatarsdk: { url: CDN + "avatars/avatarsdk.glb", body: "M" },
  };

  // The real face. It needs the import map in dashboard.html (three, three/addons/, talkinghead).
  async function realFace(node, persona, onProgress) {
    const mod = await import("talkinghead");
    const head = new mod.TalkingHead(node, { lipsyncModules: ["en"], cameraView: "head", cameraRotateEnable: false, cameraPanEnable: false, cameraZoomEnable: false, avatarMood: "neutral" });
    const a = AVATARS[persona.avatar] || AVATARS.brunette;
    await head.showAvatar(Object.assign({ avatarMood: "neutral", lipsyncLang: "en", avatarSpeakingEyeContact: 0.8, avatarIdleEyeContact: 0.5, avatarListeningEyeContact: 0.8 }, a), (e) => { if (e && e.lengthComputable && onProgress) onProgress(Math.min(100, Math.round(e.loaded / e.total * 100))); });
    return {
      // The voice is the browser's own. The library moves the lips to the words over a silent track of the same length.
      say(text, ms) {
        try {
          const ctx = head.audioCtx, sr = ctx.sampleRate;
          const words = text.replace(/[^\w'\s-]/g, " ").split(/\s+/).filter(Boolean);
          if (!words.length) return;
          const total = words.reduce((n, w) => n + w.length + 1, 0);
          let t = 0; const wtimes = [], wdurations = [];
          for (const w of words) { const d = (w.length + 1) / total * ms; wtimes.push(t); wdurations.push(d * 0.9); t += d; }
          head.stopSpeaking();
          head.speakAudio({ audio: ctx.createBuffer(1, Math.ceil(sr * ms / 1000), sr), words, wtimes, wdurations });
        } catch (e) { /* a face that cannot move must not stop the interview */ }
      },
      stop() { try { head.stopSpeaking(); } catch (e) { /* already still */ } },
      mood(c) { try { if (c === "listening") head.makeEyeContact(4000); else if (c === "thinking") head.lookAhead(900); } catch (e) { /* ignore */ } },
      destroy() { try { head.stopSpeaking(); head.stop(); } catch (e) { /* ignore */ } },
    };
  }

  function mount(host, env) {
    const el = env.el, win = env.win || root, doc = host.ownerDocument;
    const synth = env.synth !== undefined ? env.synth : win.speechSynthesis;
    const Utter = env.Utterance || win.SpeechSynthesisUtterance;
    const SR = env.SR !== undefined ? env.SR : (win.SpeechRecognition || win.webkitSpeechRecognition);
    const nav = win.navigator || {};
    const MR = env.MediaRecorder !== undefined ? env.MediaRecorder : win.MediaRecorder;
    const makeFace = env.face || realFace;
    const S = { personaId: "recruiter", voiceName: "auto", rate: 1, hands: false, recMic: false, recTab: false, on: false, face: null, gen: 0, recorder: null, chunks: [], recUrl: "", recMime: "", recBytes: 0, recNote: "", said: [] };
    let voices = [];
    const loadVoices = () => { try { voices = synth && synth.getVoices ? synth.getVoices() : []; } catch (e) { voices = []; } };
    loadVoices();
    if (synth && synth.addEventListener) synth.addEventListener("voiceschanged", () => { loadVoices(); const s = host.querySelector("#pv-voice"); if (s) fillVoices(s); });
    const q = (id) => host.querySelector("#" + id);
    const status = (t) => { const n = q("pv-status"); if (n) n.textContent = t; };
    const persona = () => P.personaFor(S.personaId);
    const chosen = () => {
      if (S.voiceName !== "auto") { const v = voices.find((x) => x.name === S.voiceName); if (v) return { voice: v, pitch: 1 }; }
      const p = P.pickVoice(voices, persona()); return { voice: p.voice, pitch: p.pitch };
    };
    function fillVoices(sel) {
      const keep = sel.value || S.voiceName; sel.textContent = "";
      const auto = P.pickVoice(voices, persona());
      sel.appendChild(el("option", { value: "auto", text: auto.voice ? "Matched to the face: " + auto.voice.name : "Matched to the face (no English voice found, so the default is used)" }));
      for (const v of voices.filter((x) => /^en/i.test(x.lang))) sel.appendChild(el("option", { value: v.name, text: v.name + " (" + v.lang + ")" }));
      sel.value = [...sel.options].some((o) => o.value === keep) ? keep : "auto";
    }

    // One short piece of speech. Resolves when the voice ends, or after a safety delay if it never reports an end.
    function speakPiece(text) {
      const ms = P.speakMs(text, S.rate);
      if (S.face) S.face.say(text, ms);
      return new Promise((resolve) => {
        let done = false; const fin = () => { if (!done) { done = true; clearTimeout(t); resolve(); } };
        const t = setTimeout(fin, ms * 2 + 4000);
        if (!synth || !Utter) { setTimeout(fin, Math.min(ms, 800)); return; }
        try {
          const u = new Utter(text), c = chosen();
          u.lang = "en-GB"; if (c.voice) { u.voice = c.voice; u.lang = c.voice.lang || "en-GB"; } u.rate = S.rate; u.pitch = c.pitch;
          u.onend = fin; u.onerror = fin; synth.speak(u);
        } catch (e) { fin(); }
      });
    }
    function stop() { S.gen++; if (S.face) S.face.stop(); try { if (synth) synth.cancel(); } catch (e) { /* ignore */ } const b = q("pv-stop"); if (b) b.disabled = true; }
    // Speak a line or a list of lines. A newer call replaces an older one. Resolves true if it was spoken to the end.
    async function speak(input) {
      if (!S.on) return false;
      const lines = Array.isArray(input) ? input : [input];
      const pieces = lines.flatMap((l) => P.chunks(l));
      if (!pieces.length) return false;
      stop(); const my = S.gen; try { if (synth) synth.cancel(); } catch (e) { /* ignore */ }
      const b = q("pv-stop"); if (b) b.disabled = false;
      for (let i = 0; i < pieces.length; i++) {
        if (my !== S.gen) return false;
        S.said.push(pieces[i]); status(persona().label + " is speaking" + (pieces.length > 1 ? " (" + (i + 1) + " of " + pieces.length + ")" : "") + ".");
        await speakPiece(pieces[i]);
      }
      if (my !== S.gen) return false;
      status("Your turn."); if (b) b.disabled = true; if (S.face) S.face.mood("listening");
      return true;
    }

    // ---- recording. Everything stays in this browser tab until the person saves the file.
    async function startRecording() {
      S.recNote = "";
      if (!S.recMic && !S.recTab) return;
      if (!MR || !nav.mediaDevices) { S.recNote = "This browser cannot record, so only the transcript is kept."; return; }
      const parts = []; let ctxA = null;
      try {
        let mic = null, tab = null;
        if (S.recMic) { try { mic = await nav.mediaDevices.getUserMedia({ audio: true }); } catch (e) { S.recNote = "The microphone was blocked, so your voice is not being recorded. "; } }
        if (S.recTab) { try { tab = await nav.mediaDevices.getDisplayMedia({ video: true, audio: true, preferCurrentTab: true }); } catch (e) { S.recNote += "Screen recording was not allowed. "; } }
        if (!mic && !tab) { S.recNote = (S.recNote || "") + "Nothing is being recorded; the transcript is still kept."; return; }
        const tracks = [];
        const hasVideo = !!(tab && tab.getVideoTracks().length);
        if (tab) tab.getVideoTracks().forEach((t) => tracks.push(t));
        const audioIn = [mic, tab].filter((s) => s && s.getAudioTracks().length);
        if (audioIn.length > 1 && win.AudioContext) {
          ctxA = new win.AudioContext(); const dest = ctxA.createMediaStreamDestination();
          audioIn.forEach((s) => ctxA.createMediaStreamSource(s).connect(dest));
          dest.stream.getAudioTracks().forEach((t) => tracks.push(t));
        } else audioIn.forEach((s) => s.getAudioTracks().forEach((t) => tracks.push(t)));
        parts.push(mic, tab);
        const mime = P.pickMime((m) => MR.isTypeSupported(m), hasVideo);
        const stream = new win.MediaStream(tracks);
        const rec = mime ? new MR(stream, { mimeType: mime }) : new MR(stream);
        S.chunks = []; S.recMime = rec.mimeType || mime || (hasVideo ? "video/webm" : "audio/webm");
        rec.ondataavailable = (e) => { if (e.data && e.data.size) S.chunks.push(e.data); };
        S.recorder = { rec, parts, ctxA, hasVideo }; rec.start(1000);
        if (S.recTab && !tab) S.recNote += "";
        else if (tab && !audioIn.some((s) => s === tab)) S.recNote += "The tab was shared without sound, so the interviewer's voice is not in the file. ";
      } catch (e) { S.recNote = "Recording could not start (" + (e && e.message ? e.message : e) + "). The transcript is still kept."; S.recorder = null; parts.forEach((s) => s && s.getTracks().forEach((t) => t.stop())); }
    }
    function stopRecording() {
      return new Promise((resolve) => {
        const r = S.recorder; S.recorder = null;
        if (!r) return resolve();
        const wrap = () => {
          r.parts.forEach((s) => s && s.getTracks().forEach((t) => { try { t.stop(); } catch (e) { /* ignore */ } }));
          if (r.ctxA) try { r.ctxA.close(); } catch (e) { /* ignore */ }
          if (S.chunks.length) { const blob = new win.Blob(S.chunks, { type: S.recMime }); if (S.recUrl) win.URL.revokeObjectURL(S.recUrl); S.recUrl = win.URL.createObjectURL(blob); S.recBytes = blob.size; }
          resolve();
        };
        r.rec.onstop = wrap;
        try { if (r.rec.state !== "inactive") r.rec.stop(); else wrap(); } catch (e) { wrap(); }
      });
    }
    function download(href, name) { const a = doc.createElement("a"); a.href = href; a.download = name; doc.body.appendChild(a); a.click(); a.remove(); }
    const stamp = () => P.fileStamp(new Date());
    function paintEnd() {
      const box = q("pv-files"); if (!box) return; box.textContent = "";
      if (S.recUrl) box.appendChild(el("button", { class: "btn", id: "pv-dl-rec", type: "button", text: "Download recording (" + Math.max(1, Math.round(S.recBytes / 1024)) + " KB)", onclick: () => download(S.recUrl, "practice-" + stamp() + "." + P.extFor(S.recMime)) }));
      if (S.recUrl) box.appendChild(el("span", { class: "small", text: " The recording lives only in this tab. Download it before you close or refresh the page." }));
    }

    function renderSetup() {
      host.textContent = "";
      const ps = el("select", { id: "pv-persona", "aria-label": "Who is on screen" }); for (const p of P.PERSONAS) ps.appendChild(el("option", { value: p.id, text: p.label })); ps.value = S.personaId;
      const vs = el("select", { id: "pv-voice", "aria-label": "Voice" });
      const rate = el("select", { id: "pv-rate", "aria-label": "Speaking speed" }, [["0.85", "Slower"], ["1", "Normal speed"], ["1.15", "Faster"]].map(([v, t]) => el("option", { value: v, text: t }))); rate.value = String(S.rate);
      const chk = (id, label, on) => { const c = el("input", { type: "checkbox", id }); c.checked = !!on; return el("label", { style: "display:flex;align-items:center;gap:6px;margin:0" }, [c, doc.createTextNode(label)]); };
      const notes = [];
      if (!SR) notes.push("This browser has no speech recognition, so you will type your answers. Chrome and Edge have it.");
      if (!synth) notes.push("This browser has no speech voice, so the face will move without a voice.");
      host.appendChild(el("div", { class: "tr-card", id: "pv-setup" }, [
        el("h4", { text: "Face and voice" }),
        el("p", { class: "small", style: "max-width:70ch", text: "A 3D face asks the questions of the round you start below, and a teacher can read a lesson to you. The questions, follow-ups and marking are the same as in the text version. The people on screen are roles, not real people." }),
        el("label", { for: "pv-persona", text: "Who is on screen" }), ps, el("label", { for: "pv-voice", text: "Voice" }), vs, el("label", { for: "pv-rate", text: "Speed" }), rate,
        el("div", { class: "row" }, [chk("pv-hands", "Hands-free: listen for my answer after each question and send it when I stop", S.hands && !!SR), chk("pv-rec-mic", "Record my voice", S.recMic), chk("pv-rec-tab", "Record this tab as video, with the voice (the browser asks you to pick the tab)", S.recTab)]),
        el("p", { class: "small", style: "max-width:70ch", text: "Recordings stay in this browser until you download them. Chrome's speech recognition sends your voice to Google to turn it into text; typing your answers avoids that." }),
        ...notes.map((t) => el("p", { class: "small", text: t })),
        el("div", { class: "row" }, [el("button", { class: "btn", id: "pv-start", type: "button", text: "Show the face" }), el("button", { class: "btn", id: "pv-cancel", type: "button", text: "Cancel", onclick: close })]),
      ]));
      fillVoices(vs);
      ps.addEventListener("change", () => { S.personaId = ps.value; fillVoices(vs); });
      vs.addEventListener("change", () => { S.voiceName = vs.value; });
      q("pv-start").addEventListener("click", () => { S.voiceName = vs.value; S.rate = Number(rate.value) || 1; S.hands = q("pv-hands").checked && !!SR; S.recMic = q("pv-rec-mic").checked; S.recTab = q("pv-rec-tab").checked; begin(); });
    }

    async function begin() {
      S.on = true; S.said = []; if (S.recUrl) { win.URL.revokeObjectURL(S.recUrl); S.recUrl = ""; }
      host.textContent = "";
      host.appendChild(el("div", { class: "tr-card", id: "pv-live" }, [
        el("h4", { id: "pv-title", text: persona().label }),
        el("div", { id: "pv-face", style: "width:100%;max-width:420px;height:320px;background:#1d1d1d;position:relative", "aria-hidden": "true" }),
        el("p", { class: "small", id: "pv-facemsg", role: "status" }),
        el("p", { class: "small", id: "pv-status", role: "status", "aria-live": "polite", text: "Loading the face..." }),
        el("div", { class: "row" }, [
          el("button", { class: "btn", id: "pv-stop", type: "button", text: "Stop talking", disabled: "", onclick: () => { stop(); status("Stopped."); } }),
          el("button", { class: "btn", id: "pv-replay", type: "button", text: "Say that again", onclick: () => { const l = S.said[S.said.length - 1]; if (l) speak(l); } }),
          el("button", { class: "btn", id: "pv-dl-text", type: "button", text: "Download transcript", onclick: () => { const turns = env.transcript ? env.transcript() : []; const url = win.URL.createObjectURL(new win.Blob([P.transcriptText({ label: env.label ? env.label() : "Practice", at: new Date().toISOString().slice(0, 16).replace("T", " "), persona: persona().label }, turns)], { type: "text/plain" })); download(url, "practice-" + stamp() + ".txt"); win.URL.revokeObjectURL(url); } }),
          el("button", { class: "btn", id: "pv-hide", type: "button", text: "Hide the face", onclick: close }),
        ]),
        el("div", { id: "pv-files" }),
      ]));
      await startRecording(); const m = q("pv-facemsg"); if (m && S.recNote) m.textContent = S.recNote;
      try { S.face = await makeFace(q("pv-face"), persona(), (p) => { if (m && !S.recNote) m.textContent = "Loading the face " + p + "%"; }); if (m && !S.recNote) m.textContent = ""; }
      catch (e) { S.face = null; q("pv-face").style.display = "none"; if (m) m.textContent = "The 3D face could not load (" + (e && e.message ? e.message : e) + "). The voice still works." + (S.recNote ? " " + S.recNote : ""); }
      if (!S.on) return;
      status("Ready. Start a round or open a lesson below; I will speak it.");
      if (env.onReady) env.onReady();
    }
    async function close() {
      const was = S.on; S.on = false; stop(); await stopRecording();
      if (S.face && S.face.destroy) { try { S.face.destroy(); } catch (e) { /* ignore */ } } S.face = null;
      if (S.recUrl && was) { host.textContent = ""; host.appendChild(el("div", { class: "tr-card", id: "pv-done" }, [el("p", { text: "The face is hidden. Your recording is ready." }), el("div", { id: "pv-files" }), el("div", { class: "row" }, [el("button", { class: "btn", id: "pv-dismiss", type: "button", text: "Done", onclick: () => { host.textContent = ""; host.hidden = true; } })])])); paintEnd(); return; }
      host.textContent = ""; host.hidden = true;
    }
    function open() { host.hidden = false; if (S.on) return; renderSetup(); }
    host.hidden = true;
    return { open, close, speak, stop, running: () => S.on, hands: () => S.on && S.hands, state: () => S };
  }

  root.Presenterui = { mount, AVATARS };
  if (typeof module !== "undefined" && module.exports) module.exports = root.Presenterui;
})(typeof self !== "undefined" ? self : this);
