/*
 * humanvoice.js: keep generated text from reading like a language model wrote it.
 *
 * Three jobs, all from one list of patterns:
 *   rules()        the avoid-list that is added to every prompt sent to the model
 *   check(text)    a second look at the finished text, listing any of the patterns that got through
 *   voiceBlock()   the person's own measured style and short passages of their writing, to match
 *
 * Where the list comes from. The patterns follow the groups in Wikipedia's guide "Signs of AI writing", which
 * Wikipedia editors keep for spotting machine-written text: language and tone, style, communication meant for the
 * user, and markup. What was confirmed against published coverage of that guide: undue emphasis on importance and
 * symbolism ("stands as a testament", "plays a vital role", "underscores its importance", "a pivotal moment", "a
 * broader movement"); the rule of three; negative parallelism; tailing clauses that claim significance ("emphasizing
 * the significance of", "reflecting the continued relevance of"); vague marketing language; lists, emojis and em
 * dashes; leftovers such as prompts and "cheery sycophantic replies". The rest was added from memory of the guide
 * (vague attribution, false ranges, filler, stacked transitions, closing summaries, markup residue) and from
 * ordinary cover letter clichés, which are not from the guide. A later pass read the guide's current search summaries
 * (it says the commonest signs in new text are markdown, hedging disclaimers about source availability and vague
 * expressions of connection, and its talk page lists process narration, summary-shaped headings, an hourglass
 * shape, nouns acting like people, curly quotes and invisible characters); those are the "process", "hedge",
 * "connection", "agent", "shape" and invisible-character entries. The wording of each regex is mine, not the guide's. The guide itself says its signs are not a ban on words
 * and are weak on their own, so every finding here is a warning to look at, never a block, and a phrase that is in
 * the person's own CV, writing or the posting is not flagged.
 *
 * Em dashes are always flagged: this project never uses them.
 */
(function (root) {
  "use strict";

  const EM = "\u2014", EN = "\u2013";

  // [group, label, regex (global), allowed count, prose only]
  const PATTERNS = [
    // Importance and legacy, stated instead of shown
    ["importance", "stands as / serves as a testament, reminder or symbol", /\b(?:stands?|serves?|serving|standing) as (?:a|an|the) (?:testament|reminder|symbol|beacon|example of)\b/gi, 0, false],
    ["importance", "a testament to", /\ba testament to\b/gi, 0, false],
    ["importance", "plays a vital / key / pivotal role", /\bplays? (?:a |an )?(?:vital|crucial|pivotal|key|significant|important|critical) role\b/gi, 0, false],
    ["importance", "underscores / highlights its importance", /\bunderscor(?:e|es|ed|ing)\b|\bhighlight(?:s|ed|ing)? (?:the |its |their )?(?:importance|significance|need)\b/gi, 0, false],
    ["importance", "a pivotal / watershed / defining moment", /\b(?:pivotal|watershed|defining|key) moment\b|\b(?:turning|pivotal) point\b/gi, 0, false],
    ["importance", "lasting / enduring impact or legacy", /\b(?:lasting|enduring|indelible) (?:impact|legacy|mark|impression)\b/gi, 0, false],
    ["importance", "continues to captivate / inspire / resonate", /\bcontinues? to (?:captivate|inspire|resonate|shape|thrive)\b/gi, 0, false],
    ["importance", "a broader movement / trend", /\b(?:a )?broader (?:movement|trend|landscape|context)\b/gi, 0, false],
    ["importance", "rich heritage / tapestry", /\b(?:rich|vibrant|diverse) (?:cultural )?(?:heritage|tapestry|landscape)\b|\btapestry\b/gi, 0, false],
    ["importance", "ever-evolving landscape", /\b(?:ever|rapidly)[- ](?:evolving|changing|growing)\b|\bin today['’]s (?:fast-paced|digital|modern|ever)/gi, 0, false],

    // Tailing clauses that explain the meaning
    ["tail", "ends a clause with an -ing phrase that claims significance", /,\s+(?:emphasi[sz]ing|highlighting|underscoring|reflecting|showcasing|symboli[sz]ing|reinforcing|illustrating|demonstrating the (?:importance|significance|value|need))\b/gi, 0, false],

    // Negative parallelism
    ["contrast", "not only ... but also", /\bnot only\b[^.?!]{3,90}\bbut (?:also|rather)\b/gi, 0, false],
    ["contrast", "not just X, but Y / it is not about X, it is about Y", /\b(?:it['’]?s|it is|this is|that['’]?s) not (?:just|only|merely|simply|about)\b[^.?!]{2,80}[,;:]\s*(?:it['’]?s|it is|but|this is|that['’]?s)\b|\bnot (?:just|only|merely|simply) [^.?!,]{2,60}, but\b/gi, 0, false],

    // Promotional, brochure language
    ["promo", "brochure wording (nestled, breathtaking, boasts, in the heart of)", /\b(?:nestled|breathtaking|must-visit|boasts?|in the heart of|bustling|world-class|renowned for|stunning|picturesque)\b/gi, 0, false],
    ["promo", "stock praise words", /\b(?:cutting[- ]edge|state[- ]of[- ]the[- ]art|game[- ]chang\w+|groundbreaking|transformative|seamless(?:ly)?|holistic(?:ally)?|multi-?faceted|myriad|intricate|meticulous(?:ly)?)\b/gi, 0, false],
    ["promo", "stock phrases (delve, pave the way, shed light, in the realm of)", /\bdelv(?:e|es|ed|ing)\b|\bin the realm of\b|\bpav(?:e|es|ed|ing) the way\b|\bshed(?:s|ding)? light on\b|\bparadigm shift\b|\bbridg(?:e|es|ed|ing) the (?:research )?gap\b|\bat the intersection of\b|\bin recent years\b/gi, 0, false],
    ["promo", "leverage / harness / unlock / foster / spearhead", /\b(?:leverag(?:e|es|ed|ing)|harness(?:es|ed|ing)?|unlock(?:s|ed|ing)?|foster(?:s|ed|ing)?|spearhead(?:s|ed|ing)?|navigat(?:e|es|ed|ing) the (?:complexit\w+|landscape|challenges))\b/gi, 0, false],

    // Vague sourcing
    ["sources", "vague attribution (experts say, industry reports)", /\b(?:industry (?:reports|experts|leaders|observers)|experts (?:say|argue|believe|agree)|observers (?:note|say)|some (?:critics|argue|say)|many (?:believe|consider|argue)|it is (?:widely |often )?(?:believed|said|considered|argued)|studies (?:show|suggest|have shown))\b/gi, 0, false],

    // Filler, signposting and wrap-ups
    ["filler", "it is important / worth noting", /\bit(?:['’]s| is) (?:important|worth|crucial|essential|vital) to (?:note|mention|remember|highlight|emphasi[sz]e|recogni[sz]e)\b|\bit should be noted\b|\bneedless to say\b|\bno (?:discussion|overview|account) (?:of|would be) .{0,40}complete\b/gi, 0, false],
    ["filler", "closing summary (In conclusion, Overall, In essence)", /(?:^|[.!?]\s+|\n)(?:in (?:summary|conclusion|essence)|overall|to (?:sum up|summari[sz]e)|ultimately|in short),/gi, 0, false],
    ["filler", "announcing what comes next", /\b(?:let me|allow me to|I would like to|I want to) (?:explain|highlight|emphasi[sz]e|take a moment|share why)\b/gi, 0, false],

    // Stacked transitions and variation
    ["transitions", "Moreover / Furthermore / Additionally / Notably used more than once", /(?:^|[.!?]\s+|\n)(?:moreover|furthermore|additionally|in addition|notably|importantly|significantly),/gi, 1, false],
    ["transitions", "two or more 'from X to Y' ranges", /\bfrom [a-z][a-z' -]{2,34} to [a-z][a-z' -]{2,34}\b/gi, 1, false],
    ["triplets", "three or more lists of exactly three single words", /\b[a-z]{3,}, [a-z]{3,},? and [a-z]{3,}\b/gi, 2, false],

    // Narrating the work, and hedging about what was available
    ["process", "narrating the process (after reviewing, upon closer analysis, based on the information provided)", /\b(?:after (?:carefully |thoroughly )?(?:reviewing|analy[sz]ing|examining|considering)|upon (?:closer |further |careful )?(?:review|analysis|inspection|reflection|examination)|based on (?:the|my) (?:information|details|text|documents?|sources?|context) (?:provided|available|given|supplied)|having (?:carefully )?(?:reviewed|analy[sz]ed|considered))\b/gi, 0, false],
    ["hedge", "hedging about sources or missing detail (limited information, I could not find, details are scarce)", /\b(?:(?:limited|scarce|little|no) (?:information|details?|sources?|data) (?:is |are )?(?:available|provided|found)|I (?:could not|couldn['’]t|was unable to|cannot|can['’]t) (?:find|verify|confirm)\b|not (?:widely|publicly|readily) (?:documented|available|known)|while (?:specific )?details (?:are|remain) (?:limited|scarce|unclear))/gi, 0, false],
    ["connection", "a vague claim of connection (resonates with me, deeply connected, aligns with my values)", /\b(?:resonates? (?:deeply |strongly )?with (?:me|my)|(?:deeply|strongly|personally) (?:connected|drawn|aligned)|aligns? (?:closely |perfectly |well )?with my (?:values|goals|passion|mission|vision|aspirations)|a (?:deep|strong|personal) (?:connection|affinity) (?:to|with))\b/gi, 0, false],
    ["agent", "things that talk or act like people (tells a story, speaks volumes, paints a picture)", /\b(?:tells? (?:a|the) (?:story|tale)|speaks? volumes|paints? (?:a|the) (?:vivid |clear |rich |compelling )?picture|(?:data|numbers|results) (?:tell|show|reveal) us)\b/gi, 0, false],
    ["importance", "despite its X, it faces challenges", /\bdespite (?:these|its|the|such) [^.?!]{0,60}\b(?:challenges|setbacks|obstacles|limitations)\b[^.?!]{0,40}\b(?:continues?|remains?|persists?|thrives?)\b/gi, 0, false],
    ["shape", "a label line that only sums up (Key takeaways:, Summary:, Final thoughts)", /(?:^|\n)\s*(?:key (?:takeaways?|points|highlights)|summary|final thoughts|in a nutshell|the bottom line|conclusion)\s*:/gi, 0, true],

    // Cover letter and message clichés (not from the Wikipedia guide)
    ["cliche", "I am writing to express my interest / I am excited / passionate / thrilled", /\bI am writing to (?:express|apply|submit)\b|\bI (?:am|['’]m) (?:so |truly |deeply |very |really )?(?:excited|passionate|thrilled|delighted|eager)\b|\bpassionate about\b|\bproven track record\b/gi, 0, false],

    // Style
    ["style", "em dash", new RegExp(EM, "g"), 0, false],
    ["style", "spaced en dash used as a dash", new RegExp(" " + EN + " ", "g"), 0, false],
    ["style", "bold, headings or markdown in prose", /\*\*[^*\n]+\*\*|^#{1,6}\s|__[^_\n]+__/gm, 0, true],
    ["style", "invisible or non-breaking space characters", /[\u200B\u200C\u200D\u2060\uFEFF\u00A0]/g, 0, false],
    ["style", "curly quotation marks or apostrophes", /[\u201C\u201D\u2018\u2019]/g, 0, false],
    ["style", "emoji", /\p{Extended_Pictographic}/gu, 0, true],
    ["style", "bullet list inside a letter or message", /^\s*(?:[-*•]|\d+[.)])\s+\S/gm, 0, true],

    // Communication meant for the person who ran the prompt
    ["chatbot", "chatbot opener or sign-off", /(?:^|\n)\s*(?:certainly|sure|absolutely|of course|great question)[!,.]|\bI hope this (?:helps|finds)\b|\blet me know if you (?:would like|need|want)\b|\bwould you like me to\b|\bas an AI\b|\bas a language model\b|\bhere['’]?s (?:a |the |your )(?:draft|revised|updated|polished|cover letter)\b/gi, 0, false],
    ["chatbot", "placeholder left in square brackets", /\[(?:your|insert|company|name|hiring|recipient|date|position|role|job|title)[^\]\n]{0,40}\]/gi, 0, false],
    ["chatbot", "knowledge-cutoff disclaimer", /\bas of my (?:last|knowledge|training)\b/gi, 0, false],
    ["markup", "citation or tracking residue", /\bturn\d+(?:search|view|news)\d+\b|utm_source=chatgpt|\boaicite\b|\bcontentReference\b|:contentReference\[/gi, 0, false],
  ];

  const GROUPS = {
    importance: "states importance instead of showing it",
    tail: "a comment tacked on the end of a clause",
    contrast: "'not just X, but Y' contrasts",
    promo: "brochure or marketing wording",
    sources: "vague attribution",
    filler: "filler, signposting or a closing summary",
    transitions: "stacked transitions or ranges",
    triplets: "lists of three by habit",
    cliche: "stock cover letter phrases",
    style: "style tells",
    process: "narrating the work instead of giving the result",
    hedge: "hedging about what was available",
    connection: "vague claims of connection",
    agent: "things that act like people",
    shape: "summary-shaped labels",
    chatbot: "chatbot leftovers",
    markup: "markup residue",
  };

  const norm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ");

  function check(text, opts) {
    const o = opts || {};
    const t = String(text || "");
    const own = norm(Array.isArray(o.own) ? o.own.join("\n") : o.own);
    const findings = [];
    for (const [group, label, re, allowed, proseOnly] of PATTERNS) {
      if (proseOnly && o.prose === false) continue;
      const rx = new RegExp(re.source, re.flags);
      const hits = [];
      let m;
      while ((m = rx.exec(t))) {
        // A phrase the person already wrote, or the posting used, is theirs to keep.
        const phrase = norm(m[0]).replace(/^[.!?\s,]+/, "").replace(/[,\s]+$/, "");
        if (own && phrase.length >= 5 && group !== "style" && group !== "chatbot" && group !== "markup" && own.includes(phrase)) { if (m.index === rx.lastIndex) rx.lastIndex++; continue; }
        hits.push({ at: m.index, text: m[0] });
        if (m.index === rx.lastIndex) rx.lastIndex++;
      }
      if (hits.length > allowed) {
        const i = hits[0].at;
        findings.push({ group, label, count: hits.length, example: t.slice(Math.max(0, i - 30), i + 70).replace(/\s+/g, " ").trim() });
      }
    }
    return { ok: findings.length === 0, findings };
  }

  // One line per finding, ready to show next to a draft.
  function problems(text, opts) {
    return check(text, opts).findings.map((f) =>
      `reads as machine-written: ${f.label}${f.count > 1 ? ` (${f.count} times)` : ""}, for example “${f.example}”`);
  }

  // The avoid-list sent with every prompt. It teaches the pattern, not a word list to swap around.
  function rules() {
    return `

--- WRITING LIKE A PERSON ---
This applies to every word you write for a reader, in any language (the ideas carry over). The output format asked
for above still comes first: JSON stays JSON, a requested layout stays as requested.
Readers and editors spot machine-written text by these patterns. Avoid them:
1. Importance and legacy talk. Do not announce that something is significant, pivotal, vital, a testament or a
   turning point; show what happened instead. No "stands as", "serves as a testament", "plays a vital role",
   "underscores", "a pivotal moment", "lasting impact", "a broader movement", "continues to captivate".
2. A comment tacked on the end of a sentence with an -ing phrase ("..., emphasizing the importance of ...",
   "..., reflecting the continued relevance of ...", "..., highlighting ...").
3. "Not just X but Y", "not only ... but also", "it is not about X, it is about Y".
4. Lists of three by habit. Give as many items as the facts have, and often that is one or two.
5. Brochure and marketing words: vibrant, breathtaking, nestled, rich tapestry, in the heart of, world-class,
   cutting-edge, seamless, robust, holistic, leverage, foster, passionate, thrilled.
6. Vague sources: "experts say", "industry reports", "many believe". Name the source, or leave the claim out.
7. Filler and signposting: "it is important to note", "worth mentioning", announcing what you are about to say, and a
   closing paragraph that repeats the text ("In conclusion", "Overall", "In essence").
8. Stacked transitions (Moreover, Furthermore, Additionally, Notably) and "from X to Y" ranges that are not real
   ranges. Do not swap in synonyms just to avoid repeating a word; repeat the plain word.
9. Em dashes, and spaced en dashes used as dashes. Use a comma, a colon, brackets or a full stop.
10. Formatting in prose: no bold, headings, bullets or emoji in a letter, message or answer unless a list was asked for.
11. Chatbot leftovers: no "Certainly!", "I hope this helps", "As an AI", offers to revise, notes to the reader, or
    placeholders in square brackets.
12. Narrating the work: "after reviewing", "upon closer analysis", "based on the information provided". Give the
    result, not the steps taken to reach it.
13. Hedging about what was available: "limited information is available", "I could not find", "details are scarce".
    Work from what you were given, and say plainly only what is truly missing.
14. Vague claims of connection: "resonates with me", "deeply connected to", "aligns with my values". Name the actual
    reason: the work, the problem, the thing done.
15. Things that act like people: "the data tells a story", "the numbers speak volumes", "paints a picture".
16. A shape that repeats itself: an opening that previews, paragraphs all the same length, and a last paragraph that
    restates the first. Let each paragraph be as long as its content, and end on the last real point.
17. Labels that only summarise ("Key takeaways:", "Summary:", "Final thoughts"), and "Despite these challenges, it
    continues to ..." endings.
18. Curly quotation marks and apostrophes, and invisible or non-breaking space characters. Use plain ' and " and
    ordinary spaces.
Instead: be specific (the system, the decision, what changed, who relied on it). Use plain verbs: "I built", not
"I was responsible for leveraging". Mix short and long sentences the way a person does. Say less, and stop when
the point is made.`;
  }

  // The person's own style, measured, plus short passages of their real writing to match. Empty if there is none.
  function voiceBlock(o) {
    const style = String((o && o.styleText) || "").trim();
    const ex = ((o && o.excerpts) || []).map((x) => String(x || "").trim()).filter(Boolean);
    if (!style && !ex.length) return "";
    return `

--- how the candidate writes (match this) ---
${style ? "Measured from their own writing:\n" + style + "\n" : ""}${ex.length ? "\nPassages of their own writing, as examples of rhythm and word choice. Never reuse a sentence from them:\n" + ex.map((x, i) => `${i + 1}. ${x}`).join("\n\n") + "\n" : ""}
Match their sentence length mix, how their sentences begin, their spelling, punctuation and level of formality. If
they never use a word or a construction, do not use it. Where this and the general rules disagree, their real habits
win, except that em dashes are never used.`;
  }

  const api = { PATTERNS, GROUPS, check, problems, rules, voiceBlock };
  root.HumanVoice = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
