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
