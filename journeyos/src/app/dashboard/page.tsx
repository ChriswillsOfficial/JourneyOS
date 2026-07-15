import Shell from "@/components/Shell";
import DashboardClient from "./ui";

export const dynamic = "force-dynamic";

export default function DashboardPage() {
  return (
    <Shell active="/dashboard">
      <DashboardClient />
    </Shell>
  );
}
