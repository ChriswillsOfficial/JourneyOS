import type { Metadata } from "next";
import Shell from "@/components/Shell";
import CrmClient from "./ui";

// CRM: sales + leads tables with lead-details drawer (Hyros-style).
// Data via /api/crm/sales, /api/crm/leads and /api/timeline (drawer).
// Auth is enforced by src/middleware.ts.

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "CRM — JourneyOS",
  robots: { index: false, follow: false },
};

export default function CrmPage() {
  return (
    <Shell active="/crm">
      <CrmClient />
    </Shell>
  );
}
