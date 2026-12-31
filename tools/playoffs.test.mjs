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

const { playoffLines, clinchState, buildBracket, playoffRange, PLAYOFF_ROUNDS, PLAYOFF_SPOTS, DEFAULT_PLAYOFF_POINTS } =
  (0, eval)(`(() => {
    ${constant("PLAYOFF_SPOTS")} ${constant("DEFAULT_PLAYOFF_POINTS")}
    ${html.match(/^const PLAYOFF_ROUNDS = \[[\s\S]*?\n\];/m)[0]}
    ${slice("clinchState")} ${slice("playoffLines")} ${slice("ownershipMap")}
    ${slice("playoffWinner")} ${slice("divisionalPairs")} ${slice("buildBracket")} ${slice("playoffRange")}
    return { playoffLines, clinchState, buildBracket, playoffRange, PLAYOFF_ROUNDS, PLAYOFF_SPOTS, DEFAULT_PLAYOFF_POINTS };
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
assert.equal(clinchState("*"), "bye", "* is the bye, on top of the division");
assert.equal(clinchState("y"), "berth", "y is a wild card, not a division");
assert.equal(clinchState("x"), "berth", "x is a berth of either kind");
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

// ---- the bracket, against the real 2025 postseason ----
const seeded = (name, list) => ({ name, teams: list.map((team, i) => ({ team, seed: i + 1 })) });
const DENV = "Denver Broncos", NE = "New England Patriots", JAX = "Jacksonville Jaguars",
      PIT = "Pittsburgh Steelers", HOU = "Houston Texans", LAC = "Los Angeles Chargers",
      SEA = "Seattle Seahawks", PHI = "Philadelphia Eagles", CAR = "Carolina Panthers",
      LAR = "Los Angeles Rams", GB = "Green Bay Packers";
const field = [seeded("AFC", [DENV, NE, JAX, PIT, HOU, BUF, LAC]),
               seeded("NFC", [SEA, CHI, PHI, CAR, LAR, SF, GB])];
const real = [
  round("wildcard", [game(LAR, CAR, 34, 31), game(GB, CHI, 27, 31), game(BUF, JAX, 27, 24),
                     game(SF, PHI, 23, 19), game(LAC, NE, 3, 16), game(HOU, PIT, 30, 6)]),
  round("divisional", [game(BUF, DENV, 30, 33), game(SF, SEA, 6, 41), game(HOU, NE, 16, 28), game(LAR, CHI, 20, 17)]),
  round("conference", [game(NE, DENV, 10, 7), game(LAR, SEA, 27, 31)]),
  round("superbowl", [game(SEA, NE, 29, 13)]),
];
const names = m => m.sides.map(t => t.team || t.tbd);
const played = buildBracket(field, real);
// Denver drew the 6 seed, not a fixed slot: that is the reseeding at work.
assert.deepEqual(played.confs[0].divisional.map(names), [[DENV, BUF], [NE, HOU]]);
assert.deepEqual(played.confs[1].divisional.map(names), [[SEA, SF], [CHI, LAR]]);
assert.deepEqual(names(played.superbowl), [NE, SEA]);
assert.equal(played.superbowl.winner.team, SEA);

// Before a ball is thrown: real wild card matchups, described slots after that.
const open = PLAYOFF_ROUNDS.map(r => ({ ...r, games: [] }));
const early = buildBracket(field, open);
assert.deepEqual(early.confs[0].wildcard.map(names), [[NE, LAC], [JAX, BUF], [PIT, HOU]]);
assert.deepEqual(names(early.confs[0].divisional[0]), [DENV, "Lowest seed left"]);
assert.deepEqual(names(early.superbowl), ["AFC champion", "NFC champion"]);
assert.equal(buildBracket([field[0]], open), null, "half a field draws nothing");

// ---- points in play ----
const span = (t, tr, rds = open) => { const r = playoffRange(field, rds, roster(t, tr), ["P"], PTS).P; return [r.min, r.max]; };
assert.deepEqual(span([NE], []), [0, 10], "a treasure can win all four rounds or none");
assert.deepEqual(span([DENV], []), [1, 10], "the bye is a point already in hand");
assert.deepEqual(span([], [LAC]), [0, 4], "a trash pick pays once, or never if it wins it all");
assert.deepEqual(span([NYJ], [NYJ]), [0, 0], "a team outside the field has nothing in play");
// Two treasures in one conference meet before the Super Bowl, so 10 + 10 is not
// on offer. Seeds 1 and 2 can meet as late as the conference game (10 + 1 + 2);
// seeds 2 and 3 winning through always draw each other a round earlier (10 + 1).
assert.deepEqual(span([DENV, NE], []), [1, 13]);
assert.deepEqual(span([NE, JAX], []), [0, 11]);
// First-round opponents, one of each: a win pays both, a loss pays neither.
assert.deepEqual(span([NE], [LAC]), [0, 11]);
// Two trash picks playing each other: the loser pays, so 1 is guaranteed.
assert.deepEqual(span([], [NE, LAC]), [1, 5]);
// As rounds are played the range closes, and ends exactly on the scored total.
assert.deepEqual(span([NE], [], [real[0], ...open.slice(1)]), [1, 10]);
for (const [t, tr] of [[[NE, SEA], [CHI, BUF]], [[DENV], [NE]], [[LAR], [PIT, SEA]]]) {
  const total = playoffLines(real, field, roster(t, tr), ["P"], PTS).P.total;
  assert.deepEqual(span(t, tr, real), [total, total], "a finished bracket agrees with the scoreboard");
}

console.log("PASS — playoff scoring (rounds, trash eliminations, the 1-seed bye, clinch letters)");
