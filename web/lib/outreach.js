// A short message to a person at the company (a hiring manager or a recruiter) about one role: a first message,
// or a follow-up. Written only from the applicant's CV, their own account and the posting, then checked.
// The app never sends anything. The applicant copies the subject and the body and sends it themselves.
(function (root) {
  "use strict";

  const words = (t) => (String(t || "").match(/\S+/g) || []).length;
  const KINDS = { first: "first message", followup: "follow-up" };
  const DEFAULT_LIMIT = { first: 120, followup: 70 };

  function limitFor(o) { return o.limit && o.limit > 0 ? o.limit : DEFAULT_LIMIT[o.kind === "followup" ? "followup" : "first"]; }

  function buildOutreachPrompt(o) {
    const kind = o.kind === "followup" ? "followup" : "first";
    const limit = limitFor(o);
    const who = o.recipient ? o.recipient : "the person (name not known: open with \"Hello,\")";
    const guide = kind === "first"
      ? "This is a FIRST message. Say in the opening what role it is about and why the candidate is writing to this person. Give the ONE or TWO things in the candidate's real history that are most relevant to this role, with the real scale or tools. Mention that the candidate needs UK visa sponsorship only if the candidate's text says so. End with one small, easy ask, for example whether they are the right person to speak to, or whether a short call is possible."
      : "This is a FOLLOW-UP to a message or application that has had no reply. Be brief and polite. Name the role, say the candidate is still interested, add at most one new, real and relevant point from their history, and make one easy ask. Do not guilt, pressure, or repeat the first message.";
    return [
      "You are helping a job applicant write a short message to a person at a company. They will send it under their own name, so it must be true and sound like them.",
      "",
      `Message type: ${KINDS[kind]}.`,
      `Written to: ${who}${o.recipientRole ? ", " + o.recipientRole : ""}.`,
      "",
      `--- the role ---\n${o.title || "(role not given)"}${o.company ? " at " + o.company : ""}\n\n${(o.posting || "(no posting text given)").slice(0, 8000)}`,
      "",
      "--- the candidate's CV ---\n" + (o.cv || ""),
      o.story ? "\n--- the candidate's own written account of their background ---\n" + o.story.slice(0, 40000) : "",
      o.profile ? "\n--- the candidate's own answers about their direction and how they work ---\n" + o.profile.slice(0, 12000) + "\nUse these for tone and motivation. Take ideas, not wording." : "",
      o.companyNotes ? "\n--- what the candidate knows about this company (their own notes) ---\n" + o.companyNotes.slice(0, 8000) : "",
      o.previous ? "\n--- the earlier message the candidate sent ---\n" + o.previous.slice(0, 4000) : "",
      "",
      guide,
      "",
      "RULES THAT ARE NOT NEGOTIABLE:",
      "- Every fact, number, date, tool and employer must come from the CV or the account above. Never add one.",
      "- Anything about the company must come from the posting text" + (o.companyNotes ? " or the company notes" : "") + " above. Do not use outside knowledge of the company or the person. Do not guess the person's role or interests.",
      "- Where the candidate lacks something the posting asks for, leave it out. Never invent experience.",
      `- The body is at most ${limit} words. Short is better. No attachments are promised unless the candidate said they would attach their CV.`,
      "- No six consecutive words copied from the CV or the account.",
      "- First person, plain professional English, UK spelling. No em-dashes. No stock openers (\"I hope this finds you well\", \"I am writing to\", \"I am excited\", \"I am passionate\"), no flattery, no lists of adjectives, no closing line that restates the message.",
      "- Sign off with just a closing word and the candidate's name only if the CV gives a name.",
      o.styleText ? "- Match the way the candidate writes. Their measured style: " + o.styleText : "",
      "",
      "Return exactly this layout and nothing else:",
      "SUBJECT: <a plain subject line of at most 9 words that names the role>",
      "BODY:",
      "<the message>",
      "If you must flag something, add one last line starting with NOTE:.",
    ].filter((x) => x !== "").join("\n");
  }

  // Splits the model's reply into subject, body and the optional NOTE line.
  function parseOutreach(text) {
    let t = String(text || "").trim().replace(/^```\w*\n?|```$/g, "").trim();
    let note = "";
    const nm = t.match(/\n\s*NOTE:\s*([\s\S]*)$/i);
    if (nm) { note = nm[1].trim(); t = t.slice(0, nm.index).trim(); }
    const sm = t.match(/^\s*SUBJECT:\s*(.*)$/im);
    const subject = sm ? sm[1].trim() : "";
    const bm = t.match(/^\s*BODY:\s*\n?([\s\S]*)$/im);
    const body = (bm ? bm[1] : sm ? t.replace(sm[0], "") : t).trim();
    return { subject, body, note };
  }

  function checkOutreach(msg, o) {
    const P = root.Proposal, D = root.DashboardCore;
    const problems = [];
    const n = words(msg.body);
    const limit = limitFor(o);
    if (!msg.subject) problems.push("no subject line came back");
    else if (words(msg.subject) > 12) problems.push("the subject line is long, shorten it");
    if (n < 25) problems.push(`only ${n} words, too thin to be worth sending`);
    if (n > limit) problems.push(`${n} words, over the ${limit}-word limit`);
    if (/—/.test(msg.subject + msg.body)) problems.push("contains an em dash");
    if (/hope this (email |message )?finds you well|i am writing to|i am excited|i am passionate/i.test(msg.body)) problems.push("stock opening phrase");
    if (P) {
      const nums = P.numberCheck(msg.body, [o.cv, o.story, o.posting].join("\n"));
      if (nums.length) problems.push(`these figures are not in your CV, your account or the posting, so check them: ${nums.join(", ")}`);
      const slop = P.slopCheck(msg.body);
      for (const i of slop.issues) problems.push(`stock phrasing: ${i.label}`);
    }
    if (D) {
      const c1 = D.sharedNgram(msg.body, o.cv || "", 6);
      if (c1) problems.push(`copies "${c1}" from your CV word-for-word`);
      const c2 = D.sharedNgram(msg.body, o.story || "", 6);
      if (c2) problems.push(`copies "${c2}" from your written account word-for-word`);
    }
    return { ok: problems.length === 0, problems, words: n, limit };
  }

  function formatForCopy(msg) { return (msg.subject ? "Subject: " + msg.subject + "\n\n" : "") + msg.body; }

  const api = { buildOutreachPrompt, parseOutreach, checkOutreach, formatForCopy, limitFor, DEFAULT_LIMIT };
  root.Outreach = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
