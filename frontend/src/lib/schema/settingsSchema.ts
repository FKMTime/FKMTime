import { z } from "zod";

import { limitedText, requiredText } from "./fields";

export const settingsSchema = z.object({
    username: limitedText("Username", 2, 50).default(""),
});

export const changePasswordSchema = z.object({
    // Only the new password has to meet the length rule: the current one may
    // be older than it
    currentPassword: requiredText("Enter your current password"),
    newPassword: limitedText("New password", 6, 50),
    confirmPassword: limitedText("Password confirmation", 6, 50),
});
