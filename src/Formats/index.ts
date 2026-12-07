/**
 * The `@ghostry/aster/formats` subpath: grammars for common formats, ready to
 * validate and parse.
 *
 * Each export is a composed grammar whose entry rule has the export's name, so
 * it goes straight to the functions `initialize` returns:
 * `toRegExp(formats.ipv4)`, `toParser(formats.dateTime)`. Its other rules are
 * grammars too, as for any grammar: `formats.dateTime.rules.date`. Each holds
 * exactly the rules its entry reaches, so its patterns, parsers, and JSON hold
 * nothing else.
 *
 * Every export is linear when pinned at both ends, so `toRegExp` returns it
 * under the default `initialize()`. Rules follow the names in each format's
 * specification, such as `decOctet` and `h16`, and failures name them. Letters
 * and hexadecimal digits match in either case wherever the specification says a
 * reader should accept both.
 *
 * Importing the module as a namespace, `import * as formats`, keeps these names
 * apart from a grammar's own.
 *
 * Each export's type is written out rather than inferred, because JSR rejects
 * an exported constant whose type depends on inference.
 *
 * @module
 */

export {
  email,
  hostname,
  ipv4,
  ipv4Cidr,
  ipv6,
  ipv6Cidr,
  mac,
  port,
  uri,
  uriReference,
} from "./Network.ts";

export {
  maxUuid,
  nanoid,
  nilUuid,
  objectId,
  ulid,
  uuid,
  uuidUrn,
  uuidV1,
  uuidV2,
  uuidV3,
  uuidV4,
  uuidV5,
  uuidV6,
  uuidV7,
  uuidV8,
} from "./Identifiers.ts";

export { date, dateTime, duration, time } from "./Time.ts";

export {
  base64,
  base64url,
  e164,
  hexColor,
  jsonPointer,
  relativeJsonPointer,
  semver,
} from "./Other.ts";
