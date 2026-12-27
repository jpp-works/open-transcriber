/** Origin of the app in the tests of direct requests to /api/auth/*. */
export const AUTH_ORIGIN = "http://localhost:3300";

type AuthHandler = { handler: (request: Request) => Promise<Response> };

/** A browser talking to /api/auth/*: keeps the cookies between requests. */
export function authBrowser(auth: AuthHandler) {
  const jar = new Map<string, string>();
  const post = async (path: string, body: object = {}) => {
    const response = await auth.handler(
      new Request(`${AUTH_ORIGIN}/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: AUTH_ORIGIN,
          "x-real-ip": "203.0.113.7",
          cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
        },
        body: JSON.stringify(body),
      }),
    );
    for (const line of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (value === "" || /max-age=0/i.test(line)) jar.delete(name!);
      else jar.set(name!, value!);
    }
    const text = await response.text();
    const json = text ? (JSON.parse(text) as { code?: string } | null) : null;
    return { status: response.status, code: json?.code, json };
  };
  return { post };
}
