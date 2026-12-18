import { Smartphone } from "lucide-react";

import { PersonPhone } from "@/lib/interfaces";

const formatDate = (date: string) =>
    new Date(date).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
    });

const formatUsed = (date: string) =>
    new Date(date).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
    });

/** The phones a person taps on stations instead of a card */
const PersonPhones = ({ phones }: { phones: PersonPhone[] }) => (
    <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold text-muted-foreground">Phones</h3>
        <ul className="flex flex-col divide-y overflow-hidden rounded-mobile-card border bg-card md:rounded-2xl">
            {phones.map((phone, index) => (
                <li
                    key={phone.id}
                    className="flex items-center gap-3 px-4 py-3 md:px-5"
                >
                    <Smartphone
                        aria-hidden
                        className="size-[18px] shrink-0 text-muted-foreground"
                    />
                    <span className="min-w-0 flex-1 font-semibold">
                        {phones.length === 1 ? "Phone" : `Phone ${index + 1}`}
                    </span>
                    <span className="shrink-0 text-sm text-muted-foreground">
                        {[
                            `Added ${formatDate(phone.createdAt)}`,
                            phone.lastUsedAt
                                ? `Last used ${formatUsed(phone.lastUsedAt)}`
                                : "Not used yet",
                        ].join(" · ")}
                    </span>
                </li>
            ))}
        </ul>
    </section>
);

export default PersonPhones;
