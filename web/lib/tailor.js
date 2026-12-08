// Tailors the applicant's CV to one posting, and hands back a finished CV rather than advice.
//
// The model is asked for a structured CV (JSON), never for a document. Everything that reaches the person is
// then rebuilt by this file: checked against the original CV and the applicant's own account, repaired where
// it can be, and rendered here as a Word file and a PDF with real text. The checks exist because a CV that has
// quietly gained a skill, a number, a job or a date is worse than no tailoring at all, and a model will do all
// four if it is allowed to. If the checks cannot be satisfied, the files are withheld and the problems shown.
(function (root) {
  "use strict";

  const STOP = new Set(("about above after again against also and any are been before being below between both but can could did does doing down during each "
    + "few for from further had has have having her here hers him his how into its itself just more most must not now off once only other our ours "
    + "out over own same she should some such than that the their theirs them then there these they this those through too under until very was "
    + "were what when where which while who whom why will with would you your yours work working role team teams strong ability experience "
    + "skills skill years year including include includes based using use used across within well new").split(" "));

  const norm = (s) => String(s || "").toLowerCase().replace(/[‘’“”]/g, "'").replace(/[‐-―]/g, "-").replace(/\s+/g, " ").trim();
  const stem = (w) => { w = w.toLowerCase(); if (w.length > 5 && /ing$/.test(w)) w = w.slice(0, -3); else if (w.length > 4 && /(ed|es)$/.test(w)) w = w.slice(0, -2); else if (w.length > 3 && /s$/.test(w)) w = w.slice(0, -1); return w; };
  const wordsOf = (s) => (String(s || "").match(/[A-Za-z][A-Za-z0-9+#.\-/]*[A-Za-z0-9+#]|[A-Za-z]/g) || []);
  const contentWords = (s) => wordsOf(s).map((w) => w.toLowerCase()).filter((w) => w.length >= 4 && !STOP.has(w));
  // Titles, headlines and qualifications are short, so every word counts here, including "PhD" and "MSc".
const CONNECT = new Set(["of", "in", "at", "and", "the", "for", "on", "an", "to", "with", "or", "&"]);
const labelWords = (s) => wordsOf(s).map((w) => w.toLowerCase()).filter((w) => w.length >= 2 && !CONNECT.has(w));
const vocab = (...texts) => { const v = new Set(); for (const t of texts) for (const w of wordsOf(t)) { v.add(w.toLowerCase()); v.add(stem(w)); } return v; };
  const inVocab = (v, w) => v.has(w.toLowerCase()) || v.has(stem(w));
  const str = (x) => (typeof x === "string" ? x.trim() : "");
  const arr = (x) => (Array.isArray(x) ? x : []);

  // Words that name a specific thing: an acronym, a product, a number-bearing token, or a capitalised word that is
  // not the first word of its sentence. These are the ones a model invents, so they get the strict check.
  function specificTokens(text) {
    const out = [];
    const sentences = String(text || "").split(/(?<=[.!?])\s+|\n+/);
    for (const s of sentences) {
      const ws = wordsOf(s);
      ws.forEach((w, i) => {
        const caps = (w.match(/[A-Z]/g) || []).length;
        if (/\d/.test(w) || /[+#]/.test(w) || (caps >= 2 && w.length >= 2) || (i > 0 && /^[A-Z][a-z]/.test(w))) out.push(w);
      });
    }
    return out;
  }

  // ---------------------------------------------------------------------------------------------- the prompt
  function buildTailorPrompt(o) {
    const fb = o.problems && o.problems.length ? ["", "YOUR PREVIOUS ATTEMPT WAS REJECTED FOR THESE REASONS. Fix every one:", ...o.problems.map((p) => "- " + p)].join("\n") : "";
    return [
      "You are rewriting a job applicant's CV for ONE job posting. The applicant will send it under their own name, so every word must be true.",
      "",
      "--- the job posting ---",
      `${o.title || ""}${o.company ? " at " + o.company : ""}\n${String(o.posting || "").slice(0, 9000)}`,
      "",
      "--- the applicant's CV: the only source of facts ---",
      o.cv,
      o.story ? "\n--- the applicant's own written account: a second source of facts ---\n" + o.story.slice(0, 30000) : "",
      "",
      "WHAT TO DO",
      "- Keep EVERY job and EVERY education entry, with the employer, job title, place and dates exactly as the CV gives them. Do not merge, drop, rename or re-date anything.",
      "- Reorder: put the most relevant bullets of each job first and the most relevant skills first. Reword bullets so they use the posting's own words, but only for something the applicant really did and only when the meaning is the same.",
      "- A bullet may be shortened. A job's least relevant bullets may be left out if the CV would otherwise pass two pages. Never leave a job with no bullets.",
      "- Write a summary of 35 to 60 words, in the implied first person without the word \"I\", that says what the applicant is and what they offer for THIS role, using only facts from the sources.",
      "- Keep every other section of the CV (projects, certifications, languages and so on) under its own heading in \"sections\", reworded or reordered only.",
      "",
      "RULES THAT ARE NOT NEGOTIABLE",
      "- Never add a skill, tool, qualification, employer, job title, number, percentage, date or achievement that is not in the CV or the account. If the posting asks for something the applicant does not have, leave it out. Do NOT list it, hint at it, or stretch an unrelated item to cover it.",
      "- Never change a number or a date. Never round, never turn a team of 5 into \"a team\", never inflate a scope.",
      "- Name, email, phone, links and place come from the CV exactly.",
      "- Plain professional UK English. No em-dashes. No stock phrases (\"results-driven\", \"passionate\", \"dynamic\", \"proven track record\", \"team player\"). Each bullet starts with a verb and fits on one or two lines.",
      "- One column, no tables, no icons, no text boxes: it must read cleanly in an applicant tracking system.",
      fb,
      "",
      "Return ONLY this JSON, with no commentary and no code fence:",
      '{"name":"","contact":["email","phone","place","link"],"headline":"a job title the applicant really holds or has held","summary":"",',
      ' "skills":[{"group":"short group name","items":["skill taken from the CV"]}],',
      ' "experience":[{"title":"","company":"","location":"","dates":"","bullets":[""]}],',
      ' "education":[{"qualification":"","institution":"","dates":"","detail":""}],',
      ' "sections":[{"heading":"","items":[""]}],',
      ' "notes":"one or two sentences: what you emphasised, and which requirements in the posting the CV cannot honestly claim"}',
    ].filter((x) => x !== "").join("\n");
  }

  function parseTailor(text) {
    let t = String(text || "").trim().replace(/^```\w*\s*|```$/g, "").trim();
    const a = t.indexOf("{"), b = t.lastIndexOf("}");
    if (a < 0 || b <= a) return null;
    let j; try { j = JSON.parse(t.slice(a, b + 1)); } catch (e) { return null; }
    if (!j || typeof j !== "object" || Array.isArray(j)) return null;
    const clean = (s) => str(s).replace(/[\u2013\u2014]/g, "-");
    const cv = {
      name: clean(j.name), contact: arr(j.contact).map(clean).filter(Boolean), headline: clean(j.headline), summary: clean(j.summary),
      skills: arr(j.skills).map((g) => ({ group: clean(g && g.group), items: arr(g && g.items).map(clean).filter(Boolean) })).filter((g) => g.items.length),
      experience: arr(j.experience).map((e) => ({ title: clean(e && e.title), company: clean(e && e.company), location: clean(e && e.location), dates: clean(e && e.dates), bullets: arr(e && e.bullets).map(clean).filter(Boolean) })),
      education: arr(j.education).map((e) => ({ qualification: clean(e && e.qualification), institution: clean(e && e.institution), dates: clean(e && e.dates), detail: clean(e && e.detail) })),
      sections: arr(j.sections).map((s) => ({ heading: clean(s && s.heading), items: arr(s && s.items).map(clean).filter(Boolean) })).filter((s) => s.heading && s.items.length),
      notes: clean(j.notes),
    };
    return cv;
  }

  // ------------------------------------------------------------------------------------------------- checks
  const yearRanges = (t) => (String(t || "").match(/\b(?:19|20)\d{2}\s*[-–]\s*(?:(?:19|20)\d{2}|present|current|now)\b/gi) || []).map((r) => r.toLowerCase().replace(/\s+/g, "").replace(/–/g, "-"));
  const years = (t) => (String(t || "").match(/\b(?:19|20)\d{2}\b/g) || []);
  const emails = (t) => (String(t || "").match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || []).map((s) => s.toLowerCase());
  // A run of digits is a phone number only with enough digits and not a pair of years such as 2012-2016.
const phones = (t) => (String(t || "").match(/\+?\d[ \d().-]{7,}\d/g) || []).filter((s) => !/^(?:19|20)\d{2}\s*[-\u2013]\s*(?:19|20)\d{2}$/.test(s.trim()) && s.replace(/\D/g, "").length >= 9).map((s) => s.replace(/\D/g, ""));

  // facts: the CV plus the applicant's own account. Returns the problems that block the files (hard) and the
  // ones that only need a human look (soft).
  function checkTailor(cv, o) {
    const hard = [], soft = [];
    const source = String(o.cv || ""), facts = source + "\n" + String(o.story || "");
    const V = vocab(facts), nf = norm(facts), ns = norm(source);
    const P = root.Proposal;
    const grounded = (text) => { const bad = specificTokens(text).filter((w) => !inVocab(V, w) && !nf.includes(w.toLowerCase())); return bad; };
    if (!cv) return { ok: false, hard: ["the reply was not a readable CV"], soft };

    if (!cv.name || !ns.includes(norm(cv.name))) hard.push(`the name "${cv.name || ""}" is not as it is in your CV`);
    for (const c of cv.contact) if (!ns.includes(norm(c))) hard.push(`contact detail "${c}" is not in your CV`);
    const outContact = cv.contact.join(" ").toLowerCase(), outDigits = cv.contact.join(" ").replace(/\D/g, "");
    for (const e of emails(source)) if (!outContact.includes(e)) hard.push(`your email ${e} was dropped`);
    for (const p of phones(source)) if (!outDigits.includes(p)) hard.push("your phone number was dropped");

    if (!cv.experience.length) hard.push("no jobs came back");
    for (const e of cv.experience) {
      const label = `${e.title || "a job"} at ${e.company || "?"}`;
      if (!e.company || !ns.includes(norm(e.company))) hard.push(`employer "${e.company}" is not in your CV`);
      if (!e.title) hard.push(`a job at ${e.company} has no title`);
      else { const bad = labelWords(e.title).filter((w) => !inVocab(V, w)); if (bad.length) hard.push(`the job title "${e.title}" uses words not in your CV: ${bad.join(", ")}`); }
      if (!e.bullets.length) hard.push(`${label} has no bullets left`);
    }
    const outRanges = new Set(yearRanges([...cv.experience, ...cv.education].map((e) => e.dates).join(" ")));
    for (const r of new Set(yearRanges(source))) if (!outRanges.has(r)) hard.push(`the date range ${r} from your CV is missing, so a job or course was dropped or re-dated`);
    const srcYears = new Set(years(facts));
    for (const y of years(JSON.stringify(cv))) if (!srcYears.has(y)) hard.push(`the year ${y} is not in your CV`);
    for (const e of cv.education) {
      if (!e.institution || !ns.includes(norm(e.institution))) hard.push(`institution "${e.institution}" is not in your CV`);
      const bad = labelWords(e.qualification).filter((w) => !inVocab(V, w));
      if (!e.qualification || bad.length) hard.push(`the qualification "${e.qualification}" uses words not in your CV${bad.length ? ": " + bad.join(", ") : ""}`);
    }
    if (cv.headline) { const bad = labelWords(cv.headline).filter((w) => !inVocab(V, w)); if (bad.length) hard.push(`the headline "${cv.headline}" uses words not in your CV: ${bad.join(", ")}`); }

    for (const g of cv.skills) for (const it of g.items) if (!(nf.includes(norm(it)) || contentWords(it).every((w) => inVocab(V, w)) && contentWords(it).length)) hard.push(`the skill "${it}" is not in your CV`);
    const lines = (t, where) => {
      const bad = grounded(t); if (bad.length) hard.push(`${where}: names not in your CV: ${[...new Set(bad)].join(", ")}`);
      const cw = contentWords(t); if (cw.length >= 4) { const share = cw.filter((w) => inVocab(V, w)).length / cw.length; if (share < 0.6) hard.push(`${where}: only ${Math.round(share * 100)}% of its words come from your CV ("${t.slice(0, 60)}")`); }
      if (P) { const nums = P.numberCheck(t, facts); if (nums.length) hard.push(`${where}: figures not in your CV: ${nums.join(", ")}`); }
      if (/\bI\b|\bmy\b/.test(t)) soft.push(`${where}: written in the first person`);
    };
    cv.experience.forEach((e) => e.bullets.forEach((b) => lines(b, `a bullet under ${e.company}`)));
    cv.sections.forEach((s) => s.items.forEach((b) => lines(b, `an item under ${s.heading}`)));
    cv.education.forEach((e) => { if (e.detail) lines(e.detail, `the detail for ${e.qualification}`); });
    if (cv.summary) {
      lines(cv.summary, "the summary");
      const n = (cv.summary.match(/\S+/g) || []).length; if (n > 75) soft.push(`the summary is ${n} words, shorten it`);
    }
    // Words from the posting that appear in the CV but not in the applicant's sources: possible stretching.
    const jd = vocab(o.posting || "");
    const stretch = new Set();
    for (const w of contentWords(JSON.stringify({ ...cv, notes: "" }))) if (!inVocab(V, w) && jd.has(w)) stretch.add(w);
    if (stretch.size) soft.push(`words taken from the posting that are not in your CV, check they are true: ${[...stretch].slice(0, 12).join(", ")}`);
    const total = (renderText(cv).match(/\S+/g) || []).length;
    if (total > 900) soft.push(`about ${total} words, which will run past two pages`);
    return { ok: hard.length === 0, hard: [...new Set(hard)], soft: [...new Set(soft)], words: total };
  }

  // Removes what the checks can remove without losing the CV: an unsupported skill, bullet or summary. Anything
  // structural (a missing job, a changed date) cannot be repaired here and stays a hard problem.
  function repairTailor(cv, o) {
    if (!cv) return { cv, removed: [] };
    const removed = [];
    const out = JSON.parse(JSON.stringify(cv));
    // A line is judged alone, by the same check that judges the whole CV, keeping only the line-level verdicts.
    const bad = (text) => checkTailor({ ...out, summary: "", headline: "", skills: [], sections: [], education: [], experience: [{ title: "", company: "", location: "", dates: "", bullets: [text] }] }, o)
      .hard.filter((h) => /^a bullet under/.test(h));
    const keep = (text) => bad(text).length === 0;
    for (const e of out.experience) e.bullets = e.bullets.filter((b) => { const k = keep(b); if (!k) removed.push(b); return k; });
    for (const s of out.sections) s.items = s.items.filter((b) => { const k = keep(b); if (!k) removed.push(b); return k; });
    out.sections = out.sections.filter((s) => s.items.length);
    const V = vocab(o.cv, o.story || ""), nf = norm(String(o.cv || "") + "\n" + String(o.story || ""));
    for (const g of out.skills) g.items = g.items.filter((it) => { const ok = nf.includes(norm(it)) || (contentWords(it).length && contentWords(it).every((w) => inVocab(V, w))); if (!ok) removed.push(it); return ok; });
    out.skills = out.skills.filter((g) => g.items.length);
    if (out.summary && !keep(out.summary)) { removed.push(out.summary); out.summary = ""; }
    return { cv: out, removed };
  }

  // ------------------------------------------------------------------------------------------- the chances
  function topTerms(text, n) {
    const f = {};
    for (const w of contentWords(text)) { const k = stem(w); f[k] = (f[k] || 0) + 1; }
    return Object.keys(f).filter((k) => f[k] >= 2).sort((a, b) => f[b] - f[a]).slice(0, n);
  }
  // fit: SponsorCheck.cvFit. Both numbers come from the same function, so the comparison is fair. It measures
  // overlap with the posting's requirements, years and title. It is not a probability of being hired.
  function compare(fit, originalCv, tailoredText, posting, title) {
    const before = fit(originalCv, posting, title), after = fit(tailoredText, posting, title);
    const V = vocab(tailoredText), all = vocab(originalCv);
    // Named things the posting uses (tools, products, acronyms) first, then the words it repeats.
    const named = specificTokens(posting).map((w) => w.toLowerCase());
    const gaps = [...new Set([...named, ...topTerms(posting, 25)])].filter((t) => !V.has(t) && !V.has(stem(t)) && !all.has(t) && !all.has(stem(t))).slice(0, 10);
    const b = before.percent, a = after.percent;
    const verdict = a == null || b == null ? "unknown" : a > b ? "better" : a < b ? "worse" : "same";
    return { before: b, after: a, delta: a == null || b == null ? null : a - b, verdict, gaps, detail: after.subDetails || [] };
  }

  // ----------------------------------------------------------------------------------------------- rendering
  function renderText(cv) {
    const L = [];
    L.push(cv.name);
    if (cv.contact.length) L.push(cv.contact.join(" | "));
    if (cv.headline) L.push(cv.headline);
    if (cv.summary) L.push("", "PROFILE", cv.summary);
    if (cv.skills.length) { L.push("", "SKILLS"); for (const g of cv.skills) L.push(`${g.group ? g.group + ": " : ""}${g.items.join(", ")}`); }
    if (cv.experience.length) {
      L.push("", "EXPERIENCE");
      for (const e of cv.experience) { L.push(`${e.title}, ${e.company}${e.location ? ", " + e.location : ""}${e.dates ? " (" + e.dates + ")" : ""}`); for (const b of e.bullets) L.push("- " + b); L.push(""); }
      L.pop();
    }
    if (cv.education.length) { L.push("", "EDUCATION"); for (const e of cv.education) { L.push(`${e.qualification}, ${e.institution}${e.dates ? " (" + e.dates + ")" : ""}`); if (e.detail) L.push(e.detail); } }
    for (const s of cv.sections) { L.push("", s.heading.toUpperCase()); for (const i of s.items) L.push("- " + i); }
    return L.join("\n");
  }

  const xe = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

  function toDocx(cv, Zip) {
    const run = (t, o) => `<w:r><w:rPr>${o && o.b ? "<w:b/>" : ""}${o && o.i ? "<w:i/>" : ""}${o && o.sz ? `<w:sz w:val="${o.sz}"/>` : ""}</w:rPr><w:t xml:space="preserve">${xe(t)}</w:t></w:r>`;
    const p = (inner, style, extra) => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ""}${extra || ""}</w:pPr>${inner}</w:p>`;
    const body = [];
    body.push(p(run(cv.name), "Title"));
    if (cv.contact.length) body.push(p(run(cv.contact.join("  |  ")), "Contact"));
    if (cv.headline) body.push(p(run(cv.headline, { b: 1 }), "Normal"));
    const head = (t) => body.push(p(run(t.toUpperCase()), "Heading1"));
    const bullet = (t) => body.push(p(run(t), "ListBullet", '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'));
    if (cv.summary) { head("Profile"); body.push(p(run(cv.summary), "Normal")); }
    if (cv.skills.length) { head("Skills"); for (const g of cv.skills) body.push(p((g.group ? run(g.group + ": ", { b: 1 }) : "") + run(g.items.join(", ")), "Normal")); }
    if (cv.experience.length) {
      head("Experience");
      for (const e of cv.experience) {
        body.push(p(run(e.title, { b: 1 }) + run(`, ${e.company}${e.location ? ", " + e.location : ""}`) + (e.dates ? run("   " + e.dates, { i: 1 }) : ""), "Role", "<w:keepNext/>"));
        for (const b of e.bullets) bullet(b);
      }
    }
    if (cv.education.length) { head("Education"); for (const e of cv.education) { body.push(p(run(e.qualification, { b: 1 }) + run(`, ${e.institution}`) + (e.dates ? run("   " + e.dates, { i: 1 }) : ""), "Role")); if (e.detail) body.push(p(run(e.detail), "Normal")); } }
    for (const s of cv.sections) { head(s.heading); for (const i of s.items) bullet(i); }
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="850" w:right="850" w:bottom="850" w:left="850" w:header="400" w:footer="400" w:gutter="0"/></w:sectPr></w:body></w:document>`;
    const style = (id, name, ppr, rpr, based) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${based ? `<w:basedOn w:val="${based}"/>` : ""}<w:qFormat/><w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
    const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="60" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
      + `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>`
      + style("Title", "Title", '<w:spacing w:after="40"/>', '<w:b/><w:sz w:val="40"/>', "Normal")
      + style("Contact", "Contact", '<w:spacing w:after="120"/>', '<w:sz w:val="19"/>', "Normal")
      + style("Heading1", "heading 1", '<w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="808080"/></w:pBdr><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="0"/>', '<w:b/><w:sz w:val="22"/>', "Normal")
      + style("Role", "Role", '<w:spacing w:before="100" w:after="30"/>', "", "Normal")
      + style("ListBullet", "List Bullet", '<w:spacing w:after="30"/><w:ind w:left="360" w:hanging="220"/>', "", "Normal")
      + "</w:styles>";
    const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="220"/></w:pPr><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/></w:rPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
    const ct = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
    const drels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>`;
    return Zip.build([{ path: "[Content_Types].xml", content: ct }, { path: "_rels/.rels", content: rels }, { path: "word/document.xml", content: doc }, { path: "word/_rels/document.xml.rels", content: drels }, { path: "word/styles.xml", content: styles }, { path: "word/numbering.xml", content: numbering }]);
  }

  // Standard PDF fonts only cover Latin-1 text. A character outside it is replaced and counted, never dropped silently.
  function pdfSafe(t) {
    let replaced = 0;
    const s = String(t).replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/\u2026/g, "...").replace(/\u00a0/g, " ")
      .replace(/[^\x20-\x7e¡-ÿ•]/g, () => { replaced++; return "?"; });
    return { s, replaced };
  }

  async function toPdf(cv, PDFLib) {
    const doc = await PDFLib.PDFDocument.create();
    const reg = await doc.embedFont(PDFLib.StandardFonts.Helvetica), bold = await doc.embedFont(PDFLib.StandardFonts.HelveticaBold), ital = await doc.embedFont(PDFLib.StandardFonts.HelveticaOblique);
    const W = 595.28, H = 841.89, M = 48, TW = W - 2 * M;
    let page = doc.addPage([W, H]), y = H - M, replaced = 0;
    const need = (h) => { if (y - h < M) { page = doc.addPage([W, H]); y = H - M; } };
    const san = (t) => { const r = pdfSafe(t); replaced += r.replaced; return r.s; };
    const wrap = (text, font, size, width) => {
      const words = san(text).split(/\s+/).filter(Boolean), lines = []; let cur = "";
      for (const w of words) { const t = cur ? cur + " " + w : w; if (font.widthOfTextAtSize(t, size) <= width) cur = t; else { if (cur) lines.push(cur); cur = w; } }
      if (cur) lines.push(cur); return lines;
    };
    const line = (text, o) => {
      o = o || {}; const font = o.font || reg, size = o.size || 10, lh = size * 1.28, x = M + (o.indent || 0);
      const ls = wrap(text, font, size, TW - (o.indent || 0));
      ls.forEach((l, i) => { need(lh); page.drawText(l, { x: x + (i && o.hang ? o.hang : 0), y: y - size, size, font, color: PDFLib.rgb(0.1, 0.1, 0.1) }); y -= lh; });
      y -= o.after || 0;
    };
    const head = (t) => { need(30); y -= 8; line(t.toUpperCase(), { font: bold, size: 10.5 }); page.drawLine({ start: { x: M, y: y + 2 }, end: { x: W - M, y: y + 2 }, thickness: 0.6, color: PDFLib.rgb(0.5, 0.5, 0.5) }); y -= 5; };
    const bullet = (t) => { const ls = wrap(t, reg, 10, TW - 14); need(12.8 * Math.min(ls.length, 2)); page.drawText("•", { x: M + 3, y: y - 10, size: 10, font: reg }); ls.forEach((l) => { need(12.8); page.drawText(l, { x: M + 14, y: y - 10, size: 10, font: reg, color: PDFLib.rgb(0.1, 0.1, 0.1) }); y -= 12.8; }); y -= 1.5; };
    line(cv.name, { font: bold, size: 19, after: 2 });
    if (cv.contact.length) line(cv.contact.join("  |  "), { size: 9.5, after: 4 });
    if (cv.headline) line(cv.headline, { font: bold, size: 10.5, after: 2 });
    if (cv.summary) { head("Profile"); line(cv.summary, { size: 10 }); }
    if (cv.skills.length) { head("Skills"); for (const g of cv.skills) line((g.group ? g.group + ": " : "") + g.items.join(", "), { size: 10, after: 1.5 }); }
    if (cv.experience.length) { head("Experience"); for (const e of cv.experience) { need(40); line(`${e.title}, ${e.company}${e.location ? ", " + e.location : ""}`, { font: bold, size: 10.5 }); if (e.dates) line(e.dates, { font: ital, size: 9.5, after: 1 }); for (const b of e.bullets) bullet(b); y -= 3; } }
    if (cv.education.length) { head("Education"); for (const e of cv.education) { need(30); line(`${e.qualification}, ${e.institution}`, { font: bold, size: 10.5 }); if (e.dates) line(e.dates, { font: ital, size: 9.5, after: 1 }); if (e.detail) line(e.detail, { size: 10, after: 2 }); } }
    for (const s of cv.sections) { head(s.heading); for (const i of s.items) bullet(i); }
    doc.setTitle(san(cv.name + " CV")); doc.setAuthor(san(cv.name));
    return { bytes: await doc.save(), pages: doc.getPageCount(), replaced };
  }

  const api = { buildTailorPrompt, parseTailor, checkTailor, repairTailor, compare, renderText, toDocx, toPdf, pdfSafe, specificTokens, topTerms };
  root.Tailor = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
