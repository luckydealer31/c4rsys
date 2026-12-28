import type { ReactNode } from "react";

import clipboardData from "./gentleface/clipboard-data.svg?raw";
import { MotionIcon, type MotionName } from "./motion/MotionIcon";

/** Line icons of the interface (24×24, stroke = current color). Drawn here to avoid a
 * dependency; the set is a PROPOSAL until a design exists. */
const PATHS: Record<string, ReactNode> = {
  // Small actions of a row (decision of 11.11.2026): edit, archive, restore, delete, save, cancel.
  edit: <path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3zM14.5 7.5l3 3" />,
  archive: (
    <>
      <rect x="3" y="4" width="18" height="5" rx="1" />
      <path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4" />
    </>
  ),
  restore: <path d="M4 12a8 8 0 1 0 2.6-5.9M4 4v5h5" />,
  trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6L6 18" />,
  // A wheel with its tyre: the tyre fitting. A drawing of ours until the customer chooses one.
  tyres: (
    <>
      <circle cx="12" cy="12" r="9.5" />
      <circle cx="12" cy="12" r="5.5" />
      <circle cx="12" cy="12" r="1.2" />
      <path d="M12 6.5v3.2M12 14.3v3.2M6.5 12h3.2M14.3 12h3.2" />
    </>
  ),
  // A chain taken apart: to break the link of a service with its rental.
  unlink: (
    <path d="M18.8 12.3l1.7-1.7a5 5 0 0 0-7.1-7.1l-1.7 1.7M5.2 11.7l-1.7 1.7a5 5 0 0 0 7.1 7.1l1.7-1.7M8 2v3M2 8h3M16 19v3M19 16h3" />
  ),
  companies: (
    <>
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18" />
    </>
  ),
  finance: (
    <>
      <rect x="2" y="6" width="20" height="12" rx="2" />
      <circle cx="12" cy="12" r="3" />
      <path d="M6 9v.01M18 15v.01" />
    </>
  ),
  people: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
      <path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6" />
    </>
  ),
  orders: (
    <>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h3" />
    </>
  ),
  rentals: (
    <>
      {/* A hanging sign «RENT» (decision of 24.10.2026). */}
      <circle cx="12" cy="3" r="1" />
      <path d="M12 3.5L5 9M12 3.5L19 9" />
      <rect x="2.5" y="9" width="19" height="11" rx="1.5" />
      <text
        x="12"
        y="17"
        textAnchor="middle"
        fontSize="6.6"
        fontWeight="700"
        fontFamily="system-ui, sans-serif"
        fill="currentColor"
        stroke="none"
      >
        RENT
      </text>
    </>
  ),
  garage: (
    <>
      {/* A car seen from the side (decision of 24.10.2026). */}
      <path d="M2 16v-3l2-1 2.5-4h8l3.5 4 3 .8V16" />
      <path d="M6.5 8l-1.5 4h14" />
      <circle cx="7" cy="16.5" r="2" />
      <circle cx="17" cy="16.5" r="2" />
      <path d="M2 16h3M9 16h6M19 16h3" />
    </>
  ),
  documents: (
    <>
      {/* A sheet with a folded corner. */}
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4M9 12h6M9 16h6" />
    </>
  ),
  tasks: (
    <>
      {/* A checklist: a tick and two lines. */}
      <path d="M4 7l2 2 4-4M13 7h7M4 15h3M13 15h7" />
      <rect x="4" y="13" width="4" height="4" rx="1" />
    </>
  ),
  trips: (
    <>
      {/* A route with two points (decision Д-10). */}
      <circle cx="6" cy="18" r="2.5" />
      <circle cx="18" cy="6" r="2.5" />
      <path d="M8.5 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5" />
    </>
  ),
  invitations: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 7l9 6 9-6" />
    </>
  ),
  logout: <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  moon: <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />,
  auto: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  card: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M7 9h5M7 13h10M7 16h7" />
    </>
  ),
  exit: <path d="M9 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3M14 8l4 4-4 4M18 12H8" />,
  plus: <path d="M12 5v14M5 12h14" />,
  inspections: (
    <>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 4V3h6v1M9 13l2 2 4-4" />
    </>
  ),
  dashboards: (
    <>
      <rect x="3" y="3" width="8" height="10" rx="1.5" />
      <rect x="13" y="3" width="8" height="6" rx="1.5" />
      <rect x="13" y="11" width="8" height="10" rx="1.5" />
      <rect x="3" y="15" width="8" height="6" rx="1.5" />
    </>
  ),
  back: <path d="M19 12H5M11 6l-6 6 6 6" />,
  // The way back from what was opened over a record: the animated arrow of Gentleface (below);
  // this drawing only names it (customer's decision of 17.12.2026).
  undo: <path d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />,
  // A document put to be recognised (§ 25.9.4, stage 5).
  upload: <path d="M12 16V4M7 9l5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />,
  search: <path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.9-3.9" />,
  // To unfold what stands under a line and to fold it back: two chevrons (customer's remark of
  // 24.11.2026).
  expand: <path d="M6 6l6 6 6-6M6 13l6 6 6-6" />,
  collapse: <path d="M6 11l6-6 6 6M6 18l6-6 6 6" />,
};

/** Still icons of Gentleface (https://gentleface.com, MIT licensed), kept as downloaded: the
 * 16 px drawing filled with the current colour. The customer chose the clipboard with a chart
 * for the menu item "Productivity" (decision of 16.11.2026). */
const DOWNLOADED: Record<string, string> = { productivity: clipboardData };

/** Animated icons of Gentleface: they play when the pointer comes to their menu item. The
 * wallet stands for "Finance" (decision of 11.11.2026), the gear for "Settings", the bell for
 * the notifications, the box for the warehouse and the wrench for the service (decisions of
 * 16.11.2026). */
const MOVING: Record<string, MotionName> = {
  finance: "wallet",
  settings: "settings",
  bell: "bell",
  warehouse: "box",
  service: "wrench",
  // The buttons that break, delete and leave (customer's decision of 04.12.2026).
  unlink: "unlink",
  trash: "trash",
  logout: "logout",
  exit: "logout",
  calendar: "calendar",
  // The way back from the history of a record (customer's decision of 17.12.2026).
  undo: "undo",
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const moving = MOVING[name];
  if (moving) return <MotionIcon name={moving} size={size} />;
  const downloaded = DOWNLOADED[name];
  if (downloaded) {
    const markup = downloaded.replace(
      'width="16" height="16"',
      `class="icon" width="${size}" height="${size}" aria-hidden="true"`,
    );
    return <span style={{ display: "inline-flex" }} dangerouslySetInnerHTML={{ __html: markup }} />;
  }
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}
