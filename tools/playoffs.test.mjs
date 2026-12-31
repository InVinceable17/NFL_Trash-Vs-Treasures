// Tests for playoff scoring: what each round pays, who it pays, and the cases
// that are easy to get backwards — a trash pick scoring for losing, the 1-seed
// bye, and a projected seed that must not pay out before the round is played.
//
// Pure logic only — no network. Run: node tools/playoffs.test.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const SRC = process.env.TT_INDEX || fileURLToPath(new URL("../index.html", import.meta.url));
const html = readFileSync(SRC, "utf8");

function slice(name) {
  const start = html.indexOf(`function ${name}(`);
  assert.ok(start > -1, `${name} not found in ${SRC}`);
  let i = html.indexOf("{", start), depth = 0;
  for (; i < html.length; i++) {
    if (html[i] === "{") depth++;
    else if (html[i] === "}") { depth--; if (depth === 0) return html.slice(start, i + 1); }
  }
  throw new Error(`unbalanced braces in ${name}`);
}
function constant(name) {
  const m = html.match(new RegExp(`^const ${name} = ([^;]+);`, "m"));
  assert.ok(m, `const ${name} not found in ${SRC}`);
  return `const ${name} = ${m[1]};`;
}

const { playoffLines, clinchState, PLAYOFF_ROUNDS, PLAYOFF_SPOTS, DEFAULT_PLAYOFF_POINTS } =
  (0, eval)(`(() => {
    ${constant("PLAYOFF_SPOTS")} ${constant("DEFAULT_PLAYOFF_POINTS")}
    ${html.match(/^const PLAYOFF_ROUNDS = \[[\s\S]*?\n\];/m)[0]}
    ${slice("clinchState")} ${slice("playoffLines")}
    return { playoffLines, clinchState, PLAYOFF_ROUNDS, PLAYOFF_SPOTS, DEFAULT_PLAYOFF_POINTS };
  })()`);

const PTS = DEFAULT_PLAYOFF_POINTS;

// ---- the shape the app ships with ----
assert.equal(PLAYOFF_SPOTS, 7, "seven teams per conference make the field");
assert.deepEqual(PLAYOFF_ROUNDS.map(r => r.week), [1, 2, 3, 5],
  "ESPN's postseason weeks skip 4, which is the Pro Bowl");
assert.deepEqual(PLAYOFF_ROUNDS.map(r => r.key), ["wildcard", "divisional", "conference", "superbowl"]);
assert.deepEqual([PTS.wildcard, PTS.divisional, PTS.conference, PTS.superbowl, PTS.bye], [1, 2, 3, 4, 1],
  "a deeper round pays more; the bye matches a wild card win");

// ---- clinchState ----
assert.equal(clinchState("z"), "division", "z marks a division locked up");
assert.equal(clinchState("y"), "division");
assert.equal(clinchState("x"), "berth", "x is a berth without the division");
assert.equal(clinchState("e"), "out", "e is eliminated");
assert.equal(clinchState(null), "live", "no letter means still in the hunt");
assert.equal(clinchState(""), "live");

// ---- helpers ----
const BUF = "Buffalo Bills", KC = "Kansas City Chiefs", DEN = "Denver Broncos",
      NYJ = "New York Jets", SF = "San Francisco 49ers", CHI = "Chicago Bears";
const game = (away, home, aS, hS, completed = true) =>
  ({ id: `${away}@${home}`, away, home, awayScore: aS, homeScore: hS, completed });
const round = (key, games) => ({ ...PLAYOFF_ROUNDS.find(r => r.key === key), games });
const picture = seeds => [{ name: "AFC", teams: Object.entries(seeds).map(([team, seed]) => ({ team, seed })) }];
const roster = (treasures, trash) => ({
  P: { treasures: { active: treasures.map(t => [t, null]), locked: [] },
       trash:     { active: trash.map(t => [t, null]),     locked: [] } },
});
const score = (rounds, pic, rost) => playoffLines(rounds, pic, rost, ["P"], PTS).P;

// ---- a treasure is paid for winning each round it survives ----
const deepRun = [
  round("wildcard",   [game(KC, BUF, 10, 24)]),     // BUF win
  round("divisional", [game(DEN, BUF, 13, 20)]),    // BUF win
  round("conference", [game(BUF, SF, 27, 20)]),     // BUF win
  round("superbowl",  [game(BUF, CHI, 31, 17)]),    // BUF win
];
const champ = score(deepRun, picture({ [BUF]: 2 }), roster([BUF], []));
assert.equal(champ.total, 1 + 2 + 3 + 4, "a treasure winning all four rounds banks 10");
assert.deepEqual(champ.rows.map(r => r.label), ["Wild Card", "Divisional", "Conference", "Super Bowl"]);

// ---- a trash pick is paid for losing, exactly once ----
// KC went out in the wild card round, so it scores that round and no other.
const trashEarly = score(deepRun, picture({ [KC]: 7 }), roster([], [KC]));
assert.equal(trashEarly.total, PTS.wildcard, "losing the wild card pays 1");
assert.equal(trashEarly.rows.length, 1, "an elimination can only happen once");

// ...and the deeper it got before going out, the more it pays.
const trashLate = score(deepRun, picture({ [CHI]: 1 }), roster([], [CHI]));
assert.equal(trashLate.total, PTS.superbowl, "losing the Super Bowl pays 4");

// A trash pick that WINS a round scores nothing for it.
assert.equal(score(deepRun, picture({ [BUF]: 2 }), roster([], [BUF])).total, 0,
  "a trash pick whose team keeps winning never banks anything");
// ...and a treasure that loses scores nothing either.
assert.equal(score(deepRun, picture({ [KC]: 7 }), roster([KC], [])).total, 0);

// ---- the 1-seed bye ----
const wildcardPlayed = [round("wildcard", [game(KC, DEN, 10, 24)])];
const bye = score(wildcardPlayed, picture({ [BUF]: 1 }), roster([BUF], []));
assert.equal(bye.total, PTS.bye, "a treasure on the 1 seed banks the bye");
assert.equal(bye.rows[0].round, "bye");
// The 2 seed plays that round like everyone else, so no bye.
assert.equal(score(wildcardPlayed, picture({ [BUF]: 2 }), roster([BUF], [])).total, 0);
// A trash pick on the 1 seed gets nothing — it did not lose, it just sat out.
assert.equal(score(wildcardPlayed, picture({ [BUF]: 1 }), roster([], [BUF])).total, 0,
  "the bye is a treasure's reward only");

// A seed is only a projection until the round is actually under way, so an
// unplayed bracket must pay nobody.
const notStarted = [round("wildcard", [game(KC, DEN, 0, 0, false)])];
assert.equal(score(notStarted, picture({ [BUF]: 1 }), roster([BUF], [])).total, 0,
  "a projected 1 seed does not pay out in December");

// ---- teams that miss the field, and ties ----
assert.equal(score(deepRun, picture({ [NYJ]: 12 }), roster([NYJ], [NYJ])).total, 0,
  "a team outside the field never appears in a playoff game, so it scores nothing");
const tied = [round("wildcard", [game(KC, BUF, 17, 17)])];
assert.equal(score(tied, picture({ [BUF]: 2, [KC]: 7 }), roster([BUF], [KC])).total, 0,
  "nobody wins or loses a tie, so neither side is paid");

// ---- several picks, and players with nothing ----
const mixed = playoffLines(deepRun, picture({ [BUF]: 2, [KC]: 7, [CHI]: 1 }), {
  Ann: { treasures: { active: [[BUF, null]], locked: [] }, trash: { active: [[KC, null]], locked: [] } },
  Bob: { treasures: { active: [[NYJ, null]], locked: [] }, trash: { active: [[CHI, null]], locked: [] } },
}, ["Ann", "Bob", "Ghost"], PTS);
assert.equal(mixed.Ann.total, 10 + PTS.wildcard, "Ann's champion plus her trash pick going out early");
assert.equal(mixed.Bob.total, PTS.superbowl, "Bob's trash pick lost the Super Bowl");
assert.deepEqual([mixed.Ghost.total, mixed.Ghost.rows.length], [0, 0],
  "a player with no roster entry scores zero rather than throwing");

// Locked rows are regular-season history and must not play in the postseason.
const withLocked = {
  P: { treasures: { active: [], locked: [[BUF, 3, 1, "Weeks 1-6"]] },
       trash:     { active: [], locked: [] } },
};
assert.equal(score(deepRun, picture({ [BUF]: 2 }), withLocked).total, 0,
  "a banked row is history, not an active playoff pick");

// Point values are the league's, not hard-coded: doubling them doubles the take.
const doubled = Object.fromEntries(Object.entries(PTS).map(([k, v]) => [k, v * 2]));
assert.equal(playoffLines(deepRun, picture({ [BUF]: 2 }), roster([BUF], []), ["P"], doubled).P.total, 20,
  "scoring reads the configured values");

console.log("PASS — playoff scoring (rounds, trash eliminations, the 1-seed bye, clinch letters)");
