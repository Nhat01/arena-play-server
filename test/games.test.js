import { test } from "node:test";
import assert from "node:assert/strict";
import { getGame, listGames } from "../src/games/index.js";
import { normalizeRound } from "../src/room.js";

test("memorymatch: cau hinh hop le, hoan thanh khi ghep du cap", () => {
   assert.ok(listGames().some((g) => g.id === "memorymatch"));

   const r = normalizeRound({ game: "memorymatch", options: { pairs: 999 } });
   assert.equal(r.options.pairs, 30); // kep trong [6, 30]

   const g = getGame("memorymatch");
   const config = g.buildConfig(r.options, 42);
   assert.equal(config.seed, 42);
   assert.equal(config.pairs, 30);
   assert.equal(g.isComplete(29, config), false);
   assert.equal(g.isComplete(30, config), true);
   // Khong the ghep 30 cap trong 1 giay.
   assert.equal(g.maxScore(config, 1000), 5);
   assert.equal(g.maxScore(config, 60_000), 30);

   // Ho tro che do qua vong bang hoan thanh.
   const rc = normalizeRound({
      game: "memorymatch",
      passMode: "completion",
      options: { pairs: 10 },
   });
   assert.equal(rc.passMode, "completion");
   assert.equal(rc.options.pairs, 10);
});

test("flowfree: chuan hoa bien the va gioi han kich thuoc luoi", () => {
   assert.ok(listGames().some((g) => g.id === "flowfree"));

   const square = normalizeRound({
      game: "flowfree",
      options: { variant: "square", gridSize: 99, levels: 99 },
   });
   assert.equal(square.options.variant, "square");
   assert.equal(square.options.gridSize, 8);
   assert.equal(square.options.levels, 8);

   const cube = normalizeRound({
      game: "flowfree",
      options: { variant: "cube", gridSize: 99 },
   });
   assert.equal(cube.options.variant, "cube");
   assert.equal(cube.options.gridSize, 4); // lap phuong gioi han 4x4

   const fallback = normalizeRound({
      game: "flowfree",
      options: { variant: "tam-giac" },
   });
   assert.equal(fallback.options.variant, "square");

   const g = getGame("flowfree");
   const config = g.buildConfig(cube.options, 7);
   assert.equal(config.seed, 7);
   assert.equal(config.variant, "cube");
   assert.equal(g.isComplete(2, config), false);
   assert.equal(g.isComplete(3, config), true);
   assert.equal(g.maxScore(config, 1000), 2); // 1s / 1s + 1, bi gioi han boi levels = 3
   assert.equal(g.maxScore({ ...config, levels: 8 }, 5000), 6); // 5s / 1s + 1
});

test("flowfree: ho tro passMode completion", () => {
   const r = normalizeRound({
      game: "flowfree",
      passMode: "completion",
      options: { variant: "bridge", levels: 3 },
   });
   assert.equal(r.passMode, "completion");
   assert.equal(r.options.variant, "bridge");
});

test("blockblast: chuan hoa targetScore va gridSize, hoan thanh dung muc tieu", () => {
   assert.ok(listGames().some((g) => g.id === "blockblast"));

   const r = normalizeRound({
      game: "blockblast",
      passMode: "completion",
      options: { targetScore: 2500, gridSize: 99 },
   });
   assert.equal(r.options.targetScore, 2500);
   assert.equal(r.options.gridSize, 10);
   assert.equal(r.passMode, "completion");

   assert.throws(
      () =>
         normalizeRound({
            game: "blockblast",
            passMode: "completion",
            options: { targetScore: null },
         }),
      /game_no_completion/,
   );
   const endless = normalizeRound({
      game: "blockblast",
      options: { targetScore: null },
   });
   assert.equal(endless.passMode, "rank");

   const g = getGame("blockblast");
   const cfg = g.buildConfig(r.options, 9);
   assert.equal(g.isComplete(2499, cfg), false);
   assert.equal(g.isComplete(2500, cfg), true);
});

test("game2048: chuan hoa moc targetTile va kiem tra hoan thanh theo roundLines", () => {
   assert.ok(listGames().some((g) => g.id === "game2048"));

   const r = normalizeRound({
      game: "game2048",
      passMode: "completion",
      options: { targetTile: 1000, gridSize: 4 },
   });
   assert.equal(r.options.targetTile, 1024);
   assert.equal(r.passMode, "completion");

   const g = getGame("game2048");
   const cfg = g.buildConfig(r.options, 123);
   assert.equal(g.isComplete(12000, cfg, { roundLines: 512 }), false);
   assert.equal(g.isComplete(12000, cfg, { roundLines: 1024 }), true);
   assert.equal(g.extraValidate({ lines: 1024 }), null);
   assert.equal(g.extraValidate({ lines: -1 }), "invalid_tile");
});

test("slidingpuzzle: chuan hoa levels va gridSize, hoan thanh du so man", () => {
   assert.ok(listGames().some((g) => g.id === "slidingpuzzle"));

   const r = normalizeRound({
      game: "slidingpuzzle",
      passMode: "completion",
      options: { levels: 99, gridSize: 99 },
   });
   assert.equal(r.options.levels, 8);
   assert.equal(r.options.gridSize, 5);
   assert.equal(r.passMode, "completion");

   const g = getGame("slidingpuzzle");
   const cfg = g.buildConfig(r.options, 55);
   assert.equal(g.isComplete(7, cfg), false);
   assert.equal(g.isComplete(8, cfg), true);
});

test("schulte: chuan hoa levels va gridSize, hoan thanh du N*N*levels so", () => {
   assert.ok(listGames().some((g) => g.id === "schulte"));

   const r = normalizeRound({
      game: "schulte",
      passMode: "completion",
      options: { levels: 99, gridSize: 99 },
   });
   assert.equal(r.options.levels, 6);
   assert.equal(r.options.gridSize, 7);
   assert.equal(r.passMode, "completion");

   const g = getGame("schulte");
   const cfg = g.buildConfig(r.options, 12);
   assert.equal(g.isComplete(6 * 49 - 1, cfg), false);
   assert.equal(g.isComplete(6 * 49, cfg), true);
});

test("oddoneout: chuan hoa mode va targetCount", () => {
   assert.ok(listGames().some((g) => g.id === "oddoneout"));

   const r = normalizeRound({
      game: "oddoneout",
      passMode: "completion",
      options: { targetCount: 999, mode: "invalid" },
   });
   assert.equal(r.options.targetCount, 60);
   assert.equal(r.options.mode, "mixed");
   assert.equal(r.passMode, "completion");

   const g = getGame("oddoneout");
   const cfg = g.buildConfig(r.options, 88);
   assert.equal(g.isComplete(59, cfg), false);
   assert.equal(g.isComplete(60, cfg), true);
});

test("chimptest: chuan hoa levels va startCount", () => {
   assert.ok(listGames().some((g) => g.id === "chimptest"));

   const r = normalizeRound({
      game: "chimptest",
      passMode: "completion",
      options: { levels: 99, startCount: 1 },
   });
   assert.equal(r.options.levels, 10);
   assert.equal(r.options.startCount, 3);
   assert.equal(r.passMode, "completion");

   const g = getGame("chimptest");
   const cfg = g.buildConfig(r.options, 77);
   assert.equal(g.isComplete(9, cfg), false);
   assert.equal(g.isComplete(10, cfg), true);
});

test("tangram: chuan hoa levels va hoan thanh du so man", () => {
   assert.ok(listGames().some((g) => g.id === "tangram"));

   const r = normalizeRound({
      game: "tangram",
      passMode: "completion",
      options: { levels: 99 },
   });
   assert.equal(r.options.levels, 6);
   assert.equal(r.passMode, "completion");

   const g = getGame("tangram");
   const cfg = g.buildConfig(r.options, 66);
   assert.equal(g.isComplete(5, cfg), false);
   assert.equal(g.isComplete(6, cfg), true);
});
