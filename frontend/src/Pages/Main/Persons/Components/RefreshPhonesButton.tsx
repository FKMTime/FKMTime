import { RefreshCw } from "lucide-react";
import { useState } from "react";

import { Button } from "@/Components/ui/button";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { useToast } from "@/hooks/useToast";
import { phoneKeysStatusQuery, refreshPhoneKeys } from "@/lib/phoneKeys";

/**
 * Fetches the phones people tap on stations now, rather than waiting for the
 * next sync or the periodic fetch. Admins only, and only on a server
 * connected to the FKMTime cloud.
 */
const RefreshPhonesButton = ({ onRefreshed }: { onRefreshed: () => void }) => {
    const { toast } = useToast();
    const { data } = useLiveQuery(phoneKeysStatusQuery);
    const [isRefreshing, setIsRefreshing] = useState(false);

    if (!data?.configured) return null;

    const refresh = async () => {
        setIsRefreshing(true);
        const { ok, message } = await refreshPhoneKeys();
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
        if (ok) onRefreshed();
    };

    return (
        <Button
            variant="outline"
            onClick={() => void refresh()}
            disabled={isRefreshing}
        >
            <RefreshCw className={isRefreshing ? "animate-spin" : ""} />
            Refresh phones
        </Button>
    );
};

export default RefreshPhonesButton;
