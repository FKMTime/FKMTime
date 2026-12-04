import { StatusBadge } from "@/Components/shared/StatusBadge";
import { shortRoundName } from "@/lib/utils";

interface PointedStationBadgeProps {
    groupId: string;
    /** When the delegate pointed it, shown as "since 14:05" */
    since?: string | null;
}

/** "333-r1-g2" → "3x3 R1 G2" */
const shortGroupName = (groupId: string) => {
    const [roundId, groupNumber] = groupId.split("-g");
    return `${shortRoundName(roundId)} G${groupNumber}`;
};

/** Marks a station running another group than its room (SPEC-007) */
const PointedStationBadge = ({ groupId, since }: PointedStationBadgeProps) => (
    <StatusBadge tone="warning">
        Running {shortGroupName(groupId)}
        {since &&
            ` · since ${new Date(since).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
            })}`}
    </StatusBadge>
);

export default PointedStationBadge;
