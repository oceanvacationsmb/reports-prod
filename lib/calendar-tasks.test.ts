import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { taskMutation, taskPeopleMutation } from "./calendar-tasks";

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
  it("forwards supported pictures and the selected added-by name", () => {
    const image = { name: "task.jpg", dataUrl: "data:image/jpeg;base64,/9j/2Q==" };
    const result = taskMutation({ action: "create", task: { ...task, mediaFiles: [image] } });
    assert.deepEqual(result.body, { ...task, mediaFiles: [image] });
    assert.throws(() => taskMutation({ action: "create", task: { ...task, mediaFiles: [{ ...image, dataUrl: "data:image/svg+xml;base64,AAAA" }] } }));
    assert.throws(() => taskMutation({ action: "create", task: { ...task, mediaFiles: Array(7).fill(image) } }));
    assert.throws(() => taskMutation({ action: "create", task: { ...task, mediaFiles: [{ ...image, dataUrl: `data:image/jpeg;base64,${"A".repeat(150001)}` }] } }));
    assert.throws(() => taskMutation({ action: "edit", id, task: { ...task, mediaFiles: [image] } }));
  });
  it("uses the shared people-management endpoints without arbitrary URL access", () => {
    assert.deepEqual(taskPeopleMutation({ action: "addPerson", kind: "vendors", name: " New person " }), { path: "/api/calendar-task-vendors", method: "POST", body: { name: "New person" } });
    assert.equal(taskPeopleMutation({ action: "addPerson", kind: "creators", name: "Ocean" }).path, "/api/calendar-task-creators");
    assert.deepEqual(taskPeopleMutation({ action: "renameCreator", id, name: "Updated" }), { path: `/api/calendar-task-creators/${id}`, method: "PATCH", body: { name: "Updated" } });
    assert.equal(taskPeopleMutation({ action: "deleteCreator", id }).method, "DELETE");
    assert.throws(() => taskPeopleMutation({ action: "addPerson", kind: "../secrets", name: "x" }));
    assert.throws(() => taskPeopleMutation({ action: "renameCreator", id: "../bad", name: "x" }));
  });
});
