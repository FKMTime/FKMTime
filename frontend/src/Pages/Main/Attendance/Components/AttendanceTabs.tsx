import { useEffect } from "react";

import PageTabs from "@/Components/shared/PageTabs";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import {
    attendanceStatisticsQuery,
    mostMissedAssignmentsQuery,
} from "@/lib/attendance";
import { LIVE_MAX_AGE, prefetchQuery } from "@/lib/queryCache";
import { prefetchAttendance } from "@/Pages/Main/Layout/prefetchNavigation";
import { preloadPage, tabPages } from "@/tabPages";

interface AttendanceTabsProps {
    value: "groups" | "missed" | "statistics";
}

const AttendanceTabs = ({ value }: AttendanceTabsProps) => {
    // Loading the list for its count also fills the Most missed tab
    const { data: missed } = useLiveQuery(mostMissedAssignmentsQuery);
    const missedCount = missed?.length;

    useEffect(() => {
        if (value !== "groups") {
            preloadPage(tabPages.Attendance);
            void prefetchAttendance().catch(() => undefined);
        }
        if (value !== "missed") preloadPage(tabPages.MostMissedAssignments);
        if (value !== "statistics") {
            preloadPage(tabPages.AttendanceStatistics);
            prefetchQuery(attendanceStatisticsQuery, { maxAge: LIVE_MAX_AGE });
        }
    }, [value]);

    return (
        <PageTabs
            label="Attendance"
            value={value}
            tabs={[
                { value: "groups", label: "Groups", to: "/attendance" },
                {
                    value: "missed",
                    label: "Most missed",
                    count: missedCount,
                    to: "/attendance/missed",
                },
                {
                    value: "statistics",
                    label: "Statistics",
                    to: "/attendance/statistics",
                },
            ]}
            className="max-md:-mt-4 max-md:bg-card"
        />
    );
};

export default AttendanceTabs;
