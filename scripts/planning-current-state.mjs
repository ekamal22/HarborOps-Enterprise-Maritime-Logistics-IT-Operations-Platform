// The CURRENT accepted-gate state that the planning documents must state, kept separate from the structural checks
// in check-planning-docs.mjs so each statement has a negative control. The statements here were verified against the
// authoritative closure records (G8, G9, G11/G12, G13, G15, G16 closures and the execution graph); when a gate is
// accepted later, this file and the documents change together, never one without the other.
//
// History: the checker used to require the literal phrases "G0-G12 and G16 are accepted" and "G13-G15 and G17-G24
// remain open". Both were true on 2026-11-08 and became false when G15 was accepted and G13 conditionally accepted on
// 2026-11-12. The documents were right and the checker was stale. These rules keep the same intent (the current
// accepted set is stated, G17 and later are not claimed) in the form the documents now use.

export const CURRENT_STATE_RULES = [
  {id: "status-accepted-set", doc: "status", test: t => /M0-M12\/G0-G12 and M16\/G16 are accepted and integrated/.test(t),
    message: "STATUS must state the accepted set G0-G12 and G16 in its current form"},
  {id: "status-m11-ledger", doc: "status", test: t => /\| \*\*M11 Delay rules and shipment exceptions\*\* \| \*\*G11 ACCEPTED, merged in PR #33\*\*/.test(t),
    message: "STATUS must show G11 accepted in the M11 ledger row"},
  {id: "status-m12-ledger", doc: "status", test: t => /\| \*\*M12 Shipment search and authorized export\*\* \| \*\*G12 ACCEPTED, merged in PR #33\*\*/.test(t),
    message: "STATUS must show G12 accepted in the M12 ledger row"},
  {id: "status-g13-conditional", doc: "status", test: t => /\| \*\*M13 [^|]*\*\* \| \*\*G13 conditionally accepted/.test(t),
    message: "STATUS must keep G13 conditionally accepted"},
  {id: "status-g15-accepted", doc: "status", test: t => /\| \*\*M15 [^|]*\*\* \| \*\*G15 and S25 ACCEPTED/.test(t),
    message: "STATUS must show G15 accepted"},
  {id: "status-g14-planned", doc: "status", test: t => /\| \*\*M14 [^|]*\*\* \| Planned \|/.test(t),
    message: "STATUS must keep M14 planned"},
  {id: "roadmap-accepted-set", doc: "roadmap", test: t => /G0-G12, G15 and G16 accepted and merged\. G13 remains conditionally accepted and merged/.test(t),
    message: "ROADMAP must state G0-G12, G15 and G16 accepted and G13 conditionally accepted"},
  {id: "roadmap-release-pending", doc: "roadmap", test: t => /G24 release acceptance remain pending/.test(t),
    message: "ROADMAP must keep G24 release acceptance pending"},
  {id: "contributors-accepted-set", doc: "contributors", test: t => /G0-G12, G15 and G16 are accepted and integrated\. G13 remains conditionally accepted/.test(t),
    message: "CONTRIBUTING must state the current accepted gate set"}
];

// G14, G17 (except as "accepted for integration") and every gate after G18 must never be stated as accepted in a current
// statement. G18 was accepted on
// 2026-12-24 with disclosed deviations; its required wording is in G18_CURRENT_STATEMENTS. Prerequisite lists ("G17
// accepted, G16 accepted" under an entry condition), conditions ("once G17 is accepted"), "accepted for integration"
// and quoted "NOT ACCEPTED" statements are not claims, so only affirmative forms are rejected: ACCEPTED or Accepted
// in a status position, "is/was/has been accepted", an acceptance date, or a granted or recorded acceptance.
export const FORBIDDEN_ACCEPTANCE_CLAIMS = [
  /\b[Gg](?:14|17|19|2[0-4])(?:-[Ss]25)? (?:ACCEPTED|Accepted)\b/,
  /(?<!\b(?:once|until|after|when|if|unless|before) )\b(?:G(?:14|17|19|2[0-4])(?:-S25)?|M(?:14|17|19|2[0-4])) (?:is |was |has been )accepted\b(?! for integration)/i,
  /\bG(?:14|17|19|2[0-4])(?:-S25)? accepted (?:on )?20\d\d/i,
  /\bG(?:14|17|19|2[0-4]) acceptance (?:was |is |has been )?(?:granted|recorded|given)\b/i,
  /\bM(?:14|17|19|2[0-4]) accepted\b/i
];

// The accepted G18 state, with its deviation, must stay stated wherever the current state is summarised.
const g18Accepted = /G18 accepted(?: on \d{4}-\d\d-\d\d)? with disclosed deviations[;,] (?:and )?integrated/i;
const g18Stale = /G18[^.\n]*not yet integrated/i;
const g18Deviation = /G18-S01-A01 (?:stays |is )?NOT MET/i;
export const G18_CURRENT_STATEMENTS = ["status", "roadmap", "readme", "acceptance"].flatMap(doc => [
  {id: "g18-accepted-" + doc, doc, test: t => g18Accepted.test(t) && !g18Stale.test(t)},
  {id: "g18-deviation-" + doc, doc, test: t => g18Deviation.test(t)}
]);

export function g18StatementProblems(documents) {
  return G18_CURRENT_STATEMENTS.filter(s => typeof documents[s.doc] !== "string" || !s.test(documents[s.doc])).map(s => `${s.id} is missing`);
}

export function currentStateProblems(documents) {
  const problems = [];
  for (const rule of CURRENT_STATE_RULES) {
    const text = documents[rule.doc];
    if (typeof text !== "string" || !rule.test(text)) problems.push(`${rule.id}: ${rule.message}`);
  }
  return problems;
}

export function forbiddenClaimProblems(files) {
  const problems = [];
  for (const [name, text] of Object.entries(files)) {
    for (const [index, line] of text.split("\n").entries())
      for (const pattern of FORBIDDEN_ACCEPTANCE_CLAIMS)
        if (pattern.test(line.replaceAll("NOT ACCEPTED", "not-a-claim").replaceAll("not accepted", "not-a-claim")))
          problems.push(`${name}:${index + 1} claims a later gate is accepted`);
  }
  return problems;
}

// The current G17 state is "accepted for integration" (2026-11-17), with two obligations still open: the separate signed
// S25-A03/F06 record and the P09 overhead work before G24. Until 2026-12-25 these rules required the literal phrase
// "G17 NOT ACCEPTED", which the integration decision had made false. An unqualified "G17 accepted" stays forbidden above.
const g17Integration = /G17 is accepted for integration/;
const g17Signature = /signed S25-A03\/F06 record is outstanding/;
const g17Overhead = /P09 overhead must be optimized and remeasured before G24/;
export const G17_CURRENT_STATEMENTS = ["status", "roadmap", "readme", "acceptance"].flatMap(doc => [
  {id: "g17-integration-" + doc, doc, test: t => g17Integration.test(t)},
  {id: "g17-signature-" + doc, doc, test: t => g17Signature.test(t)},
  {id: "g17-overhead-" + doc, doc, test: t => g17Overhead.test(t)}
]).concat([{id: "p09-qualified-pass", doc: "status", test: t => /QUALIFIED PASS/.test(t)}]);

export function g17StatementProblems(documents) {
  return G17_CURRENT_STATEMENTS.filter(s => typeof documents[s.doc] !== "string" || !s.test(documents[s.doc])).map(s => `${s.id} is missing`);
}

// The old "G17 NOT ACCEPTED" checkpoints stay in the documents as history. Each such line must start with "Historical",
// so that no reader takes it for the current state.
export function unlabelledG17DenialProblems(files) {
  const problems = [];
  for (const [name, text] of Object.entries(files))
    for (const [index, line] of text.split("\n").entries())
      if (/\bG17 (?:is |remains )?not accepted\b/i.test(line) && !/^(?:[-*>] )?\*\*Historical\b/.test(line.trim()))
        problems.push(`${name}:${index + 1} states that G17 is not accepted without a Historical label`);
  return problems;
}
