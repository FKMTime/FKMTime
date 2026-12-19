import { useAtomValue } from "jotai";
import { RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";

import PageTabs from "@/Components/shared/PageTabs";
import SectionLoading from "@/Components/shared/SectionLoading";
import { Button } from "@/Components/ui/button";
import { Card, CardContent } from "@/Components/ui/card";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { useToast } from "@/hooks/useToast";
import { competitionAtom } from "@/lib/atoms";
import { sortDevicesByName, stationDevicesQuery } from "@/lib/devices";
import { Device, Person, Room } from "@/lib/interfaces";
import { allPersonsQuery, assignCard } from "@/lib/persons";
import { setQueryData } from "@/lib/queryCache";
import { roomsQuery } from "@/lib/rooms";
import {
    generateCardId,
    hasCard,
    sendStationPacket,
    StationExchange,
} from "@/lib/stationTester";

import CardScanForm from "./Components/CardScanForm";
import ConnectDeviceForm from "./Components/ConnectDeviceForm";
import EnterAttemptForm from "./Components/EnterAttemptForm";
import ExchangePanel from "./Components/ExchangePanel";
import FillGroupForm from "./Components/FillGroupForm";
import PhoneTapForm from "./Components/PhoneTapForm";

type StationTesterTab = "attempt" | "card" | "phone" | "connect" | "fill";

const TABS: { value: StationTesterTab; label: string }[] = [
    { value: "attempt", label: "Enter attempt" },
    { value: "card", label: "Scan card" },
    { value: "phone", label: "Tap phone" },
    { value: "connect", label: "Connect device" },
    { value: "fill", label: "Fill with results" },
];

/** Plays a station in dev, so a flow can be tried without the hardware */
const StationTester = () => {
    const { toast } = useToast();
    const [tab, setTab] = useState<StationTesterTab>("attempt");
    const competition = useAtomValue(competitionAtom);
    const personsQuery = useLiveQuery(allPersonsQuery);
    const devicesQuery = useLiveQuery(stationDevicesQuery);
    const roomsResult = useLiveQuery(roomsQuery);
    const persons: Person[] = personsQuery.data ?? [];
    const devices: Device[] = useMemo(
        () => sortDevicesByName(devicesQuery.data ?? []),
        [devicesQuery.data]
    );
    const rooms: Room[] = roomsResult.data ?? [];
    const isLoading =
        !personsQuery.data || !devicesQuery.data || !roomsResult.data;
    const [exchange, setExchange] = useState<StationExchange | null>(null);
    const [isSending, setIsSending] = useState<boolean>(false);

    const fetchData = () => {
        void personsQuery.refetch();
        void devicesQuery.refetch();
        void roomsResult.refetch();
    };

    const getCard = async (picked: Person) => {
        // The picker holds on to the list it was given, which may be outdated
        const person = persons.find((p) => p.id === picked.id) ?? picked;
        if (hasCard(person.cardId)) return person.cardId!;

        const cardId = generateCardId();
        const { status } = await assignCard(person.id, cardId);
        if (status !== 200) {
            toast({
                title: `Couldn't give ${person.name} a card`,
                variant: "destructive",
            });
            return "";
        }
        setQueryData<Person[]>(allPersonsQuery.key, (previous = []) =>
            previous.map((p) => (p.id === person.id ? { ...p, cardId } : p))
        );
        toast({ title: `${person.name} now has card ${cardId}` });
        return cardId;
    };

    const handleSend = async (type: string, data: unknown) => {
        setExchange(null);
        setIsSending(true);
        setExchange(await sendStationPacket(type, data));
        setIsSending(false);
    };

    if (isLoading) return <SectionLoading label="Loading station tester" />;

    const deviceOptions = devices.map((device) => ({
        value: device.espId.toString(),
        label: device.name,
    }));

    return (
        <div className="flex flex-col gap-4">
            <div className="flex items-end justify-between gap-3">
                <PageTabs
                    label="Message to send"
                    tabs={TABS}
                    value={tab}
                    onValueChange={setTab}
                    className="min-w-0 flex-1 max-md:mx-0 max-md:px-0"
                />
                <Button
                    variant="outline"
                    size="icon"
                    aria-label="Reload people and devices"
                    onClick={fetchData}
                >
                    <RefreshCw />
                </Button>
            </div>
            <div className="grid items-start gap-4 lg:grid-cols-2">
                <Card>
                    <CardContent className="pt-4 md:pt-5">
                        {/* Stay mounted, so switching tabs keeps what was typed */}
                        <div hidden={tab !== "attempt"}>
                            <EnterAttemptForm
                                persons={persons}
                                deviceOptions={deviceOptions}
                                devices={devices}
                                rooms={rooms}
                                getCard={getCard}
                                onSend={handleSend}
                                isSending={isSending}
                            />
                        </div>
                        <div hidden={tab !== "card"}>
                            <CardScanForm
                                persons={persons}
                                deviceOptions={deviceOptions}
                                getCard={getCard}
                                onSend={handleSend}
                                isSending={isSending}
                            />
                        </div>
                        <div hidden={tab !== "phone"}>
                            <PhoneTapForm
                                persons={persons}
                                deviceOptions={deviceOptions}
                                onSend={handleSend}
                                isSending={isSending}
                            />
                        </div>
                        <div hidden={tab !== "connect"}>
                            <ConnectDeviceForm
                                onSend={handleSend}
                                isSending={isSending}
                            />
                        </div>
                        <div hidden={tab !== "fill"}>
                            <FillGroupForm
                                wcif={competition?.wcif ?? null}
                                persons={persons}
                                devices={devices}
                                rooms={rooms}
                                onExchange={setExchange}
                                onDevicesChanged={() =>
                                    void devicesQuery.refetch()
                                }
                            />
                        </div>
                    </CardContent>
                </Card>
                <ExchangePanel exchange={exchange} isSending={isSending} />
            </div>
        </div>
    );
};

export default StationTester;
