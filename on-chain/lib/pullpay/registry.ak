//// Subscription notices: posted at `subscription_registry` when a subscription
//// opens, listed by merchants to find subscribers. A notice is untrusted; the
//// merchant re-derives and checks the wallet before charging.

use aiken/crypto.{ScriptHash, VerificationKeyHash}
use cardano/address.{Address}
use cardano/assets.{PolicyId}
use cardano/transaction.{OutputReference}

/// The datum of a notice UTxO.
pub type SubscriptionNotice {
  /// Subscriber key: the wallet's `admin`, the only key that can cancel.
  subscriber: VerificationKeyHash,
  /// Merchant key: the single member allowed to pull payments.
  merchant: VerificationKeyHash,
  /// Policy of the merchant's Settings NFT holding the wallet's M-of-N config.
  settings_policy: PolicyId,
  /// The only address the merchant can pay itself to.
  payout: Address,
  /// The wallet's one-shot seed, needed to re-derive its script.
  wallet_seed: OutputReference,
  /// The wallet's script hash (payment credential and NFT policy).
  wallet: ScriptHash,
  /// Merchant-defined plan identifier (e.g. "pro-monthly").
  plan_id: ByteArray,
  /// Lovelace the merchant may pull per period.
  price: Int,
  /// Billing period length, POSIX ms.
  interval: Int,
  /// First instant a charge may land (end of the free trial), POSIX ms.
  starts_at: Int,
  /// Last instant a charge may land (mandate expiry), POSIX ms.
  ends_at: Int,
}
