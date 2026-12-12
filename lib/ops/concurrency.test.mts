import test from "node:test";
import assert from "node:assert/strict";
import { applyLineOps, checkVersion, type BatchLine } from "./concurrency.ts";

const lines: BatchLine[] = [
  {
    id: "line-1",
    version: 3,
    description: "Install",
    kind: "install",
    quantity: 1,
    unitPriceCents: 40000,
    taxable: true,
  },
];

test("missing version is 400 and a stale version is 409", () => {
  assert.deepEqual(checkVersion(3, undefined), {
    ok: false,
    status: 400,
    code: "version_required",
  });
  assert.deepEqual(checkVersion(3, 2), {
    ok: false,
    status: 409,
    code: "version_conflict",
  });
  assert.deepEqual(checkVersion(3, 3), { ok: true });
});

test("batch update bumps the line version and rejects a mismatch", () => {
  const ok = applyLineOps(lines, 7, 7, [
    { op: "update", id: "line-1", version: 3, description: "Install — revised" },
  ]);
  assert.equal(ok.ok, true);
  if (!ok.ok) return;
  assert.equal(ok.lines[0].description, "Install — revised");
  assert.equal(ok.lines[0].version, 4);
  assert.equal(lines[0].description, "Install");

  const stale = applyLineOps(lines, 7, 7, [
    { op: "update", id: "line-1", version: 2, description: "nope" },
  ]);
  assert.equal(stale.ok, false);
  if (stale.ok) return;
  assert.equal(stale.status, 409);
  assert.equal(stale.code, "version_conflict");
});

test("batch add and remove are atomic with the project version", () => {
  const changed = applyLineOps(
    lines,
    7,
    6,
    [{ op: "add", description: "Delivery", kind: "delivery", quantity: 1, unitPriceCents: 7500 }],
  );
  assert.equal(changed.ok, false);
  if (changed.ok) return;
  assert.equal(changed.code, "version_conflict");

  const next = applyLineOps(lines, 7, 7, [
    { op: "add", id: "line-2", description: "Delivery", kind: "delivery", quantity: 1, unitPriceCents: 7500 },
    { op: "remove", id: "line-1", version: 3 },
  ]);
  assert.equal(next.ok, true);
  if (!next.ok) return;
  assert.equal(next.lines.length, 1);
  assert.equal(next.lines[0].id, "line-2");
  assert.equal(next.lines[0].version, 1);
});
