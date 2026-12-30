// Signing in by mail: asking, the link and the code. The routes of docs/tasks/11-mail.md; rules 14 to
// 33 are here and in packages/core/src/sign-in/emailed.ts.
import { setTimeout as sleep } from "node:timers/promises";
import {
  countedAddress,
  findEmailedLink,
  giveBack,
  isSender,
  keyedHash,
  mailSignIn,
  readCode,
  readEmail,
  readSecret,
  readTo,
  Refused,
  signInByMail,
  takeLimit,
  tryCode,
  type ClientOptions,
  type GateRoute,
  type Limit,
  type Mail,
} from "@reddoorla/cms-core";
import { landings } from "@reddoorla/cms-editor";
import { cookieOf, openRoutes, signedIn, text, tooMany } from "./passkeys.ts";
import { waitUntilOf } from "./preview.ts";

const WINDOW = 10 * 60_000;
const DAY = 24 * 60 * 60_000;
const MAILS_TO_ONE: Limit = { name: "mail-address", max: 5, windowMs: WINDOW };
const MAILS_FROM_ONE: Limit = { name: "mail-ip", max: 20, windowMs: WINDOW };
// Taken after the two above, so a mail refused by them does not count. A stranger who knows one
// address can use up its mails for a day, and the person then comes in by a passkey or a link.
const MAILS_TO_DAY: Limit = { name: "mail-address-day", max: 30, windowMs: DAY };
const WRONG_CODES: Limit = { name: "emailed-code", max: 20, windowMs: DAY };

const NO_SECRET = "mail needs a secret: give createCms `secret`, from CMS_SECRET.";
const NO_SENDER =
  "mail.from must be an address, such as cms@example.com or Example <cms@example.com>.";
const MANY_MAILS =
  "Too many mails were asked for. Use the last one you got, or wait ten minutes and try again.";
const MANY_MAILS_DAY =
  "Too many mails were asked for this address today. Use a passkey, or ask an admin for a sign-in link.";
const MANY_CODES =
  "Too many wrong codes for this address. Use the link in the mail, or try a code again tomorrow.";

// Nothing says when an answer has left. By then it has, by far, and nobody waits for a mail so short
// a time.
const HEAD_START = 250;
// A try writes only where there is a live mail, so the time of a refusal would say who has an account.
const LEAST = 250;

export interface MailRoutesOptions {
  content: ClientOptions;
  editorOrigin: string;
  mail: Mail | undefined;
  secret: string | undefined;
  report: (error: unknown) => void;
}

/** None without mail, so that each is a 404 like any address that has no route. */
export function mailRoutes(options: MailRoutesOptions): readonly GateRoute[] {
  const { editorOrigin, mail, report } = options;
  const { db, publicOrigin } = options.content;
  const secret = readSecret("secret", options.secret);
  if (mail === undefined) return [];
  if (secret === undefined) throw new Error(NO_SECRET);
  if (!isSender(mail.from)) throw new Error(NO_SENDER);
  const { open, counted } = openRoutes(db);
  const codeHash = keyedHash(secret, "emailed code");
  // Whoever reads the table could else try addresses against a plain hash.
  const addressHash = keyedHash(secret, "address in a limit");
  const mailing = { db, mail, codeHash, editorOrigin, site: new URL(publicOrigin).host, report };

  return [
    open("/auth/email", async (body, { request }) => {
      const [email, to] = [readEmail(text(body.email)), readTo(body.to, landings)];
      const address = countedAddress(request);
      const over =
        (address !== undefined && (await takeLimit(db, MAILS_FROM_ONE, address)) === undefined) ||
        (await takeLimit(db, MAILS_TO_ONE, addressHash(email))) === undefined;
      if (over) return tooMany(MANY_MAILS);
      if ((await takeLimit(db, MAILS_TO_DAY, addressHash(email))) === undefined) {
        return tooMany(MANY_MAILS_DAY, DAY);
      }
      const work = sleep(HEAD_START)
        .then(() => mailSignIn(mailing, email, to))
        .catch(report);
      // A platform that refuses the work must not turn the answer into a failure.
      try {
        waitUntilOf(request)?.(work);
      } catch (error) {
        report(error);
      }
      return Response.json({});
    }),
    counted("/auth/link", ({ token }) => async () => {
      const { email, expired } = await findEmailedLink(db.kysely, text(token));
      return Response.json({ state: expired ? "expired" : "usable", email });
    }),
    counted("/auth/link/finish", ({ token }) => async (context) => {
      const { id, expired } = await findEmailedLink(db.kysely, text(token));
      if (expired)
        throw new Refused(410, "link_expired", "This link has expired. Ask for a new one.");
      return signedIn(await signInByMail(db, id, "link", cookieOf(context)));
    }),
    counted("/auth/code", (body) => {
      const [email, code] = [readEmail(text(body.email)), readCode(text(body.code))];
      if (code === undefined) {
        throw new Refused(400, "bad_code", "A code has 8 letters and digits.", "code");
      }
      return async (context) => {
        // Counted before it is compared, for any address, and given back when it was right.
        const taken = await takeLimit(db, WRONG_CODES, addressHash(email));
        if (taken === undefined) return tooMany(MANY_CODES, DAY);
        const least = sleep(LEAST);
        try {
          const id = await tryCode(db, codeHash, email, code);
          await giveBack(db, taken);
          return signedIn(await signInByMail(db, id, "code", cookieOf(context)));
        } catch (error) {
          await least;
          throw error;
        }
      };
    }),
  ];
}
