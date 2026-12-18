import { ChevronDown } from "lucide-react";

import { Button } from "@/Components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuTrigger,
} from "@/Components/ui/dropdown-menu";

export interface UseForOption {
    position: number;
    /** What counts for that attempt now; it'd be replaced */
    countingTime: string | null;
}

interface UseForMenuProps {
    /** "extra 3" */
    name: string;
    options: UseForOption[];
    onSelect: (position: number) => void;
}

/**
 * Makes an extra that counts for no attempt count for one, picked from a
 * list rather than by dragging it into place
 */
const UseForMenu = ({ name, options, onSelect }: UseForMenuProps) => (
    <DropdownMenu>
        <DropdownMenuTrigger asChild>
            <Button
                size="sm"
                variant="outline"
                aria-label={`Use ${name} for an attempt`}
                // The row's own click opens its details
                onClick={(event) => event.stopPropagation()}
            >
                Use for
                <ChevronDown />
            </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
            align="end"
            // A portal's clicks still reach the row through React
            onClick={(event) => event.stopPropagation()}
        >
            <DropdownMenuLabel>Count {name} for</DropdownMenuLabel>
            {options.map(({ position, countingTime }) => (
                <DropdownMenuItem
                    key={position}
                    onSelect={() => onSelect(position)}
                    className="justify-between gap-6"
                >
                    Attempt {position}
                    {countingTime && " "}
                    {countingTime && (
                        <span className="text-xs text-muted-foreground">
                            instead of {countingTime}
                        </span>
                    )}
                </DropdownMenuItem>
            ))}
        </DropdownMenuContent>
    </DropdownMenu>
);

export default UseForMenu;
