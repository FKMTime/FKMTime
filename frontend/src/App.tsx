import { QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import {
    createBrowserRouter,
    Navigate,
    RouterProvider,
} from "react-router-dom";

import LoadingPage from "@/Components/LoadingPage";
import PreviewBanner from "@/Components/PreviewBanner";
import RoundPage from "@/Components/shared/RoundPage";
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
import { tabPages } from "./tabPages";

const CompetitionStatistics = lazy(tabPages.CompetitionStatistics);
const Login = lazy(() => import("./Pages/Auth/Login/Login"));
const WcaLiveConnect = lazy(
    () => import("./Pages/Main/Competition/WcaLiveConnect/WcaLiveConnect")
);
const AssignCards = lazy(tabPages.AssignCards);
const Attendance = lazy(tabPages.Attendance);
const AttendanceStatistics = lazy(tabPages.AttendanceStatistics);
const MostMissedAssignments = lazy(tabPages.MostMissedAssignments);
const CheckIn = lazy(tabPages.CheckIn);
const Competition = lazy(tabPages.Competition);
const Devices = lazy(tabPages.Devices);
const Screens = lazy(tabPages.Screens);
const DeviceSolves = lazy(
    () => import("./Pages/Main/Devices/DeviceSolves/DeviceSolves")
);
const Home = lazy(tabPages.Home);
const ImportCompetition = lazy(
    () => import("./Pages/Main/ImportCompetition/ImportCompetition")
);
const IncidentsLayout = lazy(tabPages.IncidentsLayout);
const OpenIncidents = lazy(tabPages.OpenIncidents);
const ResolvedIncidents = lazy(tabPages.ResolvedIncidents);
const NoteworthyIncidents = lazy(tabPages.NoteworthyIncidents);
const Warnings = lazy(tabPages.Warnings);
const DelegateAccess = lazy(tabPages.DelegateAccess);
const NotFound = lazy(() => import("./Pages/Main/NotFound/NotFound"));
const ServerLogs = lazy(() => import("./Pages/Main/ServerLogs/ServerLogs"));
const DoubleCheck = lazy(
    () => import("./Pages/Main/Results/DoubleCheck/DoubleCheck")
);
const ResultsChecks = lazy(tabPages.ResultsChecks);
const ScramblesAdmin = lazy(tabPages.ScramblesAdmin);
const Schedule = lazy(tabPages.Schedule);
const Settings = lazy(tabPages.Settings);
const UnofficialEvents = lazy(tabPages.UnofficialEvents);
const Users = lazy(tabPages.Users);
const AllScrambles = lazy(
    () => import("./Pages/ScramblingDevice/AllScrambles/AllScrambles")
);
const ScramblingDeviceHome = lazy(
    () => import("./Pages/ScramblingDevice/Home/ScramblingDeviceHome")
);
const ScrambleSet = lazy(
    () => import("./Pages/ScramblingDevice/ScrambleSet/ScrambleSet")
);
const More = lazy(tabPages.More);
const Persons = lazy(tabPages.Persons);
const Results = lazy(tabPages.Results);
const Rounds = lazy(tabPages.Rounds);
const PublicView = lazy(tabPages.PublicView);
const SingleResult = lazy(
    () => import("./Pages/Main/Results/SingleResult/SingleResult")
);
const LiveSolving = lazy(tabPages.LiveSolving);
const Person = lazy(() => import("./Pages/Main/Persons/Person/Person"));
const ManualIncidents = lazy(tabPages.ManualIncidents);
const PublicTv = lazy(() => import("./Pages/Public/Tv/PublicTv"));
const ScreenPage = lazy(() => import("./Pages/Public/Screen/ScreenPage"));
const PublicResults = lazy(() => import("./Pages/Public/PublicResults"));
const PublicH2hBracket = lazy(
    () => import("./Pages/Public/H2h/PublicH2hBracket")
);
const PublicH2hMatch = lazy(() => import("./Pages/Public/H2h/PublicH2hMatch"));
const PublicCommentator = lazy(
    () => import("./Pages/Public/Commentator/PublicCommentator")
);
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
            path: "/auth/team",
            element: <Login teamCallback />,
        },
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
                    element: (
                        <RoundPage listPath="/results">
                            <Results />
                        </RoundPage>
                    ),
                },
                {
                    path: "results/public",
                    element: (
                        <RoundPage listPath="/results/public">
                            <PublicView />
                        </RoundPage>
                    ),
                },
                {
                    path: "results/public/:id",
                    element: (
                        <RoundPage listPath="/results/public">
                            <PublicView />
                        </RoundPage>
                    ),
                },
                {
                    path: "results/round/:id",
                    element: (
                        <RoundPage listPath="/results">
                            <Results />
                        </RoundPage>
                    ),
                },
                {
                    path: "results/round/:id/double-check",
                    element: (
                        <RoundPage listPath="/results">
                            <DoubleCheck />
                        </RoundPage>
                    ),
                },
                {
                    path: "results/round/:id/enter-scorecard",
                    element: (
                        <RoundPage listPath="/results">
                            <EnterScorecard />
                        </RoundPage>
                    ),
                },
                {
                    path: "results/round",
                    element: (
                        <RoundPage listPath="/results">
                            <Results />
                        </RoundPage>
                    ),
                },
                {
                    path: "results/live",
                    element: <LiveSolving />,
                },
                {
                    path: "results/checks",
                    element: (
                        <RoundPage listPath="/results/checks">
                            <ResultsChecks />
                        </RoundPage>
                    ),
                },
                {
                    path: "results/checks/:id",
                    element: (
                        <RoundPage listPath="/results/checks">
                            <ResultsChecks />
                        </RoundPage>
                    ),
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
                    element: (
                        <RoundPage listPath="/attendance">
                            <Attendance />
                        </RoundPage>
                    ),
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
                    element: (
                        <RoundPage listPath="/attendance">
                            <Attendance />
                        </RoundPage>
                    ),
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
            element: (
                <RoundPage listPath="/public/results" isPublic>
                    <PublicH2hMatch />
                </RoundPage>
            ),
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
                    element: (
                        <RoundPage listPath="/public/results" isPublic>
                            <PublicResults />
                        </RoundPage>
                    ),
                },
                {
                    path: "results/:id",
                    element: (
                        <RoundPage listPath="/public/results" isPublic>
                            <PublicResults />
                        </RoundPage>
                    ),
                },
                {
                    path: "h2h/:roundId",
                    element: (
                        <RoundPage listPath="/public/results" isPublic>
                            <PublicH2hBracket />
                        </RoundPage>
                    ),
                },
                {
                    path: "commentator/:roundId?",
                    element: (
                        <RoundPage listPath="/public/commentator" isPublic>
                            <PublicCommentator />
                        </RoundPage>
                    ),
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
