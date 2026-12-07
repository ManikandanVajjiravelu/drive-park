/**
 * Copy for the host's "new booking" notification and email.
 *
 * Pure and tested: the wording is the only thing a host reads before opening the app, and
 * the IST window formatting is easy to get subtly wrong (midnight boundaries, UTC input).
 */

const IST = "Asia/Kolkata";

export type HostBookingNoticeInput = {
  slotName: string;
  area: string | null;
  /** Driver's plate, when they picked a vehicle. */
  plate: string | null;
  startsAtIso: string;
  endsAtIso: string;
  totalRupees: number;
};

export type HostBookingNotice = {
  title: string;
  body: string;
  /** Template data for the email; the subject lives in the template registry. */
  email: {
    slotName: string;
    area?: string;
    plate?: string;
    window: string;
    total: string;
  };
};

/** "Mon 08 Dec" + "09:00–11:00", always in IST regardless of the server's timezone. */
export function formatIstWindow(startsAtIso: string, endsAtIso: string): string {
  const start = new Date(startsAtIso);
  const end = new Date(endsAtIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return "";

  const day = new Intl.DateTimeFormat("en-GB", {
    timeZone: IST,
    weekday: "short",
    day: "2-digit",
    month: "short",
  }).format(start);
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: IST,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${day} · ${clock.format(start)}–${clock.format(end)}`;
}

export function hostBookingNotice(input: HostBookingNoticeInput): HostBookingNotice {
  const window = formatIstWindow(input.startsAtIso, input.endsAtIso);
  const who = input.plate ? input.plate : "A driver";
  const where = input.area ? `${input.slotName} (${input.area})` : input.slotName;
  const total = `₹${input.totalRupees.toFixed(2)}`;

  return {
    title: "New booking",
    body: `${who} booked ${where}${window ? ` · ${window}` : ""} · ${total}`,
    email: {
      slotName: input.slotName,
      area: input.area ?? undefined,
      plate: input.plate ?? undefined,
      window,
      total,
    },
  };
}
