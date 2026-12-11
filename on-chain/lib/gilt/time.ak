//// Validity-range helpers. Bounds must be finite; an unbounded transaction
//// never satisfies a time-gated rule.

use aiken/interval.{Finite, Interval}

/// Latest possible time of the transaction (finite upper bound).
pub fn upper(range: Interval) -> Int {
  expect Finite(t) = range.upper_bound.bound_type
  t
}

/// Earliest possible time of the transaction (finite lower bound).
pub fn lower(range: Interval) -> Int {
  expect Finite(t) = range.lower_bound.bound_type
  t
}

/// The whole transaction happens strictly before `t`.
pub fn is_before(range: Interval, t: Int) -> Bool {
  upper(range) < t
}

/// The whole transaction happens at or before `t`.
pub fn is_at_or_before(range: Interval, t: Int) -> Bool {
  upper(range) <= t
}

/// The whole transaction happens strictly after `t`.
pub fn is_after(range: Interval, t: Int) -> Bool {
  lower(range) > t
}
