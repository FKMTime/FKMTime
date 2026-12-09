const fileNameFrom = (disposition: string | null) =>
    disposition?.match(/filename="([^"]+)"/)?.[1] ?? null;

/** Saves a file made in the browser under the given name */
export const saveBlob = (blob: Blob, fileName: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
};

/**
 * Saves a file the backend sent as an attachment, under the name its
 * Content-Disposition gives, or the fallback
 */
export const saveAttachment = async (
    response: Response,
    fallbackName: string
) =>
    saveBlob(
        await response.blob(),
        fileNameFrom(response.headers.get("Content-Disposition")) ??
            fallbackName
    );
