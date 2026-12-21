import { describe, expect, it } from "vitest";
import * as React from "react";
import { render } from "@react-email/render";
import { template as arrivalTemplate } from "../src/lib/email-templates/arrival-reminder";
import { TEMPLATES } from "../src/lib/email-templates/registry";
import { formatReminderStartTime } from "../src/lib/reminders.server";

const SLOT = "Anna Nagar Covered Bay";
const AREA = "Anna Nagar West, Chennai";
const START = "21 Dec 2026, 8:30 pm";
const ADDRESS = "7 Secret Reminder Street";
const ACCESS = "Gate code 4821";

const subjectFn = TEMPLATES["arrival-reminder"].subject as (data: Record<string, string>) => string;
const reminderComponent = arrivalTemplate.component as React.ComponentType<Record<string, unknown>>;

describe("formatReminderStartTime", () => {
  it("formats the start time in IST the same way the booking email does", () => {
    const iso = "2026-12-21T15:00:00.000Z";
    const expected = new Date(iso).toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Kolkata",
    });
    expect(formatReminderStartTime(iso)).toBe(expected);
    expect(formatReminderStartTime(iso)).toContain("2026");
    expect(formatReminderStartTime(iso)).not.toBe("");
  });

  it("falls back to the raw value rather than an empty string", () => {
    expect(formatReminderStartTime("not-a-date")).toBe("not-a-date");
  });
});

describe("arrival-reminder email template", () => {
  it("is registered with a subject function alongside the existing templates", () => {
    expect(TEMPLATES["arrival-reminder"]).toBe(arrivalTemplate);
    expect(typeof TEMPLATES["arrival-reminder"].subject).toBe("function");
    expect(Object.keys(TEMPLATES)).toEqual(
      expect.arrayContaining(["arrival-reminder", "booking-confirmation", "host-new-booking"]),
    );
  });

  it("names the slot and start time in the subject and always returns non-empty text", () => {
    const full = subjectFn({ slotName: SLOT, startTime: START });
    expect(full).toContain(SLOT);
    expect(full).toContain(START);

    const slotOnly = subjectFn({ slotName: SLOT });
    expect(slotOnly).toContain(SLOT);
    expect(slotOnly.trim().length).toBeGreaterThan(0);

    const cases: Array<Record<string, string>> = [
      {},
      { slotName: "   ", startTime: "   " },
      { startTime: START },
    ];
    for (const data of cases) {
      const subject = subjectFn(data);
      expect(subject.trim().length).toBeGreaterThan(0);
    }
    // Empty/undefined data still produces the fallback, never "".
    expect(subjectFn(undefined as unknown as Record<string, string>).trim().length).toBeGreaterThan(
      0,
    );
  });

  it("renders slot name, area and start time, and never the full address or access instructions", async () => {
    const element = React.createElement(reminderComponent, {
      reservationId: "res-123",
      slotName: SLOT,
      area: AREA,
      startTime: START,
      // Deliberately passed as unknown extras: the template must ignore them.
      fullAddress: ADDRESS,
      accessInstructions: ACCESS,
    });

    const html = await render(element);
    const text = await render(element, { plainText: true });

    for (const output of [html, text]) {
      expect(output).toContain(SLOT);
      expect(output).toContain(AREA);
      expect(output).toContain(START);
      // Plain-text rendering uppercases headings; compare case-insensitively.
      expect(output.toLowerCase()).toContain("your parking starts soon");
      expect(output).toContain("Show your entry pass when you arrive.");
      expect(output).not.toContain(ADDRESS);
      expect(output).not.toContain(ACCESS);
      expect(output).not.toContain("res-123");
      expect(output).not.toContain("undefined");
    }
    expect(html.trim().length).toBeGreaterThan(0);
    expect(text.trim().length).toBeGreaterThan(0);
  });

  it("renders without optional fields", async () => {
    const html = await render(React.createElement(reminderComponent, {}));
    const text = await render(React.createElement(reminderComponent, {}), {
      plainText: true,
    });
    for (const output of [html, text]) {
      expect(output.toLowerCase()).toContain("your parking starts soon");
      expect(output).not.toContain("undefined");
      expect(output.trim().length).toBeGreaterThan(0);
    }
  });
});
