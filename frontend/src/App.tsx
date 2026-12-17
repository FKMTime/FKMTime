import { QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import {
    createBrowserRouter,
    Navigate,
    RouterProvider,
} from "react-router-dom";

import LoadingPage from "@/Components/LoadingPage";
import PreviewBanner from "@/Components/PreviewBanner";
import { Toaster } from "@/Components/ui/toaster";
import ErrorPage from "@/Pages/Main/ErrorPage/ErrorPage";
import { ConfirmProvider } from "@/providers/ConfirmProvider";
import { ThemeProvider } from "@/providers/ThemeProvider";

import { THEME_STORAGE_KEY } from "./lib/constants";
import { queryClient } from "./lib/queryClient";
// The page shells load eagerly so a hard load paints the sidebar and header
// at once; only the page inside them waits for its chunk.
import Layout from "./Pages/Main/Layout/Layout";
import EnterScorecard from "./Pages/Main/Results/EnterScorecard/EnterScorecard";
import PublicLayout from "./Pages/Public/PublicLayout";
import ScramblingDeviceLayout from "./Pages/ScramblingDevice/ScramblingDeviceLayout";
const CompetitionStatistics = lazy(
    () => import("./Components/CompetitionStatistics/CompetitionStatistics")
);
const Login = lazy(() => import("./Pages/Auth/Login/Login"));
const WcaLiveConnect = lazy(
    () => import("./Pages/Main/Competition/WcaLiveConnect/WcaLiveConnect")
);
const AssignCards = lazy(() => import("./Pages/Main/AssignCards/AssignCards"));
const Attendance = lazy(() => import("./Pages/Main/Attendance/Attendance"));
const AttendanceStatistics = lazy(
    () =>
        import(
            "./Pages/Main/Attendance/AttendanceStatistics/AttendanceStatistics"
        )
);
const MostMissedAssignments = lazy(
    () =>
        import(
            "./Pages/Main/Attendance/MostMissedAssignments/MostMissedAssignments"
        )
);
const CheckIn = lazy(() => import("./Pages/Main/CheckIn/CheckIn"));
const Competition = lazy(() => import("./Pages/Main/Competition/Competition"));
const Devices = lazy(() => import("./Pages/Main/Devices/Devices"));
const Screens = lazy(() => import("./Pages/Main/Screens/Screens"));
const DeviceSolves = lazy(
    () => import("./Pages/Main/Devices/DeviceSolves/DeviceSolves")
);
const Home = lazy(() => import("./Pages/Main/Home/Home"));
const ImportCompetition = lazy(
    () => import("./Pages/Main/ImportCompetition/ImportCompetition")
);
const IncidentsLayout = lazy(
    () => import("./Pages/Main/Incidents/IncidentsLayout")
);
const OpenIncidents = lazy(
    () => import("./Pages/Main/Incidents/OpenIncidents/OpenIncidents")
);
const ResolvedIncidents = lazy(
    () => import("./Pages/Main/Incidents/ResolvedIncidents/ResolvedIncidents")
);
const NoteworthyIncidents = lazy(
    () =>
        import("./Pages/Main/Incidents/NoteworthyIncidents/NoteworthyIncidents")
);
const Warnings = lazy(() => import("./Pages/Main/Incidents/Warnings/Warnings"));
const DelegateAccess = lazy(
    () => import("./Pages/Main/Incidents/DelegateAccess/DelegateAccess")
);
const NotFound = lazy(() => import("./Pages/Main/NotFound/NotFound"));
const ServerLogs = lazy(() => import("./Pages/Main/ServerLogs/ServerLogs"));
const DoubleCheck = lazy(
    () => import("./Pages/Main/Results/DoubleCheck/DoubleCheck")
);
const ResultsChecks = lazy(
    () => import("./Pages/Main/Results/ResultsChecks/ResultsChecks")
);
const ScramblesAdmin = lazy(
    () => import("./Pages/Main/ScramblesAdmin/ScramblesAdmin")
);
const Schedule = lazy(() => import("./Pages/Main/Schedule/Schedule"));
const Settings = lazy(() => import("./Pages/Main/Settings/Settings"));
const UnofficialEvents = lazy(
    () => import("./Pages/Main/UnofficialEvents/UnofficialEvents")
);
const Users = lazy(() => import("./Pages/Main/Users/Users"));
const AllScrambles = lazy(
    () => import("./Pages/ScramblingDevice/AllScrambles/AllScrambles")
);
const ScramblingDeviceHome = lazy(
    () => import("./Pages/ScramblingDevice/Home/ScramblingDeviceHome")
);
const ScrambleSet = lazy(
    () => import("./Pages/ScramblingDevice/ScrambleSet/ScrambleSet")
);
const More = lazy(() => import("./Pages/Main/More/More"));
const Persons = lazy(() => import("./Pages/Main/Persons/Persons"));
const Results = lazy(() => import("./Pages/Main/Results/Results"));
const Rounds = lazy(() => import("./Pages/Main/Rounds/Rounds"));
const PublicView = lazy(
    () => import("./Pages/Main/Results/PublicView/PublicView")
);
const SingleResult = lazy(
    () => import("./Pages/Main/Results/SingleResult/SingleResult")
);
const LiveSolving = lazy(
    () => import("./Pages/Main/Results/LiveSolving/LiveSolving")
);
const Person = lazy(() => import("./Pages/Main/Persons/Person/Person"));
const ManualIncidents = lazy(
    () => import("./Pages/Main/Incidents/ManualIncidents/ManualIncidents")
);
const PublicTv = lazy(() => import("./Pages/Public/Tv/PublicTv"));
const ScreenPage = lazy(() => import("./Pages/Public/Screen/ScreenPage"));
const PublicResults = lazy(() => import("./Pages/Public/PublicResults"));
const PublicH2hBracket = lazy(
    () => import("./Pages/Public/H2h/PublicH2hBracket")
);
const PublicH2hMatch = lazy(() => import("./Pages/Public/H2h/PublicH2hMatch"));
const PublicLiveSolving = lazy(
    () => import("./Pages/Public/PublicLiveSolving")
);
// Decided at build time, so a production bundle doesn't contain the page. The
// same test as STATION_TESTER_ENABLED, written out: through an import Rollup
// still emits the page's chunk, unreferenced.
const StationTester =
    import.meta.env.DEV || import.meta.env.VITE_STATION_TESTER === "true"
        ? lazy(() => import("./Pages/Main/StationTester/StationTester"))
        : null;

const App = () => {
    const router = createBrowserRouter([
        {
            path: "/auth/login",
            element: <Login />,
            errorElement: <ErrorPage />,
        },
        {
            path: "/competition/import",
            element: <ImportCompetition />,
            errorElement: <ErrorPage />,
        },
        {
            path: "/",
            element: <Layout />,
            errorElement: <ErrorPage />,
            children: [
                {
                    path: "",
                    element: <Home />,
                },
                {
                    path: "schedule",
                    element: <Schedule />,
                },
                {
                    path: "rounds",
                    element: <Rounds />,
                },
                {
                    path: "more",
                    element: <More />,
                },
                {
                    path: "users",
                    element: <Users />,
                },
                {
                    path: "competition",
                    element: <Competition />,
                },
                {
                    path: "competition/wca-live-connect",
                    element: <WcaLiveConnect />,
                },
                {
                    // Rooms' groups are run from Home now
                    path: "competition/groups",
                    element: <Navigate to="/" replace />,
                },
                {
                    path: "incidents",
                    element: <IncidentsLayout />,
                    children: [
                        { index: true, element: <OpenIncidents /> },
                        { path: "resolved", element: <ResolvedIncidents /> },
                        {
                            path: "noteworthy",
                            element: <NoteworthyIncidents />,
                        },
                        { path: "warnings", element: <Warnings /> },
                        { path: "access", element: <DelegateAccess /> },
                        { path: "manual", element: <ManualIncidents /> },
                        {
                            path: "manual/create",
                            element: <ManualIncidents createOnOpen />,
                        },
                        { path: ":id", element: <OpenIncidents /> },
                    ],
                },
                {
                    path: "persons",
                    element: <Persons />,
                },
                {
                    path: "persons/:id/:tab?",
                    element: <Person />,
                },
                {
                    path: "cards",
                    element: <AssignCards />,
                },
                {
                    path: "results",
                    element: <Results />,
                },
                {
                    path: "results/public",
                    element: <PublicView />,
                },
                {
                    path: "results/public/:id",
                    element: <PublicView />,
                },
                {
                    path: "results/round/:id",
                    element: <Results />,
                },
                {
                    path: "results/round/:id/double-check",
                    element: <DoubleCheck />,
                },
                {
                    path: "results/round/:id/enter-scorecard",
                    element: <EnterScorecard />,
                },
                {
                    path: "results/round",
                    element: <Results />,
                },
                {
                    path: "results/live",
                    element: <LiveSolving />,
                },
                {
                    path: "results/checks",
                    element: <ResultsChecks />,
                },
                {
                    path: "results/checks/:id",
                    element: <ResultsChecks />,
                },
                {
                    path: "results/:id",
                    element: <SingleResult />,
                },
                {
                    path: "settings",
                    element: <Settings />,
                },
                {
                    path: "devices",
                    element: <Devices />,
                },
                {
                    path: "screens",
                    element: <Screens />,
                },
                {
                    path: "devices/:id/solves",
                    element: <DeviceSolves />,
                },
                {
                    path: "logs",
                    element: <ServerLogs />,
                },
                {
                    path: "scrambles",
                    element: <ScramblesAdmin />,
                },
                {
                    path: "attendance",
                    element: <Attendance />,
                },
                {
                    path: "attendance/statistics",
                    element: <AttendanceStatistics />,
                },
                {
                    path: "attendance/missed",
                    element: <MostMissedAssignments />,
                },
                {
                    path: "attendance/:id",
                    element: <Attendance />,
                },
                {
                    path: "check-in",
                    element: <CheckIn />,
                },
                {
                    path: "statistics",
                    element: <CompetitionStatistics />,
                },
                {
                    path: "events",
                    element: <UnofficialEvents />,
                },
                ...(StationTester
                    ? [
                          {
                              path: "station-tester",
                              element: <StationTester />,
                          },
                      ]
                    : []),
            ],
        },
        {
            path: "/screen",
            element: <ScreenPage />,
            errorElement: <ErrorPage />,
        },
        {
            path: "/public/tv",
            element: <PublicTv />,
            errorElement: <ErrorPage />,
        },
        {
            path: "/public/tv/live",
            element: <PublicTv liveOnly />,
            errorElement: <ErrorPage />,
        },
        {
            path: "/public/h2h/:roundId/match/:matchNumber",
            element: <PublicH2hMatch />,
            errorElement: <ErrorPage />,
        },
        {
            path: "/public",
            element: <PublicLayout />,
            errorElement: <ErrorPage />,
            children: [
                {
                    path: "",
                    element: <PublicLiveSolving />,
                },
                {
                    path: "live",
                    element: <PublicLiveSolving />,
                },
                {
                    path: "results",
                    element: <PublicResults />,
                },
                {
                    path: "results/:id",
                    element: <PublicResults />,
                },
                {
                    path: "h2h/:roundId",
                    element: <PublicH2hBracket />,
                },
            ],
        },
        {
            path: "/scrambling-device",
            element: <ScramblingDeviceLayout />,
            errorElement: <ErrorPage />,
            children: [
                {
                    path: "/scrambling-device",
                    element: <ScramblingDeviceHome />,
                },
                {
                    path: "/scrambling-device/set/:id",
                    element: <ScrambleSet />,
                },
                {
                    path: "/scrambling-device/set/:id/scrambles",
                    element: <AllScrambles />,
                },
            ],
        },
        {
            path: "*",
            element: <NotFound />,
        },
    ]);

    return (
        <QueryClientProvider client={queryClient}>
            <ThemeProvider defaultTheme="dark" storageKey={THEME_STORAGE_KEY}>
                <ConfirmProvider>
                    <PreviewBanner />
                    <Suspense fallback={<LoadingPage />}>
                        <RouterProvider router={router} />
                    </Suspense>
                    <Toaster />
                </ConfirmProvider>
            </ThemeProvider>
        </QueryClientProvider>
    );
};

export default App;
