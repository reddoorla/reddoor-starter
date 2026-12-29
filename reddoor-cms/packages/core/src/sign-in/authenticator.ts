// For tests: a passkey device made of node:crypto, whose every answer can be bent. Never exported
// to a site.
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

type Cbor = number | string | Uint8Array | Cbor[] | Map<Cbor, Cbor>;

/** Only what a passkey needs. */
export function cbor(value: Cbor): Buffer {
  const head = (kind: number, size: number): Buffer => {
    const bytes = size < 24 ? [size] : size < 256 ? [24, size] : [25, size >> 8, size & 255];
    return Buffer.from([(kind << 5) | (bytes[0] ?? 0), ...bytes.slice(1)]);
  };
  if (typeof value === "number") return value < 0 ? head(1, -1 - value) : head(0, value);
  if (typeof value === "string") {
    return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  }
  if (value instanceof Uint8Array) return Buffer.concat([head(2, value.length), value]);
  if (Array.isArray(value)) return Buffer.concat([head(4, value.length), ...value.map(cbor)]);
  return Buffer.concat([
    head(5, value.size),
    ...[...value].flatMap(([key, held]) => [cbor(key), cbor(held)]),
  ]);
}

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest();
const b64 = (data: string | Uint8Array) => Buffer.from(data).toString("base64url");
const from64 = (text: string | undefined) => Buffer.from(text ?? "", "base64url");

export type Algorithm = "ES256" | "EdDSA" | "RS256" | "ES384";

export interface TestPasskey {
  id: string;
  key: KeyObject;
  algorithm: Algorithm;
  userHandle: string;
  counter: number;
  rpId: string;
}

/** What can be bent in an answer. Left out: as an honest browser does it. */
export interface Bend {
  origin?: string;
  rpId?: string;
  type?: string;
  challenge?: string;
  /** User present, user verified. */
  up?: boolean;
  uv?: boolean;
  counter?: number;
  /** More in the client data, such as `crossOrigin`. */
  client?: Record<string, unknown>;
  algorithm?: Algorithm;
  id?: Uint8Array;
  attestation?: (authData: Buffer, clientHash: Buffer, key: KeyObject) => [string, Map<Cbor, Cbor>];
  userHandle?: string | null;
  /** Signs with another key. */
  key?: KeyObject;
}

interface CreateOptions {
  challenge: string;
  rp: { id?: string };
  user: { id: string };
}
interface GetOptions {
  challenge: string;
  rpId?: string;
}

const KEYS: Record<Algorithm, () => KeyObject> = {
  ES256: () => generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey,
  ES384: () => generateKeyPairSync("ec", { namedCurve: "P-384" }).privateKey,
  EdDSA: () => generateKeyPairSync("ed25519").privateKey,
  RS256: () => generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey,
};

function cose(key: KeyObject, algorithm: Algorithm): Map<Cbor, Cbor> {
  const { x, y, n, e } = key.export({ format: "jwk" });
  const parts: Record<Algorithm, [Cbor, Cbor][]> = {
    ES256: [[1, 2], [3, -7], [-1, 1], [-2, from64(x)], [-3, from64(y)]], // prettier-ignore
    ES384: [[1, 2], [3, -35], [-1, 2], [-2, from64(x)], [-3, from64(y)]], // prettier-ignore
    EdDSA: [[1, 1], [3, -8], [-1, 6], [-2, from64(x)]], // prettier-ignore
    RS256: [[1, 3], [3, -257], [-1, from64(n)], [-2, from64(e)]], // prettier-ignore
  };
  return new Map(parts[algorithm]);
}

const signWith = (key: KeyObject, algorithm: Algorithm, data: Buffer): Buffer =>
  sign(algorithm === "EdDSA" ? null : algorithm === "ES384" ? "sha384" : "sha256", data, key);

/** A browser and its device, on `origin`. */
export class TestBrowser {
  readonly origin: string;

  constructor(origin: string) {
    this.origin = origin;
  }

  #client(type: string, challenge: string, bend: Bend): Buffer {
    const data = {
      type: bend.type ?? type,
      challenge: bend.challenge ?? challenge,
      origin: bend.origin ?? this.origin,
      crossOrigin: false,
      ...bend.client,
    };
    return Buffer.from(JSON.stringify(data));
  }

  #flags({ up = true, uv = true }: Bend, more = 0): number {
    return (up ? 1 : 0) | (uv ? 4 : 0) | more;
  }

  create(options: CreateOptions, bend: Bend = {}) {
    const { algorithm = "ES256" } = bend;
    const key = KEYS[algorithm]();
    const id = bend.id ?? randomBytes(32);
    const rpId = bend.rpId ?? options.rp.id ?? "";
    const counter = bend.counter ?? 0;
    const numbers = Buffer.alloc(4);
    numbers.writeUInt32BE(counter);
    const authData = Buffer.concat([
      sha256(rpId),
      Buffer.from([this.#flags(bend, 0x40)]),
      numbers,
      Buffer.alloc(16),
      Buffer.from([id.length >> 8, id.length & 255]),
      id,
      cbor(cose(key, algorithm)),
    ]);
    const client = this.#client("webauthn.create", options.challenge, bend);
    const [fmt, statement] = bend.attestation?.(authData, sha256(client), key) ?? [
      "none",
      new Map<Cbor, Cbor>(),
    ];
    const attestationObject = cbor(
      new Map<Cbor, Cbor>([
        ["fmt", fmt],
        ["attStmt", statement],
        ["authData", authData],
      ]),
    );
    const passkey: TestPasskey = {
      ...{ id: b64(id), key, algorithm, counter, rpId },
      userHandle: options.user.id,
    };
    const answer = {
      id: passkey.id,
      rawId: passkey.id,
      type: "public-key",
      response: {
        clientDataJSON: b64(client),
        attestationObject: b64(attestationObject),
        transports: ["internal"] as unknown[],
      },
      clientExtensionResults: {},
    };
    return { passkey, answer };
  }

  get(passkey: TestPasskey, options: GetOptions, bend: Bend = {}) {
    const counter = bend.counter ?? passkey.counter;
    const numbers = Buffer.alloc(4);
    numbers.writeUInt32BE(counter);
    const authData = Buffer.concat([
      sha256(bend.rpId ?? options.rpId ?? ""),
      Buffer.from([this.#flags(bend)]),
      numbers,
    ]);
    const client = this.#client("webauthn.get", options.challenge, bend);
    const signed = Buffer.concat([authData, sha256(client)]);
    const signature = signWith(bend.key ?? passkey.key, passkey.algorithm, signed);
    const userHandle = bend.userHandle === undefined ? passkey.userHandle : bend.userHandle;
    return {
      id: passkey.id,
      rawId: passkey.id,
      type: "public-key",
      response: {
        clientDataJSON: b64(client),
        authenticatorData: b64(authData),
        signature: b64(signature),
        userHandle,
      },
      clientExtensionResults: {},
    };
  }
}

/** The statement of a device that signs with the passkey itself, and names nobody. */
export const selfAttested: NonNullable<Bend["attestation"]> = (authData, clientHash, key) => [
  "packed",
  new Map<Cbor, Cbor>([
    ["alg", -7],
    ["sig", signWith(key, "ES256", Buffer.concat([authData, clientHash]))],
  ]),
];

// Just enough DER for one certificate.
const der = (tag: number, ...parts: Uint8Array[]): Buffer => {
  const body = Buffer.concat(parts);
  const size = body.length < 128 ? [body.length] : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const oid = (hex: string) => der(0x06, Buffer.from(hex, "hex"));
const SHA256_ECDSA = der(0x30, oid("2a8648ce3d040302"));

/**
 * A good certificate, of the kind a security key has, that names `crl` as the address of its
 * revocation list; and the statement that carries it. The library takes it: see test X2.
 */
export function certified(crl: string): NonNullable<Bend["attestation"]> {
  return (authData, clientHash) => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const name = (attribute: string, text: string) =>
      der(0x31, der(0x30, oid(attribute), der(0x0c, Buffer.from(text))));
    const subject = der(
      0x30,
      name("550406", "US"),
      name("55040a", "Example"),
      name("55040b", "Authenticator Attestation"),
      name("550403", "Example key"),
    );
    const time = (text: string) => der(0x17, Buffer.from(text));
    const extension = (id: string, value: Buffer) => der(0x30, oid(id), der(0x04, value));
    const crlAddress = der(0x30, der(0x30, der(0xa0, der(0xa0, der(0x86, Buffer.from(crl))))));
    const toSign = der(
      0x30,
      der(0xa0, der(0x02, Buffer.from([2]))),
      der(0x02, Buffer.from([1])),
      SHA256_ECDSA,
      subject,
      der(0x30, time("250101000000Z"), time("450101000000Z")),
      subject,
      publicKey.export({ type: "spki", format: "der" }),
      der(0xa3, der(0x30, extension("551d13", der(0x30)), extension("551d1f", crlAddress))),
    );
    const certificate = der(
      0x30,
      toSign,
      SHA256_ECDSA,
      der(0x03, Buffer.from([0]), sign("sha256", toSign, privateKey)),
    );
    const sig = signWith(privateKey, "ES256", Buffer.concat([authData, clientHash]));
    return [
      "packed",
      new Map<Cbor, Cbor>([
        ["alg", -7],
        ["sig", sig],
        ["x5c", [certificate]],
      ]),
    ];
  };
}

/** Another key of the same kind, for a signature that is somebody else's. */
export const otherKey = (): KeyObject => KEYS.ES256();
