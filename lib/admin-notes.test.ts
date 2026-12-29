import assert from "node:assert/strict";
import { test } from "node:test";
import type { Collection } from "mongodb";
import { adminNotes, noteId, noteText, type AdminNote } from "./admin-notes";

function memoryCollection() {
  const rows: AdminNote[] = [];
  const matches = (row: AdminNote, filter: { adminId: string; _id?: string }) =>
    row.adminId === filter.adminId && !row.deletedAt && (!filter._id || row._id === filter._id);
  const project = (row: AdminNote) => { const { adminId: _adminId, ...note } = row; return { ...note }; };
  const collection = {
    find(filter: { adminId: string }) {
      return { project: () => ({ sort: () => ({ toArray: async () => rows.filter((row) => matches(row, filter)).slice().reverse().map(project) }) }) };
    },
    async insertOne(row: AdminNote) { rows.push({ ...row }); },
    async findOneAndUpdate(filter: { adminId: string; _id: string }, update: { $set: Partial<AdminNote> }) {
      const row = rows.find((item) => matches(item, filter));
      if (!row) return null;
      Object.assign(row, update.$set);
      return project(row);
    },
    async updateOne(filter: { adminId: string; _id: string }, update: { $set: Partial<AdminNote> }) {
      const row = rows.find((item) => matches(item, filter));
      if (row) Object.assign(row, update.$set);
      return { matchedCount: row ? 1 : 0 };
    }
  } as unknown as Collection<AdminNote>;
  return { collection, rows };
}

test("notes persist across store instances and retain multiline text", async () => {
  const { collection } = memoryCollection();
  const note = await adminNotes(collection, "admin-a").create("  1670: Forms incomplete\nRequest W-9  ");
  assert.equal(note.text, "1670: Forms incomplete\nRequest W-9");
  assert.equal("adminId" in note, false);
  assert.deepEqual(await adminNotes(collection, "admin-a").list(), [note]);
});

test("editing updates only the chosen note and preserves its creation date", async () => {
  const { collection } = memoryCollection();
  const store = adminNotes(collection, "admin-a");
  const first = await store.create("1670: Forms incomplete");
  const second = await store.create("120-14: Forms incomplete");
  const edited = await store.update(first._id, "1670: W-9 received");
  assert.equal(edited.text, "1670: W-9 received");
  assert.deepEqual(edited.createdAt, first.createdAt);
  assert.equal((await store.list()).find((note) => note._id === second._id)?.text, second.text);
});

test("another admin cannot list, edit, or remove private notes", async () => {
  const { collection } = memoryCollection();
  const owner = adminNotes(collection, "admin-a");
  const note = await owner.create("Private reminder");
  const other = adminNotes(collection, "admin-b");
  assert.deepEqual(await other.list(), []);
  await assert.rejects(other.update(note._id, "Changed"), { status: 404 });
  await assert.rejects(other.remove(note._id), { status: 404 });
  assert.equal((await owner.list())[0].text, "Private reminder");
});

test("removal hides a note without destroying the stored record", async () => {
  const { collection, rows } = memoryCollection();
  const store = adminNotes(collection, "admin-a");
  const note = await store.create("Finished");
  await store.remove(note._id);
  assert.deepEqual(await store.list(), []);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].deletedAt instanceof Date);
  await assert.rejects(store.update(note._id, "Changed"), { status: 404 });
});

test("blank, oversized, and non-text notes are rejected", () => {
  for (const value of ["", "  \n ", "x".repeat(2001), null, {}, 123]) {
    assert.throws(() => noteText(value), { status: 400 });
  }
  assert.equal(noteText("x".repeat(2000)).length, 2000);
});

test("invalid note IDs are rejected before writing", async () => {
  const { collection, rows } = memoryCollection();
  const store = adminNotes(collection, "admin-a");
  for (const id of [null, "", "not-a-note", { $ne: "" }]) {
    assert.throws(() => noteId(id), { status: 400 });
    await assert.rejects(store.remove(id), { status: 400 });
  }
  assert.deepEqual(rows, []);
});
