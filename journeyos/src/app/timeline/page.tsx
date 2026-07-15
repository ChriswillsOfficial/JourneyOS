import type { Metadata } from "next";
import TimelineClient from "./ui";

// Admin lead-timeline lookup (spec §5.5). Auth via src/middleware.ts (basic auth).

export const metadata: Metadata = {
  title: "Lead timeline — JourneyOS",
  robots: { index: false, follow: false },
};

export default function TimelinePage() {
  return <TimelineClient />;
}
