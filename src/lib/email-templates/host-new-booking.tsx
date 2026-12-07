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

interface HostNewBookingProps {
  slotName?: string;
  area?: string;
  plate?: string;
  window?: string;
  total?: string;
}

const HostNewBookingEmail = ({
  slotName = "Your space",
  area,
  plate,
  window,
  total,
}: HostNewBookingProps) => (
  <Html lang="en" dir="ltr">
    <Head />
    <Preview>New booking on {slotName}</Preview>
    <Body style={main}>
      <Container style={container}>
        <Text style={brand}>USOP</Text>
        <Heading style={h1}>New booking</Heading>
        <Text style={text}>
          A driver just booked <strong>{slotName}</strong>
          {area ? ` (${area})` : ""}.
        </Text>

        <Section style={card}>
          {window ? <Text style={row}>{window}</Text> : null}
          {plate ? <Text style={row}>Vehicle: {plate}</Text> : null}
          {total ? <Text style={rowStrong}>{total}</Text> : null}
        </Section>

        <Hr style={hr} />
        <Text style={text}>
          Open My Bookings in the Usop app to see the driver, message them, or check the access
          instructions you set for this space.
        </Text>
        <Text style={footer}>You are receiving this because you own this space on Usop.</Text>
      </Container>
    </Body>
  </Html>
);

export const template = {
  component: HostNewBookingEmail,
  subject: (data: Record<string, string>) =>
    data?.slotName ? `New booking: ${data.slotName}` : "New booking on your Usop space",
  displayName: "Host: new booking",
  previewData: {
    slotName: "Anna Nagar Covered Bay",
    area: "Anna Nagar West, Chennai",
    plate: "TN01AB1234",
    window: "Tue 08 Dec · 09:00–11:00",
    total: "₹465.00",
  },
} satisfies TemplateEntry;

export default HostNewBookingEmail;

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
const row = { fontSize: "14px", color: "#2A2438", margin: "0 0 6px" };
const rowStrong = {
  fontSize: "15px",
  color: "#443A78",
  fontWeight: "bold" as const,
  margin: "8px 0 0",
};
const hr = { borderColor: "#eeeae3", margin: "20px 0" };
const footer = { fontSize: "12px", color: "#999999", margin: "28px 0 0" };
