import { randomUUID } from "node:crypto";
import type { Collection } from "mongodb";

export type AdminNote = {
  _id: string;
  adminId: string;
  text: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date;
};

export function noteText(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 2000) {
    throw Object.assign(new Error("Enter a note between 1 and 2,000 characters."), { status: 400 });
  }
  return value.trim();
}

export function noteId(value: unknown) {
  if (typeof value !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)) {
    throw Object.assign(new Error("Invalid note ID."), { status: 400 });
  }
  return value;
}

export function adminNotes(collection: Collection<AdminNote>, adminId: string) {
  const active = { adminId, deletedAt: { $exists: false } } as const;
  return {
    list: () => collection.find(active).project({ adminId: 0 }).sort({ createdAt: -1, _id: -1 }).toArray(),
    async create(text: unknown) {
      const now = new Date();
      const note: AdminNote = { _id: randomUUID(), adminId, text: noteText(text), createdAt: now, updatedAt: now };
      await collection.insertOne(note);
      const { adminId: _adminId, ...publicNote } = note;
      return publicNote;
    },
    async update(id: unknown, text: unknown) {
      const note = await collection.findOneAndUpdate(
        { ...active, _id: noteId(id) }, { $set: { text: noteText(text), updatedAt: new Date() } },
        { returnDocument: "after", projection: { adminId: 0 } }
      );
      if (!note) throw Object.assign(new Error("Note not found."), { status: 404 });
      return note;
    },
    async remove(id: unknown) {
      const result = await collection.updateOne(
        { ...active, _id: noteId(id) }, { $set: { deletedAt: new Date(), updatedAt: new Date() } }
      );
      if (!result.matchedCount) throw Object.assign(new Error("Note not found."), { status: 404 });
    }
  };
}
