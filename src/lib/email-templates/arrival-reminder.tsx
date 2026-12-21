import * as React from "react";

import {
  Body,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Preview,
  Section,
  Text,
} from "@react-email/components";
import type { TemplateEntry } from "./registry";

interface ArrivalReminderProps {
  /** Passed for traceability; never rendered (no reservation internals in email). */
  reservationId?: string;
  slotName?: string;
  /** Neighbourhood-scale area only — never the full address or access instructions. */
  area?: string;
  startTime?: string;
}

const ArrivalReminderEmail = ({
  slotName = "your parking space",
  area,
  startTime,
}: ArrivalReminderProps) => (
  <Html lang="en" dir="ltr">
    <Head />
    <Preview>Your Usop parking starts soon</Preview>
    <Body style={main}>
      <Container style={container}>
        <Text style={brand}>USOP</Text>
        <Heading style={h1}>Your parking starts soon</Heading>
        <Text style={text}>
          Your booking at <strong>{slotName}</strong>
          {area ? ` (${area})` : ""} starts{startTime ? ` at ${startTime}` : " soon"}.
        </Text>

        {startTime ? (
          <Section style={card}>
            <Text style={rowStrong}>Starts: {startTime}</Text>
          </Section>
        ) : null}

        <Hr style={hr} />
        <Text style={text}>Show your entry pass when you arrive.</Text>
        <Text style={footer}>
          You are receiving this because you have an upcoming Usop booking.
        </Text>
      </Container>
    </Body>
  </Html>
);

export const template = {
  component: ArrivalReminderEmail,
  subject: (data: Record<string, string>) => {
    const slot = typeof data?.slotName === "string" ? data.slotName.trim() : "";
    const start = typeof data?.startTime === "string" ? data.startTime.trim() : "";
    if (slot && start) return `Reminder: ${slot} starts at ${start}`;
    if (slot) return `Reminder: your booking at ${slot} starts soon`;
    return "Reminder: your Usop booking starts soon";
  },
  displayName: "Arrival reminder",
  previewData: {
    reservationId: "00000000-0000-0000-0000-000000000001",
    slotName: "Anna Nagar Covered Bay",
    area: "Anna Nagar West, Chennai",
    startTime: "29 Jul 2026, 9:00 AM",
  },
} satisfies TemplateEntry;

export default ArrivalReminderEmail;

// Same palette as the other Usop email templates (booking-confirmation.tsx); these are
// email HTML styles, not app design tokens.
const main = { backgroundColor: "#ffffff", fontFamily: "Arial, sans-serif" };
const container = { padding: "24px 25px", maxWidth: "560px" };
const brand = {
  fontSize: "13px",
  letterSpacing: "2px",
  fontWeight: "bold" as const,
  color: "#443A78",
  margin: "0 0 12px",
};
const h1 = {
  fontSize: "22px",
  fontWeight: "bold" as const,
  color: "#2A2438",
  margin: "0 0 16px",
};
const text = {
  fontSize: "14px",
  color: "#55575d",
  lineHeight: "1.6",
  margin: "0 0 16px",
};
const card = {
  backgroundColor: "#FAF6EF",
  borderRadius: "10px",
  padding: "16px 18px",
  margin: "0 0 8px",
};
const rowStrong = {
  fontSize: "15px",
  color: "#443A78",
  fontWeight: "bold" as const,
  margin: "0",
};
const hr = { borderColor: "#eeeae3", margin: "20px 0" };
const footer = { fontSize: "12px", color: "#999999", margin: "28px 0 0" };
