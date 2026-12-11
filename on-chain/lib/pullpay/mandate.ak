//// Mandate terms for a pullpay subscription wallet. The library scripts cap the
//// amount per period and fix the recipient; this rule adds the time window
//// `[starts_at, ends_at]` (free trial, then expiry) and keeps native tokens in
//// the wallet, so a merchant can only ever pull lovelace.

use aiken/interval.{Finite, IntervalBound}
use cardano/address.{Credential}
use cardano/assets.{AssetName}
use cardano/transaction.{Transaction}
use contracts_library/smart_wallet/withdrawal_scripts/asset_list_logic.{
  only_allowed_assets_moved,
}

/// Whether the mandate window is usable: a non-negative start strictly before
/// the end.
pub fn params_valid(starts_at: Int, ends_at: Int) -> Bool {
  starts_at >= 0 && starts_at < ends_at
}

/// Whether the transaction can only land inside the mandate window: both
/// validity bounds are finite, the lower bound is at or after `starts_at` and
/// the upper bound is at or before `ends_at`. An unbounded range is rejected,
/// since the ledger would then accept the transaction at any time.
pub fn within_window(self: Transaction, starts_at: Int, ends_at: Int) -> Bool {
  and {
    params_valid(starts_at, ends_at),
    lower_at_or_after(self.validity_range.lower_bound, starts_at),
    upper_at_or_before(self.validity_range.upper_bound, ends_at),
  }
}

/// The full spend rule: inside the window, and no native token leaves or
/// enters the wallet.
pub fn charge_allowed(
  self: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
  starts_at: Int,
  ends_at: Int,
) -> Bool {
  within_window(self, starts_at, ends_at) && only_allowed_assets_moved(
    self,
    wallet,
    wallet_token_name,
    [],
  )
}

fn lower_at_or_after(bound: IntervalBound, time: Int) -> Bool {
  when bound.bound_type is {
    Finite(lower) ->
      if bound.is_inclusive {
        lower >= time
      } else {
        lower + 1 >= time
      }
    _ -> False
  }
}

fn upper_at_or_before(bound: IntervalBound, time: Int) -> Bool {
  when bound.bound_type is {
    Finite(upper) ->
      if bound.is_inclusive {
        upper <= time
      } else {
        upper - 1 <= time
      }
    _ -> False
  }
}
