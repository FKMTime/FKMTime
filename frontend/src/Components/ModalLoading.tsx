import { GridLoader } from "react-spinners";

const ModalLoading = () => {
    return (
        <div className="flex justify-center items-center p-10">
            <GridLoader color="hsl(var(--primary-text))" />
        </div>
    );
};

export default ModalLoading;
