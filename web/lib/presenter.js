// Presenter: a face and a voice for the training screens that already exist. It does not write
// questions or mark answers; the existing interview, quiz, challenge, defence and lesson code does
// that. This file holds only the pure parts: who is on screen, which browser voice suits the face,
// how long a line takes to say, how to cut long text into speakable pieces, and the transcript.
// Nobody on screen has a personal name: each is a role, so it cannot clash with a real person.
(function (root) {
  "use strict";
  const clip = (s, n) => { s = String(s == null ? "" : s); return s.length > n ? s.slice(0, n) : s; };

  // One face only: a woman with glasses (the "brunette-t" sample model shipped with TalkingHead).
  // `gender` only steers the voice. The label is a role, so it cannot clash with a real person.
  const PERSONAS = [
    { id: "partner", label: "Practice partner", avatar: "brunette-t", gender: "f", pitch: 1 },
  ];
  const personaFor = () => PERSONAS[0];

  // ---- matching a voice to the face. Browsers expose voices by name and language, and not by
  // gender, so this goes by the names the common voices carry. A voice is only ever a
  // suggestion: the person can pick another, and a pitch nudge covers the case where none matches.
  const FEMALE = /\b(female|woman|sonia|libby|maisie|hazel|susan|zira|samantha|serena|kate|fiona|karen|moira|tessa|jenny|aria|emma|amy|joanna|olivia|natasha|clara|ava|anna|helena|katja|elena|svetlana|dariya|madina|amelie|marie|paulina|monica|paola|elsa|isabella|francesca|yuna|kyoko|nanami|xiaoxiao|huihui|hanhan|zosia|ioana|lekha|heera|laura|sara|lucia|ines|joana|vicki|petra)\b/i;
  const MALE = /\b(male|man|ryan|thomas|george|daniel|oliver|alex|david|mark|guy|james|fred|arthur|rishi|brian|liam|william|christopher|eric|roger|steffan|stefan|killian|jorge|pablo|diego|jean|henri|ichiro|keita|ravi|hemant|sultan)\b/i;
  // lang: a BCP-47 tag such as "de-DE". Empty means English.
  const prefix = (lang) => String(lang || "en").slice(0, 2).toLowerCase();
  function voiceScore(v, gender, lang) {
    const name = String(v && v.name || ""), vl = String(v && v.lang || "").replace("_", "-");
    const want = String(lang || "en-GB").replace("_", "-");
    let s = 0;
    if (vl.toLowerCase().slice(0, 2) !== prefix(lang)) return -100;
    if (vl.toLowerCase() === want.toLowerCase() || (!lang && (/^en-GB$/i.test(vl) || /UK|British/i.test(name)))) s += 6; else s += 2;
    if (/natural|neural|online|enhanced|premium/i.test(name)) s += 3;
    const f = FEMALE.test(name), m = MALE.test(name);
    // the word "male" is inside "female", so a name with both is the female one
    const isF = f, isM = m && !f;
    if (gender === "f") s += isF ? 8 : isM ? -8 : 0;
    else s += isM ? 8 : isF ? -8 : 0;
    return s;
  }
  // Returns { voice, pitch, matched }. With no voice for the language, voice is null.
  function pickVoice(voices, persona, lang) {
    const list = (voices || []).filter((v) => String(v.lang || "").replace("_", "-").toLowerCase().slice(0, 2) === prefix(lang));
    if (!list.length) return { voice: null, pitch: persona ? persona.pitch : 1, matched: false };
    const g = persona ? persona.gender : "f";
    let best = null, bs = -1e9;
    for (const v of list) { const s = voiceScore(v, g, lang); if (s > bs) { bs = s; best = v; } }
    const name = String(best.name || "");
    const matched = g === "f" ? FEMALE.test(name) : MALE.test(name) && !FEMALE.test(name);
    // when the name does not say who the voice is, lean the pitch toward the face instead
    return { voice: best, pitch: matched ? 1 : (persona ? persona.pitch : 1), matched };
  }

  // Short things a person says while they think, spoken the moment an answer is sent so the wait
  // is not silent. Plain words, no scripted praise, and nothing that judges the answer.
  const ACKS = ["Mm-hm.", "Okay.", "Right.", "I see.", "Okay, let me think about that.", "Hmm, okay.", "Alright."];
  function pickAck(last, rnd) {
    const pool = ACKS.filter((a) => a !== last);
    return pool[Math.floor((typeof rnd === "function" ? rnd() : Math.random()) * pool.length) % pool.length];
  }

  // Browsers cut off a long utterance after roughly fifteen seconds, so text is spoken in short pieces.
  function chunks(text, max) {
    max = max || 240;
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean) return [];
    const sentences = clean.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) || [clean];
    const out = []; let cur = "";
    for (let s of sentences) {
      s = s.trim(); if (!s) continue;
      while (s.length > max) { // a sentence with no stop in it: cut at a space
        let cut = s.lastIndexOf(" ", max); if (cut < max / 2) cut = max;
        if (cur) { out.push(cur); cur = ""; }
        out.push(s.slice(0, cut).trim()); s = s.slice(cut).trim();
      }
      if (!s) continue;
      if (cur && cur.length + 1 + s.length > max) { out.push(cur); cur = s; } else cur = cur ? cur + " " + s : s;
    }
    if (cur) out.push(cur);
    return out;
  }

  // What a teacher would say out loud from a written lesson. Code and worked-solution text are left on the page.
  function lessonSpeech(topic, b) {
    if (!b) return [];
    const out = [];
    if (topic) out.push(topic + ".");
    out.push(b.intro, ...(b.explanation || []));
    if (b.concepts && b.concepts.length) out.push("Key terms.", ...b.concepts.map((c) => c.term + ": " + c.meaning));
    if (b.example && b.example.walkthrough) out.push("Here is a worked example. " + b.example.walkthrough);
    if (b.mistakes && b.mistakes.length) out.push("Common mistakes.", ...b.mistakes);
    if (b.asked) out.push("How this gets tested. " + b.asked);
    if (b.selfCheck && b.selfCheck.length) out.push("Now check yourself. Answer these aloud before reading the answers on the page.", ...b.selfCheck.map((c, i) => "Question " + (i + 1) + ". " + c.q));
    return out.filter(Boolean);
  }

  // How long a line takes to say, so the lips move about as long. A browser voice reports no word timing, so this is an estimate.
  function speakMs(text, rate) { return Math.max(900, Math.round(String(text || "").length / (13 * (rate > 0 ? rate : 1)) * 1000)); }

  function fileStamp(d) {
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
  }
  // turns: [{who:"ai"|"you", text}]
  function transcriptText(meta, turns) {
    const lines = [clip(meta.label, 200), (meta.at || "") + (meta.persona ? " · " + meta.persona : ""), ""];
    for (const t of turns || []) lines.push((t.who === "you" ? "You" : meta.speaker || "Interviewer") + ": " + t.text, "");
    return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
  }

  // The first recording format this browser can make, or "" when it cannot record at all.
  function pickMime(isSupported, wantVideo) {
    const list = wantVideo
      ? ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"]
      : ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
    for (const m of list) { try { if (isSupported(m)) return m; } catch (e) { /* try the next */ } }
    return "";
  }
  const extFor = (mime) => (/mp4/.test(mime) ? "mp4" : /ogg/.test(mime) ? "ogg" : "webm");



  const api = { PERSONAS, personaFor, pickVoice, ACKS, pickAck, voiceScore, chunks, lessonSpeech, speakMs, fileStamp, transcriptText, pickMime, extFor };
  root.Presenter = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : this);
