import { DashboardPage } from "@/components/DashboardPage";
import { AdminMinersOverview } from "@/components/AdminMinersOverview";

export function AdminMinersPage() {
  return (
    <DashboardPage className="gap-4">
      <AdminMinersOverview />
    </DashboardPage>
  );
}
