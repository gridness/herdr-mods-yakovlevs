// node --test tests/: tab-drag Drag Protocol helpers.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canDropNewSpace,
  canDropOnSpace,
  readActiveDrag,
  readDropTarget,
  sameDropTarget,
  withAlpha,
} from "../mods/sheet-side-tree/drag.js";

test("readActiveDrag and readDropTarget validate Drag Protocol payloads", () => {
  assert.equal(readActiveDrag(null), null);
  assert.equal(readActiveDrag({}), null);
  const drag = { id: "d1", tabId: "t1", spaceId: "s1", machine: null, label: "zsh", tabCount: 2, outsideBar: true };
  assert.deepEqual(readActiveDrag(drag), drag);

  const target = { dragId: "d1", kind: "space", spaceId: "s2" };
  assert.deepEqual(readDropTarget(target, "d1"), target);
  assert.equal(readDropTarget(target, "other"), null);
  assert.equal(readDropTarget(null, "d1"), null);
});

test("canDropOnSpace allows same-machine different spaces only", () => {
  const localDrag = { id: "d1", spaceId: "s1", machine: null, tabCount: 1 };
  assert.equal(canDropOnSpace(localDrag, { id: "s1", machine: null }), false);
  assert.equal(canDropOnSpace(localDrag, { id: "s2", machine: null }), true);
  assert.equal(canDropOnSpace(localDrag, { id: "s3", machine: "vps" }), false);

  const remoteDrag = { id: "d2", spaceId: "vps/s1", machine: "vps", tabCount: 2 };
  assert.equal(canDropOnSpace(remoteDrag, { id: "vps/s2", machine: "vps" }), true);
  assert.equal(canDropOnSpace(remoteDrag, { id: "s2", machine: null }), false);
});

test("canDropNewSpace requires multiple tabs and matching machine", () => {
  const single = { id: "d1", spaceId: "s1", machine: null, tabCount: 1 };
  const multi = { id: "d2", spaceId: "s1", machine: "vps", tabCount: 2 };
  assert.equal(canDropNewSpace(single), false);
  assert.equal(canDropNewSpace(multi), true);
  assert.equal(canDropNewSpace(multi, "vps"), true);
  assert.equal(canDropNewSpace(multi, null), false);
});

test("sameDropTarget and withAlpha handle edge cases", () => {
  assert.equal(sameDropTarget(null, null), true);
  assert.equal(sameDropTarget({ dragId: "d1", kind: "new-space", machine: null }, { dragId: "d1", kind: "new-space" }), true);
  assert.equal(sameDropTarget({ dragId: "d1", kind: "space", spaceId: "s2" }, { dragId: "d1", kind: "space", spaceId: "s3" }), false);

  assert.equal(withAlpha("#3b82f6", "24"), "#3b82f624");
  assert.equal(withAlpha("#3b82f6ff", "20"), "#3b82f620");
});
