import type { Metadata } from "next";
import Shell from "@/components/Shell";
import WebinarClient from "./ui";

// Webinar funnel comparison report (v0.1). Server wrapper: shell + client half.

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Webinar funnel — JourneyOS",
  robots: { index: false, follow: false },
};

export default function WebinarPage() {
  return (
    <Shell active="/webinar">
      <WebinarClient />
    </Shell>
  );
}
