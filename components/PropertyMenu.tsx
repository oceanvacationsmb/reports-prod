"use client";

import { useState } from "react";
import { Building2, ExternalLink } from "lucide-react";
import type { PropertyLinks } from "@/lib/property-links";

export function PropertyMenu({ properties }: { properties: PropertyLinks[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="dashboard-nav-group property-menu">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Building2 size={18} aria-hidden="true" /><span>My Property</span>
      </button>
      {open && properties.map(({ title, checked, links, more }) => (
        <details key={title} name="owner-property">
          <summary>{title}</summary>
          <ListingLinks links={links} />
          {more?.length > 0 && <details>
            <summary>More sites ({more.length})</summary>
            <small>These sites may share listings and reviews.</small>
            <ListingLinks links={more} />
          </details>}
          <small>Last checked <time dateTime={checked}>{checked}</time></small>
        </details>
      ))}
    </div>
  );
}

function ListingLinks({ links }: { links: PropertyLinks["links"] }) {
  return links.map(({ channel, url, score }) => (
    <a key={url} href={url} target="_blank" rel="noopener noreferrer">
      <span>{channel} <ExternalLink size={12} aria-hidden="true" /></span>
      {score && <>
        <strong>{score[0]}</strong>
        <small>{score[1]} {score[2] && "external "}{score[1] === 1 ? "review" : "reviews"}</small>
      </>}
    </a>
  ));
}
