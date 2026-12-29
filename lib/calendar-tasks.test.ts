import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { taskMutation } from "./calendar-tasks";

const id = "735bc3ef-c333-4ecb-b207-e8dc0a94dac6";
const task = { listingId: "guesty-id", propertyName: "120-14", taskText: "Review forms", assigneeName: "Ashley", createdByName: "Ocean" };
describe("shared-calendar task bridge", () => {
  it("uses existing calendar create and edit contracts", () => {
    assert.deepEqual(taskMutation({ action: "create", task }), { path: "/api/calendar-tasks", method: "POST", body: task });
    assert.deepEqual(taskMutation({ action: "edit", id, task }), { path: `/api/calendar-tasks/${id}`, method: "PATCH", body: task });
  });
  it("does not confuse completion with permanent deletion", () => {
    assert.equal(taskMutation({ action: "complete", id }).path, `/api/calendar-tasks/${id}`);
    assert.equal(taskMutation({ action: "delete", id }).path, `/api/calendar-tasks/${id}?hard=true`);
  });
  it("rejects path injection, blank tasks, unexpected fields and unknown actions", () => {
    assert.throws(() => taskMutation({ action: "delete", id: "../../secrets" }));
    assert.throws(() => taskMutation({ action: "create", task: { ...task, taskText: " " } }));
    assert.throws(() => taskMutation({ action: "create", task, origin: "https://other.example" }));
    assert.throws(() => taskMutation({ action: "submit", id }));
  });
});
