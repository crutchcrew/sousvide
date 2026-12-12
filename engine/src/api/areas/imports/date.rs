//! `Date.parse` as Bun runs it. Bun's `JavaScriptCore` (`oven-sh/WebKit`) parses dates with a port of
//! V8's `DateParser` (`Source/JavaScriptCore/runtime/JSDateMath-v8.cpp`, `useV8DateParser`), not
//! `WebKit`'s own `parseES5Date`/`parseDate`: it takes `2026-02-30` (rolling over into March),
//! `12.05.2020` (December 5) and `10:00 2026-10-01`, which `WebKit`'s parser refuses. This module ports
//! that file, line for line: the tokenizer, the ES5 date-time fast path, the legacy composer and
//! `MakeDay`/`MakeTime`/`MakeDate`/`TimeClip`.
//!
//! Copyright 2013 the V8 project authors; Copyright (C) 2005-2009 Apple Inc. (BSD-style licence,
//! see the source file above).
//!
//! A string without a UTC offset is local time, read in the zone `TZ` or `/etc/localtime` names,
//! as `JavaScriptCore` reads it.

use std::sync::OnceLock;

use jiff::civil::DateTime;
use jiff::tz::TimeZone;

/// `Date.parse(text)`: milliseconds since the epoch, or `None` for `NaN`.
#[must_use]
pub fn parse(text: &str) -> Option<f64> {
	// `DateCache::parseDate`: outside ASCII, every white space but the line terminators becomes a
	// space; the parser then reads the UTF-8 bytes one at a time.
	let bytes: Vec<u8> = if text.is_ascii() {
		text.as_bytes().to_vec()
	} else {
		text.chars()
			.map(|c| {
				if crate::js::is_js_whitespace(c)
					&& !matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
				{
					' '
				} else {
					c
				}
			})
			.collect::<String>()
			.into_bytes()
	};

	let (value, local) = parse_date_time(&bytes)?;
	let value = if local { local_to_utc(value)? } else { value };

	time_clip(value)
}

/// The instant of the local time `ms` (milliseconds of a civil time, read as if it were UTC), as
/// `JavaScriptCore` resolves it: in a gap (the clocks spring forward) the time as many minutes past
/// the gap, in an overlap (they fall back) the earlier of the two. The instant comes from the
/// resolved time itself: its offset, subtracted from the civil time asked for, is an hour off in a
/// gap.
fn local_to_utc(ms: f64) -> Option<f64> {
	static ZONE: OnceLock<TimeZone> = OnceLock::new();
	let zone = ZONE.get_or_init(|| TimeZone::try_system().unwrap_or(TimeZone::UTC));

	local_to_utc_in(zone, ms)
}

fn local_to_utc_in(zone: &TimeZone, ms: f64) -> Option<f64> {
	#[expect(
		clippy::cast_possible_truncation,
		reason = "the value is inside the time range, far below 2^63"
	)]
	let whole = ms.floor() as i64;
	let civil = jiff::Timestamp::from_millisecond(whole)
		.ok()?
		.to_zoned(TimeZone::UTC)
		.datetime();
	let instant = resolve(zone, civil)?;

	#[expect(
		clippy::cast_precision_loss,
		reason = "milliseconds of the time range, below 2^53"
	)]
	Some(instant as f64 + (ms - whole as f64))
}

/// `civil` in `zone`, gaps and overlaps resolved as `compatible` does: milliseconds since 1970.
fn resolve(zone: &TimeZone, civil: DateTime) -> Option<i64> {
	let zoned = zone.to_ambiguous_zoned(civil).compatible().ok()?;

	Some(zoned.timestamp().as_millisecond())
}

const MAX_INT: i32 = 0x7FFF_FFFF;
const NONE: i32 = MAX_INT;
const MAX_SIGNIFICANT_DIGITS: i32 = 9;

fn between(x: i32, lo: i32, hi: i32) -> bool {
	#[expect(
		clippy::cast_sign_loss,
		reason = "V8's unsigned range test: `static_cast<unsigned>(x - lo) <= static_cast<unsigned>(hi - lo)`"
	)]
	let result = (x.wrapping_sub(lo) as u32) <= (hi.wrapping_sub(lo) as u32);
	result
}

fn is_ascii_whitespace(c: u32) -> bool {
	matches!(c, 0x20 | 0x09 | 0x0A | 0x0B | 0x0C | 0x0D)
}

struct InputReader<'a> {
	index: usize,
	buffer: &'a [u8],
	ch: u32,
}

impl<'a> InputReader<'a> {
	fn new(buffer: &'a [u8]) -> Self {
		let mut reader = Self {
			index: 0,
			buffer,
			ch: 0,
		};
		reader.next();
		reader
	}

	fn position(&self) -> usize {
		self.index
	}

	fn next(&mut self) {
		self.ch = self.buffer.get(self.index).map_or(0, |&b| u32::from(b));
		self.index += 1;
	}

	fn read_unsigned_numeral(&mut self) -> i32 {
		let mut n: i32 = 0;
		let mut i = 0;

		while self.ch == u32::from(b'0') {
			self.next();
		}

		while self.is_ascii_digit() {
			if i < MAX_SIGNIFICANT_DIGITS {
				#[expect(clippy::cast_possible_wrap, reason = "a digit, 0 to 9")]
				let digit = (self.ch - u32::from(b'0')) as i32;
				n = n * 10 + digit;
			}
			i += 1;
			self.next();
		}

		n
	}

	fn read_word(&mut self, prefix: &mut [u32; 3]) -> usize {
		let mut len = 0;

		while self.is_ascii_alpha_or_above() && !self.is_white_space_char() {
			if len < prefix.len() {
				prefix[len] = self.ch | 0x20;
			}
			self.next();
			len += 1;
		}

		for slot in prefix.iter_mut().skip(len) {
			*slot = 0;
		}

		len
	}

	fn skip(&mut self, c: u8) -> bool {
		if self.ch == u32::from(c) {
			self.next();
			true
		} else {
			false
		}
	}

	fn skip_white_space(&mut self) -> bool {
		if is_ascii_whitespace(self.ch) || self.ch == 0x0A || self.ch == 0x0D {
			self.next();
			true
		} else {
			false
		}
	}

	fn skip_parentheses(&mut self) -> bool {
		if self.ch != u32::from(b'(') {
			return false;
		}

		let mut balance = 0;

		loop {
			if self.ch == u32::from(b')') {
				balance -= 1;
			} else if self.ch == u32::from(b'(') {
				balance += 1;
			}
			self.next();

			if !(balance > 0 && self.ch != 0) {
				break;
			}
		}

		true
	}

	fn is_end(&self) -> bool {
		self.ch == 0
	}

	fn is_ascii_digit(&self) -> bool {
		(u32::from(b'0')..=u32::from(b'9')).contains(&self.ch)
	}

	fn is_ascii_alpha_or_above(&self) -> bool {
		self.ch >= u32::from(b'A')
	}

	fn is_white_space_char(&self) -> bool {
		is_ascii_whitespace(self.ch)
	}
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum KeywordType {
	Invalid,
	MonthName,
	TimeZoneName,
	TimeSeparator,
	AmPm,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Tag {
	Invalid,
	Unknown,
	WhiteSpace,
	Number,
	Symbol,
	EndOfInput,
	Keyword(KeywordType),
}

#[derive(Debug, Clone, Copy)]
struct DateToken {
	tag: Tag,
	length: i32,
	value: i32,
}

impl DateToken {
	fn is_invalid(&self) -> bool {
		self.tag == Tag::Invalid
	}
	fn is_number(&self) -> bool {
		self.tag == Tag::Number
	}
	fn is_white_space(&self) -> bool {
		self.tag == Tag::WhiteSpace
	}
	fn is_end_of_input(&self) -> bool {
		self.tag == Tag::EndOfInput
	}
	fn is_keyword(&self) -> bool {
		matches!(self.tag, Tag::Keyword(_))
	}
	fn keyword_type(&self) -> KeywordType {
		match self.tag {
			Tag::Keyword(kind) => kind,
			_ => KeywordType::Invalid,
		}
	}
	fn is_symbol(&self, symbol: u8) -> bool {
		self.tag == Tag::Symbol && self.value == i32::from(symbol)
	}
	fn is_keyword_type(&self, kind: KeywordType) -> bool {
		self.tag == Tag::Keyword(kind)
	}
	fn is_fixed_length_number(&self, length: i32) -> bool {
		self.is_number() && self.length == length
	}
	fn is_ascii_sign(&self) -> bool {
		self.tag == Tag::Symbol && (self.value == i32::from(b'-') || self.value == i32::from(b'+'))
	}
	fn ascii_sign(&self) -> i32 {
		44 - self.value
	}
	fn is_keyword_z(&self) -> bool {
		self.is_keyword_type(KeywordType::TimeZoneName) && self.length == 1 && self.value == 0
	}
	fn number(value: i32, length: i32) -> Self {
		Self {
			tag: Tag::Number,
			length,
			value,
		}
	}
	fn symbol(symbol: u8) -> Self {
		Self {
			tag: Tag::Symbol,
			length: 1,
			value: i32::from(symbol),
		}
	}
	fn end_of_input() -> Self {
		Self {
			tag: Tag::EndOfInput,
			length: 0,
			value: -1,
		}
	}
	fn white_space(length: i32) -> Self {
		Self {
			tag: Tag::WhiteSpace,
			length,
			value: -1,
		}
	}
	fn unknown() -> Self {
		Self {
			tag: Tag::Unknown,
			length: 1,
			value: -1,
		}
	}
	fn invalid() -> Self {
		Self {
			tag: Tag::Invalid,
			length: 0,
			value: -1,
		}
	}
}

/// `KeywordTable::array`: prefix, type, value.
const KEYWORDS: [([u8; 3], KeywordType, i32); 27] = [
	(*b"jan", KeywordType::MonthName, 1),
	(*b"feb", KeywordType::MonthName, 2),
	(*b"mar", KeywordType::MonthName, 3),
	(*b"apr", KeywordType::MonthName, 4),
	(*b"may", KeywordType::MonthName, 5),
	(*b"jun", KeywordType::MonthName, 6),
	(*b"jul", KeywordType::MonthName, 7),
	(*b"aug", KeywordType::MonthName, 8),
	(*b"sep", KeywordType::MonthName, 9),
	(*b"oct", KeywordType::MonthName, 10),
	(*b"nov", KeywordType::MonthName, 11),
	(*b"dec", KeywordType::MonthName, 12),
	([b'a', b'm', 0], KeywordType::AmPm, 0),
	([b'p', b'm', 0], KeywordType::AmPm, 12),
	([b'u', b't', 0], KeywordType::TimeZoneName, 0),
	(*b"utc", KeywordType::TimeZoneName, 0),
	([b'z', 0, 0], KeywordType::TimeZoneName, 0),
	(*b"gmt", KeywordType::TimeZoneName, 0),
	(*b"cdt", KeywordType::TimeZoneName, -5),
	(*b"cst", KeywordType::TimeZoneName, -6),
	(*b"edt", KeywordType::TimeZoneName, -4),
	(*b"est", KeywordType::TimeZoneName, -5),
	(*b"mdt", KeywordType::TimeZoneName, -6),
	(*b"mst", KeywordType::TimeZoneName, -7),
	(*b"pdt", KeywordType::TimeZoneName, -7),
	(*b"pst", KeywordType::TimeZoneName, -8),
	([b't', 0, 0], KeywordType::TimeSeparator, 0),
];

/// `KeywordTable::Lookup`: the keyword's type and value, `INVALID` when none matches.
fn lookup(prefix: &[u32; 3], len: usize) -> (KeywordType, i32) {
	for (word, kind, value) in KEYWORDS {
		let matched = prefix
			.iter()
			.zip(word)
			.all(|(&have, want)| have == u32::from(want));

		if matched && (len <= 3 || kind == KeywordType::MonthName) {
			return (kind, value);
		}
	}

	(KeywordType::Invalid, 0)
}

struct Tokenizer<'a> {
	input: InputReader<'a>,
	next: DateToken,
}

impl<'a> Tokenizer<'a> {
	fn new(mut input: InputReader<'a>) -> Self {
		let next = scan(&mut input);
		Self { input, next }
	}

	fn next(&mut self) -> DateToken {
		let result = self.next;
		self.next = scan(&mut self.input);
		result
	}

	fn peek(&self) -> DateToken {
		self.next
	}

	fn skip_symbol(&mut self, symbol: u8) -> bool {
		if self.next.is_symbol(symbol) {
			self.next = scan(&mut self.input);
			true
		} else {
			false
		}
	}
}

fn scan(input: &mut InputReader<'_>) -> DateToken {
	let pre_pos = input.position();

	if input.is_end() {
		return DateToken::end_of_input();
	}

	if input.is_ascii_digit() {
		let n = input.read_unsigned_numeral();
		let length = i32::try_from(input.position() - pre_pos).unwrap_or(MAX_INT);
		return DateToken::number(n, length);
	}

	for symbol in *b":-+.)" {
		if input.skip(symbol) {
			return DateToken::symbol(symbol);
		}
	}

	if input.is_ascii_alpha_or_above() && !input.is_white_space_char() {
		let mut buffer = [0_u32; 3];
		let length = input.read_word(&mut buffer);
		let (kind, value) = lookup(&buffer, length);
		return DateToken {
			tag: Tag::Keyword(kind),
			length: i32::try_from(length).unwrap_or(MAX_INT),
			value,
		};
	}

	if input.skip_white_space() {
		return DateToken::white_space(
			i32::try_from(input.position() - pre_pos).unwrap_or(MAX_INT),
		);
	}

	if input.skip_parentheses() {
		return DateToken::unknown();
	}

	input.next();
	DateToken::unknown()
}

fn read_milliseconds(token: DateToken) -> i32 {
	let mut number = token.value;
	let mut length = token.length;

	if length < 3 {
		if length == 1 {
			number *= 100;
		} else if length == 2 {
			number *= 10;
		}
	} else if length > 3 {
		if length > MAX_SIGNIFICANT_DIGITS {
			length = MAX_SIGNIFICANT_DIGITS;
		}
		let mut factor = 1;
		loop {
			factor *= 10;
			length -= 1;
			if length <= 3 {
				break;
			}
		}
		number /= factor;
	}

	number
}

struct TimeZoneComposer {
	sign: i32,
	hour: i32,
	minute: i32,
}

impl TimeZoneComposer {
	fn set(&mut self, offset_in_hours: i32) {
		self.sign = if offset_in_hours < 0 { -1 } else { 1 };
		self.hour = offset_in_hours * self.sign;
		self.minute = 0;
	}
	fn set_sign(&mut self, sign: i32) {
		self.sign = if sign < 0 { -1 } else { 1 };
	}
	fn is_expecting(&self, n: i32) -> bool {
		self.hour != NONE && self.minute == NONE && TimeComposer::is_minute(n)
	}
	fn is_utc(&self) -> bool {
		self.hour == 0 && self.minute == 0
	}
	fn is_empty(&self) -> bool {
		self.hour == NONE
	}
	/// The offset in seconds, `Some(None)` when there is none (local time), `None` when invalid.
	#[expect(
		clippy::option_option,
		reason = "V8's three outcomes: invalid, local time, an offset"
	)]
	fn write(&mut self) -> Option<Option<f64>> {
		if self.sign == NONE {
			return Some(None);
		}
		if self.hour == NONE {
			self.hour = 0;
		}
		if self.minute == NONE {
			self.minute = 0;
		}
		#[expect(
			clippy::cast_sign_loss,
			reason = "V8's unsigned arithmetic: `hour_ * 3600U + minute_ * 60U`"
		)]
		let total = (self.hour as u32)
			.wrapping_mul(3600)
			.wrapping_add((self.minute as u32).wrapping_mul(60));
		if total > 0x7FFF_FFFF {
			return None;
		}
		let total = f64::from(total);
		Some(Some(if self.sign < 0 { -total } else { total }))
	}
}

struct TimeComposer {
	comp: [i32; 4],
	index: usize,
	hour_offset: i32,
}

impl TimeComposer {
	fn is_empty(&self) -> bool {
		self.index == 0
	}
	fn is_expecting(&self, n: i32) -> bool {
		(self.index == 1 && Self::is_minute(n))
			|| (self.index == 2 && Self::is_second(n))
			|| (self.index == 3 && Self::is_millisecond(n))
	}
	fn add(&mut self, n: i32) -> bool {
		if self.index < 4 {
			self.comp[self.index] = n;
			self.index += 1;
			true
		} else {
			false
		}
	}
	fn add_final(&mut self, n: i32) -> bool {
		if !self.add(n) {
			return false;
		}
		while self.index < 4 {
			self.comp[self.index] = 0;
			self.index += 1;
		}
		true
	}
	fn is_minute(x: i32) -> bool {
		between(x, 0, 59)
	}
	fn is_hour(x: i32) -> bool {
		between(x, 0, 23)
	}
	fn is_second(x: i32) -> bool {
		between(x, 0, 59)
	}
	fn is_hour12(x: i32) -> bool {
		between(x, 0, 12)
	}
	fn is_millisecond(x: i32) -> bool {
		between(x, 0, 999)
	}
	fn write(&mut self) -> Option<[i32; 4]> {
		while self.index < 4 {
			self.comp[self.index] = 0;
			self.index += 1;
		}
		let [mut hour, minute, second, millisecond] = self.comp;

		if self.hour_offset != NONE {
			if !Self::is_hour12(hour) {
				return None;
			}
			hour %= 12;
			hour += self.hour_offset;
		}

		if (!Self::is_hour(hour)
			|| !Self::is_minute(minute)
			|| !Self::is_second(second)
			|| !Self::is_millisecond(millisecond))
			&& (hour != 24 || minute != 0 || second != 0 || millisecond != 0)
		{
			return None;
		}

		Some([hour, minute, second, millisecond])
	}
}

struct DayComposer {
	comp: [i32; 3],
	index: usize,
	named_month: i32,
	is_iso_date: bool,
}

impl DayComposer {
	fn is_empty(&self) -> bool {
		self.index == 0
	}
	fn add(&mut self, n: i32) -> bool {
		if self.index < 3 {
			self.comp[self.index] = n;
			self.index += 1;
			true
		} else {
			false
		}
	}
	fn is_month(x: i32) -> bool {
		between(x, 1, 12)
	}
	fn is_day(x: i32) -> bool {
		between(x, 1, 31)
	}
	/// Year, 0-based month and day.
	fn write(&mut self) -> Option<(i32, i32, i32)> {
		if self.index < 1 {
			return None;
		}
		while self.index < 3 {
			self.comp[self.index] = 1;
			self.index += 1;
		}

		let mut year = 0;
		let month;
		let day;

		if self.named_month == NONE {
			if self.is_iso_date || (self.index == 3 && !Self::is_day(self.comp[0])) {
				year = self.comp[0];
				month = self.comp[1];
				day = self.comp[2];
			} else {
				month = self.comp[0];
				day = self.comp[1];
				if self.index == 3 {
					year = self.comp[2];
				}
			}
		} else {
			month = self.named_month;
			if self.index == 1 {
				day = self.comp[0];
			} else if !Self::is_day(self.comp[0]) {
				year = self.comp[0];
				day = self.comp[1];
			} else {
				day = self.comp[0];
				year = self.comp[1];
			}
		}

		if !self.is_iso_date {
			if between(year, 0, 49) {
				year += 2000;
			} else if between(year, 50, 99) {
				year += 1900;
			}
		}

		if !Self::is_month(month) || !Self::is_day(day) {
			return None;
		}

		Some((year, month - 1, day))
	}
}

/// `ParseES5DateTime`.
#[expect(
	clippy::too_many_lines,
	reason = "one function in V8's parser, kept whole so it reads against the source"
)]
fn parse_es5(
	scanner: &mut Tokenizer<'_>,
	day: &mut DayComposer,
	time: &mut TimeComposer,
	tz: &mut TimeZoneComposer,
) -> DateToken {
	if scanner.peek().is_ascii_sign() {
		let sign_token = scanner.next();
		if !scanner.peek().is_fixed_length_number(6) {
			return sign_token;
		}
		let sign = sign_token.ascii_sign();
		let year = scanner.next().value;
		if sign < 0 && year == 0 {
			return sign_token;
		}
		day.add(sign * year);
	} else if scanner.peek().is_fixed_length_number(4) {
		day.add(scanner.next().value);
	} else {
		return scanner.next();
	}

	if scanner.skip_symbol(b'-') {
		if !scanner.peek().is_fixed_length_number(2) || !DayComposer::is_month(scanner.peek().value)
		{
			return scanner.next();
		}
		day.add(scanner.next().value);
		if scanner.skip_symbol(b'-') {
			if !scanner.peek().is_fixed_length_number(2)
				|| !DayComposer::is_day(scanner.peek().value)
			{
				return scanner.next();
			}
			day.add(scanner.next().value);
		}
	}

	if scanner.peek().is_keyword_type(KeywordType::TimeSeparator) {
		scanner.next();
		if !scanner.peek().is_fixed_length_number(2) || !between(scanner.peek().value, 0, 24) {
			return DateToken::invalid();
		}
		let hour_is_24 = scanner.peek().value == 24;
		time.add(scanner.next().value);
		if !scanner.skip_symbol(b':') {
			return DateToken::invalid();
		}
		if !scanner.peek().is_fixed_length_number(2)
			|| !TimeComposer::is_minute(scanner.peek().value)
			|| (hour_is_24 && scanner.peek().value > 0)
		{
			return DateToken::invalid();
		}
		time.add(scanner.next().value);
		if scanner.skip_symbol(b':') {
			if !scanner.peek().is_fixed_length_number(2)
				|| !TimeComposer::is_second(scanner.peek().value)
				|| (hour_is_24 && scanner.peek().value > 0)
			{
				return DateToken::invalid();
			}
			time.add(scanner.next().value);
			if scanner.skip_symbol(b'.') {
				if !scanner.peek().is_number() || (hour_is_24 && scanner.peek().value > 0) {
					return DateToken::invalid();
				}
				time.add(read_milliseconds(scanner.next()));
			}
		}

		if scanner.peek().is_keyword_z() {
			scanner.next();
			tz.set(0);
		} else if scanner.peek().is_symbol(b'+') || scanner.peek().is_symbol(b'-') {
			tz.set_sign(if scanner.next().value == i32::from(b'+') {
				1
			} else {
				-1
			});
			if scanner.peek().is_fixed_length_number(4) {
				let hourmin = scanner.next().value;
				let hour = hourmin / 100;
				let min = hourmin % 100;
				if !TimeComposer::is_hour(hour) || !TimeComposer::is_minute(min) {
					return DateToken::invalid();
				}
				tz.hour = hour;
				tz.minute = min;
			} else {
				if !scanner.peek().is_fixed_length_number(2)
					|| !TimeComposer::is_hour(scanner.peek().value)
				{
					return DateToken::invalid();
				}
				tz.hour = scanner.next().value;
				if !scanner.skip_symbol(b':') {
					return DateToken::invalid();
				}
				if !scanner.peek().is_fixed_length_number(2)
					|| !TimeComposer::is_minute(scanner.peek().value)
				{
					return DateToken::invalid();
				}
				tz.minute = scanner.next().value;
			}
		}

		if !scanner.peek().is_end_of_input() {
			return DateToken::invalid();
		}
	} else if !scanner.peek().is_end_of_input() {
		return scanner.next();
	}

	if tz.is_empty() && time.is_empty() {
		tz.set(0);
	}
	day.is_iso_date = true;
	DateToken::end_of_input()
}

/// `DateParser::Parse`: year, month (0-based), day, hour, minute, second, millisecond and the UTC
/// offset in seconds (`None`: local time).
#[expect(
	clippy::too_many_lines,
	reason = "one function in V8, kept whole so it can be read against the source"
)]
fn parse_fields(bytes: &[u8]) -> Option<([i32; 7], Option<f64>)> {
	let mut scanner = Tokenizer::new(InputReader::new(bytes));
	let mut tz = TimeZoneComposer {
		sign: NONE,
		hour: NONE,
		minute: NONE,
	};
	let mut time = TimeComposer {
		comp: [0; 4],
		index: 0,
		hour_offset: NONE,
	};
	let mut day = DayComposer {
		comp: [0; 3],
		index: 0,
		named_month: NONE,
		is_iso_date: false,
	};

	let next_unhandled = parse_es5(&mut scanner, &mut day, &mut time, &mut tz);
	if next_unhandled.is_invalid() {
		return None;
	}
	let mut has_read_number = !day.is_empty();
	let mut token = next_unhandled;

	while !token.is_end_of_input() {
		if token.is_number() {
			has_read_number = true;
			let n = token.value;
			if scanner.skip_symbol(b':') {
				if scanner.skip_symbol(b':') {
					if !time.is_empty() {
						return None;
					}
					time.add(n);
					time.add(0);
				} else {
					if !time.add(n) {
						return None;
					}
					if scanner.peek().is_symbol(b'.') {
						scanner.next();
					}
				}
			} else if scanner.skip_symbol(b'.') && time.is_expecting(n) {
				time.add(n);
				if !scanner.peek().is_number() {
					return None;
				}
				let ms = read_milliseconds(scanner.next());
				if ms < 0 {
					return None;
				}
				time.add_final(ms);
			} else if tz.is_expecting(n) {
				tz.minute = n;
			} else if time.is_expecting(n) {
				time.add_final(n);
				let peek = scanner.peek();
				if !peek.is_end_of_input()
					&& !peek.is_white_space()
					&& !peek.is_keyword_z()
					&& !peek.is_ascii_sign()
				{
					return None;
				}
			} else {
				if !day.add(n) {
					return None;
				}
				scanner.skip_symbol(b'-');
			}
		} else if token.is_keyword() {
			let kind = token.keyword_type();
			let value = token.value;
			if kind == KeywordType::AmPm && !time.is_empty() {
				time.hour_offset = value;
			} else if kind == KeywordType::MonthName {
				day.named_month = value;
				scanner.skip_symbol(b'-');
			} else if kind == KeywordType::TimeZoneName && has_read_number {
				tz.set(value);
			} else {
				if has_read_number {
					return None;
				}
				if scanner.peek().is_number() {
					return None;
				}
			}
		} else if token.is_ascii_sign() && (tz.is_utc() || !time.is_empty()) {
			tz.set_sign(token.ascii_sign());
			let mut n = 0;
			let mut length = 0;
			if scanner.peek().is_number() {
				let next_token = scanner.next();
				length = next_token.length;
				n = next_token.value;
			}
			has_read_number = true;

			if scanner.peek().is_symbol(b':') {
				tz.hour = n;
				tz.minute = NONE;
			} else if length == 2 || length == 1 {
				tz.hour = n;
				tz.minute = 0;
			} else if length == 4 || length == 3 {
				tz.hour = n / 100;
				tz.minute = n % 100;
			} else {
				return None;
			}
		} else if (token.is_ascii_sign() || token.is_symbol(b')')) && has_read_number {
			return None;
		}

		token = scanner.next();
	}

	let (year, month, date) = day.write()?;
	let [hour, minute, second, millisecond] = time.write()?;
	let offset = tz.write()?;

	Some((
		[year, month, date, hour, minute, second, millisecond],
		offset,
	))
}

const MS_PER_DAY: f64 = 86_400_000.0;
const MAX_TIME_MS: f64 = 8_640_000_000_000_000.0;
const MAX_TIME_BEFORE_UTC_MS: f64 = MAX_TIME_MS + MS_PER_DAY * 30.0;

fn double_to_integer(x: f64) -> f64 {
	if x.is_nan() || x == 0.0 {
		return 0.0;
	}
	if !x.is_finite() {
		return x;
	}
	(if x > 0.0 { x.floor() } else { x.ceil() }) + 0.0
}

fn time_clip(time: f64) -> Option<f64> {
	(-MAX_TIME_MS..=MAX_TIME_MS)
		.contains(&time)
		.then(|| double_to_integer(time))
}

fn make_day(year: i32, month: i32, date: i32) -> Option<f64> {
	const YEAR_DELTA: i32 = 399_999;
	const BASE_DAY: i32 = 365 * (1970 + YEAR_DELTA) + (1970 + YEAR_DELTA) / 4
		- (1970 + YEAR_DELTA) / 100
		+ (1970 + YEAR_DELTA) / 400;

	if !(-1_000_000..=1_000_000).contains(&year) {
		return None;
	}

	let mut y = year;
	let mut m = month;
	y += m / 12;
	m %= 12;
	if m < 0 {
		m += 12;
		y -= 1;
	}

	let mut day_from_year = 365 * (y + YEAR_DELTA) + (y + YEAR_DELTA) / 4 - (y + YEAR_DELTA) / 100
		+ (y + YEAR_DELTA) / 400
		- BASE_DAY;
	let common = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
	let leap = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335];
	let table = if (y % 4 != 0) || (y % 100 == 0 && y % 400 != 0) {
		common
	} else {
		leap
	};
	day_from_year += table[usize::try_from(m).unwrap_or(0)];

	Some(f64::from(day_from_year - 1) + f64::from(date))
}

/// `ParseDateTimeString`: the time, and whether it is local time still to be converted.
fn parse_date_time(bytes: &[u8]) -> Option<(f64, bool)> {
	let ([year, month, date, hour, minute, second, ms], offset) = parse_fields(bytes)?;
	let day = make_day(year, month, date)?;
	let time = f64::from(hour) * 3_600_000.0
		+ f64::from(minute) * 60_000.0
		+ f64::from(second) * 1000.0
		+ f64::from(ms);
	let value = time + day * MS_PER_DAY;

	match offset {
		None if (-MAX_TIME_BEFORE_UTC_MS..=MAX_TIME_BEFORE_UTC_MS).contains(&value) => {
			Some((value, true))
		}
		None => None,
		Some(seconds) => Some((value - seconds * 1000.0, false)),
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	fn utc(text: &str) -> Option<f64> {
		let (value, local) = parse_date_time(text.as_bytes())?;
		assert!(!local, "{text} is local time");
		time_clip(value)
	}

	#[test]
	fn reads_takeout_timestamps() {
		assert_eq!(utc("2026-10-01T10:00:00.000Z"), Some(1_790_848_800_000.0));
		assert_eq!(utc("2026-10-01T10:00:00+00:00"), Some(1_790_848_800_000.0));
		assert_eq!(utc("2020-05-12 13:05:43 UTC"), Some(1_589_288_743_000.0));
		assert_eq!(utc("2026-10-01"), Some(1_790_812_800_000.0));
		assert_eq!(
			utc("2023-01-15T10:20:30.123456Z"),
			Some(1_673_778_030_123.0)
		);
	}

	#[test]
	fn follows_v8_on_odd_input() {
		assert_eq!(utc("2026-02-30T00:00:00Z"), Some(1_772_409_600_000.0));
		assert_eq!(utc("2026-10-01T24:00:00Z"), Some(1_790_899_200_000.0));
		assert_eq!(utc("2026-10-01T10:00:00-0530"), Some(1_790_868_600_000.0));
		assert_eq!(utc("2020-05-12 13:05:43 -0200"), Some(1_589_295_943_000.0));
		assert_eq!(
			utc("Mon, 01 Jan 2024 10:00:00 GMT"),
			Some(1_704_103_200_000.0)
		);
		assert_eq!(utc("2 January 2024 10:00 UTC"), Some(1_704_189_600_000.0));
		for nan in [
			"",
			"garbage",
			" 2026-10-01T10:00:00Z",
			"2026-10-01T10:00:00 +02:00",
			"2026-10-01T10:00:00,5Z",
			"2026-13-01",
			"1700000000000",
			"2026-10-01T10:00:61Z",
			"2020-05-12T13:05:43 UTC",
			"2026–10–01",
		] {
			assert_eq!(parse(nan), None, "{nan}");
		}
	}

	/// What Bun answers (`TZ=<zone> bun -e 'Date.parse(…)'`) for local times in a gap and an
	/// overlap; a gap read one hour early (New York's 02:30 as 01:30 EST) before.
	#[test]
	fn resolves_gaps_and_overlaps_as_bun() {
		let local = |zone: &str, text: &str| {
			let zone = TimeZone::get(zone).unwrap_or_else(|e| panic!("{e}"));
			let (value, local) =
				parse_date_time(text.as_bytes()).unwrap_or_else(|| panic!("{text}"));
			assert!(local, "{text} is local time");
			local_to_utc_in(&zone, value)
		};

		for (zone, text, bun) in [
			(
				"America/New_York",
				"2026-03-08T02:30:00",
				1_772_955_000_000.0,
			),
			(
				"America/New_York",
				"March 8, 2026 02:30",
				1_772_955_000_000.0,
			),
			(
				"America/New_York",
				"2026-11-01T01:30:00",
				1_793_511_000_000.0,
			),
			(
				"America/New_York",
				"2026-03-29T01:30:00",
				1_774_762_200_000.0,
			),
			("Europe/London", "2026-03-29T01:30:00", 1_774_747_800_000.0),
			("Europe/London", "2026-10-25T01:30:00", 1_792_888_200_000.0),
			("Europe/Berlin", "2026-03-29T02:30:00", 1_774_747_800_000.0),
			("Europe/Berlin", "2026-10-25T02:30:00", 1_792_888_200_000.0),
			(
				"Australia/Lord_Howe",
				"2026-10-04T02:15:00",
				1_791_042_300_000.0,
			),
			(
				"Australia/Lord_Howe",
				"2026-04-05T01:45:00",
				1_775_313_900_000.0,
			),
		] {
			assert_eq!(local(zone, text), Some(bun), "{zone} {text}");
		}
	}
}
