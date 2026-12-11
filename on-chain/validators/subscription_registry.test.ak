use cardano/address.{from_verification_key}
use cardano/transaction.{OutputReference, Transaction, placeholder}
use pullpay/registry.{SubscriptionNotice}
use subscription_registry

const subscriber = #"11111111111111111111111111111111111111111111111111111111"

const merchant = #"33333333333333333333333333333333333333333333333333333333"

fn notice() -> SubscriptionNotice {
  SubscriptionNotice {
    subscriber,
    merchant,
    settings_policy: #"44444444444444444444444444444444444444444444444444444444",
    payout: from_verification_key(merchant),
    wallet_seed: OutputReference {
      transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
      output_index: 0,
    },
    wallet: #"22222222222222222222222222222222222222222222222222222222",
    plan_id: "pro-monthly",
    price: 5_000_000,
    interval: 2_592_000_000,
    starts_at: 0,
    ends_at: 31_104_000_000,
  }
}

fn spend(datum: Option<SubscriptionNotice>, signers: List<ByteArray>) -> Bool {
  subscription_registry.subscription_registry.spend(
    datum,
    Void,
    OutputReference { transaction_id: #"", output_index: 0 },
    Transaction { ..placeholder, extra_signatories: signers },
  )
}

test subscriber_reclaims_notice() {
  spend(Some(notice()), [subscriber])
}

test merchant_cannot_take_notice() fail {
  spend(Some(notice()), [merchant])
}

test unsigned_spend_rejected() fail {
  spend(Some(notice()), [])
}

test missing_datum_rejected() fail {
  spend(None, [subscriber])
}
