import assert from "node:assert/strict";
import test from "node:test";
import { unreadLeft } from "../../components/features/message-read/model";

// p2.1 — the badge loses the messages just marked as read, without a reload and never below zero.
test("the unread badge follows the messages marked as read since the server's count", () => {
  assert.equal(unreadLeft(3, 0), 3);
  assert.equal(unreadLeft(3, 2), 1);
  assert.equal(unreadLeft(3, 3), 0);
  assert.equal(unreadLeft(2, 5), 0);
  assert.equal(unreadLeft(undefined, 0), 0);
});
