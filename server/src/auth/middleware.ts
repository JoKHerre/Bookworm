import type { NextFunction, Request, Response } from "express";
import { validateSessionToken } from "../db/session.ts";
import {
  SESSION_COOKIE,
  clearSessionCookie,
  setSessionCookie,
} from "./cookie.ts";

//runs on every request to see if logged in
export async function loadSession(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  res.locals.user = null;
  res.locals.session = null;

  const token: unknown = req.cookies?.[SESSION_COOKIE];
  if (typeof token !== "string") return next();

  const { session, user, extended } = await validateSessionToken(token);
  if (session) {
    if (extended) setSessionCookie(res, token, session.expiresAt);
  } else {
    clearSessionCookie(res);
  }

  res.locals.user = user;
  res.locals.session = session;
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  if (!res.locals.user) {
    res.status(401).json({ error: "Not logged in" });
    return;
  }
  next();
}
