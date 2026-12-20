/** The router and the tab bars share the same lazy imports. */
export const tabPages = {
    Home: () => import("./Pages/Main/Home/Home"),
    More: () => import("./Pages/Main/More/More"),
    IncidentsLayout: () => import("./Pages/Main/Incidents/IncidentsLayout"),
    OpenIncidents: () =>
        import("./Pages/Main/Incidents/OpenIncidents/OpenIncidents"),
    ManualIncidents: () =>
        import("./Pages/Main/Incidents/ManualIncidents/ManualIncidents"),
    NoteworthyIncidents: () =>
        import("./Pages/Main/Incidents/NoteworthyIncidents/NoteworthyIncidents"),
    ResolvedIncidents: () =>
        import("./Pages/Main/Incidents/ResolvedIncidents/ResolvedIncidents"),
    DelegateAccess: () =>
        import("./Pages/Main/Incidents/DelegateAccess/DelegateAccess"),
    Warnings: () => import("./Pages/Main/Incidents/Warnings/Warnings"),
    Results: () => import("./Pages/Main/Results/Results"),
    ResultsChecks: () =>
        import("./Pages/Main/Results/ResultsChecks/ResultsChecks"),
    PublicView: () => import("./Pages/Main/Results/PublicView/PublicView"),
    Attendance: () => import("./Pages/Main/Attendance/Attendance"),
    AttendanceStatistics: () =>
        import("./Pages/Main/Attendance/AttendanceStatistics/AttendanceStatistics"),
    MostMissedAssignments: () =>
        import("./Pages/Main/Attendance/MostMissedAssignments/MostMissedAssignments"),
    Persons: () => import("./Pages/Main/Persons/Persons"),
    AssignCards: () => import("./Pages/Main/AssignCards/AssignCards"),
    Competition: () => import("./Pages/Main/Competition/Competition"),
    Users: () => import("./Pages/Main/Users/Users"),
    UnofficialEvents: () =>
        import("./Pages/Main/UnofficialEvents/UnofficialEvents"),
    CheckIn: () => import("./Pages/Main/CheckIn/CheckIn"),
    Devices: () => import("./Pages/Main/Devices/Devices"),
    Screens: () => import("./Pages/Main/Screens/Screens"),
    LiveSolving: () => import("./Pages/Main/Results/LiveSolving/LiveSolving"),
    Rounds: () => import("./Pages/Main/Rounds/Rounds"),
    Schedule: () => import("./Pages/Main/Schedule/Schedule"),
    CompetitionStatistics: () =>
        import("./Components/CompetitionStatistics/CompetitionStatistics"),
    ScramblesAdmin: () => import("./Pages/Main/ScramblesAdmin/ScramblesAdmin"),
    Settings: () => import("./Pages/Main/Settings/Settings"),
};

// A failed background download mustn't prevent navigation or a later retry.
export const preloadPage = (load: () => Promise<unknown>) => {
    void load().catch(() => undefined);
};
