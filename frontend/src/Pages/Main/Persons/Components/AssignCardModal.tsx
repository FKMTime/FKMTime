import { useState } from "react";

import { Modal } from "@/Components/Modal";
import ModalActions from "@/Components/ModalActions";
import { Button } from "@/Components/ui/button";
import { Input } from "@/Components/ui/input";
import { Label } from "@/Components/ui/label";
import { useDialogError } from "@/hooks/useDialogError";
import { useToast } from "@/hooks/useToast";
import { Person } from "@/lib/interfaces";
import { isOrganizerOrDelegate } from "@/lib/permissions";
import { updatePerson } from "@/lib/persons";

interface AssignCardModalProps {
    isOpen: boolean;
    onClose: () => void;
    person: Person;
}

const AssignCardModal = ({ isOpen, onClose, person }: AssignCardModalProps) => {
    const [error, setError] = useDialogError(isOpen);
    const [isLoading, setIsLoading] = useState(false);
    const [editedPerson, setEditedPerson] = useState<Person>(person);
    const { toast } = useToast();

    const saveCard = async (cardId?: string) => {
        setIsLoading(true);

        const { status, isPhone } = await updatePerson({
            ...editedPerson,
            cardId,
        });
        if (status === 200) {
            toast({
                title: cardId
                    ? `Card assigned to ${person.name}`
                    : `Card removed from ${person.name}`,
                variant: "success",
            });
            onClose();
        } else if (status === 409) {
            setError("This card is already assigned to another person");
        } else if (isPhone) {
            setError("That is a phone, not a card");
        } else {
            setError("Something went wrong");
        }
        setIsLoading(false);
    };

    const handleSubmit = () => saveCard(editedPerson.cardId);

    return (
        <Modal
            error={error}
            isOpen={isOpen}
            onClose={onClose}
            title="Assign card"
        >
            <div className="flex flex-col gap-5">
                <div className="flex flex-col gap-2 mb-3">
                    <Label htmlFor="assign-card-id">Card</Label>
                    <Input
                        id="assign-card-id"
                        placeholder="Card"
                        readOnly={!isOrganizerOrDelegate()}
                        value={editedPerson.cardId}
                        disabled={isLoading}
                        onChange={(e) =>
                            setEditedPerson({
                                ...editedPerson,
                                cardId: e.target.value,
                            })
                        }
                        onKeyDown={(e) => e.key === "Enter" && handleSubmit()}
                        autoFocus
                    />
                </div>
                <ModalActions>
                    {isOrganizerOrDelegate() && person.cardId && (
                        <Button
                            variant="destructive-ghost"
                            onClick={() => saveCard("")}
                            disabled={isLoading}
                        >
                            Clear card
                        </Button>
                    )}
                    {isOrganizerOrDelegate() && (
                        <Button
                            type="submit"
                            className=""
                            onClick={handleSubmit}
                            disabled={isLoading}
                        >
                            Save
                        </Button>
                    )}
                </ModalActions>
            </div>
        </Modal>
    );
};

export default AssignCardModal;
