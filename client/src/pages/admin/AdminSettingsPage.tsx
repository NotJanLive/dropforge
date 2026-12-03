import { useEffect, useState } from "react";
import { Sliders } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { DashboardPage, DashboardScrollArea } from "@/components/DashboardPage";
import { PageHeader } from "@/components/PageHeader";
import { SsoSettingsCard } from "@/components/SsoSettingsCard";

export function AdminSettingsPage() {
  const { refresh } = useAuth();
  const [globalMode, setGlobalMode] = useState("PRIORITY_ONLY");
  const [savingGlobal, setSavingGlobal] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    api.globalSettings().then((s) => setGlobalMode(s.priorityMode)).catch(() => undefined);
  }, []);

  const saveGlobal = async () => {
    setSavingGlobal(true);
    try {
      await api.updateGlobalSettings(globalMode);
      setMessage("Global settings saved");
    } finally {
      setSavingGlobal(false);
    }
  };

  return (
    <DashboardPage className="gap-4">
      <div className="shrink-0 space-y-3.5">
        <PageHeader eyebrow="Admin" title="Settings" description="Sign-in and defaults for this instance." />
        {message && (
          <Alert tone="success" className="py-3">
            {message}
          </Alert>
        )}
      </div>

      <DashboardScrollArea className="pb-2">
        <div className="max-w-2xl space-y-3.5">
          <SsoSettingsCard onSaved={refresh} />

          <Card>
            <CardHeader className="pb-4">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Sliders className="h-4 w-4 text-muted-foreground" />
                Global miner defaults
              </CardTitle>
              <CardDescription className="text-xs">Default priority mode applied to new users.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="global-mode">Priority mode</Label>
                <Select id="global-mode" value={globalMode} onChange={(e) => setGlobalMode(e.target.value)}>
                  <option value="PRIORITY_ONLY">Priority list only</option>
                  <option value="ENDING_SOONEST">Ending soonest</option>
                  <option value="LOW_AVBL_FIRST">Low availability first</option>
                </Select>
              </div>
              <Button onClick={saveGlobal} loading={savingGlobal} className="max-sm:w-full">
                Save global settings
              </Button>
            </CardContent>
          </Card>
        </div>
      </DashboardScrollArea>
    </DashboardPage>
  );
}
