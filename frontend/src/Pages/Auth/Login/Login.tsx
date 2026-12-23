import { Tv } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import WordmarkHeader from "@/Components/shared/WordmarkHeader";
import { Button } from "@/Components/ui/button";
import { useLiveQuery } from "@/hooks/useLiveQuery";
import { useToast } from "@/hooks/useToast";
import {
    finishTeamSignIn,
    getSessionStatus,
    login,
    loginErrorMessage,
    loginWithWca,
    startTeamSignIn,
    teamSignInEnabled,
} from "@/lib/auth";
import { loginInfoQuery } from "@/lib/competition";
import { createOAuthState, takeOAuthState } from "@/lib/oauthState";
import { QueryError } from "@/lib/queryCache";
import { WCA_CLIENT_ID, WCA_ORIGIN } from "@/lib/request";
import { getScramblingDeviceTokenFromCode } from "@/lib/scramblingDevicesAuth";

import DeviceCodeForm from "./Components/DeviceCodeForm";
import SignInForm from "./Components/SignInForm";

type LoginMode = "signin" | "device";

const deviceCodeErrorMessage = (status: number) =>
    status === 404 ? "Wrong code" : "Something went wrong";

const teamUnavailable =
    "Cannot reach FKMTime Auth. Try again or use a panel account.";

const serverUnavailable =
    "Cannot reach the server. Check the connection and try again.";

const Login = ({ teamCallback = false }: { teamCallback?: boolean }) => {
    const [teamEnabled, setTeamEnabled] = useState(false);
    useEffect(() => {
        void teamSignInEnabled()
            .then(setTeamEnabled)
            .catch(() => setTeamEnabled(false));
    }, []);
    const searchParams = new URLSearchParams(window.location.search);
    const code = searchParams.get("code");
    const navigate = useNavigate();
    const { toast } = useToast();
    const [mode, setMode] = useState<LoginMode>("signin");
    const [isLoading, setIsLoading] = useState<boolean>(code ? true : false);
    const [error, setError] = useState<string>("");
    const [isWrongCredentials, setIsWrongCredentials] = useState(false);
    const showError = (message: string) => {
        setIsWrongCredentials(false);
        setError(message);
    };
    const { data: competition, error: competitionError } =
        useLiveQuery(loginInfoQuery);

    const handleLoginResponse = useCallback(
        (status: number, errorMessage?: string) => {
            setIsLoading(false);
            if (status === 200) {
                navigate("/");
            } else {
                setError(loginErrorMessage(status, errorMessage));
            }
        },
        [navigate]
    );

    const handleSubmit = async (username: string, password: string) => {
        setIsLoading(true);
        const response = await login(username, password).catch(() => null);
        if (!response) {
            setIsLoading(false);
            showError(serverUnavailable);
            return;
        }
        handleLoginResponse(response.status, response.message);
        setIsWrongCredentials(response.status === 401);
    };

    const handleDeviceCode = async (deviceCode: string) => {
        setIsLoading(true);
        const status = await getScramblingDeviceTokenFromCode(deviceCode);
        setIsLoading(false);
        if (status === 201) {
            navigate("/scrambling-device");
        } else {
            setError(deviceCodeErrorMessage(status));
        }
    };

    const handleTeamLogin = async () => {
        setIsLoading(true);
        showError("");
        const message = await startTeamSignIn().catch(() => teamUnavailable);
        if (message) {
            setError(message);
            setIsLoading(false);
        }
    };

    const handleWcaLogin = async () => {
        const queryParams = new URLSearchParams({
            redirect_uri: `${window.location.origin}/auth/login`,
            scope: "public manage_competitions",
            response_type: "code",
            client_id: WCA_CLIENT_ID,
            state: createOAuthState("login"),
        });
        window.location.href = `${WCA_ORIGIN}/oauth/authorize?${queryParams.toString()}`;
    };

    const switchMode = (newMode: LoginMode) => {
        setMode(newMode);
        showError("");
    };

    // Coming back from WCA sign-in: exchange the code once, and only for a
    // sign-in this tab started
    const sent = useRef(false);
    useEffect(() => {
        if (sent.current) return;
        if (teamCallback) {
            sent.current = true;
            const params = new URLSearchParams(window.location.search);
            window.history.replaceState(
                window.history.state,
                "",
                "/auth/login"
            );
            void finishTeamSignIn(params)
                .catch(() => teamUnavailable)
                .then((message) => {
                    if (!message) navigate("/", { replace: true });
                    else {
                        setIsLoading(false);
                        setError(message);
                    }
                });
            return;
        }
        if (!code) return;
        sent.current = true;
        const callback = new URL(window.location.href);
        const state = callback.searchParams.get("state");
        // The redirect URI as before the state parameter was added
        callback.searchParams.delete("state");
        // The code works once, so a reload must not send it again
        window.history.replaceState(window.history.state, "", "/auth/login");
        const exchange = takeOAuthState("login", state)
            ? loginWithWca(code, callback.toString())
            : Promise.resolve(null);
        exchange
            .then((res) => {
                if (res) {
                    handleLoginResponse(res.status, res.data.message);
                    return;
                }
                setIsLoading(false);
                setError(
                    "This sign-in wasn't started from this browser tab. Sign in with WCA again."
                );
            })
            .catch(() => {
                setIsLoading(false);
                setError(serverUnavailable);
            });
    }, [code, handleLoginResponse, navigate, teamCallback]);

    useEffect(() => {
        if (teamCallback) return;
        const isLoggedIn = async () => {
            if ((await getSessionStatus()) === "active") {
                navigate("/");
            }
        };
        isLoggedIn();
    }, [navigate, teamCallback]);

    // No competition yet is a normal answer here, not a failure
    useEffect(() => {
        if (!competitionError) return;
        if (
            competitionError instanceof QueryError &&
            competitionError.status === 404
        )
            return;
        toast({
            title: "Error",
            description: "Failed to fetch competition data.",
            variant: "destructive",
        });
    }, [competitionError, toast]);

    const isDeviceMode = mode === "device";

    return (
        <div className="flex min-h-dvh flex-col px-4 py-5 sm:px-6">
            <WordmarkHeader />
            <main className="flex flex-1 flex-col justify-center py-10">
                <div className="mx-auto flex w-full max-w-[400px] flex-col gap-6 rounded-2xl border bg-card p-7">
                    <div className="flex flex-col gap-1.5">
                        {competition?.name && (
                            <span className="text-[13px] font-semibold text-muted-foreground">
                                {competition.name}
                            </span>
                        )}
                        <h1 className="text-[28px] font-bold leading-[1.15] tracking-[-0.02em]">
                            {isDeviceMode ? "Scrambling device" : "Sign in"}
                        </h1>
                        <p className="text-pretty text-muted-foreground">
                            {isDeviceMode
                                ? "Enter the 6-digit code shown for this device in the dashboard."
                                : "Sign in with your panel account or WCA account."}
                        </p>
                    </div>
                    {isDeviceMode ? (
                        <DeviceCodeForm
                            error={error}
                            isLoading={isLoading}
                            onSubmit={handleDeviceCode}
                            onChange={() => setError("")}
                            onBack={() => switchMode("signin")}
                        />
                    ) : (
                        <SignInForm
                            error={error}
                            isLoading={isLoading}
                            showScramblingDevice={
                                competition?.useFkmTimeDevices ?? false
                            }
                            isWrongCredentials={isWrongCredentials}
                            onSubmit={handleSubmit}
                            onChange={() => showError("")}
                            onWcaLogin={handleWcaLogin}
                            onTeamLogin={
                                teamEnabled ? handleTeamLogin : undefined
                            }
                            onScramblingDevice={() => switchMode("device")}
                        />
                    )}
                </div>
            </main>
            <Button variant="ghost" className="self-center" asChild>
                <Link to="/public">
                    <Tv />
                    Public display
                </Link>
            </Button>
        </div>
    );
};

export default Login;
