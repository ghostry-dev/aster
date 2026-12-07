/**
 * Date and time formats: RFC 3339 timestamps, dates, and times, and durations.
 *
 * `dateTime` needs the rules of both `date` and `time`, and each of those holds
 * only its own, so the date rules' bodies are functions, defined once for
 * `date` and once for `dateTime`.
 *
 * @module
 */

import { digit, nonZeroDigit } from "../Ascii/index.ts";
import {
  literal,
  oneOrMore,
  optional,
  range,
  repeat,
  sequence,
  union,
} from "../Combinators.ts";
import { grammar } from "../Grammar.ts";
import type {
  Grammar,
  Literal,
  Optional,
  Range,
  Repeat,
  RuleDefinition,
  RuleRef,
  Sequence,
  Union,
} from "../Types.ts";

/** A reference to each of `$Names`, as a builder receives them. */
type References<$Names extends string> = {
  readonly [$Name in $Names]: RuleRef<$Name>;
};

/** RFC 3339 `date-fullyear`: four digits. */
type YearRule = RuleDefinition<"year", Repeat<Range>>;

/** RFC 3339 `date-month`: `01` to `12`. */
type MonthRule = RuleDefinition<
  "month",
  Union<
    readonly [
      Sequence<readonly [Literal<"0">, Range]>,
      Sequence<readonly [Literal<"1">, Range]>,
    ]
  >
>;

/** RFC 3339 `date-mday`: `01` to `31`, whatever the month. */
type DayRule = RuleDefinition<
  "day",
  Union<
    readonly [
      Sequence<readonly [Literal<"0">, Range]>,
      Sequence<readonly [Range, Range]>,
      Sequence<readonly [Literal<"3">, Range]>,
    ]
  >
>;

/** RFC 3339 `full-date`: a year, a month, and a day, separated by `-`. */
type DateRule = RuleDefinition<
  "date",
  Sequence<
    readonly [
      RuleRef<"year">,
      Literal<"-">,
      RuleRef<"month">,
      Literal<"-">,
      RuleRef<"day">,
    ]
  >
>;

/** The rules of {@link date}. */
type DateRules = YearRule | MonthRule | DayRule | DateRule;

/** RFC 3339 `time-hour`: `00` to `23`. */
type HourRule = RuleDefinition<
  "hour",
  Union<
    readonly [
      Sequence<readonly [Range, Range]>,
      Sequence<readonly [Literal<"2">, Range]>,
    ]
  >
>;

/** RFC 3339 `time-minute`: `00` to `59`. */
type MinuteRule = RuleDefinition<"minute", Sequence<readonly [Range, Range]>>;

/** RFC 3339 `time-second`: `00` to `59`, or `60` for a leap second. */
type SecondRule = RuleDefinition<
  "second",
  Union<readonly [Sequence<readonly [Range, Range]>, Literal<"60">]>
>;

/** RFC 3339 `time-secfrac`: `.` and at least one digit. */
type FractionRule = RuleDefinition<
  "fraction",
  Sequence<readonly [Literal<".">, Repeat<Range>]>
>;

/** RFC 3339 `partial-time`: an hour, a minute, a second, and a fraction. */
type PartialTimeRule = RuleDefinition<
  "partialTime",
  Sequence<
    readonly [
      RuleRef<"hour">,
      Literal<":">,
      RuleRef<"minute">,
      Literal<":">,
      RuleRef<"second">,
      Optional<RuleRef<"fraction">>,
    ]
  >
>;

/** RFC 3339 `time-numoffset`: `+` or `-`, an hour, and a minute. */
type NumericOffsetRule = RuleDefinition<
  "numericOffset",
  Sequence<
    readonly [
      Union<readonly [Literal<"+">, Literal<"-">]>,
      RuleRef<"hour">,
      Literal<":">,
      RuleRef<"minute">,
    ]
  >
>;

/** RFC 3339 `time-offset`: `Z` in either case, or a numeric offset. */
type OffsetRule = RuleDefinition<
  "offset",
  Union<
    readonly [
      Union<readonly [Literal<"Z">, Literal<"z">]>,
      RuleRef<"numericOffset">,
    ]
  >
>;

/** RFC 3339 `full-time`: a partial time and an offset. */
type TimeRule = RuleDefinition<
  "time",
  Sequence<readonly [RuleRef<"partialTime">, RuleRef<"offset">]>
>;

/** The rules of {@link time}. */
type TimeRules =
  | HourRule
  | MinuteRule
  | SecondRule
  | FractionRule
  | PartialTimeRule
  | NumericOffsetRule
  | OffsetRule
  | TimeRule;

/** RFC 3339 `date-time`: a date, `T` in either case, and a time. */
type DateTimeRule = RuleDefinition<
  "dateTime",
  Sequence<
    readonly [
      RuleRef<"date">,
      Union<readonly [Literal<"T">, Literal<"t">]>,
      RuleRef<"time">,
    ]
  >
>;

/** The rules of {@link dateTime}. */
type DateTimeRules = TimeRules | DateRules | DateTimeRule;

/** At least one digit, then `$Designator`. */
type Count<$Designator extends string> = Sequence<
  readonly [Repeat<Range>, Literal<$Designator>]
>;

/** At least one digit, `$Designator`, and optionally the rule `$Next`. */
type Then<$Designator extends string, $Next extends string> = Sequence<
  readonly [Repeat<Range>, Literal<$Designator>, Optional<RuleRef<$Next>>]
>;

/** RFC 3339 `dur-second`: seconds. */
type DurSecondRule = RuleDefinition<"durSecond", Count<"S">>;

/** RFC 3339 `dur-minute`: minutes, then seconds. */
type DurMinuteRule = RuleDefinition<"durMinute", Then<"M", "durSecond">>;

/** RFC 3339 `dur-hour`: hours, then minutes and seconds. */
type DurHourRule = RuleDefinition<"durHour", Then<"H", "durMinute">>;

/** RFC 3339 `dur-time`: `T` and the time of day components. */
type DurTimeRule = RuleDefinition<
  "durTime",
  Sequence<
    readonly [
      Literal<"T">,
      Union<
        readonly [
          RuleRef<"durHour">,
          RuleRef<"durMinute">,
          RuleRef<"durSecond">,
        ]
      >,
    ]
  >
>;

/** RFC 3339 `dur-day`: days. */
type DurDayRule = RuleDefinition<"durDay", Count<"D">>;

/** RFC 3339 `dur-week`: weeks, which stand alone. */
type DurWeekRule = RuleDefinition<"durWeek", Count<"W">>;

/** RFC 3339 `dur-month`: months, then days. */
type DurMonthRule = RuleDefinition<"durMonth", Then<"M", "durDay">>;

/** RFC 3339 `dur-year`: years, then months and days. */
type DurYearRule = RuleDefinition<"durYear", Then<"Y", "durMonth">>;

/** RFC 3339 `dur-date`: the date components, then a time. */
type DurDateRule = RuleDefinition<
  "durDate",
  Sequence<
    readonly [
      Union<
        readonly [RuleRef<"durDay">, RuleRef<"durMonth">, RuleRef<"durYear">]
      >,
      Optional<RuleRef<"durTime">>,
    ]
  >
>;

/** RFC 3339 `duration`: `P`, then a date, a time, or weeks. */
type DurationRule = RuleDefinition<
  "duration",
  Sequence<
    readonly [
      Literal<"P">,
      Union<
        readonly [RuleRef<"durDate">, RuleRef<"durTime">, RuleRef<"durWeek">]
      >,
    ]
  >
>;

/** The rules of {@link duration}. */
type DurationRules =
  | DurSecondRule
  | DurMinuteRule
  | DurHourRule
  | DurTimeRule
  | DurDayRule
  | DurWeekRule
  | DurMonthRule
  | DurYearRule
  | DurDateRule
  | DurationRule;

const year = () => repeat(digit, 4);

const month = () =>
  union(
    sequence([literal("0"), nonZeroDigit]),
    sequence([literal("1"), range("0", "2")]),
  );

const day = () =>
  union(
    sequence([literal("0"), nonZeroDigit]),
    sequence([range("1", "2"), digit]),
    sequence([literal("3"), range("0", "1")]),
  );

const fullDate = (rules: References<"year" | "month" | "day">) =>
  sequence([rules.year, literal("-"), rules.month, literal("-"), rules.day]);

const times = grammar()
  .define("hour", () =>
    union(
      sequence([range("0", "1"), digit]),
      sequence([literal("2"), range("0", "3")]),
    ),
  )
  .define("minute", () => sequence([range("0", "5"), digit]))
  .define("second", () =>
    union(sequence([range("0", "5"), digit]), literal("60")),
  )
  .define("fraction", () => sequence([literal("."), oneOrMore(digit)]))
  .define("partialTime", ({ hour, minute, second, fraction }) =>
    sequence([
      hour,
      literal(":"),
      minute,
      literal(":"),
      second,
      optional(fraction),
    ]),
  )
  .define("numericOffset", ({ hour, minute }) =>
    sequence([union(literal("+"), literal("-")), hour, literal(":"), minute]),
  )
  .define("offset", ({ numericOffset }) =>
    union(union(literal("Z"), literal("z")), numericOffset),
  )
  .define("time", ({ partialTime, offset }) => sequence([partialTime, offset]));

/**
 * A date, RFC 3339 `full-date`: `2026-12-05`. The month is 01 to 12 and the day
 * 01 to 31, but a day the month does not have, such as `2026-02-30`, is not
 * checked. This is JSON Schema's `date` format.
 */
export const date: Grammar<DateRules, "date"> = grammar()
  .define("year", year)
  .define("month", month)
  .define("day", day)
  .define("date", fullDate)
  .compose().rules.date;

/**
 * A time of day with its offset from UTC, RFC 3339 `full-time`: `23:20:50Z`,
 * `08:15:00.25+05:30`. The second may be `60`, for a leap second, at any
 * minute. `Z` may be lower case, as the RFC allows. This is JSON Schema's
 * `time` format.
 */
export const time: Grammar<TimeRules, "time"> = times.compose().rules.time;

/**
 * A timestamp, RFC 3339 `date-time`: a {@link date}, `T`, and a {@link time},
 * `2026-12-05T23:20:50.52Z`. `T` and `Z` may be lower case, as the RFC allows;
 * a space in place of `T` does not match. This is JSON Schema's `date-time`
 * format.
 */
export const dateTime: Grammar<DateTimeRules, "dateTime"> = times
  .define("year", year)
  .define("month", month)
  .define("day", day)
  .define("date", fullDate)
  .compose("dateTime", ({ date, time }) =>
    sequence([date, union(literal("T"), literal("t")), time]),
  );

/**
 * A duration, RFC 3339 Appendix A, the ISO 8601 form JSON Schema's `duration`
 * format uses: `P3Y6M4DT12H30M5S`, `PT36H`, `P4W`. Components are whole
 * numbers, upper case, in order from years to seconds, and none may be skipped
 * between the first and the last: `P1Y2D` does not match. Weeks stand alone.
 */
export const duration: Grammar<DurationRules, "duration"> = grammar()
  .define("durSecond", () => sequence([oneOrMore(digit), literal("S")]))
  .define("durMinute", ({ durSecond }) =>
    sequence([oneOrMore(digit), literal("M"), optional(durSecond)]),
  )
  .define("durHour", ({ durMinute }) =>
    sequence([oneOrMore(digit), literal("H"), optional(durMinute)]),
  )
  .define("durTime", ({ durHour, durMinute, durSecond }) =>
    sequence([literal("T"), union(durHour, durMinute, durSecond)]),
  )
  .define("durDay", () => sequence([oneOrMore(digit), literal("D")]))
  .define("durWeek", () => sequence([oneOrMore(digit), literal("W")]))
  .define("durMonth", ({ durDay }) =>
    sequence([oneOrMore(digit), literal("M"), optional(durDay)]),
  )
  .define("durYear", ({ durMonth }) =>
    sequence([oneOrMore(digit), literal("Y"), optional(durMonth)]),
  )
  .define("durDate", ({ durDay, durMonth, durYear, durTime }) =>
    sequence([union(durDay, durMonth, durYear), optional(durTime)]),
  )
  .compose("duration", ({ durDate, durTime, durWeek }) =>
    sequence([literal("P"), union(durDate, durTime, durWeek)]),
  );
