// What a swap banks, in both places that compute it: the app's own sync and the
// hourly job. They write the same Firestore fields, so if they disagreed the
// scoreboard would flip between two totals depending on which ran last.
//
// The bug this guards against: a team first swapped after Week 12 banked only
// Weeks 7-12, leaving Weeks 1-6 on its active row, where they were scored under
// the category it had just moved into.
//
// Run: node tools/swap-banking.test.mjs
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const app = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const job = readFileSync(new URL("../scripts/sync-scores.js", import.meta.url), "utf8");
function slice(src, name) {
  const at = src.indexOf(`async function ${name}(`);
  const start = at > -1 ? at : src.indexOf(`function ${name}(`);
  assert.ok(start > -1, `${name} not found`);
  let i = src.indexOf("{", start), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
}

const windows = {
  "Weeks 1-6":  { DAL: [2, 4], LV: [3, 3], GB: [4, 2], NE: [5, 1] },
  "Weeks 7-12": { DAL: [3, 3], LV: [2, 4], GB: [2, 3], NE: [1, 5] },
};
const season = { DAL: [5, 10], LV: [6, 9], GB: [8, 7], NE: [9, 6] };

const { computeEspnSync } = (0, eval)(`(() => {
  const fetchTeamData = async () => (${JSON.stringify(Object.fromEntries(
    Object.entries(season).map(([t, [w, l]]) => [t, { w, l }])))});
  ${slice(app, "bankedRecord")} ${slice(app, "computeAdjustedRecords")} ${slice(app, "computeEspnSync")}
  return { computeEspnSync }; })()`);
const { recomputeLocked, computeAdjusted } = (0, eval)(`(() => {
  ${slice(job, "bankedRecord")} ${slice(job, "recomputeLocked")} ${slice(job, "computeAdjusted")}
  return { recomputeLocked, computeAdjusted }; })()`);

// DAL and LV: first swapped after Week 12. GB and NE: swapped after Week 6 and
// back again after Week 12, so their second row starts at Week 7.
const roster = { Kevin: {
  treasures: { active: [["LV", "wk12"], ["GB", "wk12"]],
               locked: [["DAL", 0, 0, "Weeks 7-12"], ["GB", 0, 0, "Weeks 1-6"], ["NE", 0, 0, "Weeks 7-12"]] },
  trash:     { active: [["DAL", "wk12"], ["NE", "wk12"]],
               locked: [["LV", 0, 0, "Weeks 7-12"], ["NE", 0, 0, "Weeks 1-6"], ["GB", 0, 0, "Weeks 7-12"]] },
} };
const res = await computeEspnSync(2026, roster, ["Kevin"], windows);
assert.deepEqual(res.roster.Kevin.treasures.locked,
  [["DAL", 5, 7, "Weeks 7-12"], ["GB", 4, 2, "Weeks 1-6"], ["NE", 1, 5, "Weeks 7-12"]]);
assert.deepEqual(res.roster.Kevin.trash.locked,
  [["LV", 5, 7, "Weeks 7-12"], ["NE", 5, 1, "Weeks 1-6"], ["GB", 2, 3, "Weeks 7-12"]]);
assert.deepEqual(res.records, { DAL: [0, 3], LV: [1, 2], GB: [2, 2], NE: [3, 0] },
  "active rows hold only what came after the last swap");

// The hourly job must land on exactly the same numbers.
const asDoc = r => Object.fromEntries(Object.entries(r).map(([p, s]) => [p, Object.fromEntries(
  ["treasures", "trash"].map(k => [k, {
    active: s[k].active.map(([team, swap]) => ({ team, swap })),
    locked: s[k].locked.map(([team, w, l, period]) => ({ team, w, l, period })) }]))]));
const jobRoster = recomputeLocked(asDoc(roster), windows);
assert.deepEqual(jobRoster, asDoc(res.roster), "app and job bank the same rows");
assert.deepEqual(computeAdjusted(season, jobRoster), res.records, "app and job agree on active records");

// Results that failed to load must leave stored rows alone, not zero them.
const stored = { Kevin: { treasures: { active: [], locked: [{ team: "DAL", w: 5, l: 7, period: "Weeks 7-12" }] },
                          trash: { active: [], locked: [] } } };
assert.deepEqual(recomputeLocked(stored, { "Weeks 1-6": {}, "Weeks 7-12": {} }), stored);

console.log("PASS — swap banking (first swap at Week 12, two swaps, app and job agree)");
