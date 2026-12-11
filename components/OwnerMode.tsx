"use client";

import { ArrowLeftRight, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { OwnerPortal } from "@/components/OwnerPortal";
import type { SessionUser } from "@/lib/types";

export function OwnerMode({ user, owners }: {
  user: SessionUser;
  owners: { id: string; name: string; archived: boolean }[];
}) {
  const [ownerId, setOwnerId] = useState("");
  const index = owners.findIndex((owner) => owner.id === ownerId);
  const selected = owners[index];

  return <>
    <header className="owner-mode-controls">
      <Link href="/dashboard" className="secondary-action"><ArrowLeftRight size={16} /> Admin Mode</Link>
      <label>Viewing as
        <select value={ownerId} onChange={(event) => setOwnerId(event.target.value)}>
          <option value="">Choose owner</option>
          {owners.map((owner) => <option key={owner.id} value={owner.id}>
            {owner.name}{owner.archived ? " — Archived" : ""}
          </option>)}
        </select>
      </label>
      <button className="icon-button" type="button" aria-label="Previous owner" disabled={index <= 0}
        onClick={() => setOwnerId(owners[index - 1].id)}><ChevronLeft size={18} /></button>
      <button className="icon-button" type="button" aria-label="Next owner" disabled={index >= owners.length - 1}
        onClick={() => setOwnerId(owners[index + 1].id)}><ChevronRight size={18} /></button>
      <span>Read-only preview</span>
    </header>
    {selected && <OwnerPortal key={selected.id} user={user} readOnlyOwnerId={selected.id} />}
  </>;
}
