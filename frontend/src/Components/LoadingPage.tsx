import { GridLoader } from "react-spinners";

const LoadingPage = () => {
    return (
        <div className="flex justify-center items-center h-dvh">
            <GridLoader color="hsl(var(--primary-text))" />
        </div>
    );
};

export default LoadingPage;
