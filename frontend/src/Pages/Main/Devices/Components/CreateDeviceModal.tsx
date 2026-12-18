import { TriangleAlert } from "lucide-react";
import { useState } from "react";

import { Modal } from "@/Components/Modal";
import ModalLoading from "@/Components/ModalLoading";
import { Alert, AlertDescription, AlertTitle } from "@/Components/ui/alert";
import { useDialogError } from "@/hooks/useDialogError";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { createDevice } from "@/lib/devices";
import {
    AvailableDevice,
    AvailableDeviceType,
    Device,
    DeviceData,
    DeviceType,
    HardwareVersion,
    Room,
} from "@/lib/interfaces";
import { roomsQuery } from "@/lib/rooms";

import DeviceForm from "./DeviceForm";

interface CreateDeviceModalProps {
    isOpen: boolean;
    onClose: (device?: Device) => void;
    deviceToAdd?: AvailableDevice;
    /** Room to preselect when there is more than one to choose from */
    preferredRoomId?: string;
}

const CreateDeviceModal = ({
    isOpen,
    onClose,
    deviceToAdd,
    preferredRoomId,
}: CreateDeviceModalProps) => {
    const [error, setError] = useDialogError(isOpen);
    const [isLoading, setIsLoading] = useState(false);
    const { data: roomsData } = useLiveQuery(roomsQuery, { enabled: isOpen });
    const rooms: Room[] = roomsData ?? [];
    // A device asking to be added can only be its own kind
    const availableTypes: DeviceType[] = !deviceToAdd
        ? [
              DeviceType.STATION,
              DeviceType.ATTENDANCE_SCRAMBLER,
              DeviceType.ATTENDANCE_RUNNER,
          ]
        : deviceToAdd.type === "STAFF_ATTENDANCE"
          ? [DeviceType.ATTENDANCE_SCRAMBLER, DeviceType.ATTENDANCE_RUNNER]
          : [DeviceType.STATION];

    const handleSubmit = async (data: DeviceData) => {
        setIsLoading(true);
        const { status, device } = await createDevice(data);
        if (status === 201) {
            onClose(device);
        } else if (status === 409) {
            setError(
                "A device with this name or ESP ID already exists, maybe among retired devices"
            );
        } else {
            setError("Something went wrong");
        }
        setIsLoading(false);
    };

    // A device asking to be added reports its own hardware, which this
    // server may be too old to know
    // Station messages aren't validated on the way in: hw may be missing
    const reportedHw = deviceToAdd
        ? (deviceToAdd.hw ?? "").toUpperCase()
        : undefined;
    const unsupportedHw =
        reportedHw !== undefined &&
        !Object.values<string>(HardwareVersion).includes(reportedHw);
    const availableHwVersions: HardwareVersion[] = deviceToAdd
        ? [reportedHw as HardwareVersion]
        : Object.values(HardwareVersion);

    const defaultValues: DeviceData = {
        name: "",
        espId: deviceToAdd ? deviceToAdd.espId : 0,
        signKey: deviceToAdd ? deviceToAdd.signKey : undefined,
        roomId:
            rooms.length === 1
                ? rooms[0].id
                : (rooms.find((room) => room.id === preferredRoomId)?.id ?? ""),
        type: deviceToAdd
            ? deviceToAdd.type === AvailableDeviceType.STAFF_ATTENDANCE
                ? DeviceType.ATTENDANCE_SCRAMBLER
                : DeviceType.STATION
            : DeviceType.STATION,
        hwVersion: deviceToAdd ? availableHwVersions[0] : HardwareVersion.V3,
    };

    return (
        <Modal
            error={error}
            isOpen={isOpen}
            onClose={onClose}
            title="Create device"
        >
            {unsupportedHw ? (
                <Alert variant="warning">
                    <TriangleAlert aria-hidden />
                    <AlertTitle>
                        {reportedHw
                            ? `This server doesn't support ${reportedHw} devices yet`
                            : "This device didn't say which hardware it is"}
                    </AlertTitle>
                    <AlertDescription>
                        {reportedHw
                            ? "Update the server, then add the device again."
                            : "Update the device's firmware, then add it again."}
                    </AlertDescription>
                </Alert>
            ) : rooms.length ? (
                <DeviceForm
                    isLoading={isLoading}
                    handleSubmit={handleSubmit}
                    rooms={rooms}
                    availableTypes={availableTypes}
                    availableHwVersions={availableHwVersions}
                    espIdLocked={!!deviceToAdd}
                    defaultValues={defaultValues}
                    submitText="Add"
                />
            ) : (
                <ModalLoading />
            )}
        </Modal>
    );
};

export default CreateDeviceModal;
