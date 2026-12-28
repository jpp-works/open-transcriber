// The minutes template of a project: the demo does not accept files, so there is never one to read
// or fill in. Only what the screens ask about it is left.
export const missingFields = () => [];
export const fillTemplate = async () => null;
export const inspectTemplate = async () => ({ ok: false, error: "type" }) as const;
