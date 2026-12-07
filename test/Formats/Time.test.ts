import { initialize } from "@ghostry/aster";
import * as formats from "@ghostry/aster/formats";
import { disagreements, named, table } from "../fixtures/formats.ts";
import { attest, describe, expect, test } from "../index.ts";

const { toParser } = initialize();

/** `value`, zero-padded to two digits. */
function two(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Whether `input` is an RFC 3339 `full-date`, split by a regex for its shape
 * and then checked by value, so it shares nothing with the grammar's ranges.
 */
function isDate(input: string): boolean {
  const parts = /^[0-9]{4}-([0-9]{2})-([0-9]{2})$/u.exec(input);
  if (parts === null) return false;
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

/** Whether `input` is an RFC 3339 `full-time`, checked as {@link isDate} is. */
function isTime(input: string): boolean {
  const parts =
    /^([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.[0-9]+)?(?:[Zz]|[+-]([0-9]{2}):([0-9]{2}))$/u.exec(
      input,
    );
  if (parts === null) return false;
  const [, hour, minute, second, offsetHour = "00", offsetMinute = "00"] =
    parts;
  return (
    Number(hour) <= 23
    && Number(minute) <= 59
    && Number(second) <= 60
    && Number(offsetHour) <= 23
    && Number(offsetMinute) <= 59
  );
}

/** Whether `input` is an RFC 3339 `date-time`. */
function isDateTime(input: string): boolean {
  const at = input.search(/[Tt]/u);
  return at >= 0 && isDate(input.slice(0, at)) && isTime(input.slice(at + 1));
}

describe("date", () => {
  test("months 01 to 12 and days 01 to 31", () => {
    const inputs: string[] = ["", "2026-1-05", "26-12-05", "2026/12/05"];
    for (let month = 0; month <= 13; month += 1)
      for (let day = 0; day <= 32; day += 1)
        inputs.push(`2026-${two(month)}-${two(day)}`);
    expect(disagreements(formats.date, inputs, isDate)).toEqual([]);
  });

  test("a day the month does not have still matches", () => {
    const parse = toParser(formats.date);
    expect(parse("2026-02-30").ok).toBe(true);
    expect(parse("2026-04-31").ok).toBe(true);
  });
});

describe("time", () => {
  test("hours, minutes, seconds, and offsets in range", () => {
    const inputs: string[] = [];
    for (let hour = 0; hour <= 24; hour += 1)
      for (let minute = 0; minute <= 60; minute += 1) {
        inputs.push(`${two(hour)}:${two(minute)}:00Z`);
        inputs.push(`00:00:00+${two(hour)}:${two(minute)}`);
      }
    for (let second = 0; second <= 61; second += 1)
      inputs.push(`23:59:${two(second)}z`);
    expect(disagreements(formats.time, inputs, isTime)).toEqual([]);
  });
});

describe("dateTime", () => {
  const rows: readonly (readonly [string, boolean])[] = [
    ["1963-06-19T08:30:06.283185Z", true],
    ["1963-06-19t08:30:06.283185z", true],
    ["1963-06-19T08:30:06Z", true],
    ["1963-06-19T08:30:06+05:30", true],
    ["1963-06-19T08:30:06-00:00", true],
    ["1998-12-31T23:59:60Z", true],
    ["1963-06-19 08:30:06Z", false],
    ["1963-06-19T08:30:06.Z", false],
    ["1963-06-19T08:30:06", false],
    ["1963-06-19T08:30:06+0530", false],
    ["1963-06-19T08:30Z", false],
    ["06/19/1963 08:30:06 PST", false],
    ["2013-350T01:01:01Z", false],
    ["1963-06-1৪T00:00:00Z", false],
    ["", false],
  ];

  test("agrees with RFC 3339 and a check by value", () => {
    expect(rows.filter(([input, ok]) => isDateTime(input) !== ok)).toEqual([]);
    const { inputs, expected } = table(rows, isDateTime);
    expect(disagreements(formats.dateTime, inputs, expected)).toEqual([]);
  });

  test("its parts are nodes", () => {
    const parsed = toParser(formats.dateTime)("2026-12-05T23:20:50.52+01:00");
    attest.variant(parsed, "ok", true);
    expect(named(parsed.node)).toEqual([
      ["dateTime", "2026-12-05T23:20:50.52+01:00"],
      ["date", "2026-12-05"],
      ["year", "2026"],
      ["month", "12"],
      ["day", "05"],
      ["time", "23:20:50.52+01:00"],
      ["partialTime", "23:20:50.52"],
      ["hour", "23"],
      ["minute", "20"],
      ["second", "50"],
      ["fraction", ".52"],
      ["offset", "+01:00"],
      ["numericOffset", "+01:00"],
      ["hour", "01"],
      ["minute", "00"],
    ]);
  });

  test("names the part that failed", () => {
    const failed = toParser(formats.dateTime)("2026-x2-05T00:00:00Z");
    attest.variant(failed, "ok", false);
    expect(failed.message).toBe('Expected month at 1:6, found "x".');
    const late = toParser(formats.dateTime)("2026-13-05T00:00:00Z");
    attest.variant(late, "ok", false);
    expect(late.message).toBe('Expected [0-2] at 1:7, found "3".');
  });
});

/**
 * Whether `input` is an RFC 3339 duration, checked by which designators it has:
 * the date's and the time's each a run with no gap, and weeks alone.
 */
function isDuration(input: string): boolean {
  if (/^P[0-9]+W$/u.test(input)) return true;
  const parts =
    /^P([0-9]+Y)?([0-9]+M)?([0-9]+D)?(?:T([0-9]+H)?([0-9]+M)?([0-9]+S)?)?$/u.exec(
      input,
    );
  if (parts === null) return false;
  const run = (present: readonly boolean[]) => {
    const first = present.indexOf(true);
    const last = present.lastIndexOf(true);
    return present.slice(first, last + 1).every(Boolean);
  };
  const date = parts.slice(1, 4).map((part) => part !== undefined);
  const time = parts.slice(4, 7).map((part) => part !== undefined);
  const hasTime = input.includes("T");
  if (hasTime && !time.includes(true)) return false;
  if (!date.includes(true) && !hasTime) return false;
  return run(date) && run(time);
}

describe("duration", () => {
  test("every combination of components", () => {
    const inputs = new Set<string>(["", "P", "PT", "P1W", "P12W", "P1WT1H"]);
    const subsets = (letters: readonly string[]) =>
      Array.from({ length: 1 << letters.length }, (_, mask) =>
        letters
          .map((letter, index) =>
            mask & (1 << index) ? `${index + 1}${letter}` : "",
          )
          .join(""),
      );
    for (const date of subsets(["Y", "M", "D", "W"]))
      for (const time of subsets(["H", "M", "S"])) {
        inputs.add(`P${date}${time}`);
        inputs.add(`P${date}T${time}`);
        inputs.add(`p${date}T${time}`.toLowerCase());
      }
    for (const input of ["P1.5Y", "PT0.5S", "P1Y2M3DT4H5M6S", "P-1D", "P1D2D"])
      inputs.add(input);
    expect(disagreements(formats.duration, inputs, isDuration)).toEqual([]);
  });

  test("its components are nodes", () => {
    const parsed = toParser(formats.duration)("P3Y6M4DT12H30M5S");
    attest.variant(parsed, "ok", true);
    expect(named(parsed.node).map(([rule, text]) => `${rule}=${text}`)).toEqual(
      [
        "duration=P3Y6M4DT12H30M5S",
        "durDate=3Y6M4DT12H30M5S",
        "durYear=3Y6M4D",
        "durMonth=6M4D",
        "durDay=4D",
        "durTime=T12H30M5S",
        "durHour=12H30M5S",
        "durMinute=30M5S",
        "durSecond=5S",
      ],
    );
  });
});
