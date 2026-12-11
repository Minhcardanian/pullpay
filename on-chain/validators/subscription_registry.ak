//// The `subscription_registry` spending validator: holds the notice UTxOs
//// merchants list to discover their subscribers (see `pullpay/registry`).
//// Only the subscriber named in a notice can spend it, which they do when
//// they cancel the subscription and take the notice's min-ADA back.

use aiken/collection/list
use cardano/transaction.{OutputReference, Transaction}
use pullpay/registry.{SubscriptionNotice}

validator subscription_registry {
  spend(
    datum: Option<SubscriptionNotice>,
    _redeemer: Data,
    _own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(notice) = datum
    list.has(self.extra_signatories, notice.subscriber)
  }

  else(_) {
    fail
  }
}
