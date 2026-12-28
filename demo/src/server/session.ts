import { loadCtxForUser, usableCtx, type SessionCtx } from "@/server/auth/context";
import { prisma } from "./db";

// Who the visitor is viewing as ("Ver como"). In the app it comes from the sign-in; here, only from
// memory.

let userId = "";
export const signInAs = (id: string) => void (userId = id);

export const signedInId = () => userId;

export const getCtx = (): Promise<SessionCtx | null> => loadCtxForUser(prisma, userId);
export const getAppCtx = async () => usableCtx(await getCtx());
export const getActionCtx = getAppCtx;
