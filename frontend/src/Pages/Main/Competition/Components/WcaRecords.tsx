import { RefreshCw } from "lucide-react";
import { useState } from "react";

import { Button } from "@/Components/ui/button";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { useToast } from "@/hooks/useToast";
import { queryClient } from "@/lib/queryClient";
import { recordsStatusQuery, refreshRecords } from "@/lib/records";

import SettingsCard from "./SettingsCard";

const formatFetchedAt = (fetchedAt: string) =>
    new Date(fetchedAt).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
    });

/**
 * The WCA records live solving tags world, continental and national records
 * with (SPEC-017). Fetched on import and daily; this refreshes them now, for
 * a venue that was offline or a record set at a competition the same week.
 */
const WcaRecords = () => {
    const { toast } = useToast();
    const { data } = useLiveQuery(recordsStatusQuery);
    const [isRefreshing, setIsRefreshing] = useState(false);

    const refresh = async () => {
        setIsRefreshing(true);
        const { ok, message } = await refreshRecords();
        setIsRefreshing(false);
        toast(
            ok
                ? { title: message, variant: "success" }
                : {
                      title: "Error",
                      description: message,
                      variant: "destructive",
                  }
        );
        void queryClient.invalidateQueries({
            queryKey: [recordsStatusQuery.key],
        });
    };

    return (
        <SettingsCard
            title="WCA records"
            description="Live solving marks world, continental and national records. They are fetched from the WCA when the competition is imported and every day."
        >
            <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm">
                    {data?.fetchedAt
                        ? `Fetched ${formatFetchedAt(data.fetchedAt)}`
                        : "Not fetched yet"}
                </p>
                {/* Inside the settings form: refreshing never submits it */}
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void refresh()}
                    disabled={isRefreshing}
                >
                    <RefreshCw className={isRefreshing ? "animate-spin" : ""} />
                    Refresh records
                </Button>
            </div>
        </SettingsCard>
    );
};

export default WcaRecords;
