use aiken/crypto.{ScriptHash}
use aiken/fuzz
use aiken/interval.{
  Finite, Interval, IntervalBound, NegativeInfinity, PositiveInfinity,
}
use cardano/address.{Script, from_script, from_verification_key}
use cardano/assets
use cardano/certificate.{Certificate, RegisterCredential, UnregisterCredential}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/smart_wallet/types.{WalletDatum}
use mandate_terms

// `own` is this script's hash, `wallet` the smart wallet's script hash.
const own = #"11111111111111111111111111111111111111111111111111111111"

const wallet = #"22222222222222222222222222222222222222222222222222222222"

const merchant = #"33333333333333333333333333333333333333333333333333333333"

const tx_id =
  #"0000000000000000000000000000000000000000000000000000000000000000"

const wallet_token = "pullpay"

const starts_at = 1_000_000

const ends_at = 2_000_000

fn publish_with(
  start: Int,
  end: Int,
  cert: Certificate,
  tx: Transaction,
) -> Bool {
  let redeemer: Data = 0
  mandate_terms.mandate_terms.publish(
    Script(wallet),
    wallet_token,
    start,
    end,
    redeemer,
    cert,
    tx,
  )
}

fn withdraw(tx: Transaction) -> Bool {
  mandate_terms.mandate_terms.withdraw(
    Script(wallet),
    wallet_token,
    starts_at,
    ends_at,
    0,
    Script(own),
    tx,
  )
}

fn wallet_output(spenders: Pairs<ScriptHash, Data>, lovelace: Int) -> Output {
  Output {
    address: from_script(wallet),
    value: assets.from_lovelace(lovelace)
      |> assets.add(wallet, wallet_token, 1),
    datum: InlineDatum(WalletDatum { spenders, depositors: [] }),
    reference_script: None,
  }
}

fn wallet_input(spenders: Pairs<ScriptHash, Data>, lovelace: Int) -> Input {
  Input {
    output_reference: OutputReference { transaction_id: tx_id, output_index: 0 },
    output: wallet_output(spenders, lovelace),
  }
}

fn canonical() -> Pairs<ScriptHash, Data> {
  let data: Data = 0
  [Pair(own, data)]
}

fn range(lower: Int, upper: Int) -> Interval {
  Interval {
    lower_bound: IntervalBound { bound_type: Finite(lower), is_inclusive: True },
    upper_bound: IntervalBound {
      bound_type: Finite(upper),
      is_inclusive: False,
    },
  }
}

/// A merchant pull of 5 ADA out of a 20 ADA wallet, valid over `validity`.
fn charge_tx(validity: Interval) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [wallet_input(canonical(), 20_000_000)],
    outputs: [
      wallet_output(canonical(), 15_000_000),
      Output {
        address: from_verification_key(merchant),
        value: assets.from_lovelace(5_000_000),
        datum: NoDatum,
        reference_script: None,
      },
    ],
    validity_range: validity,
  }
}

const gold_policy = #"44444444444444444444444444444444444444444444444444444444"

/// A charge from a wallet holding 10 GOLD; `pulled` of it goes to the merchant.
fn token_charge_tx(pulled: Int) -> Transaction {
  let gold = fn(n) { assets.from_asset(gold_policy, "GOLD", n) }
  let tx = charge_tx(range(1_500_000, 1_600_000))
  expect [wallet_in] = tx.inputs
  expect [wallet_out, payout] = tx.outputs
  Transaction {
    ..tx,
    inputs: [
      Input {
        ..wallet_in,
        output: Output {
          ..wallet_in.output,
          value: assets.merge(wallet_in.output.value, gold(10)),
        },
      },
    ],
    outputs: [
      Output {
        ..wallet_out,
        value: assets.merge(wallet_out.value, gold(10 - pulled)),
      },
      Output { ..payout, value: assets.merge(payout.value, gold(pulled)) },
    ],
  }
}

// ---------------------------------------------------------------- publish

test publish_registers_with_canonical_data() {
  let tx = Transaction {
    ..placeholder,
    outputs: [wallet_output(canonical(), 2_000_000)],
  }
  publish_with(
    starts_at,
    ends_at,
    RegisterCredential { credential: Script(own), deposit: Never },
    tx,
  )
}

test publish_rejects_non_canonical_data() fail {
  let data: Data = 1
  let tx = Transaction {
    ..placeholder,
    outputs: [wallet_output([Pair(own, data)], 2_000_000)],
  }
  publish_with(
    starts_at,
    ends_at,
    RegisterCredential { credential: Script(own), deposit: Never },
    tx,
  )
}

test publish_rejects_empty_window() fail {
  let tx = Transaction {
    ..placeholder,
    outputs: [wallet_output(canonical(), 2_000_000)],
  }
  publish_with(
    ends_at,
    starts_at,
    RegisterCredential { credential: Script(own), deposit: Never },
    tx,
  )
}

test publish_unregisters_when_wallet_closes() {
  // Close: the wallet input lists the script, and no wallet output survives.
  let tx = Transaction {
    ..placeholder,
    inputs: [wallet_input(canonical(), 2_000_000)],
  }
  publish_with(
    starts_at,
    ends_at,
    UnregisterCredential { credential: Script(own), refund: Never },
    tx,
  )
}

test publish_refuses_out_of_band_unregistration() fail {
  // No wallet input: someone tries to unregister the script on its own.
  publish_with(
    starts_at,
    ends_at,
    UnregisterCredential { credential: Script(own), refund: Never },
    placeholder,
  )
}

// ---------------------------------------------------------------- withdraw

test charge_inside_window() {
  withdraw(charge_tx(range(1_500_000, 1_600_000)))
}

test charge_at_window_edges() {
  withdraw(charge_tx(range(starts_at, ends_at + 1)))
}

test charge_during_trial_rejected() fail {
  withdraw(charge_tx(range(starts_at - 1, 1_600_000)))
}

test charge_after_expiry_rejected() fail {
  withdraw(charge_tx(range(1_500_000, ends_at + 2)))
}

test charge_with_open_upper_bound_rejected() fail {
  withdraw(
    charge_tx(
      Interval {
        lower_bound: IntervalBound {
          bound_type: Finite(1_500_000),
          is_inclusive: True,
        },
        upper_bound: IntervalBound {
          bound_type: PositiveInfinity,
          is_inclusive: True,
        },
      },
    ),
  )
}

test charge_with_open_lower_bound_rejected() fail {
  withdraw(
    charge_tx(
      Interval {
        lower_bound: IntervalBound {
          bound_type: NegativeInfinity,
          is_inclusive: True,
        },
        upper_bound: IntervalBound {
          bound_type: Finite(1_600_000),
          is_inclusive: False,
        },
      },
    ),
  )
}

test charge_rejected_when_data_rewritten() fail {
  // The spend tries to overwrite the script's canonical `0` marker.
  let tampered: Data = 7
  let tx = charge_tx(range(1_500_000, 1_600_000))
  withdraw(
    Transaction {
      ..tx,
      outputs: [wallet_output([Pair(own, tampered)], 15_000_000), ..tx.outputs],
    },
  )
}

/// Property: any validity range fully inside the window is accepted.
test prop_inside_window_accepted(offsets via fuzz_offsets()) {
  let (a, b) = offsets
  let lower = starts_at + a
  let upper = lower + b
  withdraw(charge_tx(range(lower, upper)))
}

fn fuzz_offsets() -> Fuzzer<(Int, Int)> {
  fuzz.both(fuzz.int_between(0, 400_000), fuzz.int_between(1, 500_000))
}

test charge_leaves_tokens_untouched() {
  withdraw(token_charge_tx(0))
}

test charge_pulling_tokens_rejected() fail {
  withdraw(token_charge_tx(1))
}

test charge_pulling_all_tokens_rejected() fail {
  withdraw(token_charge_tx(10))
}
