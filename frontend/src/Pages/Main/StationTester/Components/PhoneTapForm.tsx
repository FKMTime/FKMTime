import { FormEvent, useRef, useState } from "react";

import PersonAutocomplete from "@/Components/PersonAutocomplete";
import SwitchRow from "@/Components/shared/SwitchRow";
import { Button } from "@/Components/ui/button";
import { Label } from "@/Components/ui/label";
import { useToast } from "@/hooks/useToast";
import { Person } from "@/lib/interfaces";
import {
    canPlayPhones,
    createTestPhone,
    signTap,
    TestPhone,
} from "@/lib/testPhone";

import PickOrTypeField from "./PickOrTypeField";

interface PhoneTapFormProps {
    persons: Person[];
    deviceOptions: { value: string; label: string }[];
    onSend: (type: string, data: unknown) => Promise<unknown>;
    isSending: boolean;
}

/** Taps a phone on a station: the tester links one to the person first */
const PhoneTapForm = ({
    persons,
    deviceOptions,
    onSend,
    isSending,
}: PhoneTapFormProps) => {
    const { toast } = useToast();
    const [person, setPerson] = useState<Person | null>(null);
    const [espId, setEspId] = useState(deviceOptions[0]?.value ?? "");
    const [isCompetitor, setIsCompetitor] = useState(true);
    const [isAttendance, setIsAttendance] = useState(false);
    const [isLinking, setIsLinking] = useState(false);
    /** One phone per person, kept while this page is open */
    const phones = useRef(new Map<string, TestPhone>());

    const phoneOf = async (picked: Person) => {
        const existing = phones.current.get(picked.id);
        if (existing) return existing;
        const phone = await createTestPhone(picked.id);
        phones.current.set(picked.id, phone);
        toast({ title: `${picked.name} now has a test phone` });
        return phone;
    };

    const handleSubmit = async (event: FormEvent) => {
        event.preventDefault();
        if (!person || espId === "") return;
        let phone: TestPhone;
        setIsLinking(true);
        try {
            phone = await phoneOf(person);
        } catch {
            toast({
                title: `Couldn't give ${person.name} a test phone`,
                variant: "destructive",
            });
            return;
        } finally {
            setIsLinking(false);
        }
        const station = +espId;
        const proof = await signTap(phone, station);
        if (isAttendance) {
            await onSend("CreateAttendance", {
                cardId: phone.cardId,
                espId: station,
                phone: proof,
            });
        } else {
            await onSend("PersonInfo", {
                cardId: phone.cardId,
                espId: station,
                isCompetitor,
                phone: proof,
            });
        }
    };

    if (!canPlayPhones()) {
        return (
            <p className="text-sm text-muted-foreground">
                Phone taps need the panel on https or localhost.
            </p>
        );
    }

    return (
        <form
            aria-label="Tap phone"
            onSubmit={handleSubmit}
            className="flex flex-col gap-4"
        >
            <div className="flex flex-col gap-1.5">
                <Label>Person</Label>
                <PersonAutocomplete
                    personsList={persons}
                    onSelect={setPerson}
                />
            </div>
            <PickOrTypeField
                label="Station ESP ID"
                options={deviceOptions}
                value={espId}
                onChange={setEspId}
                placeholder="Select station"
                inputType="number"
                required
            />
            <SwitchRow
                label="Mark attendance"
                description="Turn on to tap the phone on an attendance device."
                checked={isAttendance}
                onCheckedChange={setIsAttendance}
            />
            {!isAttendance && (
                <SwitchRow
                    label="Tapped as competitor"
                    description="Turn off to tap the phone as a judge."
                    checked={isCompetitor}
                    onCheckedChange={setIsCompetitor}
                />
            )}
            <Button type="submit" disabled={!person || isSending || isLinking}>
                Tap phone
            </Button>
        </form>
    );
};

export default PhoneTapForm;
