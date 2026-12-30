/*
 * devicesync.js: move this browser's saved data (every "jr_" key in localStorage) to another device.
 *
 * Pure logic, no DOM and no network, so it can be tested on its own. devicesyncui.js does the camera, the
 * QR codes and the WebRTC connection; this file does the rest:
 *   collect / summary / plan / commit   read the saved data, merge two copies item by item, and write the result (with a backup)
 *   encodeSignal / decodeSignal  turn a WebRTC offer or answer into a short text code that fits in a QR code
 *   messages / Receiver          cut the data into chunks, check every chunk and the whole thing on arrival
 */
(function (root) {
  "use strict";

  const PREFIX = "jr_";
  const BACKUP = "jr_sync_backup";
  const SKIP = (k) => k.indexOf("jr_sync_") === 0;
  const CHUNK = 16000;

  const LABELS = {
    jr_applications: "Applications", jr_cv_text: "CV text", jr_cv_meta: "CV details", jr_gemini_key: "Gemini key",
    jr_training: "Training progress", jr_lang: "Languages", jr_phd: "PhD tab", jr_profile: "Profile", jr_role_status: "Role statuses",
    jr_letter_style: "Letter style", jr_style_samples: "Writing samples", jr_my_name: "Your name", jr_code: "Code labs",
    jr_netlabs: "Network labs", jr_netlabs_stats: "Network lab stats", jr_linuxlabs: "Linux labs", jr_design: "Design cases",
    jr_path: "Learning path", jr_research: "Research", jr_openalex_key: "OpenAlex key", jr_pagesize: "Page size",
  };
  const label = (k) => LABELS[k] || k.replace(/^jr_/, "").replace(/_/g, " ");

  // ---- the data
  function keysOf(storage) {
    const out = [];
    for (let i = 0; i < storage.length; i++) { const k = storage.key(i); if (k && k.indexOf(PREFIX) === 0 && !SKIP(k)) out.push(k); }
    return out.sort();
  }
  // Every value is carried exactly as it is stored (a string), so nothing is re-encoded on the way.
  function collect(storage) {
    const items = {};
    for (const k of keysOf(storage)) { const v = storage.getItem(k); if (v !== null) items[k] = v; }
    return { v: 2, at: new Date().toISOString(), items, base: baseOf(storage) };
  }
  function summary(items) {
    return Object.keys(items).filter((k) => k.indexOf(PREFIX) === 0 && !SKIP(k)).sort()
      .map((k) => ({ key: k, label: label(k), bytes: String(items[k]).length, secret: /key$/.test(k) }));
  }
  // ---- two-way merge
  // Both devices run the same merge on the same two copies, so both end with the same result. What each side
  // changed since the last sync is found by comparing with "base", the copy saved at the end of the last sync.
  // A real conflict (the same thing changed differently on both) goes to the newer updatedAt when there is one,
  // and otherwise to the device that pressed Send. Whatever loses is still in the backup.
  const BASE = "jr_sync_base";
  const parse = (raw) => { if (raw === undefined) return undefined; try { return JSON.parse(raw); } catch (e) { return undefined; } };
  const ser = JSON.stringify;
  const idOf = (x) => (x && typeof x === "object" ? (x.id !== undefined && x.id !== null ? "id:" + x.id : x.uid !== undefined && x.uid !== null ? "uid:" + x.uid : null) : null);
  const isMap = (v) => v && typeof v === "object" && !Array.isArray(v);
  const stamp = (v) => (v && typeof v === "object" && typeof v.updatedAt === "string" ? v.updatedAt : "");

  // One value (a whole key, one list item, or one map entry). Values are compared as text. undefined means absent.
  // Returns { v, conflict } where v is the winning text.
  function pick(m, t, bm, bt, mineWins) {
    if (m === t) return { v: m };
    if (m === undefined) return t !== bt || bm === undefined ? { v: t } : { v: undefined };
    if (t === undefined) return m !== bm || bt === undefined ? { v: m } : { v: undefined };
    const mc = m !== bm, tc = t !== bt;
    if (mc && !tc) return { v: m };
    if (tc && !mc) return { v: t };
    const sm = stamp(parse(m)), st = stamp(parse(t));
    if (sm && st && sm !== st) return { v: sm > st ? m : t, conflict: true };
    return { v: mineWins ? m : t, conflict: true };
  }
  // Lists of things with ids, and maps, are merged item by item. Anything else is merged as one value.
  function mergeRaw(m, t, bm, bt, mineWins) {
    const pm = parse(m), pt = parse(t);
    const arrs = Array.isArray(pm) && Array.isArray(pt) && pm.every((x) => idOf(x)) && pt.every((x) => idOf(x)) && new Set(pm.map(idOf)).size === pm.length && new Set(pt.map(idOf)).size === pt.length;
    if (arrs) {
      const pbm = parse(bm), pbt = parse(bt);
      const index = (a) => { const o = new Map(); if (Array.isArray(a)) for (const x of a) { const i = idOf(x); if (i) o.set(i, ser(x)); } return o; };
      const im = index(pm), it = index(pt), ibm = index(pbm), ibt = index(pbt);
      // the order follows the device that pressed Send, then what only the other device has
      const first = mineWins ? pm : pt, second = mineWins ? pt : pm, order = [], seen = new Set();
      for (const x of first.concat(second)) { const i = idOf(x); if (!seen.has(i)) { seen.add(i); order.push(i); } }
      const out = []; let conflicts = 0;
      for (const i of order) { const r = pick(im.get(i), it.get(i), ibm.get(i), ibt.get(i), mineWins); if (r.conflict) conflicts++; if (r.v !== undefined) out.push(JSON.parse(r.v)); }
      return { v: ser(out), conflicts };
    }
    if (isMap(pm) && isMap(pt)) {
      const pbm = isMap(parse(bm)) ? parse(bm) : {}, pbt = isMap(parse(bt)) ? parse(bt) : {};
      const first = mineWins ? pm : pt, second = mineWins ? pt : pm, keys = [];
      for (const k of Object.keys(first).concat(Object.keys(second))) if (keys.indexOf(k) < 0) keys.push(k);
      const get = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? ser(o[k]) : undefined);
      const out = {}; let conflicts = 0;
      for (const k of keys) { const r = pick(get(pm, k), get(pt, k), get(pbm, k), get(pbt, k), mineWins); if (r.conflict) conflicts++; if (r.v !== undefined) out[k] = JSON.parse(r.v); }
      return { v: ser(out), conflicts };
    }
    const r = pick(m, t, bm, bt, mineWins);
    return { v: r.v, conflicts: r.conflict ? 1 : 0 };
  }
  const count = (raw) => { const p = parse(raw); return Array.isArray(p) ? p.length : isMap(p) ? Object.keys(p).length : null; };
  function changeNote(before, after) {
    if (before === undefined) return "new here";
    if (before === after) return "";
    const pb = parse(before), pa = parse(after);
    if (Array.isArray(pb) && Array.isArray(pa)) {
      const ib = new Map(pb.map((x) => [idOf(x), ser(x)])), ia = new Map(pa.map((x) => [idOf(x), ser(x)]));
      let add = 0, upd = 0, del = 0;
      for (const [i, v] of ia) { if (!ib.has(i)) add++; else if (ib.get(i) !== v) upd++; }
      for (const i of ib.keys()) if (!ia.has(i)) del++;
      return [add && add + " added", upd && upd + " updated", del && del + " removed"].filter(Boolean).join(", ");
    }
    if (isMap(pb) && isMap(pa)) {
      let add = 0, upd = 0, del = 0;
      for (const k of Object.keys(pa)) { if (!(k in pb)) add++; else if (ser(pb[k]) !== ser(pa[k])) upd++; }
      for (const k of Object.keys(pb)) if (!(k in pa)) del++;
      return [add && add + " added", upd && upd + " updated", del && del + " removed"].filter(Boolean).join(", ");
    }
    return "updated";
  }
  // mine / theirs / baseMine / baseTheirs: { key: text } maps. senderIsMine: this device pressed Send.
  function plan(mine, theirs, baseMine, baseTheirs, senderIsMine) {
    const keys = [...new Set(summary(mine).map((s) => s.key).concat(summary(theirs).map((s) => s.key)))].sort();
    const final = {}, rows = []; let conflicts = 0;
    for (const k of keys) {
      const r = mergeRaw(mine[k], theirs[k], (baseMine || {})[k], (baseTheirs || {})[k], !!senderIsMine);
      if (r.v !== undefined) final[k] = r.v;
      conflicts += r.conflicts || 0;
      const note = r.v === undefined ? (mine[k] !== undefined ? "removed" : "") : changeNote(mine[k], r.v);
      rows.push({ key: k, label: label(k), secret: /key$/.test(k), note, conflicts: r.conflicts || 0 });
    }
    return { final, rows, conflicts, changes: rows.filter((r) => r.note).length };
  }
  // Writes the merged result. What it replaces is backed up first; the result also becomes the new base.
  function commit(storage, p) {
    const before = {};
    for (const r of p.rows) { if (!r.note) continue; const v = storage.getItem(r.key); if (v !== null) before[r.key] = v; }
    let backedUp = false;
    if (Object.keys(before).length) { try { storage.setItem(BACKUP, JSON.stringify({ at: new Date().toISOString(), items: before })); backedUp = true; } catch (e) { /* storage full */ } }
    let written = 0;
    for (const r of p.rows) {
      if (!r.note) continue;
      if (Object.prototype.hasOwnProperty.call(p.final, r.key)) { storage.setItem(r.key, p.final[r.key]); written++; } else { storage.removeItem(r.key); written++; }
    }
    try { storage.setItem(BASE, JSON.stringify(p.final)); } catch (e) { /* without a base the next sync treats everything as changed on both sides */ }
    return { written, backedUp };
  }
  const baseOf = (storage) => { try { return JSON.parse(storage.getItem(BASE) || "{}") || {}; } catch (e) { return {}; } };
  function restoreBackup(storage) {
    const raw = storage.getItem(BACKUP); if (!raw) return 0;
    let b; try { b = JSON.parse(raw); } catch (e) { return 0; }
    let n = 0; for (const k of Object.keys(b.items || {})) { storage.setItem(k, b.items[k]); n++; }
    return n;
  }

  // ---- text codes for the QR codes
  const toB64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
  const fromB64 = (t) => { const s = atob(t.replace(/-/g, "+").replace(/_/g, "/")); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
  async function pipe(bytes, stream) {
    const w = stream.writable.getWriter(); w.write(bytes); w.close();
    const r = stream.readable.getReader(), parts = []; let n = 0;
    for (;;) { const { done, value } = await r.read(); if (done) break; parts.push(value); n += value.length; }
    const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
  }
  // Only what the other side needs from a session description: its type and the SDP text.
  async function encodeSignal(desc) {
    const raw = new TextEncoder().encode(JSON.stringify({ t: desc.type === "offer" ? "o" : "a", s: desc.sdp }));
    return "JR1." + toB64(await pipe(raw, new CompressionStream("deflate-raw")));
  }
  async function decodeSignal(text) {
    const t = String(text || "").trim().replace(/\s+/g, "");
    if (t.indexOf("JR1.") !== 0) throw new Error("That is not a code from this app. It should start with JR1.");
    let o;
    try { o = JSON.parse(new TextDecoder().decode(await pipe(fromB64(t.slice(4)), new DecompressionStream("deflate-raw")))); }
    catch (e) { throw new Error("The code is damaged or cut short. Scan it again, or copy it again in full."); }
    if (!o || (o.t !== "o" && o.t !== "a") || typeof o.s !== "string") throw new Error("The code is damaged or cut short. Scan it again, or copy it again in full.");
    return { type: o.t === "o" ? "offer" : "answer", sdp: o.s };
  }

  // ---- sending in pieces
  function fnv(str) { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16); }
  function messages(payload, size) {
    const text = JSON.stringify(payload), n = size || CHUNK, out = [];
    const count = Math.max(1, Math.ceil(text.length / n));
    out.push(JSON.stringify({ t: "meta", count, length: text.length, sum: fnv(text) }));
    for (let i = 0; i < count; i++) out.push(JSON.stringify({ t: "chunk", i, d: text.slice(i * n, (i + 1) * n) }));
    out.push(JSON.stringify({ t: "end" }));
    return out;
  }
  // feed(message) returns { state: "progress", got, count } | { state: "done", payload } | { state: "error", error }.
  class Receiver {
    constructor() { this.meta = null; this.parts = []; this.got = 0; }
    feed(msg) {
      let m; try { m = JSON.parse(msg); } catch (e) { return { state: "error", error: "A message arrived that could not be read." }; }
      if (m.t === "meta") { this.meta = m; this.parts = new Array(m.count); this.got = 0; return { state: "progress", got: 0, count: m.count }; }
      if (!this.meta) return { state: "error", error: "Data arrived before its header." };
      if (m.t === "chunk") {
        if (typeof m.i !== "number" || m.i < 0 || m.i >= this.meta.count || typeof m.d !== "string") return { state: "error", error: "A piece of the data was out of order." };
        if (this.parts[m.i] === undefined) this.got++;
        this.parts[m.i] = m.d; return { state: "progress", got: this.got, count: this.meta.count };
      }
      if (m.t === "end") {
        if (this.got !== this.meta.count) return { state: "error", error: "The transfer ended early: " + this.got + " of " + this.meta.count + " pieces arrived." };
        const text = this.parts.join("");
        if (text.length !== this.meta.length || fnv(text) !== this.meta.sum) return { state: "error", error: "The data arrived damaged, so nothing was saved. Try again." };
        let payload; try { payload = JSON.parse(text); } catch (e) { return { state: "error", error: "The data arrived but could not be read." }; }
        if (!payload || (payload.v !== 1 && payload.v !== 2) || typeof payload.items !== "object") return { state: "error", error: "This data comes from a version of the app that this one cannot read." };
        return { state: "done", payload };
      }
      return { state: "error", error: "An unknown message arrived." };
    }
  }

  const api = { PREFIX, BACKUP, BASE, CHUNK, label, keysOf, collect, summary, plan, commit, baseOf, restoreBackup, encodeSignal, decodeSignal, messages, Receiver, fnv };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Devicesync = api;
})(typeof window !== "undefined" ? window : globalThis);
