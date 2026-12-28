// What the demo does not have: real accounts, emails, uploaded files and real outside services. The
// app's actions already refuse these operations in a demo company; if one ever got here, it fails
// instead of pretending it worked.
const absent = (): never => {
  throw new Error("Not available in the demo.");
};

export const auth = { api: {} } as Record<string, unknown>;
export const AUTH_ERRORS = {};
export const fileStorage = absent;
export const sendEmail = absent;

export const actionCodeEmail = absent;
export const companyAdminEmail = absent;
export const demoRequestEmail = absent;
export const invitationEmail = absent;
export const meetingSummaryEmail = absent;
export const notificationsEmail = absent;

export const signOutAction = absent;
export const changePasswordAction = absent;

export const extractDocumentText = absent;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_STORED_CHARS = 150_000;

export const HttpRecallClient = absent;
export const RECALL_EU_BASE_URL = "";
export const HttpSummaryClient = absent;

/** Email warnings for notifications: they are never sent in the demo (as in the app). */
export const warnByEmail = async () => {};
