//// pullpay — subscription notices.
////
//// When a subscriber opens a subscription, the same transaction leaves a
//// small notice UTxO at the `subscription_registry` address. Merchants list
//// that address to discover their subscribers. A notice is only a pointer:
//// the merchant re-derives the wallet and its spender scripts from it and
//// checks them against the chain before charging, so a forged notice cannot
//// make the merchant believe in terms the wallet does not enforce.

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
