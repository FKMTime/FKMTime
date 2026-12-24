import { TriangleAlert } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/Components/ui/alert";

/**
 * Shown while auto setup is on but can't reach stations (SPEC-018). The panel
 * doesn't know which computer FKMTime runs on, so it gives both fixes.
 */
export const BluetoothAlert = () => (
    <Alert variant="warning">
        <TriangleAlert />
        <AlertTitle>Auto setup can't reach new stations</AlertTitle>
        <AlertDescription>
            <p>Bluetooth on the computer running FKMTime isn't responding.</p>
            <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-4">
                <li>
                    On the FKMTime router: unplug it for 10 seconds, then plug
                    it back in. Wi-Fi and FKMTime restart with it, so do it
                    between groups. Stations reconnect by themselves.
                </li>
                <li>
                    On another computer: check that its Bluetooth adapter is
                    plugged in and turned on.
                </li>
            </ul>
        </AlertDescription>
    </Alert>
);
