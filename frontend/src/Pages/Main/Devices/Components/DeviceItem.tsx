import {
    ArchiveRestore,
    GraduationCap,
    Nfc,
    Pencil,
    Route,
    ScrollText,
    Timer,
    Trash2,
    Undo2,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import BatteryIcon from "@/Components/Icons/BatteryIcon";
import SignalIcon from "@/Components/Icons/SignalIcon";
import StationErrorIcon from "@/Components/Icons/StationErrorIcon";
import PointedStationBadge from "@/Components/shared/PointedStationBadge";
import RowActions from "@/Components/shared/RowActions";
import RunDifferentGroupModal from "@/Components/shared/RunDifferentGroupModal";
import TutorialStationBadge from "@/Components/shared/TutorialStationBadge";
import { TableCell, TableRow } from "@/Components/ui/table";
import { useConfirm } from "@/hooks/useConfirm";
import { useStationTutorial } from "@/hooks/useStationTutorial";
import { useToast } from "@/hooks/useToast";
import { deleteDevice, restoreDevice, setStationsGroup } from "@/lib/devices";
import { Device, DeviceType } from "@/lib/interfaces";
import { isAdmin, isDelegate } from "@/lib/permissions";
import { isInTutorial } from "@/lib/tutorial";
import { cn, idToHex, prettyDeviceType } from "@/lib/utils";

import DeviceLogsSheet from "./DeviceLogsSheet";
import EditDeviceModal from "./EditDeviceModal";

interface DeviceItemProps {
    device: Device;
    fetchData: () => void;
    variant: "row" | "card";
    /** Room name, shown on mobile cards */
    roomName?: string;
}

const batteryTone = (percentage?: number) => {
    if (percentage == null) return { text: "", bar: "bg-track" };
    if (percentage < 20)
        return { text: "text-destructive", bar: "bg-destructive" };
    if (percentage < 50) return { text: "", bar: "bg-warning" };
    return { text: "", bar: "bg-primary-text" };
};

/** A device as a table row or a card, with edit and delete actions */
const DeviceItem = ({
    device,
    fetchData,
    variant,
    roomName,
}: DeviceItemProps) => {
    const { toast } = useToast();
    const confirm = useConfirm();
    const [isEditOpen, setIsEditOpen] = useState(false);
    const [isRoundOpen, setIsRoundOpen] = useState(false);
    const [isLogsOpen, setIsLogsOpen] = useState(false);
    // Station logs carry every scanned card's UID, so admins only (SPEC-009)
    const canViewLogs = isAdmin() && device.espId != null;
    const canPoint =
        isDelegate() && device.type === DeviceType.STATION && !device.retiredAt;
    // Starting and ending the tutorial is the same delegate action (SPEC-012)
    const canRunTutorial = canPoint;
    const { startTutorial, endTutorial } = useStationTutorial(fetchData);
    const inTutorial = isInTutorial(device);

    const handleDelete = () => {
        confirm({
            title: "Delete device",
            description: `Are you sure you want to delete ${device.name}? If it has recorded solves, it moves to retired devices instead, so those solves keep their station`,
            confirmLabel: "Delete device",
        })
            .then(async () => {
                const status = await deleteDevice(device.id);
                if (status === 204) {
                    fetchData();
                } else {
                    toast({
                        title: "Error",
                        description: "Something went wrong",
                        variant: "destructive",
                    });
                }
            })
            .catch(() => {
                // Declined: closing the dialog is feedback enough
            });
    };

    const handleRestore = async () => {
        const status = await restoreDevice(device.id);
        if (status === 200) {
            fetchData();
        } else {
            toast({
                title: "Error",
                description: "Something went wrong",
                variant: "destructive",
            });
        }
    };

    const handleBackToRoom = async () => {
        const status = await setStationsGroup([device.id], null);
        if (status === 200) {
            fetchData();
        } else {
            toast({
                title: "Error",
                description: "Something went wrong",
                variant: "destructive",
            });
        }
    };

    const actions = (
        <RowActions
            subject={device.name}
            primary={{
                label: "Edit device",
                icon: Pencil,
                onSelect: () => setIsEditOpen(true),
            }}
            items={[
                {
                    label: "Start tutorial",
                    icon: GraduationCap,
                    onSelect: () => void startTutorial(device),
                    hidden: !canRunTutorial || inTutorial,
                },
                {
                    label: "End tutorial",
                    icon: GraduationCap,
                    onSelect: () => void endTutorial(device),
                    hidden: !canRunTutorial || !inTutorial,
                },
                {
                    label: "Run a different group…",
                    icon: Route,
                    onSelect: () => setIsRoundOpen(true),
                    hidden: !canPoint,
                },
                {
                    label: "Back to the room's group",
                    icon: Undo2,
                    onSelect: handleBackToRoom,
                    hidden: !canPoint || !device.customGroupId,
                },
                {
                    label: "View logs",
                    icon: ScrollText,
                    onSelect: () => setIsLogsOpen(true),
                    hidden: !canViewLogs,
                },
                {
                    label: "Restore device",
                    icon: ArchiveRestore,
                    onSelect: handleRestore,
                    hidden: !device.retiredAt,
                },
                {
                    label: "Delete device",
                    icon: Trash2,
                    destructive: true,
                    onSelect: handleDelete,
                    hidden: !!device.retiredAt,
                },
            ]}
        />
    );
    const modal = (
        <>
            <EditDeviceModal
                isOpen={isEditOpen}
                onClose={() => {
                    fetchData();
                    setIsEditOpen(false);
                }}
                device={device}
            />
            {canPoint && (
                <RunDifferentGroupModal
                    isOpen={isRoundOpen}
                    onClose={() => {
                        fetchData();
                        setIsRoundOpen(false);
                    }}
                    initialStationIds={[device.id]}
                    initialGroupId={device.customGroupId ?? undefined}
                />
            )}
            {/* Mounted only while open, so rows don't each listen for log events */}
            {canViewLogs && isLogsOpen && (
                <DeviceLogsSheet
                    device={device}
                    isOpen={isLogsOpen}
                    onClose={() => setIsLogsOpen(false)}
                />
            )}
        </>
    );
    const pointedBadge = device.customGroupId && !device.retiredAt && (
        <PointedStationBadge
            groupId={device.customGroupId}
            since={device.customRoundSetAt}
        />
    );
    const tutorialBadge = !device.retiredAt && (
        <TutorialStationBadge
            device={device}
            onEnd={canRunTutorial ? () => void endTutorial(device) : undefined}
        />
    );
    const battery = device.batteryPercentage;
    const battText = battery != null ? `${battery}%` : "—";
    const tone = batteryTone(battery);
    const updatedAt = new Date(device.updatedAt).toLocaleString();
    const type = prettyDeviceType(device.type);
    const firmware = device.firmwareVersion || "—";
    // Stations only; retired ones aren't on the network
    const signal =
        device.type === DeviceType.STATION && !device.retiredAt
            ? device.signal
            : undefined;
    const lastError =
        device.type === DeviceType.STATION && !device.retiredAt
            ? device.lastError
            : null;
    const errorIcon = <StationErrorIcon lastError={lastError} />;
    const solvesPath = `/devices/${device.id}/solves`;
    const solvesLabel = `${device.count ?? 0} solves on ${device.name}`;

    if (variant === "row")
        return (
            <TableRow>
                <TableCell className="whitespace-nowrap pl-5 font-semibold">
                    <span className="flex items-center gap-2">
                        {device.name}
                        {errorIcon}
                        {tutorialBadge}
                        {pointedBadge}
                    </span>
                </TableCell>
                <TableCell className="font-mono text-[13px] text-muted-foreground">
                    {idToHex(device.espId)}
                </TableCell>
                <TableCell>
                    <span
                        className={cn(
                            "flex items-center gap-1.5 whitespace-nowrap [&>svg]:size-[18px] [&>svg]:text-muted-foreground",
                            tone.text
                        )}
                    >
                        {battery != null && (
                            <BatteryIcon batteryPercentage={battery} />
                        )}
                        {battText}
                    </span>
                </TableCell>
                <TableCell>
                    {signal && <SignalIcon signal={signal} />}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                    {type}{" "}
                    <span className="text-faint">({device.hwVersion})</span>
                </TableCell>
                <TableCell className="whitespace-nowrap font-mono text-[13px] text-muted-foreground">
                    {firmware}
                </TableCell>
                <TableCell>
                    <Link
                        to={solvesPath}
                        aria-label={solvesLabel}
                        className="font-medium underline-offset-4 hover:underline"
                    >
                        {device.count ?? 0}
                    </Link>
                </TableCell>
                <TableCell className="text-muted-foreground">
                    {updatedAt}
                </TableCell>
                <TableCell className="pr-3">
                    {actions}
                    {modal}
                </TableCell>
            </TableRow>
        );

    const TypeIcon = device.type === DeviceType.STATION ? Timer : Nfc;
    return (
        <article
            aria-label={device.name}
            className="flex flex-col gap-3 rounded-mobile-card border bg-card py-3 pl-3.5 pr-1 md:rounded-xl md:bg-background md:p-3.5"
        >
            <div className="flex items-center gap-2.5 md:items-start">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
                    <TypeIcon className="size-5" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 text-[15px] font-semibold">
                        <span className="truncate">{device.name}</span>
                        {errorIcon}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                        {[type, device.hwVersion, roomName]
                            .filter(Boolean)
                            .join(" · ")}
                    </p>
                    {(pointedBadge || inTutorial) && (
                        <div className="mt-1 flex flex-wrap gap-1.5">
                            {tutorialBadge}
                            {pointedBadge}
                        </div>
                    )}
                </div>
                <div className="md:-mr-1 md:-mt-1">{actions}</div>
            </div>
            <div className="flex flex-col gap-1.5 pr-2.5 md:pr-0">
                {signal && (
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>Wi-Fi signal</span>
                        <SignalIcon signal={signal} />
                    </div>
                )}
                <div className="flex justify-between text-xs text-muted-foreground">
                    <span>Battery</span>
                    <span className={cn("font-semibold", tone.text)}>
                        {battText}
                    </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-track">
                    <div
                        className={cn("h-full", tone.bar)}
                        style={{ width: `${battery ?? 0}%` }}
                    />
                </div>
            </div>
            <div className="flex justify-between gap-2 border-t pr-2.5 pt-2.5 text-xs text-muted-foreground md:pr-0">
                <Link
                    to={solvesPath}
                    aria-label={solvesLabel}
                    className="underline-offset-4 hover:underline"
                >
                    <b className="font-semibold text-foreground">
                        {device.count ?? 0}
                    </b>{" "}
                    solves
                </Link>
                <span>{updatedAt}</span>
            </div>
            <span className="font-mono text-[11px] text-faint">
                ESP {idToHex(device.espId)} · Firmware {firmware}
            </span>
            {modal}
        </article>
    );
};

export default DeviceItem;
