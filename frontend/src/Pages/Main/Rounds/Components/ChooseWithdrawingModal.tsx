import { useAtomValue } from "jotai";
import { useMemo, useState } from "react";

import { Modal } from "@/Components/Modal";
import ModalActions from "@/Components/ModalActions";
import PersonAutocomplete from "@/Components/PersonAutocomplete";
import { Button } from "@/Components/ui/button";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { activityCodeToName } from "@/lib/activities";
import { competitionAtom } from "@/lib/atoms";
import { Person } from "@/lib/interfaces";
import { allPersonsQuery } from "@/lib/persons";
import { getRoundGroups } from "@/lib/stationTesterBulk";

interface ChooseWithdrawingModalProps {
    isOpen: boolean;
    onClose: () => void;
    roundId: string;
    onChosen: (personId: string) => void;
}

/**
 * Picks who withdraws from a later round: the people its groups assign to
 * compete, or anyone while the round has no groups yet. The withdrawal itself
 * asks the WCA who is next in line (Regulation 9p3).
 */
const ChooseWithdrawingModal = ({
    isOpen,
    onClose,
    roundId,
    onChosen,
}: ChooseWithdrawingModalProps) => {
    const competition = useAtomValue(competitionAtom);
    const [person, setPerson] = useState<Person | null>(null);
    const { data: persons } = useLiveQuery(allPersonsQuery, {
        enabled: isOpen,
    });
    const name = activityCodeToName(roundId);

    const inRound = useMemo(() => {
        const wcif = competition?.wcif;
        if (!wcif || !persons) return undefined;
        const groupActivityIds = new Set(
            getRoundGroups(wcif, roundId).flatMap((g) => g.activityIds)
        );
        const assigned = new Set(
            wcif.persons
                .filter((p) =>
                    p.assignments?.some(
                        (a) =>
                            a.assignmentCode === "competitor" &&
                            groupActivityIds.has(a.activityId)
                    )
                )
                .map((p) => p.registrantId)
        );
        if (assigned.size === 0) return undefined;
        return persons.filter(
            (p) => p.registrantId !== undefined && assigned.has(p.registrantId)
        );
    }, [competition, persons, roundId]);

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={`Who withdraws from ${name}?`}
        >
            <div className="flex flex-col gap-3 text-sm">
                <p>
                    Next, the WCA says who is next in line to take their place,
                    and you choose whether they advance.
                </p>
                <PersonAutocomplete
                    // The list arrives after the modal opens
                    key={inRound ? "in-round" : "everyone"}
                    personsList={inRound}
                    onSelect={setPerson}
                />
                <ModalActions>
                    <Button
                        disabled={!person}
                        onClick={() => person && onChosen(person.id)}
                    >
                        Continue
                    </Button>
                </ModalActions>
            </div>
        </Modal>
    );
};

export default ChooseWithdrawingModal;
