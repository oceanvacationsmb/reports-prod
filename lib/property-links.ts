import type { SessionUser } from "./types";
import { sameProperty } from "./reporting/report-options";

type Score = [display: string, reviews: number, source?: "external"];
type Listing = {
  key: string;
  title: string;
  bluepillow?: { id: string; score?: Score };
  vio?: { id: number; score?: Score };
  guesty: string;
  airbnb: string;
  vrbo: number;
  expedia: number;
  google: string;
  googleDirect?: string;
  airScore: Score;
  googleScore: Score;
  groupScore: Score;
};

// Snapshot of public pages. The Expedia Group sites showed identical scores on this date.
const checked = "2026-12-15";
const listings: Listing[] = [
  {
    key: "MB - 4765", title: "4765",
    bluepillow: { id: "68125c9f1a0d3c624bffe78f", score: ["10.0/10", 1] },
    vio: { id: 91319671, score: ["9.9/10", 141] },
    guesty: "68db1a857335e2001983e6d5", airbnb: "766876459045678268",
    vrbo: 3206502, expedia: 90762433,
    google: "ChkQl8nFkuq_8KAJGg0vZy8xMW1zOXIxdjI4EAI",
    airScore: ["4.96/5", 141], googleScore: ["5.0/5", 143],
    groupScore: ["10/10", 1]
  },
  {
    key: "MB - 2000", title: "2000",
    bluepillow: { id: "68125c9f1a0d3c624bffe792" },
    vio: { id: 116977319 },
    guesty: "68db1a8a7335e2001983e8be", airbnb: "771759241241911457",
    vrbo: 3206554, expedia: 90762706,
    google: "ChkQ4__w44eE6bRRGg0vZy8xMXo2bTNidHpyEAI",
    airScore: ["4.78/5", 83], googleScore: ["4.8/5", 83],
    groupScore: ["9.6/10", 83, "external"]
  },
  {
    key: "MB - 209/5112", title: "5112",
    guesty: "6938c594c45135001d4d025c", airbnb: "1558829204723401571",
    vrbo: 3206591, expedia: 90762879,
    google: "ChoQurKxq8qoxffIARoNL2cvMTF5M3pfbnBkahAC",
    airScore: ["4.85/5", 13], googleScore: ["5.0/5", 2],
    groupScore: ["10/10", 1]
  },
  {
    key: "MB - 7500", title: "7500",
    bluepillow: { id: "68125c9f1a0d3c624bffe790", score: ["8.0/10", 4] },
    guesty: "68db1a8377268a002104280b", airbnb: "766827435246995384",
    vrbo: 3206533, expedia: 90762586,
    google: "ChkQjfT2u-ye2dkcGg0vZy8xMXkzel9yODloEAI",
    airScore: ["4.76/5", 94], googleScore: ["4.0/5", 8],
    groupScore: ["8.0/10", 4]
  },
  {
    key: "GCSSB - 204-2D", title: "204-2D",
    guesty: "68db1a86479709001feb4658", airbnb: "768372319968106198",
    vrbo: 3206587, expedia: 90762867,
    google: "ChkQ2dCFw7Lm26tIGg0vZy8xMXlzNXY2cF96EAI",
    airScore: ["4.78/5", 55], googleScore: ["4.0/5", 4],
    groupScore: ["8.0/10", 4]
  },
  {
    key: "MB - 209/5113", title: "5113",
    guesty: "68db1a89479709001feb4778", airbnb: "768386707538006309",
    vrbo: 3206573, expedia: 90762796,
    google: "ChoQsP-Ij-WxvKOlARoNL2cvMTF6eGhyN2t6bhAC",
    googleDirect: "ChoQm4bVlLyL9PLpARoNL2cvMTFfMHlxMjhtNRAC",
    airScore: ["4.9/5", 51], googleScore: ["5.0/5", 10],
    groupScore: ["10/10", 5]
  }
];

function linksFor(item: Listing) {
  const links: { channel: string; url: string; score?: Score }[] = [
    { channel: "Airbnb", url: `https://www.airbnb.com/rooms/${item.airbnb}`, score: item.airScore },
    { channel: "Vrbo", url: `https://www.vrbo.com/${item.vrbo}`, score: item.groupScore },
    { channel: "Expedia", url: `https://www.expedia.com/Hotel.h${item.expedia}.Hotel-Information`, score: item.groupScore },
    { channel: "Google", url: `https://www.google.com/travel/hotels/entity/${item.google}`, score: item.googleScore },
    { channel: "Ocean Vacations", url: `https://oceanvacationsmb.guestybookings.com/en/properties/${item.guesty}` }
  ];
  if (item.googleDirect) links.push({ channel: "Google · Direct booking",
    url: `https://www.google.com/travel/hotels/entity/${item.googleDirect}` });
  links.push({ channel: "Travelocity", score: item.groupScore,
    url: `https://www.travelocity.com/Hotel.h${item.expedia}.Hotel-Information` });
  if (item.bluepillow) links.push({ channel: "Bluepillow", score: item.bluepillow.score,
    url: `https://www.bluepillow.com/search/${item.bluepillow.id}?dest=bpex&cat=Apartment&p_id=589dff337c00cb10c8dae765&language=en` });
  if (item.vio) links.push({ channel: "Vio", score: item.vio.score,
    url: `https://www.vio.com/Hotel/Search?hotelId=${item.vio.id}&openHotelDetails=1` });
  return { title: item.title, checked, links };
}

export type PropertyLinks = ReturnType<typeof linksFor>;

export function ownerPropertyLinks(user: Pick<SessionUser, "role" | "ownerId">, portal: {
  owner: { id: string; name: string };
  calendarProperties: { name: string }[];
}) {
  if (user.role !== "owner" || !user.ownerId || user.ownerId !== portal.owner.id ||
      portal.owner.name.trim().toUpperCase() !== "GHO REVOCABLE TRUST") return [];
  return listings.filter(item => portal.calendarProperties.some(({ name }) =>
    sameProperty(name, item.key) || sameProperty(name, item.key.split(" - ")[1])
  )).map(linksFor).sort((a, b) => a.title.localeCompare(b.title));
}
